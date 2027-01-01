import type { AnalyzedMove, GameState, MoveSnapshot, RecordedMove } from '../types/GameState';
import type { EnginePlay, SolverCandidate } from '../types/AI';
import { solverManager } from '../solver/SolverManager';
import { rankCandidates } from '../ai/AIPolicy';
import { leaveValueForCandidate, computeLeaveValue } from '../ai/leave';
import { createBlankTile, createTile } from '../types/Tile';
import { createStandardBoard, type BoardSquare } from '../types/BoardSquare';
import { hashString, createRng } from '../utils/random';
import { BOT_PERSONAS } from '../types/Player';
import { TILE_DISTRIBUTION } from '../types/Constants';

export type ReviewClass =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export const REVIEW_CLASS_LABELS: Record<ReviewClass, string> = {
  brilliant: 'Brilliant',
  great: 'Great',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

export const REVIEW_CLASS_SYMBOLS: Record<ReviewClass, string> = {
  brilliant: '!!',
  great: '!',
  best: '★',
  excellent: '✓',
  good: '✓',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

export const REVIEW_CLASS_ORDER: ReviewClass[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

/** Moves worth jumping between with the up/down keys. */
export const KEY_MOVE_CLASSES: ReviewClass[] = ['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'];

/**
 * Two-player reviews use Wolges Monte Carlo simulation (win probability).
 * Three- and four-player reviews use static score + leave equity, because the
 * vendored Wolges simulation entry point only accepts two seats.
 */
export type ReviewBasis = 'simulation' | 'static';

export type ReviewFactorKind = 'score' | 'leave' | 'bingo' | 'win' | 'board' | 'endgame' | 'rack';

export interface ReviewFactor {
  kind: ReviewFactorKind;
  label: string;
  detail: string;
  tone: 'good' | 'bad' | 'neutral';
}

/** Plain-language explanation of a reviewed turn, derived from candidate deltas. */
export interface ReviewInsight {
  headline: string;
  factors: ReviewFactor[];
  /** Actionable "next time" guidance for human turns. */
  advice?: string;
  /** Why the engine liked its choice (computer turns) or preferred another move. */
  engineNote?: string;
}

export const REVIEW_FACTOR_LABELS: Record<ReviewFactorKind, string> = {
  score: 'Points',
  leave: 'Leave',
  bingo: 'Bingo',
  win: 'Win chance',
  board: 'Board',
  endgame: 'Endgame',
  rack: 'Rack',
};

export interface ReviewCell {
  row: number;
  col: number;
  letter: string;
  isBlank?: boolean;
}

export interface ReviewCandidate {
  key: string;
  word: string;
  /** Standard notation, e.g. 8D WORD (across) or D8 WORD (down). */
  notation: string;
  row: number;
  col: number;
  horizontal: boolean;
  score: number;
  leave: string;
  leaveValue: number;
  staticEquity: number;
  /** Simulation results (only present for two-player simulation reviews). */
  win?: number;
  winVariance?: number;
  spread?: number;
  equity?: number;
  iterations?: number;
  /** 95% margin of error of the simulated win probability. */
  margin?: number;
  isPlayed: boolean;
  placements: ReviewCell[];
}

export interface ReviewTurn {
  moveIndex: number;
  turnNumber: number;
  playerIndex: number;
  action: 'play' | 'exchange' | 'pass';
  basis: ReviewBasis;
  playedWord: string;
  playedNotation: string;
  playedScore: number;
  playedCells: ReviewCell[];
  playedDirection?: 'horizontal' | 'vertical';
  snapshot?: MoveSnapshot;
  candidates: ReviewCandidate[];
  bestKey?: string;
  playedKey?: string;
  /** Win probability given up versus the engine's best simulated move (0..1). */
  winLoss: number;
  /** 95% margin on `winLoss` (0 when unknown). */
  winLossMargin: number;
  /** Spread points given up versus the best simulated move. */
  spreadLoss: number;
  /** Static equity (score + leave) given up versus the best static move. */
  equityLoss: number;
  moveClass?: ReviewClass;
  /** True when the win loss is within the simulation's margin of error. */
  uncertain: boolean;
  reason?: string;
  ungraded?: boolean;
  error?: string;
  insight?: ReviewInsight;
  /** Basis actually used to grade this turn (passes/exchanges are graded statically). */
  gradingBasis?: ReviewBasis;
}

export interface ReviewClassCounts {
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  inaccuracy: number;
  mistake: number;
  blunder: number;
}

export interface ReviewPlayerStats {
  playerIndex: number;
  /** Moves (plays, passes and exchanges) that were actually graded. */
  gradedMoves: number;
  totalPlayMoves: number;
  passCount: number;
  exchangeCount: number;
  ungradedCount: number;
  classCounts: ReviewClassCounts;
  /** Moves that matched the engine's top play (best/great/brilliant). */
  engineChoices: number;
  totalWinLoss: number;
  totalSpreadLoss: number;
  avgWinLoss: number;
  totalEquityLoss: number;
  avgEquityLoss: number;
  accuracy: number;
  /** Cross Bot-style Strategy score, 1–99 (0 when nothing was graded). */
  strategyScore: number;
  /** Cross Bot-style Luck score, 1–99, from tiles actually drawn. */
  luckScore: number;
  /** Count of bad-tone insight factors on costly moves, by kind. */
  factorCounts: Partial<Record<ReviewFactorKind, number>>;
  /** Bingo plays (7 tiles placed) by this player. */
  bingos: number;
  /** Most frequent negative factors on costly moves, e.g. weak leaves. */
  focusAreas: { kind: ReviewFactorKind; label: string; count: number }[];
}

export interface ReviewTimelinePoint {
  moveIndex: number;
  /** Player 1 (index 0) win chance with best play after this turn, in percent. */
  winPct: number;
}

export type MatchVerdict = 'well-matched' | 'edging-easy' | 'edging-hard' | 'too-easy' | 'too-strong' | 'insufficient-data';

export interface MatchAssessment {
  humanIndex: number;
  botIndex: number;
  botName: string;
  verdict: MatchVerdict;
  headline: string;
  detail: string;
  /** Human accuracy minus bot accuracy (percentage points). */
  accuracyGap: number;
  humanAccuracy: number;
  botAccuracy: number;
  suggestedBotName?: string;
  suggestedBotSkill?: string;
}

export interface GameReviewData {
  version: number;
  gameId: string;
  gameSignature: string;
  playerCount: number;
  basis: ReviewBasis;
  reviewable: boolean;
  reason?: string;
  turns: ReviewTurn[];
  players: ReviewPlayerStats[];
  matchAssessments: MatchAssessment[];
  timeline: ReviewTimelinePoint[];
  analyzedAt: number;
  settings: { topK: number; plies: number | null; maxMs: number };
}

export const REVIEW_VERSION = 5;
const TOP_K = 3;
const REVIEW_PLIES = 3;
const REVIEW_MAX_MS = 1400;
const REVIEW_ITERATIONS = 600;
const CACHE_PREFIX = 'nigel_review_v5_';
const STATIC_ACCURACY_MULTIPLIER = 4;

function emptyClassCounts(): ReviewClassCounts {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

export function gameSignature(game: GameState): string {
  return `${game.gameId}:${game.moveHistory.length}:${game.players.map(p => p.score).join(',')}`;
}

export function colLetter(col: number): string {
  return String.fromCharCode(65 + col);
}

export function formatNotation(row: number, col: number, horizontal: boolean, word: string): string {
  const coord = horizontal ? `${row + 1}${colLetter(col)}` : `${colLetter(col)}${row + 1}`;
  return `${coord} ${word}`;
}

function playKey(play: EnginePlay): string {
  return `${play.down ? 1 : 0}:${play.lane}:${play.idx}:${play.word.join(',')}:${play.score}`;
}

function placeKey(row: number, col: number, letter: string, isBlank?: boolean): string {
  return `${row},${col},${isBlank ? 'b' : 'n'},${letter.toUpperCase()}`;
}

function placementsKey(placements: { row: number; col: number; letter: string; isBlank?: boolean }[]): string {
  return placements
    .map(cell => placeKey(cell.row, cell.col, cell.letter, cell.isBlank))
    .sort()
    .join('|');
}

function placementsMatch(
  a: { row: number; col: number; letter: string; isBlank?: boolean }[],
  b: { row: number; col: number; letter: string; isBlank?: boolean }[],
): boolean {
  if (a.length !== b.length) return false;
  const keys = new Set(a.map(cell => placeKey(cell.row, cell.col, cell.letter, cell.isBlank)));
  return b.every(cell => keys.has(placeKey(cell.row, cell.col, cell.letter, cell.isBlank)));
}

/** Grade a static equity loss (points of score + leave). Used for 3–4 player reviews and Try a Move. */
export function classifyEquityLoss(loss: number): ReviewClass {
  if (loss <= 0.5) return 'best';
  if (loss <= 2) return 'excellent';
  if (loss <= 5) return 'good';
  if (loss <= 10) return 'inaccuracy';
  if (loss <= 18) return 'mistake';
  return 'blunder';
}

export function staticAccuracyFromLoss(loss: number): number {
  return Math.max(0, Math.min(100, Math.round(100 - loss * STATIC_ACCURACY_MULTIPLIER)));
}

interface CandidateMeta {
  word: string;
  row: number;
  col: number;
  horizontal: boolean;
  score: number;
  leave: string;
  leaveValue: number;
  staticEquity: number;
  placements: ReviewCell[];
}

function metaFromCandidate(
  candidate: SolverCandidate,
  rackLetters: string[],
  bagCount: number,
  rankedUtility?: number
): CandidateMeta {
  const { leave, leaveValue } = leaveValueForCandidate(rackLetters, candidate, bagCount);
  return {
    word: candidate.word,
    row: candidate.row,
    col: candidate.col,
    horizontal: candidate.horizontal,
    score: candidate.score,
    leave,
    leaveValue,
    staticEquity: rankedUtility ?? candidate.equity ?? candidate.score + leaveValue,
    placements: candidate.placements.map(cell => ({
      row: cell.row,
      col: cell.col,
      letter: cell.letter.toUpperCase(),
      ...(cell.isBlank ? { isBlank: true } : {}),
    })),
  };
}

interface PlayedMoveMeta extends CandidateMeta {
  enginePlay: EnginePlay;
}

/**
 * Rebuild the Wolges play for a set of newly placed cells. The board rows are
 * the pre-move position; gaps between new tiles become 0 entries (existing
 * board tiles), matching Wolges' own `word` encoding. Blank placements use
 * negative letter codes.
 */
export function buildEnginePlayFromCells(
  boardRows: string[],
  cells: ReviewCell[],
  horizontal: boolean,
  score: number,
): EnginePlay | null {
  if (cells.length === 0) return null;
  const byCell = new Map<string, ReviewCell>();
  for (const cell of cells) {
    byCell.set(`${cell.row},${cell.col}`, cell);
  }
  const rows = cells.map(cell => cell.row);
  const cols = cells.map(cell => cell.col);
  const startRow = Math.min(...rows);
  const endRow = Math.max(...rows);
  const startCol = Math.min(...cols);
  const endCol = Math.max(...cols);

  const codeFor = (cell: ReviewCell): number => {
    const code = cell.letter.toUpperCase().charCodeAt(0) - 64;
    return cell.isBlank ? -code : code;
  };

  const word: number[] = [];
  if (horizontal) {
    for (let col = startCol; col <= endCol; col++) {
      const cell = byCell.get(`${startRow},${col}`);
      word.push(cell ? codeFor(cell) : 0);
    }
  } else {
    for (let row = startRow; row <= endRow; row++) {
      const cell = byCell.get(`${row},${startCol}`);
      word.push(cell ? codeFor(cell) : 0);
    }
  }

  if (word.every(value => value === 0)) return null;
  if (boardRows[startRow] === undefined) return null;

  return {
    down: !horizontal,
    lane: horizontal ? startRow : startCol,
    idx: horizontal ? startCol : startRow,
    word,
    score,
  };
}

function buildEnginePlayFromPlacements(
  action: Extract<RecordedMove['action'], { type: 'play' }>,
  snapshot: MoveSnapshot,
): EnginePlay | null {
  const placements = action.placements;
  if (!placements || placements.length === 0) return null;

  const sameRow = placements.every(p => p.row === placements[0].row);
  const sameCol = placements.every(p => p.col === placements[0].col);
  let horizontal: boolean;
  if (action.direction) {
    horizontal = action.direction === 'horizontal';
  } else if (sameRow && !sameCol) {
    horizontal = true;
  } else if (sameCol && !sameRow) {
    horizontal = false;
  } else {
    // Direction cannot be inferred from a single tile; default to across.
    // Callers prefer the matching solver candidate when one exists.
    horizontal = true;
  }

  return buildEnginePlayFromCells(
    snapshot.rows,
    placements.map(p => ({
      row: p.row,
      col: p.col,
      letter: p.letter.toUpperCase(),
      ...(p.isBlank ? { isBlank: true } : {}),
    })),
    horizontal,
    action.score,
  );
}

function removeFromRack(rack: string[], letter: string, isBlank?: boolean): void {
  const target = isBlank ? '?' : letter.toUpperCase();
  const idx = rack.indexOf(target);
  if (idx >= 0) rack.splice(idx, 1);
}

function buildPlayedMeta(
  action: Extract<RecordedMove['action'], { type: 'play' }>,
  snapshot: MoveSnapshot,
  solverCandidates: SolverCandidate[],
): PlayedMoveMeta | null {
  const placements = action.placements;
  if (!placements || placements.length === 0) return null;
  const playedCells: ReviewCell[] = placements.map(p => ({
    row: p.row,
    col: p.col,
    letter: p.letter.toUpperCase(),
    ...(p.isBlank ? { isBlank: true } : {}),
  }));

  // 1. Prefer an exact solver candidate (also resolves single-tile direction).
  let match: SolverCandidate | undefined;
  for (const candidate of solverCandidates) {
    if (candidate.score !== action.score) continue;
    if (!placementsMatch(candidate.placements, playedCells)) continue;
    match = candidate;
    break;
  }

  if (match?.enginePlay) {
    const meta = metaFromCandidate(match, snapshot.rack, snapshot.bagCount);
    return { ...meta, enginePlay: match.enginePlay };
  }

  // 2. Otherwise reconstruct the engine play from the recorded placements.
  const enginePlay = buildEnginePlayFromPlacements(action, snapshot);
  if (!enginePlay) return null;
  const remaining = snapshot.rack.map(letter => letter.toUpperCase());
  for (const placement of playedCells) {
    removeFromRack(remaining, placement.letter, placement.isBlank);
  }
  remaining.sort();
  const leave = remaining.join('');
  const leaveValue = computeLeaveValue(remaining, snapshot.bagCount);
  const startRow = Math.min(...playedCells.map(p => p.row));
  const startCol = Math.min(...playedCells.map(p => p.col));
  const horizontal = !enginePlay.down;
  return {
    enginePlay,
    word: action.word.split(',')[0]?.trim() || action.word,
    row: startRow,
    col: startCol,
    horizontal,
    score: action.score,
    leave,
    leaveValue,
    staticEquity: action.score + leaveValue,
    placements: playedCells,
  };
}

function marginOfError(variance: number | undefined, n: number | undefined): number {
  if (!variance || !n || n < 2) return 0;
  return 1.96 * Math.sqrt(Math.max(0, variance) / n);
}

function buildReason(best: ReviewCandidate, played: ReviewCandidate): string | undefined {
  const parts: string[] = [];
  if (best.placements.length === 7 && played.placements.length < 7) {
    parts.push(`Missed bingo: ${best.word} scores ${best.score}.`);
  } else if (best.score - played.score >= 8) {
    parts.push(`Better score: ${best.word} for ${best.score} vs ${played.score}.`);
  }
  if (best.leave && best.leaveValue - played.leaveValue >= 2) {
    parts.push(`Keeps a stronger leave (${best.leave}).`);
  }
  if (parts.length === 0) {
    parts.push(`Engine preferred ${best.notation} for ${best.score}.`);
  }
  return parts.join(' ');
}

const VOWEL_SET = new Set(['A', 'E', 'I', 'O', 'U']);

/** Human-readable problems with a leftover rack, from the leave model in ai/leave.ts. */
function describeLeaveIssues(leave: string): string[] {
  const letters = leave.toUpperCase().replace(/\s/g, '').split('').filter(Boolean);
  if (letters.length === 0) return [];
  const issues: string[] = [];
  const counts = new Map<string, number>();
  for (const letter of letters) counts.set(letter, (counts.get(letter) ?? 0) + 1);
  const vowels = letters.filter(letter => VOWEL_SET.has(letter)).length;
  const consonants = letters.filter(letter => letter !== '?' && !VOWEL_SET.has(letter)).length;
  if (letters.includes('Q') && !letters.includes('U')) issues.push('Q without a U');
  const hard = letters.filter(letter => 'JQXZ'.includes(letter));
  if (hard.length > 0) issues.push(`hard tiles ${[...new Set(hard)].join('')}`);
  const duplicates = [...counts.entries()].filter(([, count]) => count > 1).map(([letter]) => letter);
  if (duplicates.length > 0) issues.push(`duplicated ${duplicates.join('')}`);
  if (vowels === 0 && letters.length >= 2) issues.push('no vowels');
  else if (vowels >= 4) issues.push('too many vowels');
  if (consonants === 0 && letters.some(letter => letter !== '?')) issues.push('no consonants');
  return issues;
}

function classHeadline(moveClass: ReviewClass, isComputer: boolean): string {
  const who = isComputer ? 'Engine move' : 'Move';
  switch (moveClass) {
    case 'brilliant': return `${who} — brilliant: it wins by passing up points`;
    case 'great': return `${who} — great: a clear step ahead of the alternatives`;
    case 'best': return isComputer ? 'Engine move — its top choice' : 'Best move — the engine agrees';
    case 'excellent': return 'Nearly perfect — only a whisker behind best';
    case 'good': return 'Solid — a small amount given up';
    case 'inaccuracy': return 'Inaccuracy — the cost is starting to show';
    case 'mistake': return 'Mistake — real equity was given up';
    case 'blunder': return 'Blunder — this one turned the position';
  }
}

interface PlayInsightOptions {
  isComputer: boolean;
  snapshot?: MoveSnapshot;
  uncertain?: boolean;
}

function buildPlayInsight(
  played: ReviewCandidate,
  best: ReviewCandidate,
  moveClass: ReviewClass,
  winLoss: number,
  equityLoss: number,
  spreadLoss: number,
  opts: PlayInsightOptions,
): ReviewInsight {
  const isBest = played.key === best.key;
  const factors: ReviewFactor[] = [];
  const scoreDelta = best.score - played.score;
  const leaveDelta = best.leaveValue - played.leaveValue;
  const missedBingo = best.placements.length === 7 && played.placements.length < 7;

  if (missedBingo) {
    factors.push({
      kind: 'bingo',
      label: 'Missed bingo',
      detail: `${best.word} (${best.notation}) used all 7 tiles for ${best.score} points.`,
      tone: 'bad',
    });
  } else if (played.placements.length === 7) {
    factors.push({
      kind: 'bingo',
      label: 'Bingo played',
      detail: `${played.word} used all 7 tiles for ${played.score} points.`,
      tone: 'good',
    });
  }

  if (scoreDelta >= 8) {
    factors.push({
      kind: 'score',
      label: 'Points left behind',
      detail: `${best.notation} scores ${best.score} vs ${played.score} played (+${scoreDelta}).`,
      tone: 'bad',
    });
  } else if (scoreDelta <= -8) {
    factors.push({
      kind: 'score',
      label: 'Top-scoring play',
      detail: `Played for ${played.score}, ${-scoreDelta} more than the engine's pick (${best.score}).`,
      tone: 'good',
    });
  } else if (isBest) {
    factors.push({
      kind: 'score',
      label: 'Points',
      detail: `Scored ${played.score} — the engine's preferred balance of points and leave.`,
      tone: 'neutral',
    });
  }

  const leaveIssues = describeLeaveIssues(played.leave);
  if (leaveDelta >= 2) {
    factors.push({
      kind: 'leave',
      label: 'Weaker leave',
      detail: `${best.notation} keeps ${best.leave || 'nothing'} (worth ~${best.leaveValue.toFixed(1)}) instead of ${played.leave || 'nothing'} (~${played.leaveValue.toFixed(1)})${leaveIssues.length ? ` — ${leaveIssues.join(', ')}` : ''}.`,
      tone: 'bad',
    });
  } else if (isBest && played.leave) {
    factors.push({
      kind: 'leave',
      label: 'Leave kept',
      detail: `Keeps ${played.leave} (~${played.leaveValue.toFixed(1)}), a flexible rack to play from next turn.`,
      tone: 'good',
    });
  } else if (leaveIssues.length > 0 && !isBest) {
    factors.push({
      kind: 'leave',
      label: 'Rack left behind',
      detail: `Leaves ${played.leave} — ${leaveIssues.join(', ')}.`,
      tone: 'bad',
    });
  }

  if (typeof played.win === 'number' && typeof best.win === 'number') {
    if (isBest) {
      factors.push({
        kind: 'win',
        label: 'Win chance',
        detail: `Highest simulated win chance (${formatPctVal(played.win)})${spreadLoss > 0 ? '' : ''}, expected to outscore by ${Math.round(played.spread ?? played.equity ?? 0)}.`,
        tone: 'good',
      });
    } else if (winLoss > 0.005) {
      factors.push({
        kind: 'win',
        label: 'Win chance given up',
        detail: `${formatPctVal(winLoss)}${opts.uncertain ? ' (within simulation margin — a close call)' : ''} versus ${best.notation}.`,
        tone: winLoss >= 0.03 ? 'bad' : 'neutral',
      });
    }
  } else if (equityLoss >= 2) {
    factors.push({
      kind: 'win',
      label: 'Equity given up',
      detail: `${equityLoss.toFixed(1)} points of score-plus-leave versus ${best.notation}.`,
      tone: equityLoss >= 10 ? 'bad' : 'neutral',
    });
  }

  if (opts.snapshot && opts.snapshot.bagCount === 0 && played.leave) {
    factors.push({
      kind: 'endgame',
      label: 'Endgame',
      detail: `With the bag empty, the leftover ${played.leave} will be deducted at face value if still in hand at the end.`,
      tone: played.leaveValue < 0 ? 'bad' : 'neutral',
    });
  }

  if (factors.length === 0) {
    factors.push({
      kind: 'score',
      label: 'Engine comparison',
      detail: isBest
        ? 'The engine’s top-ranked move in this position.'
        : `Engine preferred ${best.notation} for ${best.score}.`,
      tone: isBest ? 'good' : 'neutral',
    });
  }

  let advice: string | undefined;
  if (!opts.isComputer && !isBest) {
    if (missedBingo) {
      advice = `Next time, scan for a 7-tile bingo before committing: ${best.word} was there for ${best.score}.`;
    } else if (leaveDelta >= 2) {
      advice = `Next time, compare leaves before points: ${best.notation} keeps ${best.leave || 'a clean rack'} instead of ${played.leave || 'nothing'}${leaveIssues.length ? ` (${leaveIssues.join(', ')})` : ''}.`;
    } else if (scoreDelta >= 8) {
      advice = `Next time, check the high-scoring premium plays first — ${best.notation} scores ${scoreDelta} more.`;
    } else if (winLoss > 0.005) {
      advice = `Next time, favour ${best.notation}: simulation gives it ${formatPctVal(winLoss)} more winning chances despite the headline score.`;
    } else if (equityLoss >= 2) {
      advice = `Next time, favour ${best.notation}: its score-plus-leave is worth ${equityLoss.toFixed(1)} more.`;
    } else if (opts.snapshot?.bagCount === 0 && played.leave) {
      advice = 'Next time in the endgame, play to shed low-value tiles — leftovers are deducted.';
    }
  }

  let engineNote: string | undefined;
  if (opts.isComputer) {
    if (isBest) {
      const basisText = typeof played.win === 'number'
        ? `highest simulated win chance (${formatPctVal(played.win)})`
        : `best score-plus-leave equity (${played.staticEquity.toFixed(1)})`;
      engineNote = `Why the engine played it: ${basisText} with ${played.score} points${played.leave ? `, keeping ${played.leave}` : ''}.`;
    } else {
      const gapText = typeof played.win === 'number' && typeof best.win === 'number'
        ? `${formatPctVal(Math.max(0, best.win - played.win))} of win chance`
        : `${equityLoss.toFixed(1)} points of equity`;
      const small = (typeof played.win === 'number' ? winLoss <= 0.03 : equityLoss <= 5);
      engineNote = small
        ? `This is close to the engine's top reconstruction (${best.notation}, ${gapText} ahead) — consistent with a near-best pick within this bot's skill band, not a forced optimum.`
        : `The engine's top reconstruction was ${best.notation} (${gapText} ahead); this sits in a weaker quality band, as expected from this bot's skill profile choosing a solid rather than strongest move.`;
    }
  }

  return { headline: classHeadline(moveClass, opts.isComputer), factors, advice, engineNote };
}

function formatPctVal(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function makeScorelessCandidate(
  action: Extract<RecordedMove['action'], { type: 'exchange' | 'pass' }>,
  snapshot: MoveSnapshot,
): ReviewCandidate {
  const rackLetters = snapshot.rack.map(letter => letter.toUpperCase());
  const leaveValue = computeLeaveValue(rackLetters, snapshot.bagCount);
  const isPass = action.type === 'pass';
  return {
    key: isPass ? 'pass' : 'exchange',
    word: isPass ? 'Pass' : `Exchange ${action.tileCount}`,
    notation: isPass ? 'Pass' : `Exchange ${action.tileCount}`,
    row: -1,
    col: -1,
    horizontal: true,
    score: 0,
    leave: rackLetters.join(''),
    leaveValue,
    staticEquity: leaveValue,
    isPlayed: true,
    placements: [],
  };
}

function buildScorelessInsight(
  actionType: 'exchange' | 'pass',
  played: ReviewCandidate,
  best: ReviewCandidate,
  moveClass: ReviewClass,
  equityLoss: number,
  snapshot: MoveSnapshot,
  exchangedTiles: string[] | undefined,
  isComputer: boolean,
): ReviewInsight {
  const factors: ReviewFactor[] = [];
  const isBest = played.key === best.key;
  const rackIssues = describeLeaveIssues(played.leave);

  if (isBest) {
    factors.push({
      kind: 'score',
      label: 'No stronger play',
      detail: best.placements.length === 0 && best.key === played.key
        ? 'No legal play beat doing nothing here — the ' + (actionType === 'pass' ? 'pass' : 'exchange') + ' was forced by the rack.'
        : `Nothing on the board beat giving up the turn.`,
      tone: 'good',
    });
  } else {
    factors.push({
      kind: 'score',
      label: 'Play was available',
      detail: `${best.notation} scored ${best.score} and kept ${best.leave || 'nothing'} — ${equityLoss.toFixed(1)} equity ahead of ${actionType === 'pass' ? 'passing' : 'exchanging'}.`,
      tone: equityLoss >= 10 ? 'bad' : 'neutral',
    });
  }

  if (rackIssues.length > 0) {
    factors.push({
      kind: 'rack',
      label: 'Rack problems',
      detail: `The rack (${played.leave}) had ${rackIssues.join(', ')}${actionType === 'exchange' ? ', which is exactly what an exchange is for' : ''}.`,
      tone: actionType === 'exchange' ? 'neutral' : 'bad',
    });
  }

  if (actionType === 'exchange' && exchangedTiles && exchangedTiles.length > 0) {
    const kept = played.leave.split('').filter(letter => !exchangedTiles.includes(letter));
    factors.push({
      kind: 'rack',
      label: 'Tiles exchanged',
      detail: `Exchanged ${exchangedTiles.join('')}, keeping ${kept.join('') || 'nothing'}.`,
      tone: 'neutral',
    });
  }

  if (snapshot.bagCount === 0) {
    factors.push({
      kind: 'endgame',
      label: 'Endgame',
      detail: 'With the bag empty, turns spent not scoring are especially costly.',
      tone: isBest ? 'neutral' : 'bad',
    });
  }

  let advice: string | undefined;
  if (!isComputer && !isBest) {
    advice = actionType === 'pass'
      ? `Next time, take the scoring play when one is available — ${best.notation} for ${best.score} was worth ${equityLoss.toFixed(1)} more than passing.`
      : `Next time, weigh the exchange against the board: ${best.notation} for ${best.score} was worth ${equityLoss.toFixed(1)} more than swapping tiles.`;
  }

  let engineNote: string | undefined;
  if (isComputer) {
    engineNote = isBest
      ? `Why the engine ${actionType === 'pass' ? 'passed' : 'exchanged'}: no legal play beat the ${actionType === 'pass' ? 'pass' : 'exchange'} in equity terms.`
      : `The engine's top reconstruction was ${best.notation} (${equityLoss.toFixed(1)} equity ahead); this ${actionType} sits in a weaker quality band typical of this bot's skill profile.`;
  }

  const noun = actionType === 'pass' ? 'Pass' : 'Exchange';
  return {
    headline: isBest ? `${noun} was the right call` : `${noun} — ${classHeadline(moveClass, isComputer).toLowerCase()}`,
    factors,
    advice,
    engineNote,
  };
}

function classifyPlayed(
  candidates: ReviewCandidate[],
  playedKey: string,
): {
  best: ReviewCandidate;
  played: ReviewCandidate;
  moveClass: ReviewClass;
  winLoss: number;
  winLossMargin: number;
  spreadLoss: number;
  uncertain: boolean;
  reason?: string;
} | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const aw = a.win ?? 0;
    const bw = b.win ?? 0;
    if (bw !== aw) return bw - aw;
    const asp = a.spread ?? 0;
    const bsp = b.spread ?? 0;
    if (bsp !== asp) return bsp - asp;
    return (b.equity ?? 0) - (a.equity ?? 0);
  });
  const best = sorted[0];
  const played = candidates.find(candidate => candidate.key === playedKey);
  if (!played) return null;

  const winLoss = Math.max(0, (best.win ?? 0) - (played.win ?? 0));
  const margin = Math.sqrt(
    (best.margin ?? 0) * (best.margin ?? 0) + (played.margin ?? 0) * (played.margin ?? 0)
  );
  const spreadLoss = Math.max(0, (best.spread ?? 0) - (played.spread ?? 0));
  const isBest = played.key === best.key || winLoss <= 1e-6;

  let moveClass: ReviewClass;
  if (isBest) {
    const maxScoreCandidate = [...candidates].sort((a, b) => b.score - a.score)[0];
    const isBrilliant = !!maxScoreCandidate
      && played.score <= maxScoreCandidate.score - 12
      && (played.win ?? 0) > (maxScoreCandidate.win ?? 0) + Math.max(0.005, margin);
    const others = candidates.filter(candidate => candidate.key !== played.key);
    const secondWin = others.length > 0 ? Math.max(...others.map(candidate => candidate.win ?? 0)) : -Infinity;
    const isGreat = others.length > 0
      && (played.win ?? 0) - secondWin >= Math.max(0.03, margin);
    moveClass = isBrilliant ? 'brilliant' : isGreat ? 'great' : 'best';
  } else if (winLoss <= 0.01) {
    moveClass = 'excellent';
  } else if (winLoss <= 0.03) {
    moveClass = 'good';
  } else if (winLoss <= 0.06) {
    moveClass = 'inaccuracy';
  } else if (winLoss <= 0.12) {
    moveClass = 'mistake';
  } else {
    moveClass = 'blunder';
  }

  const uncertain = !isBest && winLoss > 0 && winLoss <= margin;
  return {
    best,
    played,
    moveClass,
    winLoss,
    winLossMargin: margin,
    spreadLoss,
    uncertain,
    reason: isBest ? undefined : buildReason(best, played),
  };
}

function classifyStatic(
  candidates: ReviewCandidate[],
  playedKey: string,
): {
  best: ReviewCandidate;
  played: ReviewCandidate;
  moveClass: ReviewClass;
  equityLoss: number;
  reason?: string;
} | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    if (b.staticEquity !== a.staticEquity) return b.staticEquity - a.staticEquity;
    return b.score - a.score;
  });
  const best = sorted[0];
  const played = candidates.find(candidate => candidate.key === playedKey);
  if (!played) return null;
  const equityLoss = Math.max(0, best.staticEquity - played.staticEquity);
  const isBest = played.key === best.key || equityLoss <= 0.5;
  const moveClass = classifyEquityLoss(equityLoss);
  return {
    best,
    played,
    moveClass: isBest && moveClass !== 'best' ? 'best' : moveClass,
    equityLoss,
    reason: isBest ? undefined : buildReason(best, played),
  };
}

