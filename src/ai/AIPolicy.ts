import type { SolverCandidate } from '../types/AI';
import type { Difficulty } from '../types/Player';
import type { Tile } from '../types/Tile';
import type { BoardSquare } from '../types/BoardSquare';
import type { Move, PlacedTile } from '../types/Move';
import { wordValidator } from '../engine/WordValidator';
import { evaluatePlacement } from '../engine/GameEngine';
import type { RNG } from '../utils/random';

/** Relative keep value of letters when deciding which tiles to leave on the rack. */
const LETTER_KEEP_BONUS: Record<string, number> = {
  E: 1.2, R: 1.0, T: 0.9, N: 0.8, L: 0.7, S: 1.6,
  A: 0.5, I: 0.5, O: 0.5, U: 0.3, D: 0.5, G: 0.4,
  B: -0.2, C: -0.2, M: -0.2, P: -0.2, F: -0.3, H: -0.2,
  W: -0.3, Y: -0.3, V: -0.4, K: -0.4, X: -0.8, J: -1.2,
  Q: -1.5, Z: -1.2,
};

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export interface RankedCandidate {
  candidate: SolverCandidate;
  utility: number;
  leaveValue: number;
  quality: number;
}

export interface AIPlanContext {
  difficulty: Difficulty;
  rack: Tile[];
  bagCount: number;
  rng?: RNG;
}

export type AIPlan =
  | {
      kind: 'play';
      /** Selected move first, followed by every other candidate in fallback order. */
      candidates: SolverCandidate[];
      /** Tiles to exchange if none of the candidates pass engine/dictionary validation. */
      exchangeTileIds: string[];
      selected: SolverCandidate;
      bestUtility: number;
      selectedUtility: number;
    }
  | { kind: 'exchange'; tileIds: string[]; reason: 'no-moves' | 'invalid-candidates' }
  | { kind: 'pass'; reason: 'no-moves' | 'invalid-candidates' };

export type ResolvedAIPlan =
  | { action: 'play'; move: Move; words: string[]; errors: string[] }
  | { action: 'exchange'; tileIds: string[]; errors: string[] }
  | { action: 'pass'; errors: string[] };

export function letterKeepValue(letter: string): number {
  const upper = letter.toUpperCase();
  const baseScore = ({ A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10 } as Record<string, number>)[upper] ?? 0;
  return (LETTER_KEEP_BONUS[upper] ?? 0) + baseScore * 0.15;
}

export function getLeftoverLetters(rackLetters: string[], candidate: SolverCandidate): string[] {
  const remaining = rackLetters.map(letter => letter.toUpperCase());
  for (const placement of candidate.placements) {
    const letter = placement.letter.toUpperCase();
    const idx = remaining.indexOf(letter);
    if (idx >= 0) remaining.splice(idx, 1);
  }
  return remaining;
}

/**
 * Value of the tiles left behind. Mid-game this rewards flexible, low-point
 * leaves (with a bonus for S and a balanced vowel/consonant split). Once the
 * bag is empty, leftover tiles are a liability because they are deducted at
 * the end of the game.
 */
export function computeLeaveValue(
  leftoverLetters: string[],
  bagCount: number
): number {
  const leftoverScore = leftoverLetters.reduce((sum, letter) => sum + letterKeepValue(letter), 0);

  if (bagCount === 0) {
    // Endgame: every point left in the rack comes off the final score.
    return -leftoverLetters.reduce((sum, letter) => sum + tileScore(letter), 0);
  }

  if (leftoverLetters.length === 0) return 0;

  const vowels = leftoverLetters.filter(letter => VOWELS.has(letter)).length;
  const consonants = leftoverLetters.length - vowels;
  let balance = 0;

  if (vowels === 0) balance -= 2.2;
  else if (vowels >= 4) balance -= 2.0;
  else if (vowels <= 1 && leftoverLetters.length >= 4) balance -= 1.0;

  if (consonants === 0) balance -= 2.2;
  else if (consonants >= 5) balance -= 1.5;
  else if (consonants <= 1 && leftoverLetters.length >= 4) balance -= 1.0;

  const counts = new Map<string, number>();
  for (const letter of leftoverLetters) counts.set(letter, (counts.get(letter) ?? 0) + 1);
  for (const count of counts.values()) {
    if (count > 1) balance -= 0.45 * (count - 1);
  }

  // With few tiles in the bag, leftovers are increasingly likely to be a liability.
  const bagWeight = bagCount >= 14 ? 1 : 0.45 + 0.55 * (bagCount / 14);
  return (leftoverScore + balance) * bagWeight;
}

