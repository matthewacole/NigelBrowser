import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { Tile as TileType } from '../../types/Tile';
import type { Move } from '../../types/Move';
import { useGame } from '../../state/GameContext';
import { useSettings } from '../../state/SettingsContext';
import { useResponsive } from '../../hooks/useResponsive';
import { useShakeToShuffle } from '../../hooks/useShakeToShuffle';
import { BoardGrid, type BoardGridHandle, type BoardGridPreview } from '../Board/BoardGrid';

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
import { getLastMoveInfo } from '../../utils/lastMove';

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
  const [showForfeitConfirm, setShowForfeitConfirm] = useState(false);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [animateBingo, setAnimateBingo] = useState(false);
  const [bingoScore, setBingoScore] = useState(0);
  const [placedTileIds, setPlacedTileIds] = useState<string[]>([]);
  const [preview, setPreview] = useState<BoardGridPreview | null>(null);
  const [isDraggingTile, setIsDraggingTile] = useState(false);
  const [showAnalyzer, setShowAnalyzer] = useState(false);
  const [previewCandidate, setPreviewCandidate] = useState<SolverCandidate | null>(null);
  const [dismissedFeedbackIndex, setDismissedFeedbackIndex] = useState<number | null>(null);
  const boardGridRef = useRef<BoardGridHandle>(null);

  const currentPlayer = state.game.players[state.game.currentPlayerIndex];
  const isAIThinking = state.game.players[state.game.currentPlayerIndex]?.type === 'computer';
  const analysisEnabled = state.game.analysisEnabled !== false;
  const lastMoveInfo = useMemo(() => getLastMoveInfo(state.game), [state.game]);

  // Mobile camera: every committed play (human or computer) gets a fresh key
  // and the tiles it placed, so the camera can frame that move contextually.
  // Before the opening play, frame the centre star.
  const camera = useMemo(() => {
    if (!isMobile || state.game.phase !== 'playing') {
      return { key: null as string | null, cells: null as { row: number; col: number }[] | null };
    }
    if (lastMoveInfo && lastMoveInfo.actionType === 'play' && lastMoveInfo.placements.length > 0) {
      return { key: lastMoveInfo.key, cells: lastMoveInfo.placements };
    }
    if (state.game.moveHistory.length === 0) {
      return { key: `open:${state.game.gameId}`, cells: [{ row: 7, col: 7 }] };
    }
    return { key: null, cells: null };
  }, [isMobile, state.game.phase, state.game.gameId, state.game.moveHistory.length, lastMoveInfo]);

  const visibleRack = (currentPlayer?.rack ?? []).filter(t => !placedTileIds.includes(t.id));

  useEffect(() => {
    if (state.ui.showBingoConfetti) {
      setAnimateBingo(true);
      setBingoScore(state.ui.bingoScore);
      const timer = setTimeout(() => setAnimateBingo(false), 4500);
      return () => clearTimeout(timer);
    }
  }, [state.ui.showBingoConfetti, state.ui.bingoScore]);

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

  const handleShakeShuffle = useCallback(() => {
    if (isAIThinking || isDraggingTile) return;
    if (document.querySelector('.blank-picker-overlay, [data-definition-popover], .modal-overlay')) return;
    handleShuffle();
    if (typeof navigator.vibrate === 'function') navigator.vibrate(12);
  }, [isAIThinking, isDraggingTile, handleShuffle]);

  // Shake-to-shuffle only listens during an interactive human turn, never
  // while dragging a tile or with a modal open. The board menu keeps Shuffle
  // as a fallback for devices without motion sensors.
  useShakeToShuffle({
    enabled: isMobile && settings.shakeToShuffle,
    active: isMobile
      && state.game.phase === 'playing'
      && !isAIThinking
      && !showExchange
      && !showSettings
      && !showTileBag
      && !showAnalyzer
      && !showForfeitConfirm
      && !isDraggingTile,
    onShuffle: handleShakeShuffle,
  });

  const handleRackTilePointerDown = useCallback((tile: TileType, e: React.PointerEvent) => {
    boardGridRef.current?.handleRackPointerDown(tile, e);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showExchange || showTileBag || showSettings || showAnalyzer || showForfeitConfirm) return;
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
  }, [showExchange, showTileBag, showSettings, showAnalyzer, showForfeitConfirm, isAIThinking, handleShuffle, passTurn, state.game.turnNumber, currentPlayer?.name]);

  const openAnalyzer = useCallback(() => {
    if (isAIThinking || !analysisEnabled) return;
    setShowAnalyzer(true);
  }, [isAIThinking, analysisEnabled]);

  const closeAnalyzer = useCallback(() => {
    setShowAnalyzer(false);
    setPreviewCandidate(null);
  }, []);

  if (state.game.phase !== 'playing') {
    return null;
  }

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
        ✕
      </button>
    </div>
  ) : null;

  const openForfeitConfirm = () => setShowForfeitConfirm(true);

  // One shared action bar for Play / Recall / Exchange / Pass. Desktop adds
  // the Analyzer and Shuffle buttons here; mobile keeps those in the score
  // pane/overflow menu so the thumb row stays uncluttered.
  const actionBar = (
    <div className={`action-buttons game-action-bar ${isMobile ? 'action-buttons-mobile' : 'action-buttons-desktop'} ${isAIThinking ? 'is-thinking' : ''}`}>
      <button
        type="button"
        className="btn btn-primary game-action-btn"
        disabled={!preview?.valid || isAIThinking}
        onClick={() => boardGridRef.current?.handlePlay()}
      >
        Play
      </button>
      <button
        type="button"
        className="btn btn-secondary game-action-btn"
        disabled={placedTileIds.length === 0 || isAIThinking}
        onClick={() => boardGridRef.current?.handleRecall()}
      >
        Recall
      </button>
      <button
        type="button"
        className="btn btn-secondary game-action-btn"
        disabled={state.game.bag.count === 0 || isAIThinking}
        onClick={() => setShowExchange(true)}
      >
        Exchange
      </button>
      <button
        type="button"
        className="btn btn-ghost game-action-btn"
        disabled={isAIThinking}
        onClick={passTurn}
      >
        Pass
      </button>
      {!isMobile && analysisEnabled && (
        <button
          type="button"
          className="btn btn-secondary game-action-extra"
          disabled={isAIThinking}
          onClick={openAnalyzer}
        >
          Analyzer
        </button>
      )}
      {!isMobile && (
        <button
          type="button"
          className="btn btn-ghost game-action-extra"
          disabled={isAIThinking}
          onClick={handleShuffle}
        >
          Shuffle
        </button>
      )}
    </div>
  );

  const forfeitModal = showForfeitConfirm ? (
    <div className="modal-overlay" onClick={() => setShowForfeitConfirm(false)}>
      <div
        className="modal forfeit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="forfeit-modal-title"
        onClick={e => e.stopPropagation()}
      >
        <h3 id="forfeit-modal-title">Forfeit this game?</h3>
        <p>Your opponent will be awarded the win. This can&apos;t be undone.</p>
        <div className="forfeit-modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowForfeitConfirm(false)}
          >
            Keep playing
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              setShowForfeitConfirm(false);
              forfeit();
            }}
          >
            Forfeit game
          </button>
        </div>
      </div>
    </div>
  ) : null;

  const bagModal = showTileBag ? (
    <div className="modal-overlay" onClick={() => setShowTileBag(false)}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <TileBagView bag={state.game.bag} />
        <button className="btn btn-secondary" onClick={() => setShowTileBag(false)}>Close</button>
      </div>
    </div>
  ) : null;

  const settingsModal = showSettings ? (
    <Settings onClose={() => setShowSettings(false)} onSimulatorClick={onSimulatorLaunch} />
  ) : null;

  const analyzerModal = analysisEnabled && showAnalyzer ? (
    <AnalyzerPanel
      board={state.game.board}
      rack={currentPlayer?.rack ?? []}
      bagCount={state.game.bag.count}
      onClose={closeAnalyzer}
      onPreview={setPreviewCandidate}
    />
  ) : null;

  const bingoOverlay = animateBingo ? (
    <BingoConfetti score={bingoScore} onDone={() => setAnimateBingo(false)} />
  ) : null;

  // Mobile layout
  if (isMobile) {
    return (
      <div className="game-board-mobile">
        <ScoreBar
          players={state.game.players}
          currentPlayerIndex={state.game.currentPlayerIndex}
          moveHistory={state.game.moveHistory}
          bagCount={state.game.bag.count}
          game={state.game}
          lastMove={lastMoveInfo}
          analysisEnabled={analysisEnabled}
          shakeToShuffle={settings.shakeToShuffle}
          onSettingsClick={() => setShowSettings(true)}
          onOpenBag={() => setShowTileBag(true)}
          onOpenAnalyzer={openAnalyzer}
          onShuffle={handleShuffle}
          onForfeit={openForfeitConfirm}
        />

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
            onPreviewChange={setPreview}
            onDraggingChange={setIsDraggingTile}
            readOnly={isAIThinking}
            sidebarWidth={0}
            padding={boardPadding}
            touchMode={isTouchDevice || isMobile}
            selectedTileId={selectedTileId}
            onSelectRackTile={handleSelectRackTile}
            hintCandidate={previewCandidate}
            showBoardActions={false}
            zoomable
            autoCamera={settings.cameraZoom}
            cameraKey={camera.key}
            cameraCells={camera.cells}
            lastMove={lastMoveInfo}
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
            {actionBar}
          </>
        )}

        {bagModal}
        {settingsModal}
        {analyzerModal}
        {forfeitModal}
        {bingoOverlay}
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
            <button className="btn btn-ghost sidebar-settings-btn" onClick={() => setShowSettings(true)} aria-label="Settings">
              ⚙
            </button>
            <button
              type="button"
              className="btn btn-ghost sidebar-forfeit-btn"
              disabled={isAIThinking}
              onClick={openForfeitConfirm}
            >
              Forfeit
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
              onPreviewChange={setPreview}
              readOnly={isAIThinking}
              sidebarWidth={sidebarWidth}
              padding={boardPadding}
              touchMode={isTouchDevice}
              selectedTileId={selectedTileId}
              onSelectRackTile={handleSelectRackTile}
              hintCandidate={previewCandidate}
              showBoardActions={false}
              lastMove={lastMoveInfo}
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
              {actionBar}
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

      {bagModal}
      {settingsModal}
      {analyzerModal}
      {forfeitModal}
      {bingoOverlay}
    </div>
  );
}
