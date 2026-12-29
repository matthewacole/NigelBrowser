import type { SolverCandidate } from '../types/AI';
import type { BotId, Difficulty } from '../types/Player';
import type { Tile } from '../types/Tile';
import type { BoardSquare } from '../types/BoardSquare';
import type { Move, PlacedTile } from '../types/Move';
import { wordValidator } from '../engine/WordValidator';
import { evaluatePlacement } from '../engine/GameEngine';
import type { RNG } from '../utils/random';
import {
  letterKeepValue,
  getLeftoverLetters,
  computeLeaveValue,
  leaveValueForCandidate,
} from './leave';

export { letterKeepValue, getLeftoverLetters, computeLeaveValue };

export interface RankedCandidate {
  candidate: SolverCandidate;
  utility: number;
  leaveValue: number;
  quality: number;
}

export interface AIPlanContext {
  difficulty: Difficulty;
  /** Bot persona when the opponent was chosen from the New Game roster. */
  botId?: BotId | null;
  rack: Tile[];
  bagCount: number;
  rng?: RNG;
  /** Best candidate chosen by 2-player simulation/endgame evaluation, if available. */
  preferred?: SolverCandidate;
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

export function rankCandidates(
  candidates: SolverCandidate[],
  rackLetters: string[],
  bagCount: number
): RankedCandidate[] {
  if (candidates.length === 0) return [];

  const rows = candidates.map(candidate => {
    const { leave, leaveValue } = leaveValueForCandidate(rackLetters, candidate, bagCount);
    const enriched: SolverCandidate = { ...candidate, leave, leaveValue };
    // Wolges equity adds a small positional tie-breaker without overriding
    // our leave model on a no-leave-table setup.
    const equityBonus = typeof candidate.equity === 'number'
      ? Math.max(-2, Math.min(2, (candidate.equity - candidate.score) * 0.05))
      : 0;
    return {
      candidate: enriched,
      utility: candidate.score + leaveValue + equityBonus,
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

/**
 * Six bot personas sit on top of the three legacy difficulty tiers.
 * Legacy (`botId` absent) paths are intentionally unchanged so saved games and
 * seeded benchmark ordering behave exactly as before.
 */
function chooseByBot(
  ranked: RankedCandidate[],
  botId: BotId,
  bagCount: number,
  rng: RNG
): RankedCandidate {
  const endgame = bagCount === 0;
  const roll = rng();

  switch (botId) {
    case 'beginner-bella': {
      // Novice Nina: weakest bands, but still stumbles into a decent play now and then.
      const top = endgame ? 0.06 : 0.02;
      const solid = endgame ? 0.16 : 0.08;
      const weak = endgame ? 0.34 : 0.28;
      if (roll < top) return pickFromBand(ranked, 0.86, null, rng);
      if (roll < top + solid) return pickFromBand(ranked, 0.55, 0.86, rng);
      if (roll < top + solid + weak) return pickFromBand(ranked, 0.25, 0.55, rng);
      return pickFromBand(ranked, 0, 0.25, rng);
    }
    case 'basic-barry': {
      // Casual Carl: stronger beginner — reaches good moves more often than Nina.
      const top = endgame ? 0.14 : 0.07;
      const solid = endgame ? 0.30 : 0.24;
      const weak = endgame ? 0.36 : 0.40;
      if (roll < top) return pickFromBand(ranked, 0.88, null, rng);
      if (roll < top + solid) return pickFromBand(ranked, 0.60, 0.88, rng);
      if (roll < top + solid + weak) return pickFromBand(ranked, 0.30, 0.60, rng);
      return pickFromBand(ranked, 0, 0.30, rng);
    }
    case 'better-beatrice':
      // Intermediate Ivy plays exactly like the legacy intermediate tier.
      return chooseByDifficulty(ranked, 'intermediate', bagCount, rng);
    case 'steady-steve': {
      // Advanced Arthur: strong static play with occasional slips.
      const slip = endgame ? 0.04 : 0.08;
      if (roll < 1 - slip) return pickFromBand(ranked, 0.90, null, rng);
      if (roll < 1 - slip / 3) return pickFromBand(ranked, 0.65, 0.90, rng);
      return pickFromBand(ranked, 0.35, 0.65, rng);
    }
    case 'hasty-hazel':
      // Expert Evelyn: always the best static + leave move, no simulation.
      return ranked[0];
    case 'nigel':
    default:
      // Nigel: best static + leave; the caller supplies the simulation winner when available.
      return ranked[0];
  }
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

  let selected: RankedCandidate | undefined;
  const allowsPreferred = context.botId ? context.botId === 'nigel' : difficulty === 'expert';
  if (allowsPreferred && context.preferred) {
    selected = ranked.find(row =>
      row.candidate.word === context.preferred!.word &&
      row.candidate.row === context.preferred!.row &&
      row.candidate.col === context.preferred!.col &&
      row.candidate.score === context.preferred!.score
    );
  }
  selected ??= context.botId
    ? chooseByBot(ranked, context.botId, bagCount, rng)
    : chooseByDifficulty(ranked, difficulty, bagCount, rng);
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
    // A blank placement consumes an unassigned blank from the rack and gives
    // that tile the chosen letter (score stays 0).
    const tileIdx = cell.isBlank
      ? rackCopy.findIndex(t => !!t.isBlank)
      : rackCopy.findIndex(t => !t.isBlank && t.letter === letter);
    if (tileIdx === -1) {
      return { words: [], error: `rack missing ${cell.isBlank ? 'blank' : `letter '${letter}'`} for ${candidate.word}` };
    }
    const tile = cell.isBlank
      ? { ...rackCopy[tileIdx], letter, score: 0, isBlank: true }
      : rackCopy[tileIdx];
    placements.push({ tile, row: cell.row, col: cell.col });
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