function tileScore(letter: string): number {
  return ({ A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10 } as Record<string, number>)[letter.toUpperCase()] ?? 0;
}

export function rankCandidates(
  candidates: SolverCandidate[],
  rackLetters: string[],
  bagCount: number
): RankedCandidate[] {
  if (candidates.length === 0) return [];

  const rows = candidates.map(candidate => {
    const leftover = getLeftoverLetters(rackLetters, candidate);
    const leaveValue = computeLeaveValue(leftover, bagCount);
    return {
      candidate,
      utility: candidate.score + leaveValue,
      leaveValue,
      quality: 0,
    };
  });

  rows.sort((a, b) => {
    if (b.utility !== a.utility) return b.utility - a.utility;
    if (b.candidate.score !== a.candidate.score) return b.candidate.score - a.candidate.score;
    if (a.candidate.row !== b.candidate.row) return a.candidate.row - b.candidate.row;
    if (a.candidate.col !== b.candidate.col) return a.candidate.col - b.candidate.col;
    return a.candidate.word.localeCompare(b.candidate.word);
  });

  const bestUtility = rows[0].utility;
  const denominator = Math.max(bestUtility, 1);
  for (const row of rows) {
    row.quality = Math.max(0, row.utility) / denominator;
  }
  return rows;
}

function pickFromBand(
  ranked: RankedCandidate[],
  low: number,
  high: number | null,
  rng: RNG
): RankedCandidate {
  const inBand = ranked.filter(row =>
    row.quality >= low - 1e-9 && (high === null || row.quality < high - 1e-9)
  );
  if (inBand.length > 0) {
    return inBand[Math.min(inBand.length - 1, Math.floor(rng() * inBand.length))];
  }

  // No move sits in this band (common when only a handful of moves exist).
  // Fall back to the closest available quality instead of ignoring difficulty.
  const target = high === null ? 1 : (low + high) / 2;
  let best = ranked[0];
  let bestDistance = Math.abs(best.quality - target);
  for (let i = 1; i < ranked.length; i++) {
    const distance = Math.abs(ranked[i].quality - target);
    if (distance < bestDistance - 1e-9 || (Math.abs(distance - bestDistance) <= 1e-9 && ranked[i].utility > best.utility)) {
      best = ranked[i];
      bestDistance = distance;
    }
  }
  return best;
}

function chooseByDifficulty(
  ranked: RankedCandidate[],
  difficulty: Difficulty,
  bagCount: number,
  rng: RNG
): RankedCandidate {
  const endgame = bagCount === 0;
  const roll = rng();

  if (difficulty === 'expert') {
    // Strongest move almost always; occasionally a near-best (within ~15%) alternative.
    if (roll < 0.06 && ranked.length > 1) {
      const alternatives = ranked.slice(1).filter(row => row.quality >= 0.85);
      if (alternatives.length > 0) {
        return alternatives[Math.min(alternatives.length - 1, Math.floor(rng() * alternatives.length))];
      }
    }
    return ranked[0];
  }

  if (difficulty === 'intermediate') {
    const topChance = endgame ? 0.4 : 0.18;
    const weakChance = endgame ? 0.1 : 0.2;
    if (roll < topChance) return pickFromBand(ranked, 0.88, null, rng);
    if (roll < 1 - weakChance) return pickFromBand(ranked, 0.6, 0.88, rng);
    return pickFromBand(ranked, 0.25, 0.6, rng);
  }

  // Beginner: mostly weak-to-solid moves, with an occasional good find.
  const topChance = endgame ? 0.12 : 0.05;
  const solidChance = endgame ? 0.3 : 0.2;
  const weakChance = endgame ? 0.38 : 0.45;
  if (roll < topChance) return pickFromBand(ranked, 0.88, null, rng);
  if (roll < topChance + solidChance) return pickFromBand(ranked, 0.55, 0.88, rng);
  if (roll < topChance + solidChance + weakChance) return pickFromBand(ranked, 0.25, 0.55, rng);
  return pickFromBand(ranked, 0, 0.25, rng);
}

/** Pick low-utility tiles to exchange, keeping flexible/high-value tiles when possible. */
export function chooseExchangeTileIds(
  rack: Tile[],
  bagCount: number,
  rng: RNG = Math.random
): string[] {
  if (rack.length === 0 || bagCount <= 0) return [];

  const maxToExchange = rack.length <= 4 ? rack.length : Math.min(5, rack.length);
  const count = Math.min(maxToExchange, bagCount);
  if (count <= 0) return [];

  const letterCounts = new Map<string, number>();
  for (const tile of rack) letterCounts.set(tile.letter, (letterCounts.get(tile.letter) ?? 0) + 1);

  const scored = rack.map(tile => {
    const duplicates = (letterCounts.get(tile.letter) ?? 1) - 1;
    const jitter = rng() * 0.05;
    return {
      tile,
      keepValue: letterKeepValue(tile.letter) - duplicates * 0.6 + jitter,
    };
  });

  scored.sort((a, b) => a.keepValue - b.keepValue);
  return scored.slice(0, count).map(item => item.tile.id);
}

