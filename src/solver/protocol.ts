import type { EnginePlay, HookInfo, SolverCandidate } from '../types/AI';

export interface InitRequest {
  type: 'init';
  requestId: number;
  text: string;
  baseUrl?: string;
}

export interface SolveRequest {
  type: 'solve';
  requestId: number;
  rows: string[];
  rack: string[];
  exchanges?: number;
}

export interface HooksRequest {
  type: 'hooks';
  requestId: number;
  rows: string[];
}

export interface SimulateRequest {
  type: 'simulate';
  requestId: number;
  rows: string[];
  rack: string[];
  plays: EnginePlay[];
  scores: number[];
  /** Player to move (index into `scores`); defaults to 0 for older callers. */
  turn?: number;
  zeroTurns?: number;
  passTurns?: number;
  seed?: number;
  plies?: number | null;
  maxMs?: number;
  iterations?: number;
}

export interface SimulateCandidateResult {
  play: EnginePlay;
  /** Mean simulated chance that the player to move wins. */
  win: number;
  /** Variance of the per-iteration win outcomes (0..1), when reported. */
  winVariance?: number;
  /** Mean simulated equity (score plus leave/board value). */
  equity: number;
  /** Mean simulated spread. */
  spread?: number;
  staticEquity?: number;
  iterations: number;
}

export type SolverWorkerRequest = InitRequest | SolveRequest | HooksRequest | SimulateRequest;
export type SolverWorkerRequestInput =
  | Omit<InitRequest, 'requestId'>
  | Omit<SolveRequest, 'requestId'>
  | Omit<HooksRequest, 'requestId'>
  | Omit<SimulateRequest, 'requestId'>;

export interface InitResponse {
  type: 'init';
  requestId: number;
  ok: boolean;
  wordCount?: number;
  error?: string;
}

export interface SolveResponse {
  type: 'solve';
  requestId: number;
  ok: boolean;
  candidates?: SolverCandidate[];
  error?: string;
}

export interface HooksResponse {
  type: 'hooks';
  requestId: number;
  ok: boolean;
  hooks?: HookInfo[];
  error?: string;
}

export interface SimulateResponse {
  type: 'simulate';
  requestId: number;
  ok: boolean;
  results?: SimulateCandidateResult[];
  error?: string;
}

export type SolverWorkerResponse = InitResponse | SolveResponse | HooksResponse | SimulateResponse;
