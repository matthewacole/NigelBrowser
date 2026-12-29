import type { Player } from '../types/Player';
import type { SimulatedGameResult } from './simulationCore';

export interface SimInitRequest {
  type: 'init';
  wordListUrl: string;
}

export interface SimRunRequest {
  type: 'run';
  jobId: number;
  players: Player[];
  seed: number;
}

export type SimulationWorkerRequest = SimInitRequest | SimRunRequest;

export type SimulationWorkerResponse =
  | { type: 'ready' }
  | { type: 'ready-error'; error: string }
  | { type: 'done'; jobId: number; result: SimulatedGameResult }
  | { type: 'job-error'; jobId: number; error: string };
