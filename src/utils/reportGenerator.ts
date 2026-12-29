import type { GameState, AnalyzedMove, MoveGrade } from '../types/GameState';
import type { BoardSquare } from '../types/BoardSquare';
import { createStandardBoard } from '../types/BoardSquare';
import { TOTAL_TILES } from '../types/Constants';
import type { BonusType } from '../types/Constants';
import { playerSkillLabel, playerEmoji, playerTileLetter } from '../types/Player';
import { calculateFinalScores } from '../state/gameReducer';
import { computeWinSharesFromScores } from '../ai/winProbability';
import { evaluateMoveQuality, GRADE_LABELS, topAnalyses } from '../ai/moveGrading';
import { debugLogger } from './DebugLogger';

interface CompactSquare {
  bonus: BonusType;
  letter?: string;
  score?: number;
}

type CompactBoard = CompactSquare[][];

interface ReportTurn {
  turn: number;
  player: string;
  isHuman: boolean;
  action: 'play' | 'exchange' | 'pass';
  word: string;
  score: number;
  isBingo: boolean;
}

interface PlayerCardData {
  name: string;
  difficulty: string;
  score: number;
  rack: string;
  emoji: string;
  letter: string;
}

const ACTION_COLORS: Record<ReportTurn['action'], string> = {
  play: '#34C759',
  exchange: '#FF9500',
  pass: '#8E8E93',
};

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JSON safe for embedding inside an inline <script> block. */
function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function compactBoard(board: BoardSquare[][]): CompactBoard {
  return board.map(row => row.map(square => {
    const cell: CompactSquare = { bonus: square.bonus };
    if (square.tile) {
      cell.letter = square.tile.letter;
      cell.score = square.tile.score;
    }
    return cell;
  }));
}

/**
 * Reconstruct the board after every move from the tile placements recorded on
 * each play. This keeps the report replay accurate without storing expensive
 * full board snapshots during play. Older saved games without placement data
 * fall back to a single final-board snapshot.
 */
function buildReplaySnapshots(gameState: GameState): { snapshots: CompactBoard[]; replayAvailable: boolean } {
  const moves = gameState.moveHistory;
  if (moves.length === 0) {
    return { snapshots: [compactBoard(gameState.board)], replayAvailable: false };
  }

  const hasAllPlacements = moves.every(move => move.action.type !== 'play' || Array.isArray(move.action.placements));
  if (!hasAllPlacements) {
    return { snapshots: [compactBoard(gameState.board)], replayAvailable: false };
  }

  const base = compactBoard(createStandardBoard());
  const placed = new Map<string, { letter: string; score: number }>();
  const snapshots: CompactBoard[] = [];

  for (const move of moves) {
    if (move.action.type === 'play' && move.action.placements) {
      for (const placement of move.action.placements) {
        if (
          Number.isInteger(placement.row) &&
          Number.isInteger(placement.col) &&
          placement.row >= 0 &&
          placement.row < base.length &&
          placement.col >= 0 &&
          placement.col < base[placement.row].length &&
          typeof placement.letter === 'string'
        ) {
          placed.set(`${placement.row},${placement.col}`, {
            letter: placement.letter,
            score: Number.isFinite(placement.score) ? placement.score : 0,
          });
        }
      }
    }

    snapshots.push(base.map((row, rowIndex) => row.map((cell, colIndex) => {
      const tile = placed.get(`${rowIndex},${colIndex}`);
      return tile
        ? { bonus: cell.bonus, letter: tile.letter, score: tile.score }
        : { bonus: cell.bonus };
    })));
  }

  return { snapshots, replayAvailable: true };
}

function isBingoRecord(record: GameState['moveHistory'][number]): boolean {
  if (record.action.type !== 'play') return false;
  if (typeof record.action.isBingo === 'boolean') return record.action.isBingo;
  // Legacy saved games: fall back to the reference report's word-length rule.
  return record.action.word.split(',').some(word => word.trim().length >= 7);
}

function buildTurns(gameState: GameState): ReportTurn[] {
  return gameState.moveHistory.map(record => {
    const player = gameState.players[record.playerIndex];
    let word = '';
    if (record.action.type === 'play') {
      word = record.action.word;
    } else if (record.action.type === 'exchange') {
      word = `${record.action.tileCount} tiles`;
    }
    return {
      turn: record.turnNumber,
      player: player?.name ?? '?',
      isHuman: player?.type === 'human',
      action: record.action.type,
      word,
      score: record.action.type === 'play' ? record.action.score : 0,
      isBingo: isBingoRecord(record),
    };
  });
}

function buildPlayerCards(gameState: GameState): PlayerCardData[] {
  const finalScores = new Map(calculateFinalScores(gameState).map(result => [result.player.id, result.finalScore]));
  return gameState.players
    .map(player => ({
      name: player.name,
      difficulty: playerSkillLabel(player),
      score: finalScores.get(player.id) ?? player.score,
      rack: player.rack.map(tile => tile.letter).join(''),
      emoji: playerEmoji(player),
      letter: playerTileLetter(player),
    }))
    .sort((a, b) => b.score - a.score);
}

function buildStats(turns: ReportTurn[]) {
  let playCount = 0;
  let exchangeCount = 0;
  let passCount = 0;
  let bingos = 0;
  let highestScore = 0;
  let highestWord = '—';
  let totalScore = 0;

  for (const turn of turns) {
    if (turn.action === 'play') {
      playCount += 1;
      totalScore += turn.score;
      if (turn.score > highestScore) {
        highestScore = turn.score;
        highestWord = turn.word;
      }
      if (turn.isBingo) bingos += 1;
    } else if (turn.action === 'exchange') {
      exchangeCount += 1;
    } else {
      passCount += 1;
    }
  }

  return {
    totalTurns: turns.length,
    playCount,
    exchangeCount,
    passCount,
    totalScore,
    bingos,
    highestScore,
    highestWord,
  };
}

