import type { BoardSquare } from './BoardSquare';
import type { Player } from './Player';
import type { Tile } from './Tile';
import { createStandardBoard } from './BoardSquare';
import { TileBag } from '../engine/TileBag';

export type GamePhase = 'setup' | 'playing' | 'gameOver';

export interface RecordedTilePlacement {
  row: number;
  col: number;
  letter: string;
  score: number;
  /** True when the tile was played as a blank (letter is the chosen letter). */
  isBlank?: boolean;
}

export type TurnActionRecord =
  | {
      type: 'play';
      word: string;
      score: number;
      /** Authoritative bingo flag for new games; absent in older saved games. */
      isBingo?: boolean;
      /** Tiles placed by this move, used to reconstruct boards for report replay. */
      placements?: RecordedTilePlacement[];
      /** Play direction, used to rebuild the Wolges play for game review. */
      direction?: 'horizontal' | 'vertical';
    }
  | { type: 'exchange'; tileCount: number; /** Letters exchanged (blank = '?'); absent in older saved games. */ tiles?: string[] }
  | { type: 'pass' };

/** Pre-move position captured for the post-game review. */
export interface MoveSnapshot {
  /** Board rows (15 lowercase rows) immediately before the move. */
  rows: string[];
  /** Mover's rack letters before the move. */
  rack: string[];
  /** Every player's score before the move, in player order. */
  scores: number[];
  bagCount: number;
  /** Passes and exchanges since the last scoring play. */
  zeroTurns: number;
}

export interface RecordedMove {
  playerIndex: number;
  action: TurnActionRecord;
  scoreGained: number;
  turnNumber: number;
  /** Absent in games saved before the review feature existed. */
  snapshot?: MoveSnapshot;
}

export interface AnalyzedMove {
  word: string;
  score: number;
  equity?: number;
  leave?: string;
  leaveValue?: number;
  /** Number of newly placed tiles (7 means a bingo). */
  tiles?: number;
}

export type MoveGrade = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface MoveFeedback {
  moveIndex: number;
  playerIndex: number;
  grade: MoveGrade;
  winLoss: number;
  bestWord: string;
  bestScore: number;
  playedWord: string;
  playedScore: number;
  playedLeave?: string;
}

export interface GameState {
  board: BoardSquare[][];
  players: Player[];
  currentPlayerIndex: number;
  bag: TileBag;
  moveHistory: RecordedMove[];
  phase: GamePhase;
  turnNumber: number;
  /** Distinguishes games so async worker results from an old game can be ignored. */
  gameId: string;
  /** Passes and exchanges since the last scoring play. */
  scorelessTurns: number;
  /**
   * Chosen at game setup: when false, no hints, best-move feedback or
   * post-game engine analysis are shown for this game. Missing means true
   * (legacy saved games).
   */
  analysisEnabled?: boolean;
}

export function createInitialGameState(): GameState {
  return {
    board: createStandardBoard(),
    players: [],
    currentPlayerIndex: 0,
    bag: new TileBag(),
    moveHistory: [],
    phase: 'setup',
    turnNumber: 0,
    gameId: crypto.randomUUID(),
    scorelessTurns: 0,
    analysisEnabled: true,
  };
}

export function getCurrentPlayer(state: GameState): Player {
  return state.players[state.currentPlayerIndex];
}

export function getIsFirstMove(state: GameState): boolean {
  return state.board[7][7].tile === null;
}
