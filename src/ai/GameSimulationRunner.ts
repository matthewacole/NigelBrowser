import { gameReducer, initialAppState, type AppState, type GameAction } from '../state/gameReducer';
import type { Player } from '../types/Player';
import type { Move } from '../types/Move';
import { solverManager } from '../solver/SolverManager';
import type { BatchResult, GameReport, TurnRecord } from './GameReporter';
import { decideAITurn } from './AITurn';
import { validatePlacement } from '../engine/GameEngine';
import { wordValidator } from '../engine/WordValidator';
import { boardToRows } from '../utils/boardRows';
import { createRng, randomSeed, type RNG } from '../utils/random';
import type { SimulationWorkerRequest, SimulationWorkerResponse } from './simulationProtocol';

export type Speed = 'instant' | 'fast' | 'normal' | 'slow';

export const SPEED_MS: Record<Speed, number> = {
  instant: 0,
  fast: 100,
  normal: 500,
  slow: 2000,
};

export interface SimulationCallbacks {
  onStateChange?: (state: AppState) => void;
  onTurn?: (turn: TurnRecord) => void;
  onAIThinking?: (playerIndex: number) => void;
  onAIMove?: (move: Move) => void;
  onError?: (error: string) => void;
  onProgress?: (completedGames: number, totalGames: number) => void;
  onComplete?: (report: GameReport) => void;
}

const MAX_WORKERS = 4;

function seedFor(baseSeed: number, index: number): number {
  return (baseSeed + Math.imul(index + 1, 0x9e3779b1)) >>> 0;
}

export class GameSimulationRunner {
  private state: AppState;
  private callbacks: SimulationCallbacks;
  private _isRunning = false;
  private _isPaused = false;
  private _aborted = false;
  private speed: Speed = 'normal';
  private turnCount = 0;
  private turnRecords: TurnRecord[] = [];
  private baseSeed: number;
  private aiRng: RNG;
  private activeWorkerPool: Worker[] = [];
  private abortPool: (() => void) | null = null;

  constructor(callbacks: SimulationCallbacks = {}) {
    this.state = initialAppState;
    this.callbacks = callbacks;
    this.baseSeed = randomSeed();
    this.aiRng = createRng(this.baseSeed);
  }

  get isRunning(): boolean { return this._isRunning; }
  get isPaused(): boolean { return this._isPaused; }
  get currentState(): AppState { return this.state; }
  get currentTurnRecords(): TurnRecord[] { return this.turnRecords; }
  get seed(): number { return this.baseSeed; }

  setSpeed(speed: Speed): void {
    this.speed = speed;
  }

  pause(): void {
    this._isPaused = true;
  }

  resume(): void {
    this._isPaused = false;
  }

  abort(): void {
    this._aborted = true;
    this._isRunning = false;
    this._isPaused = false;
    this.abortPool?.();
    this.abortPool = null;
    for (const worker of this.activeWorkerPool) worker.terminate();
    this.activeWorkerPool = [];
  }

  private dispatch(action: GameAction): void {
    this.state = gameReducer(this.state, action);
  }

  initialize(players: Player[], seed: number = randomSeed()): void {
    this.baseSeed = seed >>> 0;
    this.aiRng = createRng((this.baseSeed ^ 0x9e3779b9) >>> 0);
    this.dispatch({ type: 'NEW_GAME', players, seed: this.baseSeed });
    this.turnRecords = [];
    this.turnCount = 0;
    this._aborted = false;
    this._isRunning = false;
    this._isPaused = false;
    this.callbacks.onStateChange?.(this.state);
  }

  private recordTurn(
    playerIndex: number,
    action: 'play' | 'pass' | 'exchange',
    score: number,
    word: string,
    isBingo: boolean,
    metrics: Partial<TurnRecord> = {}
  ): void {
    this.turnCount++;
    const record: TurnRecord = {
      turnNumber: this.turnCount,
      playerIndex,
      action,
      word,
      score,
      isBingo,
      ...metrics,
    };
    this.turnRecords.push(record);
    this.callbacks.onTurn?.(record);
  }

