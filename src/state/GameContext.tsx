import React, { createContext, useContext, useReducer, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { gameReducer, initialAppState, type AppState, type GameAction } from './gameReducer';
import type { Player } from '../types/Player';
import type { Move } from '../types/Move';
import type { AnalyzedMove } from '../types/GameState';
import { solverManager } from '../solver/SolverManager';
import { saveGame, loadGame, hasSavedGame, deleteSavedGame } from '../utils/persistence';
import { generateReport, downloadReport } from '../utils/reportGenerator';
import { debugLogger } from '../utils/DebugLogger';
import { soundManager } from '../audio/SoundManager';
import { useSettings } from './SettingsContext';
import { decideAITurn } from '../ai/AITurn';
import { rankCandidates } from '../ai/AIPolicy';
import { boardToRows } from '../utils/boardRows';
import { createRng, hashString } from '../utils/random';
import { leaveValueForCandidate } from '../ai/leave';
import { evaluateMoveQuality } from '../ai/moveGrading';
import { TOTAL_TILES } from '../types/Constants';
import { runGameReviewShared, saveReviewCache } from '../analysis/gameReview';
import { recordGameHistory, hasHistoryEntry } from '../analysis/playerHistory';

interface GameContextValue {
  state: AppState;
  dispatch: React.Dispatch<GameAction>;
  attemptPlay: (move: Move) => void;
  exchangeTiles: (tileIds: string[]) => void;
  pass: () => void;
  forfeit: () => void;
  shuffleRack: () => void;
  startNewGame: (players: Player[], options?: { analysisEnabled?: boolean }) => void;
  loadSavedGame: () => boolean;
  getSavedGameExists: () => boolean;
  saveCurrentGame: () => void;
  saveReport: (turnAnalysesOverride?: Record<number, AnalyzedMove[]>) => void;
  isAIThinking: boolean;
}

const GameContext = createContext<GameContextValue | null>(null);

/** Artificial pacing buffer so each computer player's turn is easy to follow. */
const AI_TURN_DELAY_MS = 5000;
const PERSIST_DEBOUNCE_MS = 500;

interface AnalysisSnapshot {
  /** Zero-based index in moveHistory that this pre-move position belongs to. */
  moveIndex: number;
  rows: string[];
  rackLetters: string[];
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(gameReducer, initialAppState);
  const { settings } = useSettings();
  const stateRef = useRef(state);
  stateRef.current = state;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const pendingAnalysisRef = useRef<AnalysisSnapshot | null>(null);
  const historyGenerationRef = useRef(0);
  const historyScheduledRef = useRef<Set<string>>(new Set());

  const getSavedGameExists = useCallback(() => hasSavedGame(), []);

  const saveCurrentGame = useCallback(() => {
    const current = stateRef.current.game;
    if (current.phase === 'playing') saveGame(current);
    else deleteSavedGame();
  }, []);

  // Persist with a short debounce instead of writing on every dispatch.
  useEffect(() => {
    if (state.quiet) return;
    // Before any game has started there is nothing to delete; keep any saved
    // game so "Resume Game" is still available after a reload.
    if (state.game.phase === 'setup') return;
    if (state.game.phase !== 'playing') {
      deleteSavedGame();
      return;
    }
    const timer = setTimeout(() => saveGame(state.game), PERSIST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [state.game, state.quiet]);

  // Flush a pending save when the tab is hidden or closed.
  useEffect(() => {
    const flush = () => {
      const current = stateRef.current;
      if (!current.quiet && current.game.phase === 'playing') saveGame(current.game);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const startNewGame = useCallback((players: Player[], options?: { analysisEnabled?: boolean }) => {
    debugLogger.clear();
    historyGenerationRef.current++;
    solverManager.cancelAll();
    pendingAnalysisRef.current = null;
    dispatch({ type: 'NEW_GAME', players, analysisEnabled: options?.analysisEnabled !== false });
  }, []);

  const loadSavedGameAction = useCallback((): boolean => {
    const saved = loadGame();
    if (saved) {
      historyGenerationRef.current++;
      solverManager.cancelAll();
      pendingAnalysisRef.current = null;
      dispatch({ type: 'LOAD_GAME', state: saved });
      return true;
    }
    return false;
  }, []);

  // Background full analysis at game end: feeds the player progression
  // history with the same grades as the Game Review, and warms its cache.
  // Cancellable when a new game starts; never blocks the Game Over screen.
  useEffect(() => {
    if (state.quiet || state.game.phase !== 'gameOver') return;
    const game = state.game;
    const gameId = game.gameId;
    if (historyScheduledRef.current.has(gameId)) return;
    if (!game.players.some(player => player.type === 'human')) return;
    if (hasHistoryEntry(gameId)) {
      historyScheduledRef.current.add(gameId);
      return;
    }
    historyScheduledRef.current.add(gameId);
    const token = historyGenerationRef.current;
    const endedByForfeit = state.ui.lastMoveDescription?.includes('forfeited') ?? false;
    let cancelled = false;
    let timer = 0;
    const run = async () => {
      if (cancelled || token !== historyGenerationRef.current) return;
      if (document.hidden) {
        timer = window.setTimeout(run, 5000);
        return;
      }
      try {
        const review = await runGameReviewShared(game, undefined, () => token !== historyGenerationRef.current);
        if (cancelled || token !== historyGenerationRef.current) return;
        if (review.reviewable) {
          saveReviewCache(review);
          recordGameHistory(game, review, endedByForfeit);
        }
      } catch (error) {
        debugLogger.log(game.turnNumber, '', 'STATE', `Background analysis failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    timer = window.setTimeout(run, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Re-run only when a new finished game appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.game.phase, state.game.gameId, state.quiet, state.ui.lastMoveDescription]);

  const attemptPlay = useCallback((move: Move) => {
    const current = stateRef.current;
    const player = current.game.players[current.game.currentPlayerIndex];
    if (player && current.game.analysisEnabled !== false) {
      pendingAnalysisRef.current = {
        moveIndex: current.game.moveHistory.length,
        rows: boardToRows(current.game.board),
        rackLetters: player.rack.map(t => t.letter),
      };
    } else {
      pendingAnalysisRef.current = null;
    }
    dispatch({ type: 'COMMIT_MOVE', move });
    if (settingsRef.current.soundEnabled && move.isBingo) {
      soundManager.playApplause();
    }
  }, []);

  const exchangeTiles = useCallback((tileIds: string[]) => {
    dispatch({ type: 'EXCHANGE_TILES', tileIds });
  }, []);

  const passAction = useCallback(() => {
    dispatch({ type: 'PASS' });
  }, []);

  const forfeit = useCallback(() => {
    dispatch({ type: 'FORFEIT' });
  }, []);

  const shuffleRack = useCallback(() => {
    dispatch({ type: 'SHUFFLE_RACK' });
  }, []);

  const saveReport = useCallback((turnAnalysesOverride?: Record<number, AnalyzedMove[]>) => {
    const endReason = state.ui.winners.length > 0
      ? `${state.ui.winners[0].player.name} wins with ${state.ui.winners[0].finalScore} points`
      : 'Game Over';
    const html = generateReport(state.game, endReason, turnAnalysesOverride ?? state.ui.turnAnalyses);
    downloadReport(html);
  }, [state.game, state.ui.winners, state.ui.turnAnalyses]);

  const gameId = state.game.gameId;
  const gamePhase = state.game.phase;
  const currentPlayerIndex = state.game.currentPlayerIndex;
  const moveHistoryLength = state.game.moveHistory.length;
  const turnNumber = state.game.turnNumber;

  // AI turn scheduling: cancellable and stale-safe. Any change of position or
  // game cancels the pending timer/search and ignores its result.
  useEffect(() => {
    if (gamePhase !== 'playing') return;
    const snapshot = stateRef.current;
    const player = snapshot.game.players[snapshot.game.currentPlayerIndex];
    if (!player || player.type !== 'computer' || (!player.difficulty && !player.botId)) return;

    const expectedGameId = gameId;
    const expectedPlayerIndex = currentPlayerIndex;
    const expectedMoveIndex = moveHistoryLength;
    const requestId = `ai:${gameId}:${expectedMoveIndex}`;
    let cancelled = false;
    const startedAt = Date.now();

    // Begin searching immediately while keeping the 5-second buffer as a
    // minimum turn duration: thinking overlaps the pause instead of adding to it.
    (async () => {
      try {
        const rows = boardToRows(snapshot.game.board);
        const rackLetters = player.rack.map(t => t.letter);
        const rng = createRng(hashString(`${gameId}:${turnNumber}:${expectedPlayerIndex}`));

        const difficulty = player.difficulty ?? 'expert';
        debugLogger.log(turnNumber, player.name, 'AI', `Requesting AI move for ${player.name} (${player.botId ?? difficulty})`);

        const wantsSimulation = player.botId ? player.botId === 'nigel' : difficulty === 'expert';
        const isTwoPlayerSim = snapshot.game.players.length === 2 && wantsSimulation;
        const result = await decideAITurn({
          board: snapshot.game.board,
          rack: player.rack,
          difficulty,
          botId: player.botId ?? null,
          bagCount: snapshot.game.bag.count,
          rng,
          solve: () => solverManager.solveRows(rows, rackLetters, { requestId }),
          simulate: isTwoPlayerSim
            ? async (candidates) => {
                const opponent = snapshot.game.players.find((_entry, index) => index !== expectedPlayerIndex);
                if (!opponent) return undefined;
                const ranked = rankCandidates(candidates, rackLetters, snapshot.game.bag.count)
                  .slice(0, 8)
                  .filter(row => !!row.candidate.enginePlay);
                const plays = ranked
                  .map(row => row.candidate.enginePlay!)
                  .filter(Boolean);
                if (plays.length < 2) return undefined;
                const playKey = (play: { down: boolean; lane: number; idx: number; word: number[]; score: number }) =>
                  `${play.down ? 1 : 0}:${play.lane}:${play.idx}:${play.word.join(',')}:${play.score}`;
                const candidateByKey = new Map<string, typeof ranked[number]['candidate']>();
                for (const row of ranked) {
                  if (row.candidate.enginePlay) candidateByKey.set(playKey(row.candidate.enginePlay), row.candidate);
                }
                const simResults = await solverManager.simulateTurn(rows, rackLetters, plays, {
                  scores: [player.score, opponent.score],
                  zeroTurns: snapshot.game.scorelessTurns,
                  passTurns: 0,
                  seed: Math.floor(rng() * 0xffffffff) >>> 0,
                  plies: 2,
                  maxMs: 700,
                  iterations: 60,
                  requestId: `${requestId}:sim`,
                });
                if (simResults.length === 0) return undefined;
                const best = simResults.reduce((leader, item) => {
                  if (item.win > leader.win + 1e-6) return item;
                  if (Math.abs(item.win - leader.win) <= 1e-6 && item.equity > leader.equity) return item;
                  return leader;
                });
                return candidateByKey.get(playKey(best.play));
              }
            : undefined,
        });

        const remainingDelay = AI_TURN_DELAY_MS - (Date.now() - startedAt);
        if (remainingDelay > 0) {
          await new Promise(resolve => setTimeout(resolve, remainingDelay));
        }
        if (cancelled) return;

        const latest = stateRef.current.game;
        if (
          latest.gameId !== expectedGameId ||
          latest.phase !== 'playing' ||
          latest.currentPlayerIndex !== expectedPlayerIndex ||
          latest.moveHistory.length !== expectedMoveIndex
        ) {
          return;
        }

        if (result.errors.length > 0) {
          for (const error of result.errors) {
            debugLogger.log(turnNumber, player.name, 'ERROR', `AI candidate rejected: ${error}`);
          }
        }

        if (result.action === 'play') {
          debugLogger.log(turnNumber, player.name, 'AI',
            `AI chose: ${result.move.wordsFormed.join(', ')} for ${result.move.score} pts`);

          pendingAnalysisRef.current = snapshot.game.analysisEnabled === false
            ? null
            : { moveIndex: expectedMoveIndex, rows, rackLetters };
          dispatch({ type: 'COMMIT_MOVE', move: result.move });

          if (settingsRef.current.soundEnabled) {
            if (result.move.isBingo) soundManager.playApplause();
            else soundManager.playBeep();
          }
          return;
        }

        if (result.action === 'exchange') {
          debugLogger.log(turnNumber, player.name, 'AI', `AI exchanging ${result.tileIds.length} tiles`);
          dispatch({ type: 'EXCHANGE_TILES', tileIds: result.tileIds });
          return;
        }

        debugLogger.log(turnNumber, player.name, 'AI',
          `AI passing${result.errors.length > 0 ? ' after rejecting invalid candidates' : ' — no valid moves'}`);
        dispatch({ type: 'PASS' });
      } catch (error) {
        if (cancelled) return;
        const current = stateRef.current.game;
        if (current.gameId !== expectedGameId) return;
        const latestPlayer = current.players[current.currentPlayerIndex];
        const msg = error instanceof Error ? error.message : String(error);
        debugLogger.error(current.turnNumber, latestPlayer?.name ?? '?', `AI move error: ${msg}`);
        dispatch({ type: 'SET_ERROR', message: `AI error: ${msg}` });
      }
    })();

    return () => {
      cancelled = true;
      solverManager.cancel(requestId);
    };
  }, [gameId, gamePhase, currentPlayerIndex, moveHistoryLength, turnNumber]);

  // Post-move analysis reuses the pre-move snapshot. For AI moves the solver
  // cache returns the already-computed candidates without another search.
  // When analysis is turned off for the game, nothing is computed or shown.
  useEffect(() => {
    if (moveHistoryLength === 0) return;
    const game = stateRef.current.game;
    if (game.analysisEnabled === false) {
      pendingAnalysisRef.current = null;
      return;
    }
    const history = game.moveHistory;
    const moveIndex = moveHistoryLength - 1;
    const lastMove = history[moveIndex];
    if (!lastMove || lastMove.action.type !== 'play') return;
    const playedAction = lastMove.action;

    const snapshot = pendingAnalysisRef.current;
    if (!snapshot || snapshot.moveIndex !== moveIndex) return;
    pendingAnalysisRef.current = null;

    const expectedGameId = game.gameId;
    let cancelled = false;
    solverManager.solveRows(snapshot.rows, snapshot.rackLetters).then(candidates => {
      if (cancelled || stateRef.current.game.gameId !== expectedGameId) return;
      const currentGame = stateRef.current.game;
      const bagCount = currentGame.bag.count;
      const moves = candidates
        .map(candidate => {
          const leave = leaveValueForCandidate(snapshot.rackLetters, candidate, bagCount);
          return {
            word: candidate.word,
            score: candidate.score,
            equity: candidate.equity,
            leave: leave.leave,
            leaveValue: leave.leaveValue,
            tiles: candidate.placements.length,
          };
        })
        .sort((a, b) => a.score - b.score);
      dispatch({ type: 'SET_ANALYSIS', moveIndex, moves });

      const mover = currentGame.players[lastMove.playerIndex];
      if (!mover || mover.type !== 'human' || moves.length === 0) return;

      const opponentScores = currentGame.players
        .filter((_player, idx) => idx !== lastMove.playerIndex)
        .map(player => player.score);
      const bestOpponentScore = opponentScores.length > 0 ? Math.max(...opponentScores) : 0;
      const spreadBefore = (mover.score - lastMove.scoreGained) - bestOpponentScore;

      let placed = 0;
      for (const row of currentGame.board) {
        for (const square of row) {
          if (square.tile) placed += 1;
        }
      }
      const unseen = Math.max(0, TOTAL_TILES - placed - 7);
      const quality = evaluateMoveQuality(lastMove.scoreGained, moves, spreadBefore, unseen);

      if (settingsRef.current.moveFeedbackEnabled) {
        dispatch({
          type: 'SET_MOVE_FEEDBACK',
          feedback: {
            moveIndex,
            playerIndex: lastMove.playerIndex,
            grade: quality.grade,
            winLoss: quality.winLoss,
            bestWord: quality.bestWord,
            bestScore: quality.bestScore,
            playedWord: playedAction.word,
            playedScore: lastMove.scoreGained,
            playedLeave: moves.find(move => move.word === playedAction.word)?.leave,
          },
        });
      }
    }).catch(error => {
      console.error('[Analysis] failed:', error);
    });

    return () => {
      cancelled = true;
    };
  }, [moveHistoryLength]);

  const currentPlayer = state.game.players[state.game.currentPlayerIndex];
  const isAIThinking = state.game.phase === 'playing' && currentPlayer?.type === 'computer';

  const value: GameContextValue = {
    state,
    dispatch,
    attemptPlay,
    exchangeTiles,
    pass: passAction,
    forfeit,
    shuffleRack,
    startNewGame,
    loadSavedGame: loadSavedGameAction,
    getSavedGameExists,
    saveCurrentGame,
    saveReport,
    isAIThinking,
  };

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used within GameProvider');
  return ctx;
}
