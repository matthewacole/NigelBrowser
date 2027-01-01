import type { GameState, AnalyzedMove, MoveFeedback, MoveSnapshot } from '../types/GameState';
import type { Player } from '../types/Player';
import type { Move } from '../types/Move';
import { TileBag } from '../engine/TileBag';
import { createInitialGameState } from '../types/GameState';
import { RACK_SIZE, SCORELESS_TURNS_PER_PLAYER } from '../types/Constants';
import { createStandardBoard } from '../types/BoardSquare';
import { debugLogger, type DebugCategory } from '../utils/DebugLogger';
import { createRng, randomSeed } from '../utils/random';
import { boardToRows } from '../utils/boardRows';

function cloneBoardRows(board: GameState['board']): GameState['board'] {
  return board.map(row => row.slice());
}

function captureMoveSnapshot(game: GameState): MoveSnapshot {
  const player = game.players[game.currentPlayerIndex];
  return {
    rows: boardToRows(game.board),
    rack: player ? player.rack.map(tile => tile.letter) : [],
    scores: game.players.map(p => p.score),
    bagCount: game.bag.count,
    zeroTurns: game.scorelessTurns,
  };
}

/**
 * Clone only the mutable parts of the game. Board squares are treated as
 * immutable values (a changed square is replaced, not mutated) so we avoid
 * deep-cloning all 225 squares, tile objects, and move history on every turn.
 */
function cloneGameState(state: GameState): GameState {
  return {
    ...state,
    board: cloneBoardRows(state.board),
    players: state.players.map(player => ({ ...player, rack: player.rack.slice() })),
    bag: state.bag.clone(),
    moveHistory: state.moveHistory.slice(),
  };
}

export type GameAction =
  | { type: 'NEW_GAME'; players: Player[]; seed?: number; quiet?: boolean; analysisEnabled?: boolean }
  | { type: 'LOAD_GAME'; state: GameState }
  | { type: 'COMMIT_MOVE'; move: Move }
  | { type: 'EXCHANGE_TILES'; tileIds: string[] }
  | { type: 'PASS' }
  | { type: 'FORFEIT' }
  | { type: 'SHUFFLE_RACK' }
  | { type: 'FINISH_GAME' }
  | { type: 'CHECK_GAME_OVER' }
  | { type: 'SET_ERROR'; message: string }
  | { type: 'SET_ANALYSIS'; moveIndex: number; moves: AnalyzedMove[] }
  | { type: 'SET_MOVE_FEEDBACK'; feedback: MoveFeedback | null }
  | { type: 'CLEAR_GAME' };

export interface UIState {
  isAIThinking: boolean;
  aiThinkingPlayerIndex: number | null;
  errorMessage: string | null;
  lastMoveDescription: string | null;
  showBingoConfetti: boolean;
  bingoScore: number;
  showGameOver: boolean;
  winners: { player: Player; finalScore: number }[];
  /** Keyed by zero-based index in game.moveHistory. */
  turnAnalyses: Record<number, AnalyzedMove[]>;
  savedReportURL: string | null;
  showGameLogPrompt: boolean;
  lastPlacedTilePositions: { row: number; col: number }[];
  lastMoveFeedback: MoveFeedback | null;
}

export const initialUIState: UIState = {
  isAIThinking: false,
  aiThinkingPlayerIndex: null,
  errorMessage: null,
  lastMoveDescription: null,
  showBingoConfetti: false,
  bingoScore: 0,
  showGameOver: false,
  winners: [],
  turnAnalyses: {},
  savedReportURL: null,
  showGameLogPrompt: false,
  lastPlacedTilePositions: [],
  lastMoveFeedback: null,
};

export type AppState = {
  game: GameState;
  ui: UIState;
  /** Simulation/batch states skip expensive debug logging and localStorage writes. */
  quiet: boolean;
};

export const initialAppState: AppState = {
  game: createInitialGameState(),
  ui: initialUIState,
  quiet: false,
};

function advanceTurnInPlace(game: GameState): void {
  game.currentPlayerIndex = (game.currentPlayerIndex + 1) % game.players.length;
  if (game.currentPlayerIndex === 0) {
    game.turnNumber += 1;
  }
}

export function checkGameOver(state: GameState): boolean {
  if (state.players.length === 0) return false;
  if (state.players.some(player => player.rack.length === 0 && state.bag.isEmpty)) return true;
  if (state.players.every(p => p.consecutivePasses >= 1)) return true;
  return state.scorelessTurns >= SCORELESS_TURNS_PER_PLAYER * state.players.length;
}

