import type { AnalyzedMove, GameState, MoveSnapshot, RecordedMove } from '../types/GameState';
import type { EnginePlay, SolverCandidate } from '../types/AI';
import { solverManager } from '../solver/SolverManager';
import { rankCandidates } from '../ai/AIPolicy';
import { leaveValueForCandidate, computeLeaveValue } from '../ai/leave';
import { createBlankTile, createTile } from '../types/Tile';
import { createStandardBoard, type BoardSquare } from '../types/BoardSquare';
import { hashString } from '../utils/random';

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
  /** Play moves that were actually graded. */
  gradedMoves: number;
  totalPlayMoves: number;
  classCounts: ReviewClassCounts;
  /** Moves that matched the engine's top play (best/great/brilliant). */
  engineChoices: number;
  totalWinLoss: number;
  totalSpreadLoss: number;
  avgWinLoss: number;
  totalEquityLoss: number;
  avgEquityLoss: number;
  accuracy: number;
}

export interface ReviewTimelinePoint {
  moveIndex: number;
  /** Player 1 (index 0) win chance with best play after this turn, in percent. */
  winPct: number;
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
  timeline: ReviewTimelinePoint[];
  analyzedAt: number;
  settings: { topK: number; plies: number | null; maxMs: number };
}

export const REVIEW_VERSION = 2;
const TOP_K = 3;
const REVIEW_PLIES = 3;
const REVIEW_MAX_MS = 1400;
const REVIEW_ITERATIONS = 600;
const CACHE_PREFIX = 'nigel_review_v2_';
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
      turns.push(buildUngradedTurn(move, moveIndex, basis, move.action.type === 'exchange' ? 'Exchange' : 'Pass', snapshot));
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
    });
    options.onProgress?.(completed, playTurns.length, `Analyzed turn ${move.turnNumber}`);
  }

  // Player summaries.
  const players: ReviewPlayerStats[] = game.players.map((_player, playerIndex) => {
    const counts = emptyClassCounts();
    let gradedMoves = 0;
    let totalPlayMoves = 0;
    let engineChoices = 0;
    let totalWinLoss = 0;
    let totalSpreadLoss = 0;
    let totalEquityLoss = 0;
    let accuracySum = 0;
    for (const turn of turns) {
      if (turn.playerIndex !== playerIndex || turn.action !== 'play') continue;
      totalPlayMoves++;
      if (turn.ungraded || !turn.moveClass) continue;
      gradedMoves++;
      counts[turn.moveClass]++;
      if (turn.moveClass === 'best' || turn.moveClass === 'great' || turn.moveClass === 'brilliant') {
        engineChoices++;
      }
      totalWinLoss += turn.winLoss;
      totalSpreadLoss += turn.spreadLoss;
      totalEquityLoss += turn.equityLoss;
      accuracySum += basis === 'static'
        ? staticAccuracyFromLoss(turn.equityLoss)
        : Math.max(0, 100 - (turn.winLoss / 0.12) * 100);
    }
    return {
      playerIndex,
      gradedMoves,
      totalPlayMoves,
      classCounts: counts,
      engineChoices,
      totalWinLoss,
      totalSpreadLoss,
      avgWinLoss: gradedMoves > 0 ? totalWinLoss / gradedMoves : 0,
      totalEquityLoss,
      avgEquityLoss: gradedMoves > 0 ? totalEquityLoss / gradedMoves : 0,
      accuracy: gradedMoves > 0 ? Math.round(accuracySum / gradedMoves) : 0,
    };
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
    timeline,
    analyzedAt: Date.now(),
  };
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