function buildAnalysisMap(
  moveHistory: GameState['moveHistory'],
  turnAnalyses: Record<number, AnalyzedMove[]>,
): Record<string, AnalyzedMove[]> {
  const analyses: Record<string, AnalyzedMove[]> = {};

  for (const [key, moves] of Object.entries(turnAnalyses)) {
    const moveIndex = Number(key);
    const record = moveHistory[moveIndex];
    if (
      !Number.isInteger(moveIndex) ||
      !record ||
      record.action.type !== 'play' ||
      !moves ||
      moves.length === 0
    ) {
      continue;
    }
    // The report UI expects candidates sorted ascending by score so the best
    // play is last and the runner-up is second to last.
    analyses[String(moveIndex)] = moves
      .map(move => ({
        word: move.word,
        score: move.score,
        equity: move.equity,
        leave: move.leave,
        leaveValue: move.leaveValue,
        tiles: move.tiles,
      }))
      .sort((a, b) => a.score - b.score || (a.equity ?? 0) - (b.equity ?? 0));
  }

  return analyses;
}

interface MoveReviewRow {
  index: number;
  turn: number;
  playerName: string;
  word: string;
  score: number;
  bestWord: string;
  bestScore: number;
  winLoss: number;
  grade: MoveGrade;
  leave?: string;
  leaveValue?: number;
  playedLeave?: string;
  isBingo: boolean;
  missedBingo: boolean;
  alternatives: AnalyzedMove[];
}

interface PlayerPerformance {
  name: string;
  accuracy: number;
  rating: number;
  avgWinLoss: number;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
  bestMoves: number;
  missedBingos: number;
  avgLeaveValue: number | null;
  analyzedMoves: number;
}

interface WinTimelinePoint {
  label: string;
  pct: number;
}

interface ReportInsights {
  focusName: string;
  timeline: WinTimelinePoint[];
  reviews: MoveReviewRow[];
  performance: PlayerPerformance[];
  missedBingos: number;
  avgLeaveValue: number | null;
  reviewsByIndex: Record<number, MoveReviewRow>;
}

function buildInsights(
  gameState: GameState,
  analyses: Record<string, AnalyzedMove[]>,
  turns: ReportTurn[],
): ReportInsights {
  const players = gameState.players;
  const scores = players.map(() => 0);
  let placed = 0;
  let focusIndex = players.findIndex(player => player.type === 'human');
  if (focusIndex < 0) focusIndex = 0;

  const initialShares = computeWinSharesFromScores(scores, Math.max(0, TOTAL_TILES - placed - 7));
  const timeline: WinTimelinePoint[] = [
    { label: 'Start', pct: Math.round((initialShares[focusIndex] ?? 0) * 100) },
  ];

  const reviews: MoveReviewRow[] = [];
  const reviewsByIndex: Record<number, MoveReviewRow> = {};
  const perf = players.map(player => ({
    name: player.name,
    analyzed: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracies: 0,
    mistakes: 0,
    blunders: 0,
    totalWinLoss: 0,
    missedBingos: 0,
    leaveSum: 0,
    leaveCount: 0,
  }));

  for (let index = 0; index < gameState.moveHistory.length; index++) {
    const record = gameState.moveHistory[index];
    const playerIndex = record.playerIndex;
    const player = players[playerIndex];
    const playerName = player?.name ?? '?';

    if (record.action.type === 'play') {
      const playAction = record.action;
      const analysis = analyses[String(index)];
      if (analysis && analysis.length > 0) {
        const bestOpponentBefore = Math.max(0, ...scores.filter((_score, idx) => idx !== playerIndex));
        const spreadBefore = scores[playerIndex] - bestOpponentBefore;
        const unseenBefore = Math.max(0, TOTAL_TILES - placed - 7);
        const quality = evaluateMoveQuality(
          record.scoreGained,
          analysis,
          spreadBefore,
          unseenBefore,
        );
        const playedAnalysis = analysis.find(
          move => move.word === playAction.word && move.score === record.scoreGained,
        ) ?? analysis.find(move => move.score === record.scoreGained);
        const playedTiles = record.action.placements?.length;
        const missedBingo = !isBingoRecord(record) && analysis.some(move => (move.tiles ?? 0) === 7);

        const review: MoveReviewRow = {
          index,
          turn: record.turnNumber,
          playerName,
          word: playAction.word,
          score: record.scoreGained,
          bestWord: quality.bestWord,
          bestScore: quality.bestScore,
          winLoss: quality.winLoss,
          grade: quality.grade,
          leave: playedAnalysis?.leave,
          leaveValue: playedAnalysis?.leaveValue,
          playedLeave: playedTiles === undefined ? undefined : playedAnalysis?.leave,
          isBingo: isBingoRecord(record),
          missedBingo,
          alternatives: topAnalyses(analysis, 3),
        };
        reviews.push(review);
        reviewsByIndex[index] = review;

        const entry = perf[playerIndex];
        if (entry) {
          entry.analyzed += 1;
          entry.totalWinLoss += quality.winLoss;
          if (quality.grade === 'best') entry.best += 1;
          else if (quality.grade === 'excellent') entry.excellent += 1;
          else if (quality.grade === 'good') entry.good += 1;
          else if (quality.grade === 'inaccuracy') entry.inaccuracies += 1;
          else if (quality.grade === 'mistake') entry.mistakes += 1;
          else if (quality.grade === 'blunder') entry.blunders += 1;
          if (missedBingo) entry.missedBingos += 1;
          if (typeof playedAnalysis?.leaveValue === 'number') {
            entry.leaveSum += playedAnalysis.leaveValue;
            entry.leaveCount += 1;
          }
        }
      }
      scores[playerIndex] += record.scoreGained;
      placed += record.action.placements?.length ?? 0;
    }

    const shares = computeWinSharesFromScores(
      scores,
      Math.max(0, TOTAL_TILES - placed - 7),
    );
    timeline.push({
      label: turns[index]?.turn ? `T${turns[index].turn}` : `#${index + 1}`,
      pct: Math.round((shares[focusIndex] ?? 0) * 100),
    });
  }

  // Final timeline point uses the actual result rather than an estimate.
  const finalScores = calculateFinalScores(gameState);
  if (finalScores.length > 0) {
    const maxFinal = Math.max(...finalScores.map(result => result.finalScore));
    const winners = finalScores.filter(result => result.finalScore === maxFinal);
    const focusId = players[focusIndex]?.id;
    const focusWon = winners.some(result => result.player.id === focusId);
    timeline.push({
      label: 'End',
      pct: focusWon ? Math.round(100 / winners.length) : 0,
    });
  }

  const performance: PlayerPerformance[] = perf.map(entry => {
    const analyzed = entry.analyzed;
    const avgWinLoss = analyzed > 0 ? entry.totalWinLoss / analyzed : 0;
    const accuracy = analyzed > 0
      ? Math.max(0, Math.min(100, Math.round(100 - avgWinLoss * 400)))
      : 0;
    return {
      name: entry.name,
      accuracy,
      rating: Math.round(600 + (accuracy / 100) * 1600),
      avgWinLoss,
      blunders: entry.blunders,
      mistakes: entry.mistakes,
      inaccuracies: entry.inaccuracies,
      bestMoves: entry.best,
      missedBingos: entry.missedBingos,
      avgLeaveValue: entry.leaveCount > 0 ? entry.leaveSum / entry.leaveCount : null,
      analyzedMoves: analyzed,
    };
  });

  const totalMissed = reviews.filter(row => row.missedBingo).length;
  const leaveValues = reviews
    .map(row => row.leaveValue)
    .filter((value): value is number => typeof value === 'number');
  const avgLeaveValue = leaveValues.length > 0
    ? leaveValues.reduce((sum, value) => sum + value, 0) / leaveValues.length
    : null;

  return {
    focusName: players[focusIndex]?.name ?? 'Player',
    timeline,
    reviews,
    performance,
    missedBingos: totalMissed,
    avgLeaveValue,
    reviewsByIndex,
  };
}