function buildUngradedTurn(
  move: RecordedMove,
  moveIndex: number,
  basis: ReviewBasis,
  error: string,
  snapshot?: MoveSnapshot,
  candidates: ReviewCandidate[] = [],
): ReviewTurn {
  const action = move.action;
  let playedWord = '';
  let playedNotation = '';
  let playedScore = 0;
  let playedCells: ReviewCell[] = [];
  let playedDirection: 'horizontal' | 'vertical' | undefined;
  if (action.type === 'play') {
    playedWord = action.word;
    playedScore = action.score;
    playedDirection = action.direction;
    playedCells = (action.placements ?? []).map(p => ({
      row: p.row,
      col: p.col,
      letter: p.letter.toUpperCase(),
      ...(p.isBlank ? { isBlank: true } : {}),
    }));
    if (playedCells.length > 0) {
      const startRow = Math.min(...playedCells.map(c => c.row));
      const startCol = Math.min(...playedCells.map(c => c.col));
      const horizontal = action.direction ? action.direction === 'horizontal' : playedCells.every(c => c.row === startRow);
      playedNotation = formatNotation(startRow, startCol, horizontal, action.word.split(',')[0]?.trim() || action.word);
    }
  } else if (action.type === 'exchange') {
    playedWord = `Exchange ${action.tileCount}`;
  } else {
    playedWord = 'Pass';
  }
  return {
    moveIndex,
    turnNumber: move.turnNumber,
    playerIndex: move.playerIndex,
    action: action.type,
    basis,
    playedWord,
    playedNotation,
    playedScore,
    playedCells,
    playedDirection,
    snapshot,
    candidates,
    winLoss: 0,
    winLossMargin: 0,
    spreadLoss: 0,
    equityLoss: 0,
    uncertain: false,
    ungraded: true,
    error,
  };
}

