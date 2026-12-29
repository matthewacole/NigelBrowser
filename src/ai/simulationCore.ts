import { gameReducer, type AppState } from '../state/gameReducer';
import type { Player } from '../types/Player';
import type { BoardSquare } from '../types/BoardSquare';
import type { SolverCandidate } from '../types/AI';
import { SolverEngine } from '../solver/solverCore';
import { parseWordList, readNodeWordListText } from '../solver/wordList';
import { wordValidator } from '../engine/WordValidator';
import { validatePlacement } from '../engine/GameEngine';
import { boardToRows } from '../utils/boardRows';
import { createRng } from '../utils/random';
import { decideAITurn } from './AITurn';
import { generateReport, type GameReport, type TurnRecord } from './GameReporter';

export interface SimulatedGameResult {
  report: GameReport;
  completed: boolean;
  seed: number;
  turns: TurnRecord[];
  hitsTurnLimit: boolean;
}

export function boardToSolverRows(board: BoardSquare[][]): string[] {
  return boardToRows(board);
}

let nodeEnginePromise: Promise<SolverEngine> | null = null;

/** Node-only shared engine for benchmarks and headless scripts. */
export async function getNodeSimulationEngine(): Promise<SolverEngine> {
  if (!nodeEnginePromise) {
    nodeEnginePromise = (async () => {
      const text = await readNodeWordListText();
      wordValidator.loadWords(parseWordList(text));
      const engine = new SolverEngine();
      engine.initFromText(text);
      return engine;
    })();
  }
  return nodeEnginePromise;
}

export function initSimulationDictionary(engine: SolverEngine, wordListText: string): void {
  wordValidator.loadWords(parseWordList(wordListText));
  engine.initFromText(wordListText);
}

function solveWithEngine(engine: SolverEngine, board: BoardSquare[][], rackLetters: string[]): SolverCandidate[] {
  return engine.solveRows(boardToRows(board), rackLetters.map(letter => letter.toLowerCase()));
}

/**
 * Run one complete AI-vs-AI game. Synchronous solver work is isolated inside
 * the passed engine (a Web Worker in the browser batch pool), while this
 * function can yield between games/turns.
 */
export async function runSimulatedGame(
  players: Player[],
  seed: number,
  engine: SolverEngine,
  hooks?: { onTurn?: (turn: TurnRecord) => void; onBeforeTurn?: () => Promise<void> }
): Promise<SimulatedGameResult> {
  let state: AppState = {
    game: undefined as never,
    ui: undefined as never,
    quiet: true,
  };
  state = gameReducer(state, { type: 'NEW_GAME', players, seed, quiet: true });

  const aiRng = createRng((seed ^ 0x9e3779b9) >>> 0);
  const turnRecords: TurnRecord[] = [];
  let safety = 0;
  const maxTurns = 1500;

  while (state.game.phase === 'playing' && safety < maxTurns) {
    if (hooks?.onBeforeTurn) await hooks.onBeforeTurn();
    safety++;
    state = await playSimulatedTurn(state, engine, aiRng, turnRecords, hooks?.onTurn);
  }

  const hitsTurnLimit = state.game.phase === 'playing';
  if (hitsTurnLimit) {
    state = gameReducer(state, { type: 'FINISH_GAME' });
  }

  const report = generateReport(state, turnRecords);
  report.completed = !hitsTurnLimit;

  return {
    report,
    completed: !hitsTurnLimit,
    seed,
    turns: turnRecords,
    hitsTurnLimit,
  };
}

async function playSimulatedTurn(
  state: AppState,
  engine: SolverEngine,
  aiRng: () => number,
  turnRecords: TurnRecord[],
  onTurn?: (turn: TurnRecord) => void
): Promise<AppState> {
  const game = state.game;
  const playerIndex = game.currentPlayerIndex;
  const player = game.players[playerIndex];
  const turnNumber = turnRecords.length + 1;

  if (!player || player.type !== 'computer' || (!player.difficulty && !player.botId)) {
    const next = gameReducer(state, { type: 'PASS' });
    const record: TurnRecord = {
      turnNumber,
      playerIndex,
      action: 'pass',
      word: '',
      score: 0,
      isBingo: false,
    };
    turnRecords.push(record);
    onTurn?.(record);
    return next;
  }

  const solved = await decideAITurn({
    board: game.board,
    rack: player.rack,
    difficulty: player.difficulty ?? 'expert',
    botId: player.botId ?? null,
    bagCount: game.bag.count,
    rng: aiRng,
    solve: async () => solveWithEngine(engine, game.board, player.rack.map(t => t.letter)),
  });

  const candidateErrors = solved.errors.length;
  let next: AppState;
  let record: TurnRecord;

  if (solved.action === 'play') {
    // Independent safety check: a move is only committed if the game engine
    // and dictionary both accept it against the current board.
    const validation = validatePlacement(solved.move.tiles, game.board);
    const dictionary = wordValidator.validateWords(solved.move.wordsFormed);
    const illegal = !validation.valid || !dictionary.valid;

    if (illegal) {
      next = gameReducer(state, { type: 'PASS' });
      record = {
        turnNumber,
        playerIndex,
        action: 'pass',
        word: '',
        score: 0,
        isBingo: false,
        candidateErrors,
        fallbackPass: true,
        illegalMove: true,
      };
    } else {
      next = gameReducer(state, { type: 'COMMIT_MOVE', move: solved.move });
      record = {
        turnNumber,
        playerIndex,
        action: 'play',
        word: solved.move.wordsFormed[0] ?? '',
        score: solved.move.score,
        isBingo: solved.move.isBingo,
        candidateErrors,
        fallbackPlay: candidateErrors > 0,
        illegalMove: false,
      };
    }
  } else if (solved.action === 'exchange') {
    next = gameReducer(state, { type: 'EXCHANGE_TILES', tileIds: solved.tileIds });
    record = {
      turnNumber,
      playerIndex,
      action: 'exchange',
      word: '',
      score: 0,
      isBingo: false,
      candidateErrors,
    };
  } else {
    next = gameReducer(state, { type: 'PASS' });
    record = {
      turnNumber,
      playerIndex,
      action: 'pass',
      word: '',
      score: 0,
      isBingo: false,
      candidateErrors,
      fallbackPass: candidateErrors > 0,
    };
  }

  turnRecords.push(record);
  onTurn?.(record);
  return next;
}
