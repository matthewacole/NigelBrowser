import type { GameState } from '../types/GameState';

export interface LastMoveInfo {
  /** Stable key that changes whenever a new move is committed. */
  key: string;
  playerIndex: number;
  playerName: string;
  isComputer: boolean;
  actionType: 'play' | 'exchange' | 'pass';
  placements: { row: number; col: number }[];
  word: string;
  score: number;
  /** Human-readable one-line description for tickers and announcements. */
  summary: string;
}

/** Describe the most recent move in a game, or null before the first move. */
export function getLastMoveInfo(game: GameState): LastMoveInfo | null {
  const history = game.moveHistory;
  if (history.length === 0) return null;
  const record = history[history.length - 1];
  const player = game.players[record.playerIndex];
  const playerName = player?.name ?? 'Player';
  const isComputer = player?.type === 'computer';
  const key = `${game.gameId}:${history.length}:${record.turnNumber}:${record.playerIndex}:${record.action.type}`;
  const action = record.action;

  if (action.type === 'play') {
    const placements = (action.placements ?? []).map(p => ({ row: p.row, col: p.col }));
    return {
      key,
      playerIndex: record.playerIndex,
      playerName,
      isComputer,
      actionType: 'play',
      placements,
      word: action.word,
      score: action.score,
      summary: `${playerName} played ${action.word} +${action.score}`,
    };
  }

  if (action.type === 'exchange') {
    return {
      key,
      playerIndex: record.playerIndex,
      playerName,
      isComputer,
      actionType: 'exchange',
      placements: [],
      word: '',
      score: 0,
      summary: `${playerName} exchanged ${action.tileCount} tile${action.tileCount === 1 ? '' : 's'}`,
    };
  }

  return {
    key,
    playerIndex: record.playerIndex,
    playerName,
    isComputer,
    actionType: 'pass',
    placements: [],
    word: '',
    score: 0,
    summary: `${playerName} passed`,
  };
}