const GRADE_SYMBOLS: Record<MoveGrade, string> = {
  best: '★',
  excellent: '✓',
  good: '·',
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};

function renderWinTimeline(insights: ReportInsights): string {
  if (insights.timeline.length === 0) return '';
  const width = 660;
  const height = 150;
  const padX = 12;
  const padY = 12;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;
  const count = insights.timeline.length;
  const points = insights.timeline.map((point, index) => {
    const x = count <= 1 ? padX : padX + (index / (count - 1)) * usableW;
    const y = padY + (1 - point.pct / 100) * usableH;
    return { ...point, x, y };
  });
  const line = points.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area = `M ${points[0].x.toFixed(1)} ${(padY + usableH).toFixed(1)} L ${points
    .map(point => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' L ')} L ${points[count - 1].x.toFixed(1)} ${(padY + usableH).toFixed(1)} Z`;
  const dots = points.map(point =>
    `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="2.6" fill="#875EF7"><title>${escapeHtml(point.label)}: ${point.pct}%</title></circle>`
  ).join('');
  const last = points[count - 1];
  const first = points[0];
  return `<section class="content-section">
    <div class="glass-card insight-card reveal">
      <div class="insight-header">
        <h2 class="column-title">Win Probability — ${escapeHtml(insights.focusName)}</h2>
        <span class="insight-badge">${first.pct}% → ${last.pct}%</span>
      </div>
      <div class="win-timeline-wrap">
        <svg class="win-timeline-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Win probability timeline for ${escapeHtml(insights.focusName)}">
          <line x1="${padX}" x2="${padX + usableW}" y1="${padY + usableH / 2}" y2="${padY + usableH / 2}" stroke="rgba(255,255,255,0.14)" stroke-dasharray="4 4" />
          <path d="${area}" fill="rgba(135,94,247,0.16)" />
          <polyline points="${line}" fill="none" stroke="#875EF7" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
          ${dots}
        </svg>
      </div>
      <div class="insight-axis">
        <span>${escapeHtml(first.label)}</span>
        <span>50%</span>
        <span>${escapeHtml(last.label)}</span>
      </div>
      <p class="insight-note">Estimated from score and tiles remaining; the final point reflects the actual result.</p>
    </div>
  </section>`;
}

function renderMoveReview(insights: ReportInsights): string {
  if (insights.reviews.length === 0) return '';
  const rows = insights.reviews.map(row => {
    const label = GRADE_LABELS[row.grade];
    const winLoss = row.winLoss > 0 ? `${(row.winLoss * 100).toFixed(1)}%` : '—';
    return `<tr class="grade-row-${row.grade}">
      <td>${row.turn}</td>
      <td>${escapeHtml(row.playerName)}</td>
      <td>${escapeHtml(row.word)}${row.isBingo ? ' <span class="review-bingo">BINGO</span>' : ''}</td>
      <td>+${row.score}</td>
      <td>${escapeHtml(row.bestWord || '—')}</td>
      <td>${row.bestScore}</td>
      <td>${winLoss}</td>
      <td><span class="review-grade grade-${row.grade}">${label}</span></td>
    </tr>`;
  }).join('');

  return `<section class="content-section">
    <div class="glass-card insight-card reveal">
      <h2 class="column-title">Move Review</h2>
      <div class="review-table-wrap">
        <table class="review-table">
          <thead>
            <tr><th>Turn</th><th>Player</th><th>Played</th><th>Score</th><th>Best</th><th>Best pts</th><th>Win% lost</th><th>Grade</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  </section>`;
}