export function calculateFinalScores(state: GameState): { player: Player; finalScore: number; adjustment: number }[] {
  const results: { player: Player; finalScore: number; adjustment: number }[] = [];
  const finisher = state.players.find(p => p.rack.length === 0);
  for (const player of state.players) {
    const rackValue = player.rack.reduce((sum, t) => sum + t.score, 0);
    let adjustment = 0;
    if (finisher) {
      if (player.id === finisher.id) {
        for (const other of state.players) {
          if (other.id !== player.id) adjustment += other.rack.reduce((s, t) => s + t.score, 0);
        }
      } else {
        adjustment = -rackValue;
      }
    } else {
      adjustment = -rackValue;
    }
    results.push({ player, finalScore: player.score + adjustment, adjustment });
  }
  return results;
}

function sortedWinners(state: GameState): { player: Player; finalScore: number }[] {
  return calculateFinalScores(state)
    .map(r => ({ player: r.player, finalScore: r.finalScore }))
    .sort((a, b) => b.finalScore - a.finalScore);
}

function normalizeLoadedGame(loaded: GameState): GameState {
  const rawBag = loaded.bag as unknown as { _tiles?: GameState['bag']['tiles']; tiles?: GameState['bag']['tiles'] } | undefined;
  const tiles = rawBag?._tiles ?? rawBag?.tiles ?? [];
  const normalized: GameState = {
    ...loaded,
    players: (loaded.players ?? []).map(p => ({ ...p, rack: p.rack ?? [], consecutivePasses: p.consecutivePasses ?? 0 })),
    bag: TileBag.fromJSON([...tiles]),
    moveHistory: (loaded.moveHistory ?? []).map(move => {
      const snapshot = move.snapshot;
      if (!snapshot?.rows) return move;
      // Snapshots saved before blank support encoded every board tile in
      // lowercase (natural and blank alike). New snapshots use uppercase for
      // natural tiles and lowercase only for assigned blanks, so a legacy
      // all-lowercase snapshot can be safely upgraded.
      const hasLower = snapshot.rows.some(row => /[a-z]/.test(row));
      const hasUpper = snapshot.rows.some(row => /[A-Z]/.test(row));
      if (!hasLower || hasUpper) return move;
      return { ...move, snapshot: { ...snapshot, rows: snapshot.rows.map(row => row.toUpperCase()) } };
    }),
    gameId: loaded.gameId ?? crypto.randomUUID(),
    scorelessTurns: loaded.scorelessTurns ?? 0,
    analysisEnabled: loaded.analysisEnabled !== false,
  };
  delete (normalized as unknown as Record<string, unknown>).boardSnapshots;
  return normalized;
}

