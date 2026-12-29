import type { BoardSquare } from '../types/BoardSquare';
import type { Tile } from '../types/Tile';
import type { AnalyzedMove } from '../types/GameState';
import type { EnginePlay, HookInfo, SolverCandidate } from '../types/AI';
import { SolverEngine } from './solverCore';
import type {
  SimulateCandidateResult,
  SolverWorkerRequest,
  SolverWorkerRequestInput,
  SolverWorkerResponse,
} from './protocol';
import { fetchWordListText, readNodeWordListText } from './wordList';
import { computeLeaveValue, getLeftoverLetters } from '../ai/leave';

export interface SolveOptions {
  /** Optional caller tag used by cancel(). */
  requestId?: string;
  bypassCache?: boolean;
  /** Number of exchanges already made by the player (for exchange-limited variants). */
  exchanges?: number;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  externalId?: string;
  cancellable: boolean;
}

const CACHE_LIMIT = 24;
const CANCELLED = Symbol('solver-cancelled');

/**
 * Transport for the Scrabble solver.
 *
 * Browser: owns one dedicated Web Worker so solving never blocks the UI thread.
 * Node (benchmarks / scripts): runs the same SolverEngine inline synchronously.
 *
 * Results are cached by position (board + rack multiset), which lets post-move
 * analysis reuse the exact search that produced an AI move.
 */
export class SolverManager {
  private worker: Worker | null = null;
  private engine: SolverEngine | null = null;
  private ready = false;
  private loadPromise: Promise<void> | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextRequestId = 0;
  private cache = new Map<string, SolverCandidate[]>();
  private hooksCache = new Map<string, HookInfo[]>();
  private useWorker = false;

  get isReady(): boolean {
    return this.ready;
  }

  get isUsingWorker(): boolean {
    return this.useWorker;
  }

  async load(text?: string): Promise<void> {
    if (this.ready) return;
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = this._load(text).catch(error => {
      this.loadPromise = null;
      throw error;
    });
    return this.loadPromise;
  }

