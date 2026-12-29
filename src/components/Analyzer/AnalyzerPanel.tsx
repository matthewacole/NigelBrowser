import { useEffect, useRef, useState } from 'react';
import type { BoardSquare } from '../../types/BoardSquare';
import type { Tile } from '../../types/Tile';
import type { HookInfo, SolverCandidate } from '../../types/AI';
import { solverManager } from '../../solver/SolverManager';
import { rankCandidates, type RankedCandidate } from '../../ai/AIPolicy';
import { leaveValueForCandidate } from '../../ai/leave';

interface AnalyzerPanelProps {
  board: BoardSquare[][];
  rack: Tile[];
  bagCount: number;
  onClose: () => void;
  onPreview: (candidate: SolverCandidate | null) => void;
}

function coord(row: number, col: number): string {
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

function formatEquity(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}`;
}

export function AnalyzerPanel({ board, rack, bagCount, onClose, onPreview }: AnalyzerPanelProps) {
  const [rows, setRows] = useState<RankedCandidate[]>([]);
  const [hooks, setHooks] = useState<HookInfo[]>([]);
  const [showHooks, setShowHooks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const requestCounter = useRef(0);

  const rackLetters = rack.map(tile => tile.letter);

  useEffect(() => {
    let cancelled = false;
    const requestId = `analyzer:${Date.now()}:${++requestCounter.current}`;
    setLoading(true);
    setError(null);
    setSelectedKey(null);
    onPreview(null);

    solverManager.solve(board, rack, { requestId }).then(candidates => {
      if (cancelled) return;
      const ranked = rankCandidates(candidates, rackLetters, bagCount)
        .slice(0, 25)
        .map(row => {
          const enriched = leaveValueForCandidate(rackLetters, row.candidate, bagCount);
          return {
            ...row,
            candidate: { ...row.candidate, leave: enriched.leave, leaveValue: enriched.leaveValue },
          };
        });
      setRows(ranked);
    }).catch(err => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : String(err));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    solverManager.hooks(board).then(nextHooks => {
      if (!cancelled) setHooks(nextHooks);
    }).catch(() => {
      if (!cancelled) setHooks([]);
    });

    return () => {
      cancelled = true;
      solverManager.cancel(requestId);
    };
  }, [board, rack, bagCount]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const keyFor = (row: RankedCandidate) =>
    `${row.candidate.word}:${row.candidate.row}:${row.candidate.col}:${row.candidate.score}`;

  const selectRow = (row: RankedCandidate) => {
    const key = keyFor(row);
    if (selectedKey === key) {
      setSelectedKey(null);
      onPreview(null);
    } else {
      setSelectedKey(key);
      onPreview(row.candidate);
    }
  };

  const showHint = () => {
    if (rows.length === 0) return;
    setSelectedKey(keyFor(rows[0]));
    onPreview(rows[0].candidate);
  };

  return (
    <div className="modal-overlay analyzer-overlay" onClick={onClose}>
      <div
        className="modal analyzer-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Move analyzer"
        onClick={event => event.stopPropagation()}
      >
        <div className="analyzer-header">
          <div>
            <h2>Move Analyzer</h2>
            <p className="analyzer-subtitle">
              Top plays for the current rack. Select a move to preview it on the board — nothing is committed.
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>

        <div className="analyzer-toolbar">
          <button
            type="button"
            className="btn btn-primary analyzer-hint-btn"
            disabled={loading || rows.length === 0}
            onClick={showHint}
          >
            💡 Hint: show best move
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowHooks(value => !value)}
          >
            {showHooks ? 'Hide hooks' : `Board hooks${hooks.length ? ` (${hooks.length})` : ''}`}
          </button>
        </div>

        {loading && (
          <div className="analyzer-status">Analyzing rack…</div>
        )}
        {error && (
          <div className="analyzer-status analyzer-error">Analysis unavailable: {error}</div>
        )}
        {!loading && !error && rows.length === 0 && (
          <div className="analyzer-status">No legal plays found for this rack.</div>
        )}

        {!loading && rows.length > 0 && (
          <div className="analyzer-moves" role="list">
            <div className="analyzer-row analyzer-row-head" aria-hidden="true">
              <span>#</span>
              <span>Move</span>
              <span>Score</span>
              <span>Leave</span>
              <span>Equity</span>
            </div>
            {rows.map((row, index) => {
              const key = keyFor(row);
              const candidate = row.candidate;
              const selected = key === selectedKey;
              return (
                <button
                  type="button"
                  role="listitem"
                  key={key}
                  className={`analyzer-row ${selected ? 'selected' : ''}`}
                  onClick={() => selectRow(row)}
                >
                  <span className="analyzer-rank">{index + 1}</span>
                  <span className="analyzer-move">
                    <strong>{candidate.word}</strong>
                    <span className="analyzer-coord">{coord(candidate.row, candidate.col)}</span>
                  </span>
                  <span className="analyzer-score">+{candidate.score}</span>
                  <span className="analyzer-leave">{candidate.leave || '—'}</span>
                  <span className="analyzer-equity">{formatEquity(candidate.equity ?? row.utility)}</span>
                </button>
              );
            })}
          </div>
        )}

        {showHooks && (
          <div className="analyzer-hooks">
            <h3>Board hooks</h3>
            {hooks.length === 0 ? (
              <div className="analyzer-status">No hook squares on this board.</div>
            ) : (
              <div className="analyzer-hook-grid">
                {hooks.slice(0, 30).map(hook => (
                  <div key={`${hook.row},${hook.col}`} className="analyzer-hook-item">
                    <strong>{coord(hook.row, hook.col)}</strong>
                    <span>
                      {hook.across.length > 0 ? `across ${hook.across.join('')}` : ''}
                      {hook.across.length > 0 && hook.down.length > 0 ? ' · ' : ''}
                      {hook.down.length > 0 ? `down ${hook.down.join('')}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