function renderPerformance(insights: ReportInsights): string {
  if (insights.performance.length === 0) return '';
  const cards = insights.performance.map(player => {
    if (player.analyzedMoves === 0) {
      return `<div class="glass-card perf-card">
        <h3>${escapeHtml(player.name)}</h3>
        <div class="perf-empty">No analyzed moves</div>
      </div>`;
    }
    return `<div class="glass-card perf-card">
      <div class="perf-card-head">
        <h3>${escapeHtml(player.name)}</h3>
        <span class="perf-rating">~${player.rating}</span>
      </div>
      <div class="perf-accuracy gradient-text">${player.accuracy}%</div>
      <div class="perf-accuracy-label">accuracy · ${player.analyzedMoves} analyzed move${player.analyzedMoves === 1 ? '' : 's'}</div>
      <div class="perf-stats">
        <div><span>Avg win% lost</span><strong>${(player.avgWinLoss * 100).toFixed(1)}%</strong></div>
        <div><span>Mistakes + blunders</span><strong>${player.mistakes + player.blunders}</strong></div>
        <div><span>Best moves</span><strong>${player.bestMoves}</strong></div>
        <div><span>Missed bingos</span><strong>${player.missedBingos}</strong></div>
        <div><span>Avg leave value</span><strong>${player.avgLeaveValue === null ? '—' : player.avgLeaveValue.toFixed(1)}</strong></div>
      </div>
    </div>`;
  }).join('');

  return `<section class="content-section">
    <h2 class="section-title reveal">Performance</h2>
    <div class="perf-grid reveal" style="--perf-cols:${Math.max(1, Math.min(insights.performance.length, 4))}">${cards}</div>
  </section>`;
}

function renderPlayerCards(cards: PlayerCardData[]): string {
  return cards.map((card, index) => {
    const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : '';
    return `<div class="glass-card player-card reveal">
      <div class="player-card-header">
        <span class="player-card-title">
          <span class="char-tile mini" aria-hidden="true"><span class="char-letter">${escapeHtml(card.letter)}</span><span class="char-emoji">${escapeHtml(card.emoji)}</span></span>
          <h3>${medal ? `${medal} ` : ''}${escapeHtml(card.name)}</h3>
        </span>
        <span class="difficulty-badge">${escapeHtml(card.difficulty)}</span>
      </div>
      <div class="player-score gradient-text">${card.score}</div>
      <div class="player-points">points</div>
      <div class="player-rack">Rack: ${escapeHtml(card.rack)}</div>
    </div>`;
  }).join('');
}

function renderTurnRows(
  turns: ReportTurn[],
  reviewsByIndex: Record<number, MoveReviewRow>,
): string {
  if (turns.length === 0) {
    return '<div class="turn-empty">No moves recorded</div>';
  }

  return turns.map((turn, index) => {
    const color = ACTION_COLORS[turn.action];
    const label = turn.action.toUpperCase();
    const score = turn.action === 'play' ? `+${turn.score}` : '—';
    const review = reviewsByIndex[index];
    const grade = review
      ? `<div class="turn-grade grade-${review.grade}" title="${escapeHtml(GRADE_LABELS[review.grade])}${review.winLoss > 0.005 ? ` — ${(review.winLoss * 100).toFixed(1)}% win chance lost` : ''}">${GRADE_SYMBOLS[review.grade]}</div>`
      : '';
    return `<div class="turn-row" data-idx="${index}" onclick="selectTurn(${index})">
      <div class="turn-bar" style="background:${color}"></div>
      <div class="turn-num">T${turn.turn}</div>
      <div class="turn-player">${escapeHtml(turn.player)}</div>
      <div class="turn-action"><span style="background:${color}20;color:${color}">${label}</span></div>
      <div class="turn-word">${escapeHtml(turn.word)}</div>
      ${grade}
      <div class="turn-score gradient-text">${score}</div>
    </div>`;
  }).join('');
}

function renderStats(stats: ReturnType<typeof buildStats>, insights: ReportInsights): string {
  const avgLeave = insights.avgLeaveValue === null ? '—' : insights.avgLeaveValue.toFixed(1);
  return `<div class="stat-grid">
    <div class="stat-card"><div class="stat-num gradient-text">${stats.totalTurns}</div><div class="stat-label">Turns</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.playCount}</div><div class="stat-label">Plays</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.exchangeCount}</div><div class="stat-label">Exchanges</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.passCount}</div><div class="stat-label">Passes</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.totalScore}</div><div class="stat-label">Points</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.bingos}</div><div class="stat-label">Bingos</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.highestScore}</div><div class="stat-label">Best Play</div></div>
    <div class="stat-card"><div class="stat-word gradient-text">${escapeHtml(stats.highestWord)}</div><div class="stat-label">Highest Word</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${insights.missedBingos}</div><div class="stat-label">Missed Bingos</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${avgLeave}</div><div class="stat-label">Avg Leave</div></div>
  </div>`;
}

