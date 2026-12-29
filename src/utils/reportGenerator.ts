import type { GameState, AnalyzedMove } from '../types/GameState';
import type { BoardSquare } from '../types/BoardSquare';
import { createStandardBoard } from '../types/BoardSquare';
import type { BonusType } from '../types/Constants';
import { difficultyDisplayName } from '../types/Player';
import { calculateFinalScores } from '../state/gameReducer';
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
      difficulty: player.type === 'computer' && player.difficulty
        ? difficultyDisplayName(player.difficulty)
        : 'Human',
      score: finalScores.get(player.id) ?? player.score,
      rack: player.rack.map(tile => tile.letter).join(''),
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
      .map(move => ({ word: move.word, score: move.score }))
      .sort((a, b) => a.score - b.score);
  }

  return analyses;
}

function renderPlayerCards(cards: PlayerCardData[]): string {
  return cards.map((card, index) => {
    const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : '';
    return `<div class="glass-card player-card reveal">
      <div class="player-card-header">
        <h3>${medal ? `${medal} ` : ''}${escapeHtml(card.name)}</h3>
        <span class="difficulty-badge">${escapeHtml(card.difficulty)}</span>
      </div>
      <div class="player-score gradient-text">${card.score}</div>
      <div class="player-points">points</div>
      <div class="player-rack">Rack: ${escapeHtml(card.rack)}</div>
    </div>`;
  }).join('');
}

function renderTurnRows(turns: ReportTurn[]): string {
  if (turns.length === 0) {
    return '<div class="turn-empty">No moves recorded</div>';
  }

  return turns.map((turn, index) => {
    const color = ACTION_COLORS[turn.action];
    const label = turn.action.toUpperCase();
    const score = turn.action === 'play' ? `+${turn.score}` : '—';
    return `<div class="turn-row" data-idx="${index}" onclick="selectTurn(${index})">
      <div class="turn-bar" style="background:${color}"></div>
      <div class="turn-num">T${turn.turn}</div>
      <div class="turn-player">${escapeHtml(turn.player)}</div>
      <div class="turn-action"><span style="background:${color}20;color:${color}">${label}</span></div>
      <div class="turn-word">${escapeHtml(turn.word)}</div>
      <div class="turn-score gradient-text">${score}</div>
    </div>`;
  }).join('');
}

function renderStats(stats: ReturnType<typeof buildStats>): string {
  return `<div class="stat-grid">
    <div class="stat-card"><div class="stat-num gradient-text">${stats.totalTurns}</div><div class="stat-label">Turns</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.playCount}</div><div class="stat-label">Plays</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.exchangeCount}</div><div class="stat-label">Exchanges</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.passCount}</div><div class="stat-label">Passes</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.totalScore}</div><div class="stat-label">Points</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.bingos}</div><div class="stat-label">Bingos</div></div>
    <div class="stat-card"><div class="stat-num gradient-text">${stats.highestScore}</div><div class="stat-label">Best Play</div></div>
    <div class="stat-card"><div class="stat-word gradient-text">${escapeHtml(stats.highestWord)}</div><div class="stat-label">Highest Word</div></div>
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
      background: rgba(44, 44, 46, 0.7);
      -webkit-backdrop-filter: blur(16px);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.06);
    }
    .topbar {
      background: rgba(44, 44, 46, 0.7);
      -webkit-backdrop-filter: blur(16px);
      backdrop-filter: blur(16px);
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
      font-size: 9px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.15em;
      color: #875EF7;
    }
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
      <span class="topbar-label">Game Report</span>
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

  <section class="content-section">
    <div class="report-grid">
      <div>
        <h2 class="column-title">Turn Log</h2>
        <div class="turn-log-container">${renderTurnRows(turns)}</div>
        <div class="turn-controls">
          <button type="button" class="nav-btn" onclick="jumpToFirst()"${navDisabled}>First Move</button>
          <button type="button" class="nav-btn" onclick="prevTurn()"${navDisabled}>&larr;</button>
          <button type="button" class="nav-btn" onclick="nextTurn()"${navDisabled}>&rarr;</button>
          <button type="button" class="nav-btn" onclick="jumpToLast()"${navDisabled}>Last Move</button>
          <button type="button" class="nav-btn" onclick="toggleAnalysis()" id="analysisToggleBtn">&#128269; Show Analysis</button>
        </div>
        <div id="analysisPopup" class="analysis-popup">
          <div class="analysis-popup-header">
            <span class="analysis-popup-title">Play Analysis</span>
            <span class="analysis-close" onclick="closeAnalysis()">&#10005;</span>
          </div>
          <div id="analysisContent"></div>
        </div>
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
        <div class="reveal">${renderStats(stats)}</div>
      </div>
    </div>
  </section>

  ${debugLogger.generateHTML()}

  <footer class="footer">Nigel Game Report &copy; ${new Date().getFullYear()}</footer>

  <script>
  (function () {
    var SNAPSHOTS = ${safeJsonForScript(snapshots)};
    var TURNS = ${safeJsonForScript(turns)};
    var ANALYSIS = ${safeJsonForScript(analyses)};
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
      var runner = analysis.length >= 2 ? analysis[analysis.length - 2] : null;
      var ownerLabel = isHuman ? 'Your play' : playerName;
      var playLabel = isHuman ? 'your play' : playerName + "'s play";
      var wordLabel = isHuman ? 'Your word:' : playerName + "'s word:";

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
          '<div>Best play: <strong>' + esc(best ? best.word : '-') + '</strong> for <strong>' + (best ? best.score : 0) + '</strong> pts</div>' +
          (runner ? '<div>2nd best: <strong>' + esc(runner.word) + '</strong> for <strong>' + runner.score + '</strong> pts</div>' : '') +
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
