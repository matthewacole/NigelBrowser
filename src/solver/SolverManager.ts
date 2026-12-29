import type { BoardSquare } from '../types/BoardSquare';
import type { Tile } from '../types/Tile';
import type { AnalyzedMove } from '../types/GameState';
import type { SolverCandidate } from '../types/AI';
import { SolverEngine } from './solverCore';
import type { SolverWorkerRequest, SolverWorkerRequestInput, SolverWorkerResponse } from './protocol';
import { fetchWordListText, readNodeWordListText } from './wordList';

export interface SolveOptions {
  /** Optional caller tag used by cancel(). */
  requestId?: string;
  bypassCache?: boolean;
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
        await this.request<number>({ type: 'init', text: source }, undefined, false);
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
      pending.resolve(message.type === 'init' ? message.wordCount : message.candidates);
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
      { type: 'solve', rows: normalizedRows, rack: normalizedRack },
      options.requestId
    );
    if (result === CANCELLED) return [];
    return this.remember(key, result as SolverCandidate[]);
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
      return candidates
        .map(candidate => ({ word: candidate.word, score: candidate.score }))
        .sort((a, b) => a.score - b.score);
    } catch (error) {
      console.error('[Solver] Analysis failed:', error);
      return [];
    }
  }
}

export const solverManager = new SolverManager();