export function gameReducer(state: AppState, action: GameAction): AppState {
  const log = (turnNum: number, playerName: string, category: DebugCategory, message: string, data?: Record<string, unknown>) => {
    if (!state.quiet) debugLogger.log(turnNum, playerName, category, message, data);
  };

  switch (action.type) {
    case 'NEW_GAME': {
      const rng = createRng(action.seed ?? randomSeed());
      const bag = new TileBag(undefined, rng);
      const players = action.players.map(p => {
        const rack = bag.draw(RACK_SIZE);
        return { ...p, rack, score: 0, consecutivePasses: 0 };
      });
      return {
        game: {
          board: createStandardBoard(),
          players,
          currentPlayerIndex: 0,
          bag,
          moveHistory: [],
          phase: 'playing',
          turnNumber: 1,
          gameId: crypto.randomUUID(),
          scorelessTurns: 0,
          analysisEnabled: action.analysisEnabled !== false,
        },
        ui: { ...initialUIState },
        quiet: action.quiet ?? false,
      };
    }

    case 'LOAD_GAME': {
      return { game: normalizeLoadedGame(action.state), ui: { ...initialUIState }, quiet: false };
    }

    case 'COMMIT_MOVE': {
      const newGame = cloneGameState(state.game);
      const playerIndex = newGame.currentPlayerIndex;
      const player = newGame.players[playerIndex];
      const move = action.move;
      const snapshot = captureMoveSnapshot(newGame);

      player.score += move.score;
      player.consecutivePasses = 0;
      newGame.scorelessTurns = 0;

      for (const pt of move.tiles) {
        if (newGame.board[pt.row][pt.col].tile === null) {
          newGame.board[pt.row][pt.col] = { ...newGame.board[pt.row][pt.col], tile: pt.tile };
        }
        const rackIdx = player.rack.findIndex(t => t.id === pt.tile.id);
        if (rackIdx >= 0) player.rack.splice(rackIdx, 1);
      }

      const tilesUsed = move.tileCount;
      const tilesToDraw = Math.min(tilesUsed, newGame.bag.count);
      const drawn = newGame.bag.draw(tilesToDraw);
      player.rack.push(...drawn);

      if (player.rack.length > RACK_SIZE) {
        const excess = player.rack.length - RACK_SIZE;
        log(newGame.turnNumber, player.name, 'ERROR', `Rack exceeded ${RACK_SIZE} tiles — ${excess} excess returned to bag`);
        const removed = player.rack.splice(RACK_SIZE);
        newGame.bag.returnTiles(removed);
      }

      if (drawn.length > 0) {
        log(newGame.turnNumber, player.name, 'DRAW', `Drew ${drawn.length} tiles from bag`, {
          drawn: drawn.map(t => t.letter).join(''),
          bag_remaining: newGame.bag.count,
        });
      }

      newGame.moveHistory.push({
        playerIndex,
        action: {
          type: 'play' as const,
          word: move.wordsFormed.join(', '),
          score: move.score,
          isBingo: move.isBingo,
          placements: move.tiles.map(pt => ({
            row: pt.row,
            col: pt.col,
            letter: pt.tile.letter,
            score: pt.tile.score,
            ...(pt.tile.isBlank ? { isBlank: true } : {}),
          })),
          direction: move.direction,
        },
        scoreGained: move.score,
        turnNumber: newGame.turnNumber,
        snapshot,
      });

      const isBingo = move.isBingo;
      const bingoScore = move.score;
      const desc = isBingo
        ? `${player.name} played a BINGO! ${move.wordsFormed.join(', ')} for ${move.score} points (+50 bonus)`
        : `${player.name} played ${move.wordsFormed.join(', ')} for ${move.score} points`;

      log(newGame.turnNumber, player.name, 'COMMIT', `${player.name} committed ${move.wordsFormed.join(', ')} for ${move.score} pts`, {
        words: move.wordsFormed.join(', '),
        score: move.score,
        tiles_used: tilesUsed,
        tiles_drawn: drawn.length,
        player_score: player.score,
        bag_remaining: newGame.bag.count,
      });

      for (const pt of move.tiles) {
        const bonus = newGame.board[pt.row][pt.col].bonus;
        log(newGame.turnNumber, player.name, 'PLACE',
          `Placed ${pt.tile.letter} at (${pt.row},${pt.col}) [base: ${pt.tile.score}, bonus: ${bonus}]`,
          { letter: pt.tile.letter, row: pt.row, col: pt.col, tile_score: pt.tile.score, bonus_square: bonus }
        );
      }

      if (isBingo) {
        log(newGame.turnNumber, player.name, 'BINGO', `${player.name} scored a BINGO! +${move.score} pts`);
      }

      const gameOver = checkGameOver(newGame);
      if (!gameOver) advanceTurnInPlace(newGame);
      const tilePositions = move.tiles.map(t => ({ row: t.row, col: t.col }));

      if (gameOver) {
        newGame.phase = 'gameOver';
        return {
          ...state,
          game: newGame,
          ui: {
            ...state.ui,
            showBingoConfetti: isBingo,
            bingoScore,
            lastMoveDescription: desc,
            showGameOver: true,
            winners: sortedWinners(newGame),
            errorMessage: null,
            lastPlacedTilePositions: tilePositions,
          },
        };
      }

      return {
        ...state,
        game: newGame,
        ui: {
          ...state.ui,
          showBingoConfetti: isBingo,
          bingoScore,
          lastMoveDescription: desc,
          errorMessage: null,
          lastPlacedTilePositions: tilePositions,
        },
      };
    }

    case 'EXCHANGE_TILES': {
      const newGame = cloneGameState(state.game);
      const playerIndex = newGame.currentPlayerIndex;
      const player = newGame.players[playerIndex];

      const tiles = player.rack.filter(t => action.tileIds.includes(t.id));
      if (tiles.length === 0 || newGame.bag.isEmpty) return state;
      const snapshot = captureMoveSnapshot(newGame);

      for (const t of tiles) {
        const idx = player.rack.findIndex(rt => rt.id === t.id);
        if (idx >= 0) player.rack.splice(idx, 1);
      }

      log(newGame.turnNumber, player.name, 'EXCHANGE', `Exchanging ${tiles.length} tiles: ${tiles.map(t => t.letter).join('')}`);

      const drawn = newGame.bag.draw(tiles.length);
      player.rack.push(...drawn);
      newGame.bag.returnTiles(tiles);
      player.consecutivePasses = 0;
      newGame.scorelessTurns += 1;

      if (drawn.length > 0) {
        log(newGame.turnNumber, player.name, 'DRAW', `Drew ${drawn.length} tiles from bag`, {
          drawn: drawn.map(t => t.letter).join(''),
          bag_remaining: newGame.bag.count,
        });
      }

      newGame.moveHistory.push({
        playerIndex,
        action: { type: 'exchange', tileCount: tiles.length, tiles: tiles.map(t => t.letter.toUpperCase()) },
        scoreGained: 0,
        turnNumber: newGame.turnNumber,
        snapshot,
      });

      const desc = `${player.name} exchanged ${tiles.length} tile(s)`;
      const gameOver = checkGameOver(newGame);
      if (!gameOver) advanceTurnInPlace(newGame);

      if (gameOver) {
        newGame.phase = 'gameOver';
        return {
          ...state,
          game: newGame,
          ui: {
            ...state.ui,
            lastMoveDescription: desc,
            errorMessage: null,
            showGameOver: true,
            winners: sortedWinners(newGame),
          },
        };
      }

      return {
        ...state,
        game: newGame,
        ui: { ...state.ui, lastMoveDescription: desc, errorMessage: null },
      };
    }

    case 'PASS': {
      const newGame = cloneGameState(state.game);
      const playerIndex = newGame.currentPlayerIndex;
      const player = newGame.players[playerIndex];
      const snapshot = captureMoveSnapshot(newGame);
      player.consecutivePasses += 1;
      newGame.scorelessTurns += 1;

      log(newGame.turnNumber, player.name, 'PASS', `${player.name} passed (consecutive: ${player.consecutivePasses})`);

      newGame.moveHistory.push({
        playerIndex,
        action: { type: 'pass' },
        scoreGained: 0,
        turnNumber: newGame.turnNumber,
        snapshot,
      });

      const desc = `${player.name} passed`;
      const gameOver = checkGameOver(newGame);
      if (!gameOver) advanceTurnInPlace(newGame);

      if (gameOver) {
        newGame.phase = 'gameOver';
        return {
          ...state,
          game: newGame,
          ui: { ...state.ui, lastMoveDescription: desc, showGameOver: true, winners: sortedWinners(newGame), errorMessage: null },
        };
      }

      return {
        ...state,
        game: newGame,
        ui: { ...state.ui, lastMoveDescription: desc, errorMessage: null },
      };
    }

    case 'FORFEIT': {
      const newGame = cloneGameState(state.game);
      log(newGame.turnNumber, newGame.players[newGame.currentPlayerIndex]?.name ?? '?', 'FORFEIT', `${newGame.players[newGame.currentPlayerIndex]?.name ?? 'Player'} forfeited the game`);
      newGame.phase = 'gameOver';
      return {
        ...state,
        game: newGame,
        ui: { ...state.ui, lastMoveDescription: `${newGame.players[newGame.currentPlayerIndex]?.name ?? 'Player'} forfeited the game`, showGameOver: true, winners: sortedWinners(newGame), errorMessage: null },
      };
    }

    case 'SHUFFLE_RACK': {
      const newGame = cloneGameState(state.game);
      const player = newGame.players[newGame.currentPlayerIndex];
      if (!player) return state;
      for (let i = player.rack.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [player.rack[i], player.rack[j]] = [player.rack[j], player.rack[i]];
      }
      return { ...state, game: newGame };
    }

    case 'FINISH_GAME': {
      const newGame = cloneGameState(state.game);
      newGame.phase = 'gameOver';
      return {
        ...state,
        game: newGame,
        ui: { ...state.ui, showGameOver: true, winners: sortedWinners(newGame) },
      };
    }

    case 'CHECK_GAME_OVER': {
      if (checkGameOver(state.game)) {
        return gameReducer(state, { type: 'FINISH_GAME' });
      }
      return state;
    }

    case 'SET_ANALYSIS': {
      return {
        ...state,
        ui: {
          ...state.ui,
          turnAnalyses: { ...state.ui.turnAnalyses, [action.moveIndex]: action.moves },
        },
      };
    }

    case 'SET_MOVE_FEEDBACK': {
      return {
        ...state,
        ui: { ...state.ui, lastMoveFeedback: action.feedback },
      };
    }

    case 'SET_ERROR': {
      return { ...state, ui: { ...state.ui, errorMessage: action.message } };
    }

    case 'CLEAR_GAME': {
      return initialAppState;
    }

    default:
      return state;
  }
}
