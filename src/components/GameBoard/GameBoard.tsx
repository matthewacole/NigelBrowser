import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { Tile as TileType } from '../../types/Tile';
import type { Move } from '../../types/Move';
import { useGame } from '../../state/GameContext';
import { useSettings } from '../../state/SettingsContext';
import { useResponsive } from '../../hooks/useResponsive';
import { BoardGrid, type BoardGridHandle } from '../Board/BoardGrid';

import { Rack } from '../Rack/Rack';
import { Scoreboard } from '../Scoreboard/Scoreboard';
import { ScoreBar } from '../ScoreBar/ScoreBar';
import { MoveLog } from '../MoveLog/MoveLog';
import { ExchangePanel } from '../Exchange/ExchangePanel';
import { BingoConfetti } from '../Confetti/BingoConfetti';
import { TileBagView } from '../TileBag/TileBag';
import { Settings } from '../Settings/Settings';
import { AnalyzerPanel } from '../Analyzer/AnalyzerPanel';
import { WinProbabilityBar } from '../WinProbability/WinProbabilityBar';
import { GRADE_LABELS } from '../../ai/moveGrading';
import type { SolverCandidate } from '../../types/AI';
import { debugLogger } from '../../utils/DebugLogger';

interface GameBoardProps {
  onSimulatorLaunch?: () => void;
}