export function chooseAIPlan(
  candidates: SolverCandidate[],
  context: AIPlanContext
): AIPlan {
  const { difficulty, rack, bagCount } = context;
  const rng = context.rng ?? Math.random;
  const exchangeTileIds = chooseExchangeTileIds(rack, bagCount, rng);

  if (candidates.length === 0) {
    return exchangeTileIds.length > 0
      ? { kind: 'exchange', tileIds: exchangeTileIds, reason: 'no-moves' }
      : { kind: 'pass', reason: 'no-moves' };
  }

  const ranked = rankCandidates(candidates, rack.map(t => t.letter), bagCount);
  if (ranked.length === 0) {
    return exchangeTileIds.length > 0
      ? { kind: 'exchange', tileIds: exchangeTileIds, reason: 'no-moves' }
      : { kind: 'pass', reason: 'no-moves' };
  }

  const selected = chooseByDifficulty(ranked, difficulty, bagCount, rng);
  const ordered = [
    selected,
    ...ranked.filter(row => row !== selected),
  ].map(row => row.candidate);

  return {
    kind: 'play',
    candidates: ordered,
    exchangeTileIds,
    selected: selected.candidate,
    bestUtility: ranked[0].utility,
    selectedUtility: selected.utility,
  };
}

export function buildMoveFromCandidate(
  candidate: SolverCandidate,
  board: BoardSquare[][],
  rack: Tile[]
): { move?: Move; words: string[]; error?: string } {
  const rackCopy = rack.slice();
  const placements: PlacedTile[] = [];

  for (const cell of candidate.placements) {
    const letter = cell.letter.toUpperCase();
    const tileIdx = rackCopy.findIndex(t => t.letter === letter);
    if (tileIdx === -1) {
      return { words: [], error: `rack missing letter '${letter}' for ${candidate.word}` };
    }
    placements.push({ tile: rackCopy[tileIdx], row: cell.row, col: cell.col });
    rackCopy.splice(tileIdx, 1);
  }

  if (placements.length === 0) {
    return { words: [], error: `candidate '${candidate.word}' has no placements` };
  }

  const evaluation = evaluatePlacement(placements, board);
  if (!evaluation.valid || evaluation.direction === undefined || evaluation.score === undefined) {
    return { words: [], error: evaluation.error ?? 'placement validation failed' };
  }

  const words = evaluation.wordsFormed ?? evaluation.words?.map(w => w.word) ?? [];
  const { valid, invalidWords } = wordValidator.validateWords(words);
  if (!valid) {
    return { words, error: `creates invalid word(s): ${invalidWords.join(', ')}` };
  }

  const move: Move = {
    tiles: placements,
    direction: evaluation.direction,
    score: evaluation.score,
    wordsFormed: words,
    isBingo: evaluation.isBingo ?? placements.length === 7,
    startRow: Math.min(...placements.map(p => p.row)),
    startCol: Math.min(...placements.map(p => p.col)),
    tileCount: placements.length,
  };

  return { move, words };
}

/** Resolve an AI plan against the real engine. Invalid candidates fall through to the next. */
export function resolveAIPlan(
  plan: AIPlan,
  board: BoardSquare[][],
  rack: Tile[]
): ResolvedAIPlan {
  const errors: string[] = [];

  if (plan.kind === 'play') {
    for (let i = 0; i < plan.candidates.length; i++) {
      const candidate = plan.candidates[i];
      const built = buildMoveFromCandidate(candidate, board, rack);
      if (built.move) {
        return { action: 'play', move: built.move, words: built.words, errors };
      }
      const msg = `candidate '${candidate.word}' failed: ${built.error ?? 'unknown error'}`;
      errors.push(msg);
      if (i + 1 >= 8) break; // Avoid scanning hundreds of broken candidates if something systemic is wrong.
    }

    if (plan.exchangeTileIds.length > 0) {
      return { action: 'exchange', tileIds: plan.exchangeTileIds, errors };
    }
    return { action: 'pass', errors };
  }

  if (plan.kind === 'exchange') {
    return { action: 'exchange', tileIds: plan.tileIds, errors };
  }

  return { action: 'pass', errors };
}
