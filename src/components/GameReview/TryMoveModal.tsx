import { useCallback, useMemo, useRef, useState } from 'react';
import type { Move } from '../../types/Move';
import type { GameState } from '../../types/GameState';
import type { Tile as TileType } from '../../types/Tile';
import type { EnginePlay } from '../../types/AI';
import { createTile } from '../../types/Tile';
import { BoardGrid, type BoardGridHandle } from '../Board/BoardGrid';
import { Rack } from '../Rack/Rack';
import { useResponsive } from '../../hooks/useResponsive';
import { solverManager } from '../../solver/SolverManager';
import {
  boardFromRows,
  buildEnginePlayFromCells,
  REVIEW_CLASS_LABELS,
  REVIEW_CLASS_SYMBOLS,
  type ReviewClass,
  type ReviewTurn,
} from '../../analysis/gameReview';
import { hashString } from '../../utils/random';

interface TryMoveModalProps {
  game: GameState;
  turn: ReviewTurn;
  onClose: () => void;
}

interface TryResult {
  moveClass?: ReviewClass;
  ungraded?: boolean;
  error?: string;
  uncertain?: boolean;
  winLoss: number;
  margin: number;
  spreadLoss: number;
  playedWin: number;
  bestWin: number;
  bestNotation?: string;
  bestScore?: number;
  iterations: number;
  word: string;
  score: number;
}

function keyOf(play: EnginePlay): string {
  return `${play.down ? 1 : 0}:${play.lane}:${play.idx}:${play.word.join(',')}:${play.score}`;
}

function marginOf(result: { winVariance?: number; iterations: number }): number {
  if (!result.winVariance || result.iterations < 2) return 0;
  return 1.96 * Math.sqrt(Math.max(0, result.winVariance) / result.iterations);
}

