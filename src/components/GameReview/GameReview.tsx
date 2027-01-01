import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGame } from '../../state/GameContext';
import {
  REVIEW_CLASS_LABELS,
  REVIEW_CLASS_ORDER,
  REVIEW_CLASS_SYMBOLS,
  KEY_MOVE_CLASSES,
  boardFromRows,
  loadReviewCache,
  reviewAnalyses,
  runGameReviewShared,
  saveReviewCache,
  type GameReviewData,
  type ReviewCandidate,
  type ReviewClass,
  type ReviewTimelinePoint,
  type ReviewTurn,
} from '../../analysis/gameReview';
import { playerSkillLabel } from '../../types/Player';
import { createTile } from '../../types/Tile';
import { BoardCell } from '../Board/BoardCell';
import { CharacterTile } from '../CharacterTile/CharacterTile';
import { AnalyzerPanel } from '../Analyzer/AnalyzerPanel';
import { NigelLogo } from '../NigelLogo/NigelLogo';
import { TryMoveModal } from './TryMoveModal';

interface GameReviewProps {
  onClose: () => void;
}

interface ProgressState {
  completed: number;
  total: number;
  label: string;
}

function findDefaultTurn(review: GameReviewData): number {
  // Start on the first real mistake; otherwise the first standout move.
  const firstMistake = review.turns.findIndex(turn =>
    turn.moveClass === 'inaccuracy' || turn.moveClass === 'mistake' || turn.moveClass === 'blunder'
  );
  if (firstMistake >= 0) return firstMistake;
  const firstHighlight = review.turns.findIndex(turn =>
    turn.moveClass === 'brilliant' || turn.moveClass === 'great'
  );
  return firstHighlight >= 0 ? firstHighlight : 0;
}

function formatPct(value: number | undefined): string {
  return `${((value ?? 0) * 100).toFixed(1)}%`;
}

function candidateRank(candidate: ReviewCandidate, isStatic: boolean): number {
  return isStatic ? candidate.staticEquity : (candidate.win ?? candidate.staticEquity);
}

function winStateWord(pct: number): 'Winning' | 'Even' | 'Losing' {
  if (pct >= 55) return 'Winning';
  if (pct <= 45) return 'Losing';
  return 'Even';
}