function multisetSubtract(rack: string[], remove: string[]): string[] {
  const remaining = [...rack];
  for (const letter of remove) {
    const index = remaining.indexOf(letter);
    if (index >= 0) remaining.splice(index, 1);
  }
  return remaining;
}

function multisetDiff(positive: string[], negative: string[]): string[] {
  const pool = [...negative];
  const diff: string[] = [];
  for (const letter of positive) {
    const index = pool.indexOf(letter);
    if (index >= 0) pool.splice(index, 1);
    else diff.push(letter);
  }
  return diff;
}

/**
 * Cross Bot-style Luck score (1–99): how favourable the tiles a player
 * actually *drew* were. Draws are reconstructed from snapshots — retained
 * tiles are the previous rack minus what was played/exchanged/passed-kept,
 * and drawn tiles are whatever else is in the current rack. Each draw event
 * is scored with the leave-flexibility model against random draws of the
 * same size from the unseen pool. Exchange draws are skipped in saves that
 * predate exchanged-tile recording. Deterministic per game.
 */
export function computeLuckScores(game: GameState): number[] {
  const scores: number[] = game.players.map(() => 50);
  const LUCK_SAMPLES = 256;

  game.players.forEach((_player, playerIndex) => {
    const ownMoves = game.moveHistory
      .map((move, moveIndex) => ({ move, moveIndex }))
      .filter(entry => entry.move.playerIndex === playerIndex && !!entry.move.snapshot);
    let weightedSum = 0;
    let totalTiles = 0;
    let previous: { move: RecordedMove; snapshot: MoveSnapshot } | null = null;

    for (const { move, moveIndex } of ownMoves) {
      const snapshot = move.snapshot!;
      const currentRack = snapshot.rack.map(letter => letter.toUpperCase());
      let drawn: string[] | null = null;

      if (!previous) {
        drawn = currentRack;
      } else {
        const previousRack = previous.snapshot.rack.map(letter => letter.toUpperCase());
        const previousAction = previous.move.action;
        if (previousAction.type === 'play') {
          const used = (previousAction.placements ?? []).map(p => (p.isBlank ? '?' : p.letter.toUpperCase()));
          drawn = multisetDiff(currentRack, multisetSubtract(previousRack, used));
        } else if (previousAction.type === 'pass') {
          drawn = multisetDiff(currentRack, previousRack);
        } else if (previousAction.tiles) {
          const exchanged = previousAction.tiles.map(letter => letter.toUpperCase());
          drawn = multisetDiff(currentRack, multisetSubtract(previousRack, exchanged));
        }
        // Older exchanges without recorded tiles cannot be reconstructed.
      }

      if (drawn && drawn.length > 0) {
        // Unseen pool: full distribution minus board tiles minus mover's rack.
        const poolCounts = new Map<string, number>();
        for (const [letter, info] of Object.entries(TILE_DISTRIBUTION)) poolCounts.set(letter, info.count);
        const decrement = (letter: string) => {
          poolCounts.set(letter, Math.max(0, (poolCounts.get(letter) ?? 0) - 1));
        };
        for (const row of snapshot.rows) {
          for (const ch of row) {
            if (/[a-z]/.test(ch)) decrement('?');
            else if (/[A-Z]/.test(ch)) decrement(ch);
          }
        }
        for (const letter of currentRack) decrement(letter);
        const pool: string[] = [];
        for (const [letter, count] of poolCounts.entries()) {
          for (let i = 0; i < count; i++) pool.push(letter);
        }

        if (pool.length >= drawn.length) {
          const actualValue = computeLeaveValue(drawn, snapshot.bagCount);
          const rng = createRng(hashString(`${game.gameId}:luck:${playerIndex}:${moveIndex}`) >>> 0);
          let betterOrEqual = 0;
          for (let sample = 0; sample < LUCK_SAMPLES; sample++) {
            const bag = [...pool];
            const subset: string[] = [];
            for (let i = 0; i < drawn.length; i++) {
              const pick = Math.floor(rng() * bag.length);
              subset.push(bag.splice(pick, 1)[0]);
            }
            if (computeLeaveValue(subset, snapshot.bagCount) <= actualValue) betterOrEqual++;
          }
          const percentile = betterOrEqual / LUCK_SAMPLES;
          weightedSum += percentile * drawn.length;
          totalTiles += drawn.length;
        }
      }

      previous = { move, snapshot };
    }

    if (totalTiles > 0) {
      scores[playerIndex] = Math.min(99, Math.max(1, Math.round(100 * (weightedSum / totalTiles))));
    }
  });

  return scores;
}