export function TryMoveModal({ game, turn, onClose }: TryMoveModalProps) {
  const { isTouchDevice } = useResponsive();
  const snapshot = turn.snapshot;
  const boardRef = useRef<BoardGridHandle>(null);
  const [placedIds, setPlacedIds] = useState<string[]>([]);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null);
  const [result, setResult] = useState<TryResult | null>(null);
  const [judging, setJudging] = useState(false);

  const board = useMemo(() => boardFromRows(snapshot?.rows ?? []), [snapshot]);
  const rackTiles = useMemo<TileType[]>(
    () => (snapshot?.rack ?? []).map(letter => createTile(letter)),
    [snapshot]
  );
  const visibleRack = rackTiles.filter(tile => !placedIds.includes(tile.id));

  const handleRackPointerDown = useCallback((tile: TileType, event: React.PointerEvent) => {
    boardRef.current?.handleRackPointerDown(tile, event);
  }, []);

  const handleRecallTiles = useCallback(() => {
    setSelectedTileId(null);
  }, []);

  const handleTryMove = useCallback(async (move: Move) => {
    if (!snapshot || judging) return;
    setJudging(true);
    setResult(null);
    const word = move.wordsFormed[0] ?? '';
    try {
      const triedPlay = buildEnginePlayFromCells(
        snapshot.rows,
        move.tiles.map(pt => ({ row: pt.row, col: pt.col, letter: pt.tile.letter.toUpperCase() })),
        move.direction === 'horizontal',
        move.score
      );
      if (!triedPlay) {
        setResult({ ungraded: true, error: 'That move could not be converted into an engine play.', winLoss: 0, margin: 0, spreadLoss: 0, playedWin: 0, bestWin: 0, iterations: 0, word, score: move.score });
        return;
      }

      const bestCandidate = turn.candidates.find(candidate => candidate.key === turn.bestKey)
        ?? [...turn.candidates].sort((a, b) => b.win - a.win)[0];
      const plays: EnginePlay[] = [triedPlay];
      let bestPlay: EnginePlay | null = null;
      if (bestCandidate) {
        bestPlay = buildEnginePlayFromCells(snapshot.rows, bestCandidate.placements, bestCandidate.horizontal, bestCandidate.score);
        if (bestPlay && keyOf(bestPlay) !== keyOf(triedPlay)) plays.push(bestPlay);
      }

      const seed = hashString(`${game.gameId}:${turn.moveIndex}:try:${move.score}:${word}`) >>> 0;
      const sim = await solverManager.simulateTurn(snapshot.rows, snapshot.rack, plays, {
        scores: snapshot.scores,
        turn: turn.playerIndex,
        zeroTurns: snapshot.zeroTurns,
        passTurns: 0,
        seed,
        plies: snapshot.bagCount === 0 ? null : 3,
        maxMs: 1400,
        iterations: 600,
        requestId: `try:${game.gameId}:${turn.moveIndex}:${Date.now()}`,
      });

      const triedResult = sim.find(item => keyOf(item.play) === keyOf(triedPlay));
      if (!triedResult) {
        setResult({ ungraded: true, error: 'Simulation did not produce a result for that move.', winLoss: 0, margin: 0, spreadLoss: 0, playedWin: 0, bestWin: 0, iterations: 0, word, score: move.score });
        return;
      }
      const leader = [...sim].sort((a, b) => (b.win !== a.win ? b.win - a.win : b.equity - a.equity))[0];
      const bestResult = bestPlay
        ? sim.find(item => keyOf(item.play) === keyOf(bestPlay)) ?? leader
        : leader;
      const winLoss = Math.max(0, leader.win - triedResult.win);
      const margin = Math.sqrt(marginOf(leader) ** 2 + marginOf(triedResult) ** 2);
      const spreadLoss = Math.max(0, (leader.spread ?? leader.equity) - (triedResult.spread ?? triedResult.equity));

      let moveClass: ReviewClass;
      if (winLoss <= 1e-6) moveClass = 'best';
      else if (winLoss <= 0.01) moveClass = 'excellent';
      else if (winLoss <= 0.03) moveClass = 'good';
      else if (winLoss <= 0.06) moveClass = 'inaccuracy';
      else if (winLoss <= 0.12) moveClass = 'mistake';
      else moveClass = 'blunder';

      setResult({
        moveClass,
        uncertain: winLoss > 0 && winLoss <= margin,
        winLoss,
        margin,
        spreadLoss,
        playedWin: triedResult.win,
        bestWin: leader.win,
        bestNotation: bestCandidate?.notation,
        bestScore: bestCandidate?.score,
        iterations: triedResult.iterations,
        word,
        score: move.score,
      });
    } catch (error) {
      setResult({
        ungraded: true,
        error: error instanceof Error ? error.message : String(error),
        winLoss: 0,
        margin: 0,
        spreadLoss: 0,
        playedWin: 0,
        bestWin: 0,
        iterations: 0,
        word,
        score: move.score,
      });
    } finally {
      setJudging(false);
    }
  }, [game.gameId, judging, snapshot, turn]);

  if (!snapshot) return null;

  return (
    <div className="modal-overlay try-move-overlay" onClick={onClose}>
      <div
        className="modal try-move-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Try a move"
        onClick={event => event.stopPropagation()}
      >
        <div className="try-move-head">
          <div>
            <h2>Try a move</h2>
            <p>
              Turn {turn.turnNumber} · {game.players[turn.playerIndex]?.name} · set out your own move in this position and let the engine judge it.
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>

        <div className="try-move-body">
          <BoardGrid
            ref={boardRef}
            board={board}
            onCommitMove={handleTryMove}
            rackTiles={visibleRack}
            onRecallTiles={handleRecallTiles}
            onPlacedTilesChange={setPlacedIds}
            sidebarWidth={0}
            padding={16}
            touchMode={isTouchDevice}
            selectedTileId={selectedTileId}
            onSelectRackTile={tile => setSelectedTileId(tile?.id ?? null)}
          />

          <Rack
            tiles={visibleRack}
            selectedTileId={selectedTileId}
            onTileClick={tile => setSelectedTileId(prev => (prev === tile.id ? null : tile.id))}
            onTilePointerDown={handleRackPointerDown}
            tapToPlace={isTouchDevice}
          />

          {judging && (
            <div className="try-move-result">
              <span className="loading-spinner" /> Simulating your move…
            </div>
          )}

          {result && (
            <div className="try-move-result">
              {result.ungraded ? (
                <span className="try-move-result-error">{result.error}</span>
              ) : (
                <>
                  <div className="try-move-result-head">
                    <strong>{result.word} for {result.score}</strong>
                    {result.moveClass && (
                      <span className={`review-class-chip large cls-${result.moveClass}`}>
                        {REVIEW_CLASS_SYMBOLS[result.moveClass]} {REVIEW_CLASS_LABELS[result.moveClass]}
                      </span>
                    )}
                  </div>
                  <div className="try-move-result-stats">
                    <span>Win% lost <strong>{(result.winLoss * 100).toFixed(1)}%{result.uncertain ? ' (?)' : ''}</strong></span>
                    <span>Margin <strong>±{(result.margin * 100).toFixed(1)}%</strong></span>
                    <span>Spread lost <strong>{result.spreadLoss.toFixed(1)}</strong></span>
                    <span>Your win% <strong>{(result.playedWin * 100).toFixed(1)}%</strong></span>
                    <span>Best win% <strong>{(result.bestWin * 100).toFixed(1)}%</strong></span>
                    <span>Iterations <strong>{result.iterations}</strong></span>
                  </div>
                  {result.moveClass !== 'best' && result.bestNotation && (
                    <p className="try-move-best">Engine preferred {result.bestNotation} for {result.bestScore}.</p>
                  )}
                  {result.uncertain && (
                    <p className="try-move-best">(?) Within the simulation's margin of error — effectively a close call.</p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