  async runSingleTurn(): Promise<boolean> {
    try {
      if (this.state.game.phase !== 'playing') return false;

      const game = this.state.game;
      const playerIndex = game.currentPlayerIndex;
      const player = game.players[playerIndex];
      const rows = boardToRows(game.board);

      if (player && player.type === 'computer' && (player.difficulty || player.botId)) {
        this.callbacks.onAIThinking?.(playerIndex);

        const solved = await decideAITurn({
          board: game.board,
          rack: player.rack,
          difficulty: player.difficulty ?? 'expert',
          botId: player.botId ?? null,
          bagCount: game.bag.count,
          rng: this.aiRng,
          solve: () => solverManager.solveRows(rows, player.rack.map(t => t.letter)),
        });

        if (this._aborted) return false;
        const candidateErrors = solved.errors.length;

        if (solved.action === 'play') {
          const validation = validatePlacement(solved.move.tiles, game.board);
          const dictionary = wordValidator.validateWords(solved.move.wordsFormed);
          if (!validation.valid || !dictionary.valid) {
            this.callbacks.onError?.(`Rejected illegal AI move '${solved.move.wordsFormed.join(', ')}'`);
            this.dispatch({ type: 'PASS' });
            this.recordTurn(playerIndex, 'pass', 0, '', false, {
              candidateErrors,
              fallbackPass: true,
              illegalMove: true,
            });
          } else {
            this.callbacks.onAIMove?.(solved.move);
            this.dispatch({ type: 'COMMIT_MOVE', move: solved.move });
            this.recordTurn(playerIndex, 'play', solved.move.score, solved.move.wordsFormed[0] ?? '', solved.move.isBingo, {
              candidateErrors,
              fallbackPlay: candidateErrors > 0,
            });
          }
        } else if (solved.action === 'exchange') {
          this.dispatch({ type: 'EXCHANGE_TILES', tileIds: solved.tileIds });
          this.recordTurn(playerIndex, 'exchange', 0, '', false, { candidateErrors });
        } else {
          this.dispatch({ type: 'PASS' });
          this.recordTurn(playerIndex, 'pass', 0, '', false, {
            candidateErrors,
            fallbackPass: candidateErrors > 0,
          });
        }
      } else {
        this.dispatch({ type: 'PASS' });
        this.recordTurn(playerIndex, 'pass', 0, '', false);
      }

      this.callbacks.onStateChange?.(this.state);
      return this.state.game.phase === 'playing';
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.callbacks.onError?.(`Simulation error: ${msg}`);
      return false;
    }
  }

  async runGame(players: Player[], speed: Speed = 'normal', seed: number = randomSeed()): Promise<GameReport> {
    this.initialize(players, seed);
    this.speed = speed;
    this._isRunning = true;
    this._isPaused = false;

    const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

    while (this.state.game.phase === 'playing' && !this._aborted) {
      if (this._isPaused) {
        await delay(100);
        continue;
      }

      const speedMs = SPEED_MS[this.speed];
      const continueGame = await this.runSingleTurn();

      if (speedMs > 0 && continueGame) {
        await delay(speedMs);
      }
    }

    this._isRunning = false;

    const { generateReport } = await import('./GameReporter');
    const report = generateReport(this.state, this.turnRecords);
    report.completed = this.state.game.phase !== 'playing';
    this.callbacks.onComplete?.(report);
    return report;
  }