export interface RunGameReviewOptions {
  onProgress?: (completed: number, total: number, label: string) => void;
  shouldCancel?: () => boolean;
}

/**
 * Analyse every turn of a finished game.
 * - Two players: static solve -> shortlist -> Wolges Monte Carlo simulation ->
 *   Tilefish-style move classification and win% metrics.
 * - Three or four players: static solve only, graded by static equity
 *   (score + leave), because the bundled Wolges simulation supports two seats.
 */
export async function runGameReview(
  game: GameState,
  options: RunGameReviewOptions = {},
): Promise<GameReviewData> {
  const turns: ReviewTurn[] = [];
  const signature = gameSignature(game);
  const basis: ReviewBasis = game.players.length === 2 ? 'simulation' : 'static';
  const base: GameReviewData = {
    version: REVIEW_VERSION,
    gameId: game.gameId,
    gameSignature: signature,
    playerCount: game.players.length,
    basis,
    reviewable: true,
    turns,
    players: [],
    matchAssessments: [],
    timeline: [],
    analyzedAt: Date.now(),
    settings: { topK: TOP_K, plies: basis === 'simulation' ? REVIEW_PLIES : null, maxMs: REVIEW_MAX_MS },
  };

  const history = game.moveHistory;
  const hasPlayWithSnapshot = history.some(move => move.action.type === 'play' && !!move.snapshot);
  if (!hasPlayWithSnapshot) {
    return {
      ...base,
      reviewable: false,
      reason: 'This game was saved before full-game review existed, so its positions cannot be reconstructed.',
    };
  }

  const playTurns = history.filter(move => move.action.type === 'play');
  let completed = 0;

  for (let moveIndex = 0; moveIndex < history.length; moveIndex++) {
    if (options.shouldCancel?.()) break;
    const move = history[moveIndex];
    const snapshot = move.snapshot;

    if (move.action.type !== 'play') {
      // Passes and exchanges are graded on the decision itself: a synthetic
      // do-nothing candidate (0 points, rack unchanged) ranked against the
      // best static plays. Simulation reviews grade these statically.
      if (!snapshot) {
        turns.push(buildUngradedTurn(move, moveIndex, basis, 'Position snapshot unavailable for this move.'));
        continue;
      }
      let scorelessCandidates: SolverCandidate[];
      try {
        scorelessCandidates = await solverManager.solveRows(snapshot.rows, snapshot.rack);
      } catch (error) {
        turns.push(buildUngradedTurn(move, moveIndex, basis, `Solver unavailable: ${error instanceof Error ? error.message : String(error)}`, snapshot));
        continue;
      }
      const scorelessRanked = rankCandidates(scorelessCandidates, snapshot.rack, snapshot.bagCount);
      const synthetic = makeScorelessCandidate(move.action, snapshot);
      const candidates: ReviewCandidate[] = scorelessRanked.slice(0, TOP_K).map(row => {
        const meta = metaFromCandidate(row.candidate, snapshot.rack, snapshot.bagCount, row.utility);
        return {
          key: placementsKey(meta.placements),
          word: meta.word,
          notation: formatNotation(meta.row, meta.col, meta.horizontal, meta.word),
          row: meta.row,
          col: meta.col,
          horizontal: meta.horizontal,
          score: meta.score,
          leave: meta.leave,
          leaveValue: meta.leaveValue,
          staticEquity: meta.staticEquity,
          isPlayed: false,
          placements: meta.placements,
        };
      });
      candidates.push(synthetic);
      const graded = classifyStatic(candidates, synthetic.key);
      if (!graded) {
        turns.push(buildUngradedTurn(move, moveIndex, basis, 'Scoreless turn could not be compared with available plays.', snapshot, candidates));
        continue;
      }
      const exchangedTiles = move.action.type === 'exchange' ? move.action.tiles : undefined;
      turns.push({
        moveIndex,
        turnNumber: move.turnNumber,
        playerIndex: move.playerIndex,
        action: move.action.type,
        basis,
        playedWord: synthetic.word,
        playedNotation: '',
        playedScore: 0,
        playedCells: [],
        snapshot,
        candidates,
        bestKey: graded.best.key,
        playedKey: synthetic.key,
        winLoss: 0,
        winLossMargin: 0,
        spreadLoss: 0,
        equityLoss: graded.equityLoss,
        moveClass: graded.moveClass,
        uncertain: false,
        reason: graded.reason,
        insight: buildScorelessInsight(
          move.action.type,
          synthetic,
          graded.best,
          graded.moveClass,
          graded.equityLoss,
          snapshot,
          exchangedTiles,
          game.players[move.playerIndex]?.type === 'computer',
        ),
        gradingBasis: 'static',
      });
      continue;
    }
    if (!snapshot) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, 'Position snapshot unavailable for this move.'));
      continue;
    }

    const action = move.action;
    completed++;
    options.onProgress?.(completed - 1, playTurns.length, `Solving turn ${move.turnNumber}…`);

    let solverCandidates: SolverCandidate[];
    try {
      solverCandidates = await solverManager.solveRows(snapshot.rows, snapshot.rack);
    } catch (error) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, `Solver unavailable: ${error instanceof Error ? error.message : String(error)}`, snapshot));
      continue;
    }

    const ranked = rankCandidates(solverCandidates, snapshot.rack, snapshot.bagCount);
    const playedMeta = buildPlayedMeta(action, snapshot, solverCandidates);
    if (!playedMeta) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, 'Played move could not be reconstructed for analysis.', snapshot));
      continue;
    }

    if (basis === 'static') {
      const metaByKey = new Map<string, CandidateMeta>();
      for (const row of ranked.slice(0, TOP_K)) {
        const meta = metaFromCandidate(row.candidate, snapshot.rack, snapshot.bagCount, row.utility);
        metaByKey.set(placementsKey(meta.placements), meta);
      }
      const playedPlacementsKey = placementsKey(playedMeta.placements);
      const playedRanked = ranked.find(row =>
        row.candidate.score === action.score && placementsMatch(row.candidate.placements, playedMeta.placements)
      );
      const playedStaticMeta = playedRanked
        ? metaFromCandidate(playedRanked.candidate, snapshot.rack, snapshot.bagCount, playedRanked.utility)
        : playedMeta;
      metaByKey.set(playedPlacementsKey, playedStaticMeta);

      const candidates: ReviewCandidate[] = [];
      for (const [key, meta] of metaByKey.entries()) {
        candidates.push({
          key,
          word: meta.word,
          notation: formatNotation(meta.row, meta.col, meta.horizontal, meta.word),
          row: meta.row,
          col: meta.col,
          horizontal: meta.horizontal,
          score: meta.score,
          leave: meta.leave,
          leaveValue: meta.leaveValue,
          staticEquity: meta.staticEquity,
          isPlayed: key === playedPlacementsKey,
          placements: meta.placements,
        });
      }

      const graded = classifyStatic(candidates, playedPlacementsKey);
      if (!graded) {
        turns.push(buildUngradedTurn(move, moveIndex, basis, 'Played move was not part of the reviewed shortlist.', snapshot, candidates));
        continue;
      }

      turns.push({
        moveIndex,
        turnNumber: move.turnNumber,
        playerIndex: move.playerIndex,
        action: 'play',
        basis,
        playedWord: playedMeta.word,
        playedNotation: formatNotation(playedMeta.row, playedMeta.col, playedMeta.horizontal, playedMeta.word),
        playedScore: playedMeta.score,
        playedCells: playedMeta.placements,
        playedDirection: playedMeta.horizontal ? 'horizontal' : 'vertical',
        snapshot,
        candidates,
        bestKey: graded.best.key,
        playedKey: playedPlacementsKey,
        winLoss: 0,
        winLossMargin: 0,
        spreadLoss: 0,
        equityLoss: graded.equityLoss,
        moveClass: graded.moveClass,
        uncertain: false,
        reason: graded.reason,
        insight: buildPlayInsight(
          graded.played,
          graded.best,
          graded.moveClass,
          0,
          graded.equityLoss,
          0,
          { isComputer: game.players[move.playerIndex]?.type === 'computer', snapshot },
        ),
      });
      options.onProgress?.(completed, playTurns.length, `Analyzed turn ${move.turnNumber}`);
      continue;
    }

    const topRanked = ranked
      .filter(row => !!row.candidate.enginePlay)
      .slice(0, TOP_K);

    const metaByKey = new Map<string, CandidateMeta>();
    const playsByKey = new Map<string, EnginePlay>();
    for (const row of topRanked) {
      const candidate = row.candidate;
      if (!candidate.enginePlay) continue;
      const key = playKey(candidate.enginePlay);
      metaByKey.set(key, metaFromCandidate(candidate, snapshot.rack, snapshot.bagCount, row.utility));
      playsByKey.set(key, candidate.enginePlay);
    }

    const playedKey = playKey(playedMeta.enginePlay);
    if (!playsByKey.has(playedKey)) {
      metaByKey.set(playedKey, playedMeta);
      playsByKey.set(playedKey, playedMeta.enginePlay);
    }

    const plays = Array.from(playsByKey.values());
    if (plays.length < 2) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, 'Not enough legal alternatives to compare this move.', snapshot));
      continue;
    }

    options.onProgress?.(completed - 1, playTurns.length, `Simulating turn ${move.turnNumber}…`);
    const seed = hashString(`${game.gameId}:${moveIndex}:${action.score}`) >>> 0;
    const plies = snapshot.bagCount === 0 ? null : REVIEW_PLIES;
    let simResults;
    try {
      simResults = await solverManager.simulateTurn(snapshot.rows, snapshot.rack, plays, {
        scores: snapshot.scores,
        turn: move.playerIndex,
        zeroTurns: snapshot.zeroTurns,
        passTurns: 0,
        seed,
        plies,
        maxMs: REVIEW_MAX_MS,
        iterations: REVIEW_ITERATIONS,
        requestId: `review:${game.gameId}:${moveIndex}`,
      });
    } catch (error) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, `Simulation unavailable: ${error instanceof Error ? error.message : String(error)}`, snapshot));
      continue;
    }

    if (simResults.length === 0) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, 'Simulation returned no results for this position.', snapshot));
      continue;
    }

    const candidates: ReviewCandidate[] = [];
    for (const result of simResults) {
      const key = playKey(result.play);
      const meta = metaByKey.get(key);
      if (!meta) continue;
      const notation = formatNotation(meta.row, meta.col, meta.horizontal, meta.word);
      candidates.push({
        key,
        word: meta.word,
        notation,
        row: meta.row,
        col: meta.col,
        horizontal: meta.horizontal,
        score: meta.score,
        leave: meta.leave,
        leaveValue: meta.leaveValue,
        staticEquity: meta.staticEquity,
        win: result.win,
        winVariance: result.winVariance ?? 0,
        spread: result.spread ?? result.equity,
        equity: result.equity,
        iterations: result.iterations,
        margin: marginOfError(result.winVariance, result.iterations),
        isPlayed: key === playedKey,
        placements: meta.placements,
      });
    }

    const graded = classifyPlayed(candidates, playedKey);
    if (!graded) {
      turns.push(buildUngradedTurn(move, moveIndex, basis, 'Played move was not part of the simulated shortlist.', snapshot, candidates));
      continue;
    }

    const bestStatic = Math.max(...candidates.map(candidate => candidate.staticEquity));
    const equityLoss = Math.max(0, bestStatic - (graded.played.staticEquity ?? 0));

    turns.push({
      moveIndex,
      turnNumber: move.turnNumber,
      playerIndex: move.playerIndex,
      action: 'play',
      basis,
      playedWord: playedMeta.word,
      playedNotation: formatNotation(playedMeta.row, playedMeta.col, playedMeta.horizontal, playedMeta.word),
      playedScore: playedMeta.score,
      playedCells: playedMeta.placements,
      playedDirection: playedMeta.horizontal ? 'horizontal' : 'vertical',
      snapshot,
      candidates,
      bestKey: graded.best.key,
      playedKey,
      winLoss: graded.winLoss,
      winLossMargin: graded.winLossMargin,
      spreadLoss: graded.spreadLoss,
      equityLoss,
      moveClass: graded.moveClass,
      uncertain: graded.uncertain,
      reason: graded.reason,
      insight: buildPlayInsight(
        graded.played,
        graded.best,
        graded.moveClass,
        graded.winLoss,
        equityLoss,
        graded.spreadLoss,
        { isComputer: game.players[move.playerIndex]?.type === 'computer', snapshot, uncertain: graded.uncertain },
      ),
    });
    options.onProgress?.(completed, playTurns.length, `Analyzed turn ${move.turnNumber}`);
  }

  // Player summaries.
  const luckScores = computeLuckScores(game);
  const players: ReviewPlayerStats[] = game.players.map((_player, playerIndex) => {
    const counts = emptyClassCounts();
    let gradedMoves = 0;
    let totalPlayMoves = 0;
    let passCount = 0;
    let exchangeCount = 0;
    let ungradedCount = 0;
    let engineChoices = 0;
    let totalWinLoss = 0;
    let totalSpreadLoss = 0;
    let totalEquityLoss = 0;
    let accuracySum = 0;
    let bingos = 0;
    const focusCount = new Map<ReviewFactorKind, number>();
    for (const turn of turns) {
      if (turn.playerIndex !== playerIndex) continue;
      if (turn.action === 'play') {
        totalPlayMoves++;
        if (turn.playedCells.length === 7) bingos++;
      }
      else if (turn.action === 'pass') passCount++;
      else if (turn.action === 'exchange') exchangeCount++;
      if (turn.ungraded || !turn.moveClass) {
        ungradedCount++;
        continue;
      }
      gradedMoves++;
      counts[turn.moveClass]++;
      if (turn.moveClass === 'best' || turn.moveClass === 'great' || turn.moveClass === 'brilliant') {
        engineChoices++;
      }
      totalWinLoss += turn.winLoss;
      totalSpreadLoss += turn.spreadLoss;
      totalEquityLoss += turn.equityLoss;
      accuracySum += (turn.gradingBasis ?? basis) === 'static'
        ? staticAccuracyFromLoss(turn.equityLoss)
        : Math.max(0, 100 - (turn.winLoss / 0.12) * 100);
      const costly = turn.moveClass === 'inaccuracy' || turn.moveClass === 'mistake' || turn.moveClass === 'blunder';
      if (costly && turn.insight) {
        for (const factor of turn.insight.factors) {
          if (factor.tone === 'bad') focusCount.set(factor.kind, (focusCount.get(factor.kind) ?? 0) + 1);
        }
      }
    }
    const focusAreas = [...focusCount.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([kind, count]) => ({
        kind,
        label: kind === 'leave'
          ? 'weak leaves'
          : kind === 'bingo'
            ? 'missed bingos'
            : kind === 'score'
              ? 'points left behind'
              : kind === 'endgame'
                ? 'endgame turns'
                : kind === 'rack'
                  ? 'rack problems'
                  : REVIEW_FACTOR_LABELS[kind].toLowerCase(),
        count,
      }));
    return {
      playerIndex,
      gradedMoves,
      totalPlayMoves,
      passCount,
      exchangeCount,
      ungradedCount,
      classCounts: counts,
      engineChoices,
      totalWinLoss,
      totalSpreadLoss,
      avgWinLoss: gradedMoves > 0 ? totalWinLoss / gradedMoves : 0,
      totalEquityLoss,
      avgEquityLoss: gradedMoves > 0 ? totalEquityLoss / gradedMoves : 0,
      accuracy: gradedMoves > 0 ? Math.round(accuracySum / gradedMoves) : 0,
      strategyScore: gradedMoves > 0 ? Math.min(99, Math.max(1, Math.round(accuracySum / gradedMoves))) : 0,
      luckScore: luckScores[playerIndex] ?? 50,
      factorCounts: Object.fromEntries(focusCount.entries()),
      bingos,
      focusAreas,
    };
  });

  // Match assessments: how well each bot's demonstrated level (its accuracy
  // over the same graded moves) suited each human. Accuracy is used rather
  // than the final score so rack luck does not dominate the judgement.
  const ladder = [...BOT_PERSONAS].sort((a, b) => a.rating - b.rating);
  const neighbourBot = (botId: string | null | undefined, direction: 1 | -1) => {
    if (!botId) return undefined;
    const index = ladder.findIndex(bot => bot.id === botId);
    if (index < 0) return undefined;
    return ladder[Math.min(ladder.length - 1, Math.max(0, index + direction))];
  };
  const matchAssessments: MatchAssessment[] = [];
  game.players.forEach((human, humanIndex) => {
    if (human.type !== 'human') return;
    const humanStats = players[humanIndex];
    game.players.forEach((bot, botIndex) => {
      if (bot.type !== 'computer') return;
      const botStats = players[botIndex];
      const gap = humanStats.accuracy - botStats.accuracy;
      const samples = `over ${humanStats.gradedMoves} graded move${humanStats.gradedMoves === 1 ? '' : 's'}`;
      if (humanStats.gradedMoves < 8 || botStats.gradedMoves === 0) {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'insufficient-data',
          headline: `Not enough graded moves to judge the match with ${bot.name}`,
          detail: `Based on only ${humanStats.gradedMoves} graded human move${humanStats.gradedMoves === 1 ? '' : 's'} this game — play a full game and the review can compare accuracy fairly.`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
        });
        return;
      }
      const baseDetail = `Your accuracy was ${humanStats.accuracy} vs ${bot.name}'s ${botStats.accuracy} ${samples}. One game is a small sample — rack luck matters — so treat this as directional.`;
      const nextUp = neighbourBot(bot.botId, 1);
      const nextDown = neighbourBot(bot.botId, -1);
      if (gap >= 13) {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'too-easy',
          headline: `${bot.name} may be too easy for you right now`,
          detail: `${baseDetail}${nextUp && nextUp.id !== bot.botId ? ` Try ${nextUp.name} (${nextUp.skill}, ${nextUp.rating}) for a sterner test.` : ' That is already the top of the ladder — a rematch at full strength is the sterner test.'}`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
          suggestedBotName: nextUp && nextUp.id !== bot.botId ? nextUp.name : undefined,
          suggestedBotSkill: nextUp && nextUp.id !== bot.botId ? nextUp.skill : undefined,
        });
      } else if (gap <= -13) {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'too-strong',
          headline: `${bot.name} is stretching you at the moment`,
          detail: `${baseDetail}${nextDown && nextDown.id !== bot.botId ? ` For a closer game, ${nextDown.name} (${nextDown.skill}, ${nextDown.rating}) sits a rung below — or keep ${bot.name} as a stretch opponent.` : ' Keep this bot as a stretch opponent while you build up.'}`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
          suggestedBotName: nextDown && nextDown.id !== bot.botId ? nextDown.name : undefined,
          suggestedBotSkill: nextDown && nextDown.id !== bot.botId ? nextDown.skill : undefined,
        });
      } else if (gap >= 7) {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'edging-easy',
          headline: `You had the edge on ${bot.name} — closely suited`,
          detail: `${baseDetail}${nextUp && nextUp.id !== bot.botId ? ` If that felt comfortable, ${nextUp.name} is the next rung up.` : ''}`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
          suggestedBotName: nextUp && nextUp.id !== bot.botId ? nextUp.name : undefined,
          suggestedBotSkill: nextUp && nextUp.id !== bot.botId ? nextUp.skill : undefined,
        });
      } else if (gap <= -7) {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'edging-hard',
          headline: `${bot.name} had the edge — a good stretch opponent`,
          detail: `${baseDetail} The gap is small enough that this is a well-judged challenge rather than a mismatch.`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
        });
      } else {
        matchAssessments.push({
          humanIndex,
          botIndex,
          botName: bot.name,
          verdict: 'well-matched',
          headline: `${bot.name} is well suited to your current level`,
          detail: `${baseDetail} Accuracy this close means the bot's demonstrated level matched yours this game.`,
          accuracyGap: gap,
          humanAccuracy: humanStats.accuracy,
          botAccuracy: botStats.accuracy,
        });
      }
    });
  });

  // Timeline: player 1's win chance with best play after each turn (simulation only).
  const timeline: ReviewTimelinePoint[] = [];
  if (basis === 'simulation') {
    timeline.push({ moveIndex: -1, winPct: 50 });
    let lastWinPct = 50;
    for (const turn of turns) {
      if (turn.action === 'play' && turn.bestKey && turn.candidates.length > 0) {
        const best = turn.candidates.find(c => c.key === turn.bestKey);
        if (best && typeof best.win === 'number') {
          const p0Win = turn.playerIndex === 0 ? best.win : 1 - best.win;
          lastWinPct = Math.round(Math.max(0, Math.min(1, p0Win)) * 1000) / 10;
        }
      }
      timeline.push({ moveIndex: turn.moveIndex, winPct: lastWinPct });
    }
  }

  return {
    ...base,
    turns,
    players,
    matchAssessments,
    timeline,
    analyzedAt: Date.now(),
  };
}