  private async _load(text?: string): Promise<void> {
    const browser = typeof window !== 'undefined' && typeof Worker !== 'undefined';

    if (browser) {
      let source = text;
      if (!source) {
        const baseUrl = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
        source = await fetchWordListText(`${baseUrl}twl06.txt`);
      }

      try {
        const worker = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), { type: 'module' });
        this.worker = worker;
        this.useWorker = true;
        worker.onmessage = (event: MessageEvent<SolverWorkerResponse>) => this.handleWorkerMessage(event.data);
        worker.onerror = (event) => {
          const error = new Error(event.message || 'Solver worker crashed');
          this.rejectAllPending(error);
          this.worker = null;
          this.ready = false;
          this.useWorker = false;
          this.loadPromise = null;
        };
        const baseUrl = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
        await this.request<number>({ type: 'init', text: source, baseUrl }, undefined, false);
        this.ready = true;
        return;
      } catch (error) {
        console.error('[Solver] Worker startup failed, falling back to main-thread solver:', error);
        this.worker?.terminate();
        this.worker = null;
        this.useWorker = false;
      }
    }

    const source = text ?? await readNodeWordListText();
    const engine = new SolverEngine();
    engine.initFromText(source);
    this.engine = engine;
    this.ready = true;
  }

  private handleWorkerMessage(message: SolverWorkerResponse): void {
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);

    if (message.ok) {
      if (message.type === 'init') pending.resolve(message.wordCount);
      else if (message.type === 'hooks') pending.resolve(message.hooks);
      else if (message.type === 'simulate') pending.resolve(message.results);
      else pending.resolve(message.candidates);
    } else {
      pending.reject(new Error(message.error ?? 'Solver worker error'));
    }
  }

  private request<T>(
    message: SolverWorkerRequestInput,
    externalId?: string,
    cancellable = true
  ): Promise<T> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('Solver worker is not available'));

    const requestId = ++this.nextRequestId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: value => resolve(value as T),
        reject,
        externalId,
        cancellable,
      });
      worker.postMessage({ ...message, requestId } as SolverWorkerRequest);
    });
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  /** Ignore a pending request (resolves it with an empty result). The worker finishes the current search but its result is discarded. */
  cancel(requestId: string): void {
    for (const [id, pending] of this.pending) {
      if (pending.externalId === requestId) {
        this.pending.delete(id);
        pending.resolve(CANCELLED);
      }
    }
  }

  cancelAll(): void {
    for (const [id, pending] of this.pending) {
      if (!pending.cancellable) continue;
      this.pending.delete(id);
      pending.resolve(CANCELLED);
    }
  }

  clearCache(): void {
    this.cache.clear();
    this.hooksCache.clear();
  }

  private cacheKey(rows: string[], rackLetters: string[]): string {
    return `${rows.join('/')}|${rackLetters.map(l => l.toUpperCase()).sort().join('')}`;
  }

  private remember(key: string, candidates: SolverCandidate[]): SolverCandidate[] {
    if (this.cache.size >= CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, candidates);
    return candidates;
  }

  async solveRows(
    rows: string[],
    rackLetters: string[],
    options: SolveOptions = {}
  ): Promise<SolverCandidate[]> {
    const key = this.cacheKey(rows, rackLetters);
    if (!options.bypassCache) {
      const cached = this.cache.get(key);
      if (cached) return cached;
    }

    const normalizedRows = rows.map(row => row.padEnd(15, ' ').slice(0, 15).toLowerCase());
    const normalizedRack = rackLetters.map(letter => letter.toLowerCase());

    if (this.engine) {
      const candidates = this.engine.solveRows(normalizedRows, normalizedRack);
      return this.remember(key, candidates);
    }

    if (!this.ready) await this.load();

    const result = await this.request<SolverCandidate[] | typeof CANCELLED>(
      {
        type: 'solve',
        rows: normalizedRows,
        rack: normalizedRack,
        exchanges: options.exchanges ?? 0,
      },
      options.requestId
    );
    if (result === CANCELLED) return [];
    return this.remember(key, result as SolverCandidate[]);
  }

  async simulateTurn(
    rows: string[],
    rackLetters: string[],
    plays: EnginePlay[],
    options: {
      scores: number[];
      turn?: number;
      zeroTurns?: number;
      passTurns?: number;
      seed?: number;
      plies?: number | null;
      maxMs?: number;
      iterations?: number;
      requestId?: string;
    },
  ): Promise<SimulateCandidateResult[]> {
    if (this.engine || !this.worker || plays.length === 0) return [];
    const normalizedRows = rows.map(row => row.padEnd(15, ' ').slice(0, 15).toLowerCase());
    const normalizedRack = rackLetters.map(letter => letter.toLowerCase());
    const result = await this.request<SimulateCandidateResult[] | typeof CANCELLED>(
      {
        type: 'simulate',
        rows: normalizedRows,
        rack: normalizedRack,
        plays,
        scores: options.scores,
        turn: options.turn,
        zeroTurns: options.zeroTurns,
        passTurns: options.passTurns,
        seed: options.seed,
        plies: options.plies ?? 2,
        maxMs: options.maxMs ?? 800,
        iterations: options.iterations ?? 80,
      },
      options.requestId
    );
    if (result === CANCELLED) return [];
    return result as SimulateCandidateResult[];
  }

  async hooksRows(rows: string[]): Promise<HookInfo[]> {
    const key = rows.join('/');
    const cached = this.hooksCache.get(key);
    if (cached) return cached;
    if (this.engine) return [];
    if (!this.ready) await this.load();
    if (!this.worker) return [];
    try {
      const result = await this.request<HookInfo[] | typeof CANCELLED>(
        { type: 'hooks', rows },
        undefined,
        false
      );
      if (result === CANCELLED) return [];
      if (this.hooksCache.size >= 16) {
        const oldest = this.hooksCache.keys().next().value;
        if (oldest !== undefined) this.hooksCache.delete(oldest);
      }
      this.hooksCache.set(key, result as HookInfo[]);
      return result as HookInfo[];
    } catch (error) {
      console.warn('[Solver] Hooks analysis failed:', error);
      return [];
    }
  }

  async hooks(board: BoardSquare[][]): Promise<HookInfo[]> {
    const rows: string[] = [];
    for (let y = 0; y < 15; y++) {
      let row = '';
      for (let x = 0; x < 15; x++) {
        row += board[y]?.[x]?.tile?.letter.toLowerCase() ?? ' ';
      }
      rows.push(row);
    }
    return this.hooksRows(rows);
  }

  async solve(
    board: BoardSquare[][],
    rack: Pick<Tile, 'letter'>[],
    options: SolveOptions = {}
  ): Promise<SolverCandidate[]> {
    const rows: string[] = [];
    for (let y = 0; y < 15; y++) {
      let row = '';
      for (let x = 0; x < 15; x++) {
        row += board[y]?.[x]?.tile?.letter.toLowerCase() ?? ' ';
      }
      rows.push(row);
    }
    return this.solveRows(rows, rack.map(tile => tile.letter), options);
  }

  async analyzeMoves(board: BoardSquare[][], rack: Pick<Tile, 'letter'>[]): Promise<AnalyzedMove[]> {
    try {
      const candidates = await this.solve(board, rack);
      const rackLetters = rack.map(tile => tile.letter);
      return candidates
        .map(candidate => ({
          word: candidate.word,
          score: candidate.score,
          equity: candidate.equity,
          leave: getLeftoverLetters(rackLetters, candidate).join(''),
          leaveValue: computeLeaveValue(getLeftoverLetters(rackLetters, candidate), 14),
          tiles: candidate.placements.length,
        }))
        .sort((a, b) => a.score - b.score);
    } catch (error) {
      console.error('[Solver] Analysis failed:', error);
      return [];
    }
  }
}

export const solverManager = new SolverManager();