function WinGraph({
  timeline,
  selectedIndex,
  onSelect,
  playerNames,
}: {
  timeline: ReviewTimelinePoint[];
  selectedIndex: number;
  onSelect: (turnIndex: number) => void;
  playerNames?: string[];
}) {
  if (timeline.length === 0) return null;
  const width = 360;
  const height = 118;
  const padX = 8;
  const padTop = 14;
  const padBottom = 8;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const yFor = (pct: number) => padTop + (1 - Math.max(0, Math.min(100, pct)) / 100) * innerH;
  const maxIdx = Math.max(1, timeline.length - 1);
  const points = timeline.map((point, index) => ({
    x: padX + (index / maxIdx) * innerW,
    y: yFor(point.winPct),
    point,
    index,
  }));
  const polyline = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const markerIndex = Math.max(0, Math.min(points.length - 1, selectedIndex + 1));
  const marker = points[markerIndex];
  const markerPct = timeline[markerIndex]?.winPct ?? 50;
  const stateWord = winStateWord(markerPct);
  const player1 = playerNames?.[0] ?? 'Player 1';
  const player2 = playerNames?.[1] ?? 'Player 2';

  return (
    <div className="review-graph review-control-graph">
      <div className="review-graph-head">
        <span>Control of the game — {player1} win chance</span>
        <span className="review-graph-value">{markerPct.toFixed(1)}% · {stateWord}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Control of the game: ${player1} winning chance across the game. Currently ${player1} is ${stateWord.toLowerCase()} at ${markerPct.toFixed(1)}%.`}
      >
        {/* Winning / Even / Losing bands around the 50% line. */}
        <rect x={padX} y={padTop} width={innerW} height={yFor(55) - padTop} className="control-band band-winning" />
        <rect x={padX} y={yFor(55)} width={innerW} height={yFor(45) - yFor(55)} className="control-band band-even" />
        <rect x={padX} y={yFor(45)} width={innerW} height={padTop + innerH - yFor(45)} className="control-band band-losing" />
        {[25, 75].map(pct => (
          <line key={pct} x1={padX} x2={width - padX} y1={yFor(pct)} y2={yFor(pct)} className="review-graph-grid" />
        ))}
        <line x1={padX} x2={width - padX} y1={yFor(50)} y2={yFor(50)} className="review-graph-mid" />
        <text x={padX + 4} y={padTop + 9} className="control-label label-winning">Winning — {player1}</text>
        <text x={padX + 4} y={yFor(50) - 3} className="control-label label-even">Even</text>
        <text x={padX + 4} y={padTop + innerH - 3} className="control-label label-losing">Losing — {player2} winning</text>
        <polyline points={polyline} className="review-graph-line" />
        {points.map(p => (
          <circle
            key={p.point.moveIndex}
            cx={p.x}
            cy={p.y}
            r={p.index === markerIndex ? 4.5 : 5}
            className={`review-graph-point ${p.index === markerIndex ? 'active' : ''}`}
            onClick={() => onSelect(Math.max(0, p.point.moveIndex))}
          >
            <title>{p.point.moveIndex < 0 ? 'Start' : `After ${p.point.moveIndex + 1} move${p.point.moveIndex === 0 ? '' : 's'}`}: {p.point.winPct.toFixed(1)}% — {player1} {winStateWord(p.point.winPct).toLowerCase()}</title>
          </circle>
        ))}
        {marker && <circle cx={marker.x} cy={marker.y} r={3} className="review-graph-dot" />}
      </svg>
    </div>
  );
}

function ReviewBoard({
  rows,
  overlay,
  cellSize,
}: {
  rows: string[];
  overlay: Map<string, string>;
  cellSize: number;
}) {
  const board = useMemo(() => boardFromRows(rows), [rows]);
  return (
    <div
      className="review-board"
      style={{ gridTemplateColumns: `repeat(15, ${cellSize}px)` }}
      role="grid"
      aria-label="Board position before the selected turn"
    >
      {board.flatMap(row => row.map(square => (
        <BoardCell
          key={square.id}
          square={square}
          cellSize={cellSize}
          hintLetter={overlay.get(`${square.row},${square.col}`) ?? null}
        />
      )))}
    </div>
  );
}

export function GameReview({ onClose }: GameReviewProps) {
  const { state, saveReport } = useGame();
  const game = state.game;
  const [review, setReview] = useState<GameReviewData | null>(() => loadReviewCache(game));
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressState>({ completed: 0, total: 0, label: '' });
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [showBest, setShowBest] = useState(true);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [analyseOpen, setAnalyseOpen] = useState(false);
  const [tryMoveOpen, setTryMoveOpen] = useState(false);
  const [moveFilter, setMoveFilter] = useState<{ playerIndex: number | null; cls: ReviewClass | null; action: 'pass' | 'exchange' | null }>({
    playerIndex: null,
    cls: null,
    action: null,
  });
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const cancelledRef = useRef(false);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    cancelledRef.current = false;
    if (review) return;
    setRunning(true);
    setError(null);
    runGameReviewShared(game, (completed, total, label) => {
      if (!cancelledRef.current) setProgress({ completed, total, label });
    })
      .then(data => {
        if (cancelledRef.current) return;
        setReview(data);
        setRunning(false);
        if (data.reviewable) saveReviewCache(data);
      })
      .catch(err => {
        if (cancelledRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
        setRunning(false);
      });
    return () => {
      cancelledRef.current = true;
    };
    // Review for the game at mount; the review screen is re-mounted per game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const turns: ReviewTurn[] = review?.turns ?? [];
  const fallbackIndex = review?.reviewable ? findDefaultTurn(review) : 0;
  const activeIndex = Math.max(0, Math.min(turns.length - 1, selectedIndex ?? fallbackIndex));
  const activeTurn = turns[activeIndex];
  const isStatic = review?.basis === 'static';

  useEffect(() => {
    if (review?.reviewable && selectedIndex === null) {
      setSelectedIndex(findDefaultTurn(review));
    }
  }, [review, selectedIndex]);

  useEffect(() => {
    setPreviewKey(null);
  }, [activeIndex]);

  const selectIndex = useCallback((index: number) => {
    if (turns.length === 0) return;
    const next = Math.max(0, Math.min(turns.length - 1, index));
    setSelectedIndex(next);
  }, [turns.length]);

  const filteredTurns = useMemo(
    () => turns
      .map((turn, index) => ({ turn, index }))
      .filter(({ turn }) =>
        (moveFilter.playerIndex === null || turn.playerIndex === moveFilter.playerIndex) &&
        (moveFilter.cls === null || turn.moveClass === moveFilter.cls) &&
        (moveFilter.action === null || turn.action === moveFilter.action)),
    [turns, moveFilter],
  );

  const filterActive = moveFilter.playerIndex !== null || moveFilter.cls !== null || moveFilter.action !== null;

  const applyMoveFilter = useCallback((filter: typeof moveFilter) => {
    setMoveFilter(filter);
    if (filter.cls !== null || filter.action !== null) {
      const first = turns.findIndex(turn =>
        (filter.playerIndex === null || turn.playerIndex === filter.playerIndex) &&
        (filter.cls === null || turn.moveClass === filter.cls) &&
        (filter.action === null || turn.action === filter.action));
      if (first >= 0) setSelectedIndex(first);
    }
  }, [turns]);

  const toggleClassFilter = useCallback((playerIndex: number, cls: ReviewClass) => {
    const isActive = moveFilter.playerIndex === playerIndex && moveFilter.cls === cls && moveFilter.action === null;
    applyMoveFilter(isActive
      ? { playerIndex: null, cls: null, action: null }
      : { playerIndex, cls, action: null });
  }, [applyMoveFilter, moveFilter]);

  const toggleActionFilter = useCallback((playerIndex: number, action: 'pass' | 'exchange') => {
    const isActive = moveFilter.playerIndex === playerIndex && moveFilter.action === action && moveFilter.cls === null;
    applyMoveFilter(isActive
      ? { playerIndex: null, cls: null, action: null }
      : { playerIndex, cls: null, action });
  }, [applyMoveFilter, moveFilter]);

  // Keyboard shortcuts: arrows step, up/down jump key moves, B toggles best move, Home/End.
  useEffect(() => {
    if (!review?.reviewable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (tryMoveOpen) {
        if (event.key === 'Escape') setTryMoveOpen(false);
        return;
      }
      if (analyseOpen) {
        if (event.key === 'Escape') setAnalyseOpen(false);
        return;
      }
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        selectIndex(activeIndex - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        selectIndex(activeIndex + 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        selectIndex(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        selectIndex(turns.length - 1);
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const step = event.key === 'ArrowUp' ? -1 : 1;
        for (let i = activeIndex + step; i >= 0 && i < turns.length; i += step) {
          const cls = turns[i]?.moveClass;
          if (cls && KEY_MOVE_CLASSES.includes(cls)) {
            selectIndex(i);
            break;
          }
        }
      } else if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        setShowBest(value => !value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [review, activeIndex, turns, selectIndex, onClose, analyseOpen, tryMoveOpen]);

  const cellSize = useMemo(() => {
    const maxBoard = viewportWidth >= 1000 ? 480 : Math.min(viewportWidth - 36, 560);
    return Math.max(16, Math.floor(maxBoard / 15));
  }, [viewportWidth]);

  const activeRows = useMemo(() => {
    if (activeTurn?.snapshot?.rows) return activeTurn.snapshot.rows;
    return Array.from({ length: 15 }, () => '               ');
  }, [activeTurn]);

  const sortedCandidates = useMemo(() => {
    if (!activeTurn) return [];
    return [...activeTurn.candidates].sort((a, b) => {
      const ar = candidateRank(a, !!isStatic);
      const br = candidateRank(b, !!isStatic);
      if (br !== ar) return br - ar;
      return b.score - a.score;
    });
  }, [activeTurn, isStatic]);

  const previewCandidate: ReviewCandidate | null = useMemo(() => {
    if (!activeTurn || activeTurn.action !== 'play') return null;
    if (previewKey) {
      const found = activeTurn.candidates.find(candidate => candidate.key === previewKey);
      if (found) return found;
    }
    if (!showBest) return null;
    return activeTurn.candidates.find(candidate => candidate.key === activeTurn.bestKey)
      ?? sortedCandidates[0]
      ?? null;
  }, [activeTurn, previewKey, showBest, sortedCandidates]);

  const overlay = useMemo(() => {
    const map = new Map<string, string>();
    if (!previewCandidate) return map;
    for (const cell of previewCandidate.placements) {
      map.set(`${cell.row},${cell.col}`, cell.letter.toUpperCase());
    }
    return map;
  }, [previewCandidate]);

  const activeSnapshot = activeTurn?.snapshot;
  const analyseBoard = useMemo(
    () => (activeSnapshot ? boardFromRows(activeSnapshot.rows) : null),
    [activeSnapshot]
  );
  const analyseRack = useMemo(
    () => (activeSnapshot ? activeSnapshot.rack.map(letter => createTile(letter)) : []),
    [activeSnapshot]
  );

  const keyMoments = useMemo(() => {
    if (!review?.reviewable) return [] as { index: number; label: string; turn: ReviewTurn }[];
    const humanIndex = game.players.findIndex(player => player.type === 'human');
    const picks = new Map<number, string>();
    const add = (index: number, label: string) => {
      if (index >= 0 && index < turns.length && !picks.has(index)) picks.set(index, label);
    };
    // Biggest control swing on the win-chance timeline.
    let bestSwing = 0;
    let swingIndex = -1;
    for (let i = 1; i < review.timeline.length; i++) {
      const swing = Math.abs(review.timeline[i].winPct - review.timeline[i - 1].winPct);
      if (swing > bestSwing) {
        bestSwing = swing;
        swingIndex = review.timeline[i].moveIndex;
      }
    }
    if (swingIndex >= 0 && bestSwing >= 5) add(swingIndex, 'Control swing');
    const humanTurns = turns
      .map((turn, index) => ({ turn, index }))
      .filter(entry => entry.turn.playerIndex === humanIndex && !entry.turn.ungraded);
    const lossOf = (turn: ReviewTurn) => ((turn.gradingBasis ?? review.basis) === 'static' ? turn.equityLoss : turn.winLoss * 100);
    const worst = humanTurns.reduce<{ index: number; loss: number } | null>((worstEntry, entry) => {
      const loss = lossOf(entry.turn);
      return !worstEntry || loss > worstEntry.loss ? { index: entry.index, loss } : worstEntry;
    }, null);
    if (worst) add(worst.index, 'Costliest move');
    const standout = humanTurns.find(entry => entry.turn.moveClass === 'brilliant' || entry.turn.moveClass === 'great');
    if (standout) add(standout.index, 'Standout play');
    const missedBingo = humanTurns.find(entry =>
      entry.turn.insight?.factors.some(factor => factor.kind === 'bingo' && factor.tone === 'bad'));
    if (missedBingo) add(missedBingo.index, 'Missed bingo');
    return [...picks.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(0, 4)
      .map(([index, label]) => ({ index, label, turn: turns[index] }));
  }, [review, turns, game.players]);

  const bestCandidate = activeTurn?.candidates.find(candidate => candidate.key === activeTurn.bestKey);
  const turnIsStatic = (activeTurn?.gradingBasis ?? review?.basis) === 'static';
  const staticGame = game.players.length !== 2;
  const progressPct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="game-review" role="dialog" aria-modal="true" aria-label="Game Review">
      <header className="review-header">
        <div className="review-header-title">
          <NigelLogo size="md" />
          <div>
            <h2>Game Review</h2>
            <p className="review-sub">
              {game.players.map(player => player.name).join(' vs ')}
              {review ? ` · ${turns.length} moves` : ''}
              {review ? (review.basis === 'static' ? ' · static review (score + leave)' : ' · 3-ply Wolges simulation') : ''}
            </p>
          </div>
        </div>
        <div className="review-header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!review?.reviewable}
            title={!review?.reviewable ? 'Available once the review is ready' : 'Download a report of this game'}
            onClick={() => saveReport(review ? reviewAnalyses(review) : undefined)}
          >
            Save Report
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            ← Back
          </button>
        </div>
      </header>

      {running && !review && (
        <div className="review-progress-card">
          <div className="review-progress-title">
            <span className="loading-spinner" />
            <span>Analyzing the game…</span>
          </div>
          <div className="review-progress-bar">
            <div className="review-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="review-progress-text">
            {progress.label || 'Preparing positions…'}
            {progress.total > 0 ? ` (${progress.completed} / ${progress.total})` : ''}
          </div>
          <p className="review-progress-note">
            {staticGame
              ? 'Each turn is solved with Wolges and ranked by static equity (score + leave). This can take a few seconds.'
              : 'Each turn is solved statically, then the top moves and the played move are simulated with Wolges. This can take a minute or two. Finished reviews are cached.'}
          </p>
        </div>
      )}

      {error && (
        <div className="review-progress-card review-error">
          <strong>Could not analyze this game.</strong>
          <p>{error}</p>
        </div>
      )}

      {review && !review.reviewable && (
        <div className="review-progress-card">
          <strong>Review unavailable</strong>
          <p>{review.reason}</p>
        </div>
      )}

      {review?.reviewable && activeTurn && (
        <>
          <section className="review-top">
            <div className="review-summary-cards">
              {review.players.map(stats => {
                const player = game.players[stats.playerIndex];
                if (!player) return null;
                return (
                  <div key={player.id} className={`review-summary-card accent-${stats.playerIndex}`}>
                    <div className="review-summary-head">
                      <CharacterTile player={player} />
                      <div className="review-summary-player">
                        <strong>{player.name}</strong>
                        <span>{playerSkillLabel(player)}</span>
                      </div>
                      <div
                        className="review-accuracy"
                        title={isStatic
                          ? 'Strategy score (1–99): average move accuracy based on static equity loss (score + leave).'
                          : "Strategy score (1–99): average move accuracy — 99 for the engine's top simulated moves, dropping to 1 at a 12% win-chance loss or worse."}
                      >
                        {stats.strategyScore > 0 ? stats.strategyScore : '—'}
                        <small>strategy</small>
                      </div>
                    </div>
                    <div className="review-stat-grid">
                      <span>Engine's choice</span>
                      <strong>{stats.engineChoices} / {stats.gradedMoves}</strong>
                      <span title="How lucky you were in drawing tiles: tiles you actually drew each turn, rated 1–99 against random draws of the same size.">Luck (tiles drawn)</span>
                      <strong title="How lucky you were in drawing tiles: tiles you actually drew each turn, rated 1–99 against random draws of the same size.">{stats.luckScore}</strong>
                      <span title="Average move accuracy behind the Strategy score (0–100).">Accuracy</span>
                      <strong>{stats.accuracy}</strong>
                      {isStatic ? (
                        <>
                          <span>Avg equity lost</span>
                          <strong>{stats.avgEquityLoss.toFixed(1)}</strong>
                          <span>Total equity lost</span>
                          <strong>{stats.totalEquityLoss.toFixed(1)}</strong>
                        </>
                      ) : (
                        <>
                          <span>Avg win% lost</span>
                          <strong>{formatPct(stats.avgWinLoss)}</strong>
                          <span>Total win% lost</span>
                          <strong>{formatPct(stats.totalWinLoss)}</strong>
                          <span>Spread lost</span>
                          <strong>{stats.totalSpreadLoss.toFixed(1)}</strong>
                        </>
                      )}
                    </div>
                    {stats.gradedMoves > 0 && (
                      <div className="review-class-bar" role="img" aria-label={`${player.name}: ${REVIEW_CLASS_ORDER.filter(cls => stats.classCounts[cls] > 0).map(cls => `${REVIEW_CLASS_LABELS[cls]} ${stats.classCounts[cls]}`).join(', ')}`}>
                        {REVIEW_CLASS_ORDER.map(cls => {
                          const count = stats.classCounts[cls];
                          if (count === 0) return null;
                          const pct = Math.round((count / stats.gradedMoves) * 100);
                          const isActive = moveFilter.playerIndex === stats.playerIndex && moveFilter.cls === cls && moveFilter.action === null;
                          return (
                            <button
                              key={cls}
                              type="button"
                              className={`review-class-seg cls-${cls} ${isActive ? 'is-active' : ''}`}
                              style={{ width: `${pct}%` }}
                              title={`${REVIEW_CLASS_LABELS[cls]}: ${count} (${pct}%) — filter moves`}
                              aria-pressed={isActive}
                              onClick={() => toggleClassFilter(stats.playerIndex, cls)}
                            />
                          );
                        })}
                      </div>
                    )}
                    <div className="review-class-chips">
                      {REVIEW_CLASS_ORDER.filter(cls => stats.classCounts[cls] > 0).map(cls => {
                        const pct = stats.gradedMoves > 0 ? Math.round((stats.classCounts[cls] / stats.gradedMoves) * 100) : 0;
                        const isActive = moveFilter.playerIndex === stats.playerIndex && moveFilter.cls === cls && moveFilter.action === null;
                        return (
                          <button
                            key={cls}
                            type="button"
                            className={`review-class-chip cls-${cls} ${isActive ? 'is-active' : ''}`}
                            title={`${REVIEW_CLASS_LABELS[cls]} moves by ${player.name} — ${pct}% of graded moves`}
                            aria-pressed={isActive}
                            onClick={() => toggleClassFilter(stats.playerIndex, cls)}
                          >
                            {REVIEW_CLASS_SYMBOLS[cls]} {stats.classCounts[cls]}
                            <span className="review-class-pct">{pct}%</span>
                          </button>
                        );
                      })}
                      {stats.passCount > 0 && (
                        <button
                          type="button"
                          className={`review-class-chip cls-none ${moveFilter.playerIndex === stats.playerIndex && moveFilter.action === 'pass' ? 'is-active' : ''}`}
                          title={`Passes by ${player.name}`}
                          aria-pressed={moveFilter.playerIndex === stats.playerIndex && moveFilter.action === 'pass'}
                          onClick={() => toggleActionFilter(stats.playerIndex, 'pass')}
                        >
                          Pass {stats.passCount}
                        </button>
                      )}
                      {stats.exchangeCount > 0 && (
                        <button
                          type="button"
                          className={`review-class-chip cls-none ${moveFilter.playerIndex === stats.playerIndex && moveFilter.action === 'exchange' ? 'is-active' : ''}`}
                          title={`Exchanges by ${player.name}`}
                          aria-pressed={moveFilter.playerIndex === stats.playerIndex && moveFilter.action === 'exchange'}
                          onClick={() => toggleActionFilter(stats.playerIndex, 'exchange')}
                        >
                          Exchange {stats.exchangeCount}
                        </button>
                      )}
                      {stats.ungradedCount > 0 && (
                        <span className="review-class-chip cls-none" title="Turns that could not be graded">
                          Ungraded {stats.ungradedCount}
                        </span>
                      )}
                    </div>
                    {stats.focusAreas.length > 0 && (
                      <p className="review-focus">
                        Focus:{' '}
                        {stats.focusAreas.map(area => `${area.label} ×${area.count}`).join(' · ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <details className="review-legend">
              <summary>What the chess-style symbols mean</summary>
              <div className="review-legend-grid">
                {REVIEW_CLASS_ORDER.map(cls => (
                  <span key={cls} className={`review-class-chip cls-${cls}`}>
                    {REVIEW_CLASS_SYMBOLS[cls]} {REVIEW_CLASS_LABELS[cls]}
                  </span>
                ))}
              </div>
              <p>Symbols are chess annotations: <strong>!!</strong> brilliant, <strong>!</strong> great, <strong>★</strong> the engine’s best, <strong>✓</strong> strong, through to <strong>??</strong> blunder. Strategy and Luck are scored 1–99.</p>
            </details>
            {isStatic ? (
              <div className="review-graph review-static-note">
                <div className="review-graph-head">
                  <span>Static review</span>
                </div>
                <p>
                  Multiplayer games are graded with static equity (score plus tiles left on the rack).
                  Win% simulation is only available for two players.
                </p>
              </div>
            ) : (
              <WinGraph timeline={review.timeline} selectedIndex={activeIndex} onSelect={selectIndex} playerNames={game.players.map(player => player.name)} />
            )}
          </section>

          {review.matchAssessments && review.matchAssessments.length > 0 && (
            <section className="review-match-assessments" aria-label="Match assessment">
              <div className="review-match-head">
                <h3>Match assessment</h3>
                <span>How each bot suited your level this game, by accuracy</span>
              </div>
              <div className="review-match-cards">
                {review.matchAssessments.map(assessment => {
                  const bot = game.players[assessment.botIndex];
                  const human = game.players[assessment.humanIndex];
                  if (!bot || !human) return null;
                  return (
                    <div
                      key={`${assessment.humanIndex}-${assessment.botIndex}`}
                      className={`review-match-card verdict-${assessment.verdict}`}
                    >
                      <div className="review-match-card-head">
                        <CharacterTile player={bot} mini />
                        <strong>{assessment.headline}</strong>
                      </div>
                      <p className="review-match-detail">
                        {human.name !== 'You' ? `${human.name}: ` : ''}{assessment.detail}
                      </p>
                      <div className="review-match-meta">
                        <span className="review-match-acc">
                          You {assessment.humanAccuracy} · {bot.name} {assessment.botAccuracy}
                        </span>
                        {assessment.suggestedBotName && (
                          <span className="review-match-suggest">
                            Try next: {assessment.suggestedBotName}
                            {assessment.suggestedBotSkill ? ` (${assessment.suggestedBotSkill})` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {keyMoments.length > 0 && (
            <section className="review-keymoments" aria-label="Key moments">
              <h3>Key moments</h3>
              <div className="review-keymoment-chips">
                {keyMoments.map(moment => (
                  <button
                    key={moment.index}
                    type="button"
                    className={`review-keymoment-chip ${moment.index === activeIndex ? 'is-active' : ''}`}
                    onClick={() => selectIndex(moment.index)}
                  >
                    <strong>{moment.label}</strong>
                    <span>
                      Turn {moment.turn.turnNumber} · {game.players[moment.turn.playerIndex]?.name} · {moment.turn.playedNotation || moment.turn.playedWord}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <div className="review-main">
            <section className="review-board-pane">
              <div className="review-nav">
                <button type="button" className="btn btn-secondary" onClick={() => selectIndex(0)} aria-label="First move">«</button>
                <button type="button" className="btn btn-secondary" onClick={() => selectIndex(activeIndex - 1)} aria-label="Previous move">‹</button>
                <span className="review-nav-label">
                  Move {activeIndex + 1} / {turns.length}
                </span>
                <button type="button" className="btn btn-secondary" onClick={() => selectIndex(activeIndex + 1)} aria-label="Next move">›</button>
                <button type="button" className="btn btn-secondary" onClick={() => selectIndex(turns.length - 1)} aria-label="Last move">»</button>
                <button
                  type="button"
                  className={`btn ${showBest ? 'btn-primary' : 'btn-secondary'} review-best-toggle`}
                  onClick={() => setShowBest(value => !value)}
                  title="Show or hide the engine's best move (B)"
                >
                  {showBest ? '★ Best move: on' : '★ Best move: off'}
                </button>
              </div>

              <div className="review-board-wrap">
                <div className="review-board-frame">
                  <ReviewBoard rows={activeRows} overlay={overlay} cellSize={cellSize} />
                  {previewCandidate && (
                    <div className="review-overlay-caption">
                      <span className="review-overlay-dot" />
                      {previewKey && previewKey !== activeTurn.bestKey ? 'Preview' : 'Best'}: {previewCandidate.notation}
                      {' '}for {previewCandidate.score} pts
                      {isStatic
                        ? ` · equity ${previewCandidate.staticEquity.toFixed(1)}`
                        : ` · win ${formatPct(previewCandidate.win)}`}
                    </div>
                  )}
                </div>
              </div>

              <div className="review-turn-detail">
                <div className="review-turn-head">
                  <div className="review-turn-id">
                    <CharacterTile player={game.players[activeTurn.playerIndex]} mini />
                    <div>
                      <strong>Turn {activeTurn.turnNumber} · {game.players[activeTurn.playerIndex]?.name}</strong>
                      <span>
                        {activeTurn.action === 'play'
                          ? `Played ${activeTurn.playedNotation || activeTurn.playedWord}${activeTurn.playedScore ? ` (+${activeTurn.playedScore})` : ''}`
                          : activeTurn.action === 'exchange' ? 'Exchanged tiles' : 'Passed'}
                      </span>
                    </div>
                  </div>
                  {activeTurn.moveClass && (
                    <span className={`review-class-chip large cls-${activeTurn.moveClass}`}>
                      {REVIEW_CLASS_SYMBOLS[activeTurn.moveClass]} {REVIEW_CLASS_LABELS[activeTurn.moveClass]}
                    </span>
                  )}
                </div>

                {activeTurn.insight && (
                  <div className="review-insight">
                    <p className="review-insight-headline">{activeTurn.insight.headline}</p>
                    <ul className="review-insight-factors">
                      {activeTurn.insight.factors.map((factor, index) => (
                        <li key={`${factor.kind}-${index}`} className={`tone-${factor.tone}`}>
                          <strong>{factor.label}:</strong> {factor.detail}
                        </li>
                      ))}
                    </ul>
                    {activeTurn.insight.advice && (
                      <p className="review-insight-advice">💡 {activeTurn.insight.advice}</p>
                    )}
                    {activeTurn.insight.engineNote && (
                      <p className="review-insight-engine">{activeTurn.insight.engineNote}</p>
                    )}
                  </div>
                )}

                {activeTurn.ungraded ? (
                  <p className="review-turn-note">
                    {activeTurn.error ?? 'This turn could not be graded.'}
                  </p>
                ) : (
                  <>
                    <div className="review-turn-stats">
                      {turnIsStatic ? (
                        <>
                          <div><span>Equity lost</span><strong>{activeTurn.equityLoss.toFixed(1)}</strong></div>
                          <div><span>Best equity</span><strong>{bestCandidate ? bestCandidate.staticEquity.toFixed(1) : '—'}</strong></div>
                          <div><span>Best move</span><strong>{bestCandidate ? `${bestCandidate.notation} (${bestCandidate.score})` : '—'}</strong></div>
                          <div><span>Best leave</span><strong>{bestCandidate?.leave || '—'}</strong></div>
                        </>
                      ) : (
                        <>
                          <div><span>Win% lost</span><strong>{(activeTurn.winLoss * 100).toFixed(1)}%{activeTurn.uncertain ? ' (?)' : ''}</strong></div>
                          <div><span>Margin</span><strong>±{(activeTurn.winLossMargin * 100).toFixed(1)}%</strong></div>
                          <div><span>Spread lost</span><strong>{activeTurn.spreadLoss.toFixed(1)}</strong></div>
                          <div><span>Best move</span><strong>{bestCandidate ? `${bestCandidate.notation} (${bestCandidate.score})` : '—'}</strong></div>
                        </>
                      )}
                    </div>
                    {!turnIsStatic && activeTurn.uncertain && (
                      <p className="review-turn-note">
                        (?) The win-chance loss is within the simulation's margin of error — treat it as a close call.
                      </p>
                    )}
                    {activeTurn.reason && !activeTurn.insight && <p className="review-turn-reason">{activeTurn.reason}</p>}
                  </>
                )}

                <div className="review-turn-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!activeSnapshot || activeTurn.action !== 'play'}
                    onClick={() => setTryMoveOpen(true)}
                    title="Set out your own move in this position and have the engine judge it"
                  >
                    Try a move
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!activeSnapshot}
                    onClick={() => setAnalyseOpen(true)}
                    title="Open the Analyzer at the position before this move"
                  >
                    Analyze from here
                  </button>
                </div>

                {sortedCandidates.length > 0 && (
                  <div className={`review-candidates ${turnIsStatic ? 'is-static' : ''}`}>
                    <div className="review-candidates-head">
                      <span>Move</span>
                      <span>Pts</span>
                      <span>Leave</span>
                      {turnIsStatic ? <span>Equity</span> : <span>Win%</span>}
                      {!turnIsStatic && <span>Iter</span>}
                    </div>
                    {sortedCandidates.map(candidate => (
                      <button
                        type="button"
                        key={candidate.key}
                        className={`review-candidate-row ${candidate.isPlayed ? 'played' : ''} ${previewKey === candidate.key ? 'previewing' : ''}`}
                        onMouseEnter={() => setPreviewKey(candidate.key)}
                        onMouseLeave={() => setPreviewKey(null)}
                        onFocus={() => setPreviewKey(candidate.key)}
                        onBlur={() => setPreviewKey(null)}
                        onClick={() => setPreviewKey(candidate.key)}
                      >
                        <span className="review-cand-move">
                          {candidate.notation}
                          {candidate.isPlayed && <em>played</em>}
                        </span>
                        <span>{candidate.score}</span>
                        <span>{candidate.leave || '—'}</span>
                        {turnIsStatic ? (
                          <span>{candidate.staticEquity.toFixed(1)}</span>
                        ) : (
                          <>
                            <span>
                              {formatPct(candidate.win)}
                              {(candidate.margin ?? 0) > 0 ? <small> ±{((candidate.margin ?? 0) * 100).toFixed(1)}</small> : null}
                            </span>
                            <span>{candidate.iterations ?? '—'}</span>
                          </>
                        )}
                      </button>
                    ))}
                    <p className="review-candidates-note">
                      {turnIsStatic
                        ? 'Hover or focus an alternative to preview it on the board. Equity combines points scored with the value of tiles kept.'
                        : 'Hover or focus an alternative to preview it on the board. Win% shows the simulated chance for the player to move; ± is the 95% margin of error.'}
                    </p>
                  </div>
                )}
              </div>
            </section>

            <aside className="review-side">
              <div className="review-side-head">
                <h3>Moves</h3>
                <span className="review-side-hint">← → step · ↑ ↓ key moves · B best</span>
              </div>
              {filterActive && (
                <div className="review-filter-bar">
                  <span>
                    Showing {filteredTurns.length} of {turns.length}
                    {moveFilter.playerIndex !== null ? ` · ${game.players[moveFilter.playerIndex]?.name ?? ''}` : ''}
                    {moveFilter.cls ? ` · ${REVIEW_CLASS_LABELS[moveFilter.cls]}` : ''}
                    {moveFilter.action ? ` · ${moveFilter.action === 'pass' ? 'Passes' : 'Exchanges'}` : ''}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary review-filter-clear"
                    onClick={() => applyMoveFilter({ playerIndex: null, cls: null, action: null })}
                  >
                    Clear filter
                  </button>
                </div>
              )}
              <div className="review-moves" role="list">
                {filteredTurns.length === 0 && (
                  <p className="review-turn-note">No moves match this filter.</p>
                )}
                {filteredTurns.map(({ turn, index }) => {
                  const player = game.players[turn.playerIndex];
                  const isActive = index === activeIndex;
                  return (
                    <button
                      type="button"
                      role="listitem"
                      key={turn.moveIndex}
                      className={`review-move-row ${isActive ? 'active' : ''} ${turn.moveClass ? `cls-row-${turn.moveClass}` : ''}`}
                      onClick={() => selectIndex(index)}
                    >
                      <span className="review-move-num">{turn.turnNumber}</span>
                      {player && <CharacterTile player={player} mini />}
                      <span className="review-move-main">
                        <strong>{turn.playedNotation || turn.playedWord}</strong>
                        {turn.playedScore > 0 && <small>+{turn.playedScore}</small>}
                      </span>
                      {turn.moveClass ? (
                        <span className={`review-class-chip cls-${turn.moveClass}`} title={REVIEW_CLASS_LABELS[turn.moveClass]}>
                          {REVIEW_CLASS_SYMBOLS[turn.moveClass]}
                        </span>
                      ) : (
                        <span className="review-class-chip cls-none">—</span>
                      )}
                      <span className="review-move-loss">
                        {turn.ungraded
                          ? '—'
                          : (turn.gradingBasis ?? review.basis) === 'static'
                            ? `-${turn.equityLoss.toFixed(1)}`
                            : `${(turn.winLoss * 100).toFixed(1)}%${turn.uncertain ? ' (?)' : ''}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>
          </div>
        </>
      )}

      {analyseOpen && analyseBoard && activeSnapshot && (
        <AnalyzerPanel
          board={analyseBoard}
          rack={analyseRack}
          bagCount={activeSnapshot.bagCount}
          onClose={() => setAnalyseOpen(false)}
          onPreview={() => {}}
        />
      )}

      {tryMoveOpen && activeTurn && activeTurn.action === 'play' && activeTurn.snapshot && (
        <TryMoveModal
          game={game}
          turn={activeTurn}
          onClose={() => {
            setTryMoveOpen(false);
            setSelectedIndex(activeIndex);
          }}
        />
      )}
    </div>
  );
}
