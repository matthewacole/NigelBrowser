export interface CandidateCell {
  row: number;
  col: number;
  letter: string;
  /** True when this newly placed tile is played as a blank (scores 0). */
  isBlank?: boolean;
}

/** Wolges-native representation of a play, used for simulation. */
export interface EnginePlay {
  down: boolean;
  lane: number;
  idx: number;
  word: number[];
  score: number;
}

/**
 * A fully grounded legal move returned by the solver.
 * `placements` contains only the newly placed tiles (existing board tiles are excluded).
 */
export interface SolverCandidate {
  word: string;
  row: number;
  col: number;
  horizontal: boolean;
  score: number;
  placements: CandidateCell[];
  words: string[];
  /** Static equity reported by the Wolges engine (score plus leave/board adjustment). */
  equity?: number;
  /** Tiles left on the rack after playing this move. */
  leave?: string;
  /** Heuristic value of the tiles left on the rack. */
  leaveValue?: number;
  /** Native Wolges play for Monte Carlo simulation. */
  enginePlay?: EnginePlay;
}

/** A single empty square where a hook tile could form a word. */
export interface HookInfo {
  row: number;
  col: number;
  across: string[];
  down: string[];
}