  /** Run one or more full games, using a worker pool in the browser for parallel batch simulation. */
  async runBatch(players: Player[], count: number, speed: Speed = 'instant', baseSeed: number = this.baseSeed): Promise<BatchResult> {
    const { aggregateBatch } = await import('./GameReporter');
    const seedBase = baseSeed >>> 0;
    this.baseSeed = seedBase;
    this._aborted = false;
    // Initialize the first game state so the simulator has a board to render
    // while the batch runs in the background.
    this.initialize(players, seedBase);
    this.callbacks.onProgress?.(0, count);
    const reports: GameReport[] = [];
    const isBrowser = typeof window !== 'undefined';

    if (isBrowser && typeof Worker !== 'undefined' && count > 1 && speed === 'instant') {
      try {
        const pooled = await this.runBatchInWorkers(players, count, seedBase);
        reports.push(...pooled);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        this.callbacks.onError?.(`Parallel batch failed, falling back to single worker: ${msg}`);
        this.abort();
        this._aborted = false;
      }
    }

    if (reports.length < count && !this._aborted) {
      if (!isBrowser) {
        const { getNodeSimulationEngine, runSimulatedGame } = await import('./simulationCore');
        const engine = await getNodeSimulationEngine();
        for (let i = reports.length; i < count && !this._aborted; i++) {
          try {
            const result = await runSimulatedGame(players, seedFor(seedBase, i), engine);
            reports.push(result.report);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.callbacks.onError?.(`Batch game ${i + 1} failed: ${msg}`);
          }
          this.callbacks.onProgress?.(reports.length, count);
        }
      } else {
        for (let i = reports.length; i < count && !this._aborted; i++) {
          try {
            const report = await this.runGame(players, speed, seedFor(seedBase, i));
            reports.push(report);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            this.callbacks.onError?.(`Batch game ${i + 1} failed: ${msg}`);
          }
          this.callbacks.onProgress?.(reports.length, count);
        }
      }
    }

    return aggregateBatch(reports);
  }

  private async runBatchInWorkers(players: Player[], count: number, baseSeed: number): Promise<GameReport[]> {
    const hardware = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const poolSize = Math.max(1, Math.min(count, MAX_WORKERS, Math.max(1, hardware - 1)));
    const baseUrl = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const wordListUrl = `${baseUrl}twl06.txt`;
    const results: GameReport[] = [];
    let nextJob = 0;
    let finished = 0;
    let settled = false;

    const workers: Worker[] = [];
    this.activeWorkerPool = workers;

    return new Promise<GameReport[]>((resolve, reject) => {
      const cleanup = () => {
        for (const worker of workers) worker.terminate();
        this.activeWorkerPool = [];
        this.abortPool = null;
      };

      this.abortPool = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(results.slice());
      };

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      const maybeFinish = () => {
        if (settled) return;
        if (finished >= count) {
          settled = true;
          cleanup();
          resolve(results);
        }
      };

      const assignNext = (worker: Worker) => {
        if (this._aborted) {
          maybeFinish();
          return;
        }
        if (nextJob >= count) return;
        const jobId = nextJob++;
        const seed = seedFor(baseSeed, jobId);
        const message: SimulationWorkerRequest = { type: 'run', jobId, players, seed };
        worker.postMessage(message);
      };

      for (let i = 0; i < poolSize; i++) {
        let worker: Worker;
        try {
          worker = new Worker(new URL('../workers/simulation.worker.ts', import.meta.url), { type: 'module' });
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        workers.push(worker);
        let initialized = false;

        worker.onmessage = (event: MessageEvent<SimulationWorkerResponse>) => {
          const message = event.data;
          if (message.type === 'ready') {
            initialized = true;
            assignNext(worker);
            return;
          }
          if (message.type === 'ready-error') {
            fail(new Error(message.error));
            return;
          }
          if (message.type === 'job-error') {
            this.callbacks.onError?.(`Batch game failed: ${message.error}`);
            finished++;
            this.callbacks.onProgress?.(Math.min(finished, count), count);
            if (nextJob < count) assignNext(worker);
            else maybeFinish();
            return;
          }
          if (message.type === 'done') {
            results.push(message.result.report);
            finished++;
            this.callbacks.onProgress?.(Math.min(finished, count), count);
            if (this._aborted) {
              maybeFinish();
              return;
            }
            if (nextJob < count) assignNext(worker);
            else maybeFinish();
          }
        };

        worker.onerror = (event) => {
          // A crashed worker cannot be reused safely; fail the pool so the
          // caller falls back to the single-game runner and finishes the batch.
          fail(new Error(event.message || (initialized ? 'Simulation worker crashed' : 'Simulation worker failed to start')));
        };

        const initMessage: SimulationWorkerRequest = { type: 'init', wordListUrl };
        worker.postMessage(initMessage);
      }

      if (this._aborted) maybeFinish();
    });
  }
}