export function generateReport(
  gameState: GameState,
  endReason: string,
  turnAnalyses: Record<number, AnalyzedMove[]>,
): string {
  const dateStr = new Date().toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const players = gameState.players;
  const turns = buildTurns(gameState);
  const playerCards = buildPlayerCards(gameState);
  const stats = buildStats(turns);
  const analyses = buildAnalysisMap(gameState.moveHistory, turnAnalyses);
  // Analysis sections follow the analyses supplied by the caller (the review
  // screen supplies them even when in-play hints were turned off).
  const analysisOn = Object.keys(analyses).length > 0;
  const insights = buildInsights(gameState, analyses, turns);
  const analysisSection = analysisOn
    ? `${renderMoveReview(insights)}\n  ${renderPerformance(insights)}`
    : '<section class="content-section"><p class="reveal" style="color: var(--muted); font-size: 13px;">No post-game analysis was recorded for this game.</p></section>';
  const reviewMap: Record<string, { grade: string; gradeLabel: string; winLoss: number; bestWord: string; bestScore: number }> = {};
  for (const review of insights.reviews) {
    reviewMap[String(review.index)] = {
      grade: review.grade,
      gradeLabel: GRADE_LABELS[review.grade],
      winLoss: review.winLoss,
      bestWord: review.bestWord,
      bestScore: review.bestScore,
    };
  }
  const { snapshots, replayAvailable } = buildReplaySnapshots(gameState);
  const playerCols = Math.max(1, Math.min(playerCards.length, 4));
  const navDisabled = replayAvailable ? '' : ' disabled';

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nigel — Game Report</title>
  <style>
    :root {
      --board-bg: #1C1C1F;
      --square-bg: #2E2E33;
      --square-border: #4D4D52;
      --tile-bg: #38383D;
      --tile-text: #F2F2F7;
      --tile-shadow: rgba(0, 0, 0, 0.35);
      --tw: #A63838;
      --dw: #8C4D4D;
      --tl: #4080B3;
      --dl: #598099;
      --star: #A685FF;
      --text: #F5F5F7;
      --muted: #98989D;
      --label: #86868B;
    }
    * { box-sizing: border-box; }
    html { background: var(--board-bg); }
    body {
      margin: 0;
      padding: 0;
      background: var(--board-bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .gradient-text {
      background: linear-gradient(135deg, #875EF7, #59ABFA);
      -webkit-background-clip: text;
      background-clip: text;
      -webkit-text-fill-color: transparent;
      color: transparent;
    }
    .glass-card {
      background: rgba(44, 44, 46, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.06);
    }
    .topbar {
      background: rgba(44, 44, 46, 0.92);
      border-bottom: 1px solid rgba(77, 77, 82, 0.3);
    }
    .topbar-inner {
      max-width: 1280px;
      margin: 0 auto;
      padding: 0 20px;
      height: 56px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .topbar-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      color: #875EF7;
    }
    .report-brand { display: inline-flex; align-items: center; gap: 3px; }
    .report-brand span {
      position: relative; width: 18px; height: 18px; border-radius: 3px;
      display: inline-flex; align-items: center; justify-content: center;
      background: linear-gradient(150deg, #fbf5e6, #d9cfb8); color: #22223a;
      font-size: 9px; font-weight: 800; letter-spacing: 0;
      box-shadow: 0 2px 5px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.7);
      transform: rotate(-4deg);
    }
    .report-brand span:nth-child(even) { transform: rotate(4deg); }
    .report-brand small { position: absolute; right: 1px; bottom: 0; font-size: 5px; font-weight: 700; opacity: .65; line-height: 1; }
    .topbar-date { font-size: 12px; color: var(--label); }
    .hero { padding: 40px 20px; text-align: center; }
    .hero h1 {
      font-size: 30px;
      line-height: 1.15;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin: 0 0 8px;
    }
    .hero p { font-size: 14px; color: var(--label); margin: 0; }
    .content-section { max-width: 1280px; margin: 0 auto 40px; padding: 0 20px; }
    .section-title { font-size: 20px; font-weight: 700; margin: 0 0 20px; }
    .column-title { font-size: 18px; font-weight: 700; margin: 0 0 12px; }
    .player-grid { display: grid; grid-template-columns: 1fr; gap: 16px; }
    .player-card { border-radius: 16px; padding: 20px; min-width: 0; }
    .player-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
    }
    .player-card-header h3 {
      font-size: 18px;
      font-weight: 700;
      margin: 0;
      overflow-wrap: anywhere;
    }
    .player-card-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .char-tile {
      position: relative; width: 36px; height: 36px; flex: none; border-radius: 7px;
      display: inline-flex; align-items: center; justify-content: center;
      background: linear-gradient(150deg, #fbf5e6, #d9cfb8); color: #22223a;
      box-shadow: 0 4px 10px rgba(0,0,0,.32), inset 0 1px 0 rgba(255,255,255,.75);
    }
    .char-tile .char-letter { position: absolute; left: 3px; top: 1px; font-size: 8px; font-weight: 800; opacity: .62; line-height: 1; }
    .char-tile .char-emoji { font-size: 21px; line-height: 1; }
    .difficulty-badge {
      flex: none;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(135, 94, 247, 0.12);
      color: #875EF7;
      white-space: nowrap;
    }
    .player-score { font-size: 30px; font-weight: 800; line-height: 1.1; }
    .player-points { font-size: 14px; color: var(--label); margin-top: 4px; }
    .player-rack { font-size: 12px; color: var(--label); margin-top: 8px; }
    .report-grid { display: grid; grid-template-columns: 1fr; gap: 20px; align-items: start; }
    .turn-log-container {
      max-height: 480px;
      overflow-y: auto;
      border-radius: 8px;
      background: #1C1C1F;
      border: 1px solid rgba(77, 77, 82, 0.45);
    }
    .turn-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 10px;
      cursor: pointer;
      transition: background 0.15s;
      font-size: 12px;
      border-bottom: 1px solid var(--square-border);
    }
    .turn-row:hover { background: rgba(135, 94, 247, 0.08); }
    .turn-row.active {
      background: rgba(135, 94, 247, 0.15);
      box-shadow: inset 3px 0 0 #875EF7;
    }
    .turn-bar { width: 3px; min-width: 3px; height: 28px; border-radius: 2px; flex: none; }
    .turn-num { width: 28px; min-width: 28px; font-weight: 700; color: var(--label); }
    .turn-player {
      width: 80px;
      min-width: 80px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .turn-action span {
      font-size: 10px;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 4px;
      white-space: nowrap;
    }
    .turn-word { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .turn-score { width: 40px; min-width: 40px; text-align: right; font-weight: 700; }
    .turn-empty { padding: 16px; text-align: center; font-size: 12px; color: var(--label); }
    .turn-controls { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
    .nav-btn {
      font-size: 11px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 6px;
      cursor: pointer;
      transition: background 0.15s;
      background: var(--square-bg);
      color: var(--muted);
      border: none;
      font-family: inherit;
    }
    .nav-btn:hover:not(:disabled) { background: #875EF7; color: #fff; }
    .nav-btn:disabled { opacity: 0.4; cursor: default; }
    .analysis-popup {
      display: none;
      margin-top: 12px;
      background: var(--tile-bg);
      border-radius: 12px;
      padding: 16px;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
      border: 1px solid var(--square-border);
      width: 100%;
      animation: slideUp 0.25s ease-out;
    }
    .analysis-popup.show { display: block; }
    .analysis-popup-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--square-border);
    }
    .analysis-popup-title { font-size: 14px; font-weight: 700; }
    .analysis-close {
      cursor: pointer;
      font-size: 16px;
      opacity: 0.4;
      transition: opacity 0.15s;
      line-height: 1;
      padding: 2px 6px;
      border-radius: 4px;
    }
    .analysis-close:hover { opacity: 1; background: var(--square-bg); }
    .analysis-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 12px;
    }
    .analysis-title { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    .analysis-rank {
      flex: none;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .analysis-summary { display: flex; align-items: center; gap: 16px; margin-bottom: 12px; }
    .analysis-eff { flex: 1; min-width: 0; }
    .analysis-eff-head {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: var(--label);
      margin-bottom: 4px;
    }
    .analysis-bar-track {
      width: 100%;
      height: 8px;
      border-radius: 999px;
      background: var(--square-bg);
      overflow: hidden;
    }
    .analysis-bar { height: 100%; border-radius: 999px; transition: width 0.3s; }
    .analysis-score { text-align: right; white-space: nowrap; }
    .analysis-score-value { font-size: 20px; font-weight: 800; }
    .analysis-score-label { font-size: 12px; color: var(--label); }
    .analysis-details {
      font-size: 12px;
      color: var(--label);
      padding-top: 12px;
      border-top: 1px solid rgba(77, 77, 82, 0.3);
      display: flex;
      flex-direction: column;
      gap: 4px;
      overflow-wrap: anywhere;
    }
    .analysis-details strong { color: var(--text); }
    #boardView { display: flex; flex-direction: column; align-items: center; }
    .board-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      max-width: 620px;
      margin-bottom: 8px;
    }
    .board-turn-label { font-size: 14px; font-weight: 700; color: var(--label); }
    .board-nav { display: flex; gap: 8px; }
    .board-container {
      display: grid;
      grid-template-columns: repeat(15, 1fr);
      gap: 1.5px;
      background: var(--square-border);
      padding: 1.5px;
      border-radius: 6px;
      max-width: 620px;
      width: 100%;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25);
    }
    .board-cell {
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 7px;
      font-weight: 700;
      text-transform: uppercase;
      position: relative;
      aspect-ratio: 1;
      user-select: none;
      min-height: 0;
    }
    .board-cell[data-bonus="normal"] { background: var(--square-bg); }
    .board-cell[data-bonus="tw"] { background: var(--tw); color: #fff; }
    .board-cell[data-bonus="dw"] { background: var(--dw); color: #fff; }
    .board-cell[data-bonus="tl"] { background: var(--tl); color: #fff; }
    .board-cell[data-bonus="dl"] { background: var(--dl); color: #26262B; }
    .board-cell[data-bonus="star"] { background: var(--star); color: #fff; }
    .tile-piece {
      position: absolute;
      inset: 1px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 4px;
      background: var(--tile-bg);
      color: var(--tile-text);
      box-shadow: 0 1px 3px var(--tile-shadow);
      z-index: 2;
    }
    .tile-letter { font-size: clamp(10px, 2.2vw, 20px); font-weight: 700; }
    .tile-score {
      position: absolute;
      bottom: 1px;
      right: 2px;
      font-size: clamp(5px, 0.9vw, 8px);
      font-weight: 600;
      opacity: 0.7;
    }
    .stats-section-title { font-size: 18px; font-weight: 700; margin: 32px 0 12px; }
    .stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .stat-card {
      background: var(--square-bg);
      border-radius: 8px;
      padding: 10px;
      text-align: center;
      min-width: 0;
    }
    .stat-num { font-size: 20px; font-weight: 800; }
    .stat-word { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stat-label { font-size: 10px; color: var(--label); margin-top: 2px; }
    .insight-card { border-radius: 16px; padding: 20px; }
    .insight-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
    }
    .insight-header .column-title { margin: 0; }
    .insight-badge {
      flex: none;
      font-size: 12px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(135, 94, 247, 0.14);
      color: #A685FF;
      white-space: nowrap;
    }
    .win-timeline-wrap { width: 100%; }
    .win-timeline-svg { width: 100%; height: auto; display: block; overflow: visible; }
    .insight-axis {
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: var(--label);
      margin-top: 2px;
    }
    .insight-note { margin: 8px 0 0; font-size: 11px; color: var(--label); }
    .turn-grade {
      width: 18px;
      min-width: 18px;
      text-align: center;
      font-size: 10px;
      font-weight: 800;
      line-height: 1;
      flex: none;
    }
    .grade-best { color: #34C759; }
    .grade-excellent { color: #59ABFA; }
    .grade-good { color: #A0A0A8; }
    .grade-inaccuracy { color: #FF9500; }
    .grade-mistake { color: #FF6B35; }
    .grade-blunder { color: #FF3B30; }
    .review-table-wrap { overflow-x: auto; }
    .review-table { width: 100%; border-collapse: collapse; font-size: 12px; }
    .review-table th {
      text-align: left;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--label);
      padding: 6px 8px;
      border-bottom: 1px solid rgba(77, 77, 82, 0.45);
      white-space: nowrap;
    }
    .review-table td {
      padding: 7px 8px;
      border-bottom: 1px solid rgba(77, 77, 82, 0.22);
      white-space: nowrap;
    }
    .review-table tr:last-child td { border-bottom: none; }
    .review-grade {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.06);
    }
    .review-bingo {
      font-size: 9px;
      font-weight: 800;
      color: #FF2D55;
      margin-left: 4px;
    }
    .perf-grid { display: grid; grid-template-columns: 1fr; gap: 14px; }
    .perf-card { border-radius: 16px; padding: 18px; min-width: 0; }
    .perf-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .perf-card h3 { margin: 0; font-size: 16px; font-weight: 700; overflow-wrap: anywhere; }
    .perf-rating {
      flex: none;
      font-size: 12px;
      font-weight: 700;
      color: #A685FF;
      background: rgba(135, 94, 247, 0.12);
      padding: 3px 8px;
      border-radius: 999px;
    }
    .perf-accuracy { font-size: 30px; font-weight: 800; line-height: 1.1; }
    .perf-accuracy-label { font-size: 11px; color: var(--label); margin-top: 2px; }
    .perf-empty { font-size: 12px; color: var(--label); margin-top: 8px; }
    .perf-stats {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 12px;
      margin-top: 12px;
      font-size: 11px;
    }
    .perf-stats div { display: flex; justify-content: space-between; gap: 8px; }
    .perf-stats span { color: var(--label); }
    .perf-stats strong { font-weight: 700; }
    .analysis-details .analysis-grade {
      margin-top: 6px;
      font-weight: 700;
    }
    .reveal { opacity: 0; transform: translateY(16px); transition: opacity 0.5s, transform 0.5s; }
    .reveal.visible { opacity: 1; transform: translateY(0); }
    .footer {
      border-top: 1px solid rgba(77, 77, 82, 0.3);
      padding: 24px 0;
      margin-top: 40px;
      text-align: center;
      font-size: 12px;
      color: var(--label);
    }
    @keyframes slideUp {
      from { opacity: 0; transform: translateY(12px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @media (min-width: 768px) {
      .player-grid { grid-template-columns: repeat(var(--player-cols, 4), minmax(0, 1fr)); }
      .perf-grid { grid-template-columns: repeat(var(--perf-cols, 4), minmax(0, 1fr)); }
      .hero h1 { font-size: 36px; }
    }
    @media (min-width: 769px) {
      .report-grid { grid-template-columns: 360px 1fr; }
    }
  </style>
</head>
<body>
  <nav class="topbar">
    <div class="topbar-inner">
      <span class="topbar-label"><span class="report-brand" aria-hidden="true"><span>N<small>1</small></span><span>I<small>1</small></span><span>G<small>2</small></span><span>E<small>1</small></span><span>L<small>1</small></span></span>Game Report</span>
      <span class="topbar-date">${escapeHtml(dateStr)}</span>
    </div>
  </nav>

  <section class="hero reveal" id="hero">
    <h1>Game Report</h1>
    <p>${turns.length} turn${turns.length === 1 ? '' : 's'} &middot; ${players.length} player${players.length === 1 ? '' : 's'} &middot; ${escapeHtml(endReason)}</p>
  </section>

  <section class="content-section">
    <h2 class="section-title reveal">Final Scores</h2>
    <div class="player-grid reveal" style="--player-cols:${playerCols}">${renderPlayerCards(playerCards)}</div>
  </section>

  ${renderWinTimeline(insights)}

  <section class="content-section">
    <div class="report-grid">
      <div>
        <h2 class="column-title">Turn Log</h2>
        <div class="turn-log-container">${renderTurnRows(turns, insights.reviewsByIndex)}</div>
        <div class="turn-controls">
          <button type="button" class="nav-btn" onclick="jumpToFirst()"${navDisabled}>First Move</button>
          <button type="button" class="nav-btn" onclick="prevTurn()"${navDisabled}>&larr;</button>
          <button type="button" class="nav-btn" onclick="nextTurn()"${navDisabled}>&rarr;</button>
          <button type="button" class="nav-btn" onclick="jumpToLast()"${navDisabled}>Last Move</button>
          ${analysisOn ? '<button type="button" class="nav-btn" onclick="toggleAnalysis()" id="analysisToggleBtn">&#128269; Show Analysis</button>' : ''}
        </div>
        ${analysisOn ? `<div id="analysisPopup" class="analysis-popup">
          <div class="analysis-popup-header">
            <span class="analysis-popup-title">Play Analysis</span>
            <span class="analysis-close" onclick="closeAnalysis()">&#10005;</span>
          </div>
          <div id="analysisContent"></div>
        </div>` : ''}
      </div>

      <div>
        <div id="boardView">
          <div class="board-header">
            <span id="turnLabel" class="board-turn-label">${replayAvailable ? `Turn 1 of ${snapshots.length}` : 'Final board'}</span>
            <div class="board-nav">
              <button type="button" class="nav-btn" id="boardPrevBtn" onclick="prevTurn()"${navDisabled}>&larr; Prev</button>
              <button type="button" class="nav-btn" id="boardNextBtn" onclick="nextTurn()"${navDisabled}>Next &rarr;</button>
            </div>
          </div>
          <div id="boardContainer" class="board-container"></div>
        </div>

        <h2 class="stats-section-title reveal">Statistics</h2>
        <div class="reveal">${renderStats(stats, insights)}</div>
      </div>
    </div>
  </section>

  ${analysisSection}

  ${debugLogger.generateHTML()}

  <footer class="footer">Nigel Game Report &copy; ${new Date().getFullYear()}</footer>

  <script>
  (function () {
    var SNAPSHOTS = ${safeJsonForScript(snapshots)};
    var TURNS = ${safeJsonForScript(turns)};
    var ANALYSIS = ${safeJsonForScript(analyses)};
    var REVIEW = ${safeJsonForScript(reviewMap)};
    var REPLAY_AVAILABLE = ${replayAvailable ? 'true' : 'false'};
    var analysisEnabled = false;
    var bonusLabels = { tripleWord: 'TW', doubleWord: 'DW', tripleLetter: 'TL', doubleLetter: 'DL', center: '★', normal: '' };
    var bonusClasses = { tripleWord: 'tw', doubleWord: 'dw', tripleLetter: 'tl', doubleLetter: 'dl', center: 'star', normal: 'normal' };
    var currentIdx = 0;

    function esc(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function buildBoard(idx) {
      var board = SNAPSHOTS[idx] || SNAPSHOTS[SNAPSHOTS.length - 1] || [];
      var html = '';
      for (var r = 0; r < 15; r++) {
        for (var c = 0; c < 15; c++) {
          var sq = (board[r] && board[r][c]) || {};
          var bonus = bonusClasses[sq.bonus] || 'normal';
          var label = bonusLabels[sq.bonus] || '';
          var tileHTML = '';
          if (sq.letter) {
            tileHTML = '<div class="tile-piece"><span class="tile-letter">' + esc(sq.letter) + '</span><span class="tile-score">' + esc(sq.score) + '</span></div>';
          }
          html += '<div class="board-cell" data-bonus="' + bonus + '">' + label + tileHTML + '</div>';
        }
      }
      return html;
    }

    function closeAnalysis() {
      var popup = document.getElementById('analysisPopup');
      if (popup) popup.classList.remove('show');
    }

    function renderAnalysis(idx) {
      var popup = document.getElementById('analysisPopup');
      var content = document.getElementById('analysisContent');
      if (!popup || !content) return;
      if (!analysisEnabled || !REPLAY_AVAILABLE) { closeAnalysis(); return; }
      var turn = TURNS[idx];
      var analysis = ANALYSIS[idx];
      if (!turn || turn.action !== 'play' || !analysis || analysis.length === 0) {
        popup.classList.remove('show');
        return;
      }

      var word = turn.word || '-';
      var playerScore = turn.score || 0;
      var playerName = turn.player || 'Player';
      var isHuman = !!turn.isHuman;
      var best = analysis[analysis.length - 1];
      var bestScore = best ? best.score : 0;
      var rank = 1;
      for (var i = 0; i < analysis.length; i++) {
        if (analysis[i].score >= playerScore) { rank = i + 1; break; }
      }
      var pct = bestScore > 0 ? Math.min(100, Math.round((playerScore / bestScore) * 100)) : 0;
      var barColor = pct >= 90 ? '#34C759' : (pct >= 50 ? '#FF9500' : '#FF3B30');
      var ownerLabel = isHuman ? 'Your play' : playerName;
      var playLabel = isHuman ? 'your play' : playerName + "'s play";
      var wordLabel = isHuman ? 'Your word:' : playerName + "'s word:";
      var alternatives = [];
      for (var ai = analysis.length - 1; ai >= 0 && alternatives.length < 3; ai--) {
        var candidateMove = analysis[ai];
        var duplicate = false;
        for (var aj = 0; aj < alternatives.length; aj++) {
          if (alternatives[aj].word === candidateMove.word && alternatives[aj].score === candidateMove.score) { duplicate = true; break; }
        }
        if (!duplicate) alternatives.push(candidateMove);
      }
      var altLabels = ['Best play', '2nd best', '3rd best'];
      var altHtml = '';
      for (var a = 0; a < alternatives.length; a++) {
        var alt = alternatives[a];
        var leaveText = alt.leave ? ' · leave ' + esc(alt.leave) : '';
        altHtml += '<div>' + altLabels[a] + ': <strong>' + esc(alt.word) + '</strong> for <strong>' + alt.score + '</strong> pts' + leaveText + '</div>';
      }
      var review = REVIEW[idx];
      var reviewHtml = review
        ? '<div class="analysis-grade grade-' + review.grade + '">' + esc(review.gradeLabel) + (review.winLoss > 0.005 ? ' · ' + (review.winLoss * 100).toFixed(1) + '% win chance lost' : '') + '</div>'
        : '';

      var html = '' +
        '<div class="analysis-top">' +
          '<span class="analysis-title">' + esc(ownerLabel) + '</span>' +
          '<span class="analysis-rank" style="background:' + barColor + '20;color:' + barColor + '">#' + rank + ' of ' + analysis.length + '</span>' +
        '</div>' +
        '<div class="analysis-summary">' +
          '<div class="analysis-eff">' +
            '<div class="analysis-eff-head"><span>Effectiveness</span><span>' + pct + '%</span></div>' +
            '<div class="analysis-bar-track"><div class="analysis-bar" style="width:' + pct + '%;background:' + barColor + '"></div></div>' +
          '</div>' +
          '<div class="analysis-score"><div class="analysis-score-value gradient-text">+' + playerScore + '</div><div class="analysis-score-label">' + esc(playLabel) + '</div></div>' +
        '</div>' +
        '<div class="analysis-details">' +
          '<div>' + esc(wordLabel) + ' <strong>' + esc(word) + '</strong></div>' +
          altHtml +
          reviewHtml +
        '</div>';

      content.innerHTML = html;
      popup.classList.add('show');
    }

    function toggleAnalysis() {
      analysisEnabled = !analysisEnabled;
      var btn = document.getElementById('analysisToggleBtn');
      if (btn) btn.textContent = analysisEnabled ? '✓ Analysis' : '🔍 Show Analysis';
      if (analysisEnabled) { renderAnalysis(currentIdx); }
      else { closeAnalysis(); }
    }

    function selectTurn(idx) {
      if (!SNAPSHOTS || idx < 0 || idx >= SNAPSHOTS.length) return;
      currentIdx = REPLAY_AVAILABLE ? idx : 0;
      var boardEl = document.getElementById('boardContainer');
      if (boardEl) boardEl.innerHTML = buildBoard(currentIdx);
      var label = document.getElementById('turnLabel');
      if (label) {
        label.textContent = REPLAY_AVAILABLE
          ? 'Turn ' + (idx + 1) + ' of ' + SNAPSHOTS.length
          : 'Final board';
      }
      var rows = document.querySelectorAll('.turn-row');
      for (var i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('active', REPLAY_AVAILABLE && i === idx);
      }
      renderAnalysis(idx);
      var hero = document.getElementById('hero');
      if (hero && hero.scrollIntoView) {
        hero.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function jumpToFirst() { if (REPLAY_AVAILABLE) selectTurn(0); }
    function jumpToLast() { if (REPLAY_AVAILABLE) selectTurn(SNAPSHOTS.length - 1); }
    function prevTurn() { if (REPLAY_AVAILABLE) selectTurn(currentIdx - 1); }
    function nextTurn() { if (REPLAY_AVAILABLE) selectTurn(currentIdx + 1); }

    window.selectTurn = selectTurn;
    window.jumpToFirst = jumpToFirst;
    window.jumpToLast = jumpToLast;
    window.prevTurn = prevTurn;
    window.nextTurn = nextTurn;
    window.toggleAnalysis = toggleAnalysis;
    window.closeAnalysis = closeAnalysis;

    selectTurn(0);

    if (typeof IntersectionObserver === 'undefined') {
      document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('visible'); });
    } else {
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            observer.unobserve(entry.target);
          }
        });
      }, { threshold: 0.1 });
      document.querySelectorAll('.reveal').forEach(function (el) { observer.observe(el); });
    }
  })();
  </script>
</body>
</html>`;
}

export function downloadReport(html: string): void {
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nigel-report-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.html`;
  a.click();
  URL.revokeObjectURL(url);
}