export function GameBoard({ onSimulatorLaunch }: GameBoardProps) {
  const { state, dispatch, attemptPlay, exchangeTiles, pass: passTurn, forfeit } = useGame();
  const { settings } = useSettings();
  const { isMobile, isTablet, isTouchDevice } = useResponsive();
  const sidebarWidth = isMobile ? 0 : isTablet ? 220 : 280;
  const boardPadding = isMobile ? 4 : 32;
  const [showExchange, setShowExchange] = useState(false);
  const [showTileBag, setShowTileBag] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [animateBingo, setAnimateBingo] = useState(false);
  const [bingoScore, setBingoScore] = useState(0);
  const [placedTileIds, setPlacedTileIds] = useState<string[]>([]);
  const [aiStaggerMap, setAiStaggerMap] = useState<Map<string, number>>(new Map());
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [previewCandidate, setPreviewCandidate] = useState<SolverCandidate | null>(null);
  const [dismissedFeedbackIndex, setDismissedFeedbackIndex] = useState<number | null>(null);
  const boardGridRef = useRef<BoardGridHandle>(null);

  const currentPlayer = state.game.players[state.game.currentPlayerIndex];
  const isAIThinking = state.game.players[state.game.currentPlayerIndex]?.type === 'computer';
  const analysisEnabled = state.game.analysisEnabled !== false;

  // Mobile camera: a fresh key at the start of each human turn zooms to the
  // latest played tiles (or the centre star on the opening turn).
  const camera = useMemo(() => {
    if (!isMobile || state.game.phase !== 'playing') {
      return { key: null as string | null, focus: null as { row: number; col: number } | null };
    }
    const player = state.game.players[state.game.currentPlayerIndex];
    if (!player || player.type !== 'human') return { key: null, focus: null };
    let focus = { row: 7, col: 7 };
    for (let i = state.game.moveHistory.length - 1; i >= 0; i--) {
      const action = state.game.moveHistory[i]?.action;
      if (action && action.type === 'play' && action.placements && action.placements.length > 0) {
        const placements = action.placements;
        const count = placements.length;
        focus = {
          row: Math.round(placements.reduce((sum, p) => sum + p.row, 0) / count),
          col: Math.round(placements.reduce((sum, p) => sum + p.col, 0) / count),
        };
        break;
      }
    }
    const key = `${state.game.gameId}:${state.game.currentPlayerIndex}:${state.game.moveHistory.length}:${state.game.turnNumber}`;
    return { key, focus };
  }, [isMobile, state.game.phase, state.game.players, state.game.currentPlayerIndex, state.game.moveHistory, state.game.gameId, state.game.turnNumber]);

  const visibleRack = (currentPlayer?.rack ?? []).filter(t => !placedTileIds.includes(t.id));

  useEffect(() => {
    if (state.ui.showBingoConfetti) {
      setAnimateBingo(true);
      setBingoScore(state.ui.bingoScore);
      const timer = setTimeout(() => setAnimateBingo(false), 4500);
      return () => clearTimeout(timer);
    }
  }, [state.ui.showBingoConfetti, state.ui.bingoScore]);

  // AI staggered tile placement
  useEffect(() => {
    const positions = state.ui.lastPlacedTilePositions;
    if (positions.length > 0) {
      const lastMove = state.game.moveHistory[state.game.moveHistory.length - 1];
      const lastPlayer = lastMove ? state.game.players[lastMove.playerIndex] : null;
      if (lastPlayer?.type === 'computer') {
        const stagger = new Map<string, number>();
        positions.forEach((pos, i) => {
          stagger.set(`${pos.row},${pos.col}`, i * 0.4);
        });
        setAiStaggerMap(stagger);
        const maxDelay = positions.length * 400 + 100;
        const timer = setTimeout(() => setAiStaggerMap(new Map()), maxDelay);
        return () => clearTimeout(timer);
      }
    }
  }, [state.game.moveHistory.length, state.ui.lastPlacedTilePositions, state.game.players]);

  const handleCommitMove = useCallback((move: Move) => {
    attemptPlay(move);
  }, [attemptPlay]);

  const handlePlacedTilesChange = useCallback((ids: string[]) => {
    setPlacedTileIds(ids);
  }, []);

  const handleRecallTiles = useCallback((tiles: { tile: TileType; row: number; col: number }[]) => {
  }, []);

  const handleExchangeConfirm = useCallback((tileIds: string[]) => {
    exchangeTiles(tileIds);
    setShowExchange(false);
  }, [exchangeTiles]);

  const handleRackTileClick = useCallback((tile: TileType) => {
    setSelectedTileId(prev => prev === tile.id ? null : tile.id);
  }, []);

  const handleSelectRackTile = useCallback((tile: TileType | null) => {
    setSelectedTileId(tile?.id ?? null);
  }, []);

  // Clear any armed rack selection when the turn/game state moves on.
  useEffect(() => {
    setSelectedTileId(null);
    setShowAnalyzer(false);
    setPreviewCandidate(null);
  }, [state.game.currentPlayerIndex, state.game.moveHistory.length, state.game.phase]);

  const currentFeedback = analysisEnabled
    && state.ui.lastMoveFeedback
    && state.ui.lastMoveFeedback.moveIndex === state.game.moveHistory.length - 1
    && dismissedFeedbackIndex !== state.ui.lastMoveFeedback.moveIndex
    ? state.ui.lastMoveFeedback
    : null;

  const feedbackSeverity = currentFeedback
    ? (['inaccuracy', 'mistake', 'blunder'].includes(currentFeedback.grade) ? 'warning' : 'good')
    : null;

  const handleShuffle = useCallback(() => {
    dispatch({ type: 'SHUFFLE_RACK' });
  }, [dispatch]);

  const handleRackTilePointerDown = useCallback((tile: TileType, e: React.PointerEvent) => {
    boardGridRef.current?.handleRackPointerDown(tile, e);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showExchange || showTileBag || showSettings || showAnalyzer) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      // Keep keyboard activation of move-log word definitions and modal
      // controls from triggering board shortcuts (Play / Recall).
      if (target?.closest?.('button, a, [role="dialog"], [data-definition-popover]')) return;
      if (document.querySelector('[data-definition-popover]')) return;

      if (e.key === 'Enter' || e.key === 'Return') {
        e.preventDefault();
        boardGridRef.current?.handlePlay();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        boardGridRef.current?.handleRecall();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (!isAIThinking) handleShuffle();
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        if (!isAIThinking) {
          setShowExchange(true);
          debugLogger.log(state.game.turnNumber, currentPlayer?.name ?? '', 'STATE', 'Opened exchange panel via keyboard shortcut');
        }
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        if (!isAIThinking) passTurn();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showExchange, showTileBag, showSettings, showAnalyzer, isAIThinking, handleShuffle, passTurn, state.game.turnNumber, currentPlayer?.name]);

  const openAnalyzer = useCallback(() => {
    if (isAIThinking || !analysisEnabled) return;
    setShowAnalyzer(true);
  }, [isAIThinking, analysisEnabled]);

  const closeAnalyzer = useCallback(() => {
    setShowAnalyzer(false);
    setPreviewCandidate(null);
  }, []);

  const feedbackBanner = currentFeedback ? (
    <div className={`move-feedback grade-${currentFeedback.grade} ${feedbackSeverity}`} role="status">
      <span>
        <strong>{GRADE_LABELS[currentFeedback.grade]}</strong>
        {feedbackSeverity === 'warning' && currentFeedback.bestWord
          ? ` — best was ${currentFeedback.bestWord} (${currentFeedback.bestScore} pts); you played ${currentFeedback.playedWord} (+${currentFeedback.playedScore} pts)`
          : ` — ${currentFeedback.playedWord} (+${currentFeedback.playedScore} pts)`}
        {feedbackSeverity === 'warning' && currentFeedback.winLoss > 0.005
          ? ` · ~${Math.round(currentFeedback.winLoss * 100)}% win chance lost`
          : ''}
      </span>
      <button
        type="button"
        className="move-feedback-close"
        aria-label="Dismiss move feedback"
        onClick={() => setDismissedFeedbackIndex(currentFeedback.moveIndex)}
      >
        ×
      </button>
    </div>
  ) : null;

  if (state.game.phase !== 'playing') {
    return null;
  }

  // Mobile layout
  if (isMobile) {
    return (
      <div className="game-board-mobile">
        <ScoreBar
          players={state.game.players}
          currentPlayerIndex={state.game.currentPlayerIndex}
          turnNumber={state.game.turnNumber}
          moveHistory={state.game.moveHistory}
          onSettingsClick={() => setShowSettings(true)}
          bagCount={state.game.bag.count}
        />

        <WinProbabilityBar game={state.game} compact />

        {state.ui.errorMessage && (
          <div className="error-banner">{state.ui.errorMessage}</div>
        )}
        {feedbackBanner}

        <div className="board-container-mobile">
          <BoardGrid
            ref={boardGridRef}
            board={state.game.board}
            onCommitMove={handleCommitMove}
            rackTiles={visibleRack}
            onRecallTiles={handleRecallTiles}
            onPlacedTilesChange={handlePlacedTilesChange}
            readOnly={isAIThinking}
            aiStaggerMap={aiStaggerMap}
            sidebarWidth={0}
            padding={boardPadding}
            touchMode={isTouchDevice || isMobile}
            selectedTileId={selectedTileId}
            onSelectRackTile={handleSelectRackTile}
            hintCandidate={previewCandidate}
            zoomable
            autoCamera={settings.cameraZoom}
            cameraKey={camera.key}
            focusCell={camera.focus}
          />
        </div>

        {showExchange ? (
          <ExchangePanel
            rack={currentPlayer?.rack ?? []}
            onExchange={handleExchangeConfirm}
            onCancel={() => setShowExchange(false)}
            bagCount={state.game.bag.count}
          />
        ) : (
          <>
            {isAIThinking ? (
              <div className="rack rack-thinking">Computer thinking…</div>
            ) : (
              <Rack
                tiles={visibleRack}
                selectedTileId={selectedTileId}
                onTileClick={handleRackTileClick}
                onTilePointerDown={handleRackTilePointerDown}
                tapToPlace={isTouchDevice || isMobile}
              />
            )}

            <div className="action-buttons action-buttons-mobile">
              {analysisEnabled && (
                <button
                  className="btn btn-secondary"
                  disabled={isAIThinking}
                  onClick={openAnalyzer}
                >
                  Analyzer
                </button>
              )}
              <button
                className="btn btn-secondary"
                disabled={state.game.bag.count === 0 || isAIThinking}
                onClick={() => setShowExchange(true)}
              >
                Exchange
              </button>
              <button
                className="btn btn-ghost"
                disabled={isAIThinking}
                onClick={passTurn}
              >
                Pass
              </button>
              <button
                className="btn btn-ghost"
                disabled={isAIThinking}
                onClick={handleShuffle}
              >
                Shuffle
              </button>
              <button
                className="btn btn-danger"
                disabled={isAIThinking}
                onClick={forfeit}
              >
                Forfeit
              </button>
            </div>
          </>
        )}

        {showTileBag && (
          <div className="modal-overlay" onClick={() => setShowTileBag(false)}>
            <div className="modal" onClick={e => e.stopPropagation()}>
              <TileBagView bag={state.game.bag} />
              <button className="btn btn-secondary" onClick={() => setShowTileBag(false)}>Close</button>
            </div>
          </div>
        )}

        {showSettings && (
          <Settings onClose={() => setShowSettings(false)} onSimulatorClick={onSimulatorLaunch} />
        )}

        {analysisEnabled && showAnalyzer && (
          <AnalyzerPanel
            board={state.game.board}
            rack={currentPlayer?.rack ?? []}
            bagCount={state.game.bag.count}
            onClose={closeAnalyzer}
            onPreview={setPreviewCandidate}
          />
        )}

        {animateBingo && <BingoConfetti score={bingoScore} onDone={() => setAnimateBingo(false)} />}
      </div>
    );
  }

  // Desktop layout
  return (
    <div className="game-board">
      <div className="game-main">
        <div className="game-sidebar">
          <Scoreboard
            players={state.game.players}
            currentPlayerIndex={state.game.currentPlayerIndex}
            turnNumber={state.game.turnNumber}
          />
          <WinProbabilityBar game={state.game} />
          <MoveLog moveHistory={state.game.moveHistory} players={state.game.players} />
          <div className="sidebar-actions">
            <button className="btn btn-ghost sidebar-settings-btn" onClick={() => setShowSettings(true)}>
              ⚙
            </button>
          </div>
        </div>

        <div className="game-center">
          {state.ui.errorMessage && (
            <div className="error-banner">{state.ui.errorMessage}</div>
          )}
          {feedbackBanner}

          <div className="board-container">
            <BoardGrid
              ref={boardGridRef}
              board={state.game.board}
              onCommitMove={handleCommitMove}
              rackTiles={visibleRack}
              onRecallTiles={handleRecallTiles}
              onPlacedTilesChange={handlePlacedTilesChange}
              readOnly={isAIThinking}
              aiStaggerMap={aiStaggerMap}
              sidebarWidth={sidebarWidth}
              padding={boardPadding}
              touchMode={isTouchDevice}
              selectedTileId={selectedTileId}
              onSelectRackTile={handleSelectRackTile}
              hintCandidate={previewCandidate}
            />
          </div>

          {showExchange ? (
            <ExchangePanel
              rack={currentPlayer?.rack ?? []}
              onExchange={handleExchangeConfirm}
              onCancel={() => setShowExchange(false)}
              bagCount={state.game.bag.count}
            />
          ) : (
            <>
              {isAIThinking ? (
                <div className="rack rack-thinking">Computer thinking…</div>
              ) : (
                <Rack
                  tiles={visibleRack}
                  selectedTileId={selectedTileId}
                  onTileClick={handleRackTileClick}
                  onTilePointerDown={handleRackTilePointerDown}
                  tapToPlace={isTouchDevice}
                />
              )}

              <div className="action-buttons">
                {analysisEnabled && (
                  <button
                    className="btn btn-secondary"
                    disabled={isAIThinking}
                    onClick={openAnalyzer}
                  >
                    Analyzer
                  </button>
                )}
                <button
                  className="btn btn-secondary"
                  disabled={state.game.bag.count === 0 || isAIThinking}
                  onClick={() => setShowExchange(true)}
                >
                  Exchange
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={isAIThinking}
                  onClick={passTurn}
                >
                  Pass
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={isAIThinking}
                  onClick={handleShuffle}
                >
                  Shuffle
                </button>
                <button
                  className="btn btn-danger"
                  disabled={isAIThinking}
                  onClick={forfeit}
                >
                  Forfeit
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="game-footer">
        <button onClick={() => setShowTileBag(true)}>
          Tile Bag: {state.game.bag.count}
        </button>
        <span>Turn {state.game.turnNumber}</span>
      </div>

      {showTileBag && (
        <div className="modal-overlay" onClick={() => setShowTileBag(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <TileBagView bag={state.game.bag} />
            <button className="btn btn-secondary" onClick={() => setShowTileBag(false)}>Close</button>
          </div>
        </div>
      )}

      {showSettings && (
        <Settings onClose={() => setShowSettings(false)} onSimulatorClick={onSimulatorLaunch} />
      )}

      {analysisEnabled && showAnalyzer && (
        <AnalyzerPanel
          board={state.game.board}
          rack={currentPlayer?.rack ?? []}
          bagCount={state.game.bag.count}
          onClose={closeAnalyzer}
          onPreview={setPreviewCandidate}
        />
      )}

      {animateBingo && <BingoConfetti score={bingoScore} onDone={() => setAnimateBingo(false)} />}
    </div>
  );
}
