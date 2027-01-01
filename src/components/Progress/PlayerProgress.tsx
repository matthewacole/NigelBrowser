import { useEffect, useMemo, useRef, useState } from 'react';
import {
  clearPlayerHistory,
  generateTips,
  importHistoryJson,
  loadPlayerHistory,
  markHistoryExported,
  type PlayerHistoryData,
} from '../../analysis/playerHistory';
import { REVIEW_CLASS_LABELS, REVIEW_CLASS_ORDER, REVIEW_CLASS_SYMBOLS } from '../../analysis/gameReview';
import { NigelLogo } from '../NigelLogo/NigelLogo';

interface PlayerProgressProps {
  onClose: () => void;
}

interface StorageStatus {
  persisted: boolean | null;
  usage: number | null;
  quota: number | null;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function rollingAverage(values: (number | null)[], windowSize: number): (number | null)[] {
  return values.map((_, index) => {
    const slice = values.slice(Math.max(0, index - windowSize + 1), index + 1).filter((value): value is number => value !== null);
    return slice.length ? slice.reduce((sum, value) => sum + value, 0) / slice.length : null;
  });
}

function TrendChart({ history }: { history: PlayerHistoryData }) {
  const entries = history.entries;
  if (entries.length === 0) return null;
  const width = 640;
  const height = 180;
  const padX = 28;
  const padTop = 14;
  const padBottom = 22;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;
  const xFor = (index: number) => padX + (entries.length === 1 ? innerW / 2 : (index / (entries.length - 1)) * innerW);
  const yFor = (value: number) => padTop + (1 - value / 100) * innerH;
  const strategyValues = entries.map(entry => entry.strategy);
  const rolling = rollingAverage(strategyValues, 5);
  const line = (values: (number | null)[]) => values
    .map((value, index) => (value === null ? null : `${xFor(index).toFixed(1)},${yFor(value).toFixed(1)}`))
    .filter(Boolean)
    .join(' ');
  const recent = entries.slice(-5);
  const previous = entries.slice(-10, -5);
  const avg = (list: typeof recent) => {
    const scored = list.filter(entry => entry.strategy !== null);
    return scored.length ? Math.round(scored.reduce((sum, entry) => sum + (entry.strategy ?? 0), 0) / scored.length) : null;
  };
  const recentAvg = avg(recent);
  const previousAvg = avg(previous);

  return (
    <div className="progress-chart-card">
      <div className="progress-chart-head">
        <h3>Strategy over time</h3>
        <span>
          {entries.length} recorded game{entries.length === 1 ? '' : 's'}
          {recentAvg !== null ? ` · last 5 avg ${recentAvg}` : ''}
          {recentAvg !== null && previousAvg !== null
            ? ` (${recentAvg - previousAvg >= 0 ? '+' : ''}${recentAvg - previousAvg} vs previous 5)`
            : ''}
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Strategy score trend across recorded games" className="progress-chart">
        {[0, 25, 50, 75, 100].map(value => (
          <g key={value}>
            <line x1={padX} x2={width - padX} y1={yFor(value)} y2={yFor(value)} className="progress-chart-grid" />
            <text x={4} y={yFor(value) + 3} className="progress-chart-axis">{value}</text>
          </g>
        ))}
        <polyline points={line(entries.map(entry => entry.luck))} className="progress-line-luck" />
        <polyline points={line(strategyValues)} className="progress-line-strategy" />
        <polyline points={line(rolling)} className="progress-line-rolling" />
        {entries.map((entry, index) => entry.strategy === null ? null : (
          <circle key={entry.gameId} cx={xFor(index)} cy={yFor(entry.strategy)} r={3} className="progress-point">
            <title>{formatDate(entry.date)}: Strategy {entry.strategy}, Luck {entry.luck}</title>
          </circle>
        ))}
        <text x={padX} y={height - 6} className="progress-chart-axis">Older</text>
        <text x={width - padX} y={height - 6} textAnchor="end" className="progress-chart-axis">Recent</text>
      </svg>
      <div className="progress-chart-legend">
        <span className="legend-strategy">Strategy (per game)</span>
        <span className="legend-rolling">5-game average</span>
        <span className="legend-luck">Luck (tiles drawn)</span>
      </div>
      <p className="progress-chart-note">
        Luck swings game to game by design — compare the solid Strategy line and its rolling average to see real growth.
      </p>
    </div>
  );
}

export function PlayerProgress({ onClose }: PlayerProgressProps) {
  const [history, setHistory] = useState<PlayerHistoryData>(() => loadPlayerHistory());
  const [storageStatus, setStorageStatus] = useState<StorageStatus>({ persisted: null, usage: null, quota: null });
  const [message, setMessage] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const estimate = await navigator.storage?.estimate?.();
        const persisted = await navigator.storage?.persisted?.();
        if (!cancelled) {
          setStorageStatus({
            persisted: persisted ?? null,
            usage: estimate?.usage ?? null,
            quota: estimate?.quota ?? null,
          });
        }
      } catch {
        // Storage status is informational only.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const entries = history.entries;
  const tips = useMemo(() => generateTips(entries), [entries]);
  const recent5 = entries.slice(-5);
  const recentClassCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    let total = 0;
    for (const entry of recent5) {
      total += entry.gradedMoves;
      for (const cls of REVIEW_CLASS_ORDER) counts[cls] = (counts[cls] ?? 0) + entry.classCounts[cls];
    }
    return { counts, total };
  }, [recent5]);
  const perBot = useMemo(
    () => Object.values(history.aggregates.perBot).sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0) || a.games - b.games),
    [history],
  );
  const isStandalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
  const isIOS = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const lastExportAgeDays = history.lastExportAt
    ? Math.floor((Date.now() - new Date(history.lastExportAt).getTime()) / 86_400_000)
    : null;

  const handleExport = () => {
    const payload = JSON.stringify({ ...history, exportedAt: new Date().toISOString() }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nigel-progress-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    markHistoryExported();
    setHistory(loadPlayerHistory());
    setMessage('History exported. Keep the file somewhere safe (for example iCloud Drive or Files) — you can import it on any device.');
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const result = importHistoryJson(text);
      setHistory(loadPlayerHistory());
      setMessage(`Imported ${result.imported} game${result.imported === 1 ? '' : 's'}${result.skipped ? `, skipped ${result.skipped}` : ''}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That file could not be imported.');
    }
  };

  const handleReset = () => {
    clearPlayerHistory();
    setHistory(loadPlayerHistory());
    setConfirmReset(false);
    setMessage('Progress history cleared.');
  };

  return (
    <div className="player-progress" role="dialog" aria-modal="true" aria-label="Player Progress">
      <header className="review-header">
        <div className="review-header-title">
          <NigelLogo size="md" />
          <div>
            <h2>Player Progress</h2>
            <p className="review-sub">
              {entries.length} recorded game{entries.length === 1 ? '' : 's'} · full background analysis at every game end
            </p>
          </div>
        </div>
        <div className="review-header-actions">
          <button type="button" className="btn btn-secondary" onClick={handleExport} disabled={entries.length === 0}>
            Export backup
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
            Import backup
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="progress-file-input"
            aria-label="Import progress history backup"
            onChange={event => {
              void handleImport(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            ← Back
          </button>
        </div>
      </header>

      {message && <div className="progress-message" role="status">{message}</div>}

      {isIOS && !isStandalone && (
        <div className="progress-install-hint" role="note">
          <strong>Protect your history on iPhone:</strong> Safari clears tab storage after 7 days without a visit.
          Tap Share → “Add to Home Screen” to install NigelBrowser — installed apps keep their data. You can also
          export a backup file below and import it here any time.
        </div>
      )}

      {lastExportAgeDays !== null && lastExportAgeDays >= 30 && entries.length > 0 && (
        <div className="progress-install-hint" role="note">
          Your last backup export was {lastExportAgeDays} days ago — consider exporting a fresh copy.
        </div>
      )}

      {entries.length === 0 ? (
        <section className="progress-empty">
          <h3>No recorded games yet</h3>
          <p>
            Finish a game against a computer and its full analysis is recorded here automatically in the background.
            Over time this page shows your Strategy trend, Luck, recurring patterns, and specific tips to improve.
          </p>
          <p className="progress-empty-sub">
            Already have a backup file? Use “Import backup” above to restore your history on this device.
          </p>
        </section>
      ) : (
        <>
          <TrendChart history={history} />

          <section className="progress-tips" aria-label="Improvement tips">
            <h3>Tips to improve</h3>
            <div className="progress-tip-cards">
              {tips.map(tip => (
                <div key={tip.title} className="progress-tip-card">
                  <strong>{tip.title}</strong>
                  <p>{tip.detail}</p>
                  <span>{tip.evidence}</span>
                </div>
              ))}
            </div>
          </section>

          <div className="progress-columns">
            <section className="progress-card">
              <h3>Recent move classes (last 5 games)</h3>
              <div className="review-class-chips">
                {REVIEW_CLASS_ORDER.map(cls => {
                  const count = recentClassCounts.counts[cls] ?? 0;
                  if (count === 0) return null;
                  const pct = recentClassCounts.total ? Math.round((count / recentClassCounts.total) * 100) : 0;
                  return (
                    <span key={cls} className={`review-class-chip cls-${cls}`}>
                      {REVIEW_CLASS_SYMBOLS[cls]} {REVIEW_CLASS_LABELS[cls]} {count}
                      <span className="review-class-pct">{pct}%</span>
                    </span>
                  );
                })}
              </div>
              <p className="progress-card-note">
                Lifetime: {history.aggregates.games} games · {history.aggregates.gradedMoves} graded moves
                {history.aggregates.strategyGames > 0
                  ? ` · average Strategy ${Math.round(history.aggregates.strategySum / history.aggregates.strategyGames)}`
                  : ''}
                {history.aggregates.luckGames > 0
                  ? ` · average Luck ${Math.round(history.aggregates.luckSum / history.aggregates.luckGames)}`
                  : ''}
              </p>
            </section>

            <section className="progress-card">
              <h3>By opponent</h3>
              {perBot.length === 0 ? (
                <p className="progress-card-note">No bot results recorded yet.</p>
              ) : (
                <table className="progress-bot-table">
                  <thead>
                    <tr><th>Bot</th><th>Games</th><th>Avg Strategy</th><th>Won</th></tr>
                  </thead>
                  <tbody>
                    {perBot.map(bot => (
                      <tr key={bot.key}>
                        <td>{bot.name} <span className="progress-bot-skill">({bot.skill}{bot.rating ? ` · ${bot.rating}` : ''})</span></td>
                        <td>{bot.games}</td>
                        <td>{bot.strategyGames > 0 ? Math.round(bot.strategySum / bot.strategyGames) : '—'}</td>
                        <td>{bot.wins}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="progress-card-note">Win counts favour easier bots — compare Strategy across rungs, not just wins.</p>
            </section>
          </div>
        </>
      )}

      <footer className="progress-footer">
        <span>
          Storage:{' '}
          {storageStatus.persisted === null
            ? 'unknown'
            : storageStatus.persisted
              ? 'protected (persistent)'
              : 'standard (may be evicted after inactivity)'}
          {storageStatus.usage !== null && storageStatus.quota
            ? ` · ${Math.round((storageStatus.usage / storageStatus.quota) * 100)}% of quota used`
            : ''}
        </span>
        {confirmReset ? (
          <span className="progress-reset-confirm">
            Clear all progress history?
            <button type="button" className="btn btn-danger" onClick={handleReset}>Yes, clear</button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmReset(false)}>Cancel</button>
          </span>
        ) : (
          <button type="button" className="btn btn-ghost progress-reset-btn" onClick={() => setConfirmReset(true)}>
            Reset history
          </button>
        )}
      </footer>
    </div>
  );
}