type ReviewProgressListener = (completed: number, total: number, label: string) => void;

interface InflightReview {
  promise: Promise<GameReviewData>;
  listeners: Set<ReviewProgressListener>;
}

const inflightReviews = new Map<string, InflightReview>();

/**
 * Dedupe concurrent review computations for the same game (background
 * progression recorder + Game Review page). Progress listeners registered
 * later still receive updates.
 */
export function runGameReviewShared(
  game: GameState,
  onProgress?: ReviewProgressListener,
  shouldCancel?: () => boolean,
): Promise<GameReviewData> {
  const key = `${game.gameId}:${gameSignature(game)}`;
  let entry = inflightReviews.get(key);
  if (!entry) {
    const listeners = new Set<ReviewProgressListener>();
    if (onProgress) listeners.add(onProgress);
    const promise = runGameReview(game, {
      onProgress: (completed, total, label) => {
        for (const listener of listeners) listener(completed, total, label);
      },
      shouldCancel,
    }).finally(() => {
      inflightReviews.delete(key);
    });
    entry = { promise, listeners };
    inflightReviews.set(key, entry);
  } else if (onProgress) {
    entry.listeners.add(onProgress);
  }
  return entry.promise;
}

/**
 * Convert a finished review into the per-move analysis map used by the
 * downloadable report, so Save Report works even when in-play analysis was
 * disabled for the game.
 */
