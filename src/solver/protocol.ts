import type { SolverCandidate } from '../types/AI';

export interface InitRequest {
  type: 'init';
  requestId: number;
  text: string;
}

export interface SolveRequest {
  type: 'solve';
  requestId: number;
  rows: string[];
  rack: string[];
}

export type SolverWorkerRequest = InitRequest | SolveRequest;
export type SolverWorkerRequestInput = Omit<InitRequest, 'requestId'> | Omit<SolveRequest, 'requestId'>;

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

export type SolverWorkerResponse = InitResponse | SolveResponse;
