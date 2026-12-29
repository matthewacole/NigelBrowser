import type { BoardSquare } from '../types/BoardSquare';
import type { Tile } from '../types/Tile';
import type { Difficulty } from '../types/Player';
import type { SolverCandidate } from '../types/AI';
import type { RNG } from '../utils/random';
import { chooseAIPlan, resolveAIPlan, type AIPlan, type ResolvedAIPlan } from './AIPolicy';

export type AITurnResult = ResolvedAIPlan & {
  plan: AIPlan;
  candidateCount: number;
};

export interface DecideAITurnParams {
  board: BoardSquare[][];
  rack: Tile[];
  difficulty: Difficulty;
  bagCount: number;
  rng?: RNG;
  /** Performs the expensive search; supplied by a worker transport, worker pool, or inline engine. */
  solve: () => Promise<SolverCandidate[]>;
  /** Optional 2-player simulation/endgame selector for Expert play. */
  simulate?: (candidates: SolverCandidate[]) => Promise<SolverCandidate | undefined>;
}

/**
 * One shared AI turn pipeline used by live play, the interactive simulator, and
 * headless batch simulation. The search is async; policy and validation are shared.
 */
export async function decideAITurn(params: DecideAITurnParams): Promise<AITurnResult> {
  const candidates = await params.solve();
  let preferred: SolverCandidate | undefined;
  if (params.simulate && params.difficulty === 'expert' && candidates.length > 1) {
    try {
      preferred = await params.simulate(candidates);
    } catch (error) {
      console.warn('[AI] Simulation refinement failed; using static ranking:', error);
    }
  }
  const plan = chooseAIPlan(candidates, {
    difficulty: params.difficulty,
    rack: params.rack,
    bagCount: params.bagCount,
    rng: params.rng,
    preferred,
  });
  const resolved = resolveAIPlan(plan, params.board, params.rack);
  return { ...resolved, plan, candidateCount: candidates.length };
}