export function reviewAnalyses(review: GameReviewData): Record<number, AnalyzedMove[]> {
  const result: Record<number, AnalyzedMove[]> = {};
  for (const turn of review.turns) {
    if (turn.action !== 'play' || turn.candidates.length === 0) continue;
    result[turn.moveIndex] = turn.candidates.map(candidate => ({
      word: candidate.word,
      score: candidate.score,
      equity: candidate.equity ?? candidate.staticEquity,
      leave: candidate.leave,
      leaveValue: candidate.leaveValue,
      tiles: candidate.placements.length,
    }));
  }
  return result;
}

export function saveReviewCache(data: GameReviewData): void {
  try {
    const key = CACHE_PREFIX + data.gameId;
    // Keep only the most recent game review in the browser cache.
    for (const existing of Object.keys(localStorage)) {
      if (existing.startsWith('nigel_review_v') && existing !== key) {
        localStorage.removeItem(existing);
      }
    }
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // Review cache is an optimisation only; ignore quota/storage errors.
  }
}

export function loadReviewCache(game: GameState): GameReviewData | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + game.gameId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameReviewData;
    if (parsed.version !== REVIEW_VERSION) return null;
    if (parsed.gameSignature !== gameSignature(game)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Build a board grid (with premium squares) from CGP-style board rows. */
export function boardFromRows(rows: string[]): BoardSquare[][] {
  const board = createStandardBoard();
  for (let row = 0; row < 15; row++) {
    const text = rows[row] ?? '';
    for (let col = 0; col < 15; col++) {
      const ch = text[col];
      if (!ch || !/[a-zA-Z]/.test(ch)) continue;
      const tile = ch >= 'a' && ch <= 'z'
        ? createBlankTile()
        : createTile(ch.toUpperCase());
      if (tile.isBlank) {
        // Assigned-blank blank tiles on the board show the chosen letter, score 0.
        board[row][col] = { ...board[row][col], tile: { ...tile, letter: ch.toUpperCase(), score: 0 } };
      } else {
        board[row][col] = { ...board[row][col], tile };
      }
    }
  }
  return board;
}
