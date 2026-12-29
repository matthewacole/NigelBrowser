export interface CandidateCell {
  row: number;
  col: number;
  letter: string;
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
}
