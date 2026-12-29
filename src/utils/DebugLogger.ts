export type DebugCategory =
  | 'AI' | 'VALIDATE' | 'PLAY' | 'COMMIT' | 'DRAW'
  | 'EXCHANGE' | 'PASS' | 'FORFEIT' | 'PLACE' | 'REMOVE'
  | 'RECALL' | 'BINGO' | 'ERROR' | 'STATE' | 'DRAG' | 'REPORT';

export interface DebugEntry {
  timestamp: string;
  turnNumber: number;
  playerName: string;
  category: DebugCategory;
  message: string;
  data?: Record<string, unknown>;
}

const CATEGORY_COLORS: Record<DebugCategory, string> = {
  AI: '#875EF7',
  VALIDATE: '#59ABE6',
  PLAY: '#34C759',
  COMMIT: '#34C759',
  DRAW: '#875EF7',
  EXCHANGE: '#59ABE6',
  PASS: '#8E8E93',
  FORFEIT: '#FF3B30',
  PLACE: '#59ABE6',
  REMOVE: '#FF9500',
  RECALL: '#FF9500',
  BINGO: '#FF2D55',
  ERROR: '#FF3B30',
  STATE: '#FF9500',
  DRAG: '#59ABE6',
  REPORT: '#875EF7',
};

class DebugLogger {
  private entries: DebugEntry[] = [];
  private static MAX_ENTRIES = 500;
  private static STORAGE_KEY = 'nigel_debug_log';
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  log(turnNumber: number, playerName: string, category: DebugCategory, message: string, data?: Record<string, unknown>): void {
    const entry: DebugEntry = {
      timestamp: new Date().toISOString(),
      turnNumber,
      playerName,
      category,
      message,
      data,
    };
    this.entries.push(entry);
    if (this.entries.length > DebugLogger.MAX_ENTRIES) {
      this.entries = this.entries.slice(-DebugLogger.MAX_ENTRIES);
    }
    console.debug(`[${category}] T${turnNumber} ${playerName}: ${message}`, data ?? '');
    this.schedulePersist();
  }

  error(turnNumber: number, playerName: string, message: string, data?: Record<string, unknown>): void {
    this.log(turnNumber, playerName, 'ERROR', message, data);
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        localStorage.setItem(DebugLogger.STORAGE_KEY, this.exportJSON());
      } catch {
        // localStorage may be full or unavailable
      }
    }, 1000);
  }

  static loadFromStorage(): DebugEntry[] {
    try {
      const raw = localStorage.getItem(DebugLogger.STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return parsed.log_entries ?? [];
    } catch {
      return [];
    }
  }

  clear(): void {
    this.entries = [];
    try {
      localStorage.removeItem(DebugLogger.STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  getEntries(): DebugEntry[] {
    return [...this.entries];
  }

  exportJSON(): string {
    return JSON.stringify({
      nigel_version: '1.0',
      log_entries: this.entries,
    }, null, 2);
  }

  getEntriesWithStored(): DebugEntry[] {
    const stored = DebugLogger.loadFromStorage();
    const combined = [...stored, ...this.entries];
    const seen = new Set<string>();
    return combined.filter(e => {
      const key = `${e.timestamp}|${e.turnNumber}|${e.category}|${e.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  generateHTML(): string {
    const logs = this.entries;
    if (logs.length === 0) return '';

    const escape = (value: string) => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    let rows = '';
    for (const log of logs) {
      const color = CATEGORY_COLORS[log.category] || '#86868B';
      const escaped = escape(log.message);
      const ts = escape(log.timestamp.replace('T', ' ').slice(0, 19));
      rows += `<tr style="border-bottom:1px solid rgba(77,77,82,0.25)">
        <td style="padding:8px 12px;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#98989D;white-space:nowrap">${ts}</td>
        <td style="padding:8px 12px;font-size:12px;font-weight:700;color:#F5F5F7;white-space:nowrap">T${log.turnNumber}</td>
        <td style="padding:8px 12px;font-size:12px;font-weight:600;color:#F5F5F7;white-space:nowrap">${escape(log.playerName)}</td>
        <td style="padding:8px 12px;font-size:12px;white-space:nowrap"><span style="padding:2px 6px;border-radius:4px;font-weight:700;background:${color}15;color:${color}">${escape(log.category)}</span></td>
        <td style="padding:8px 12px;font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#F5F5F7;word-break:break-all">${escaped}</td>
      </tr>`;
    }

    return `<section style="padding:48px 20px;background:rgba(255,59,48,0.10)">
      <div style="max-width:1280px;margin:0 auto;padding:0 20px">
        <details>
          <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;list-style:none">
            <h2 style="font-size:18px;font-weight:700;color:#FF3B30;margin:0">🐞 AI Debug Log (Developer Only)</h2>
            <span style="font-size:12px;font-weight:600;color:#FF3B30;background:rgba(255,59,48,0.12);padding:4px 10px;border-radius:999px;white-space:nowrap">Click to expand ${logs.length} entries</span>
          </summary>
          <div style="margin-top:16px;border-radius:16px;overflow:hidden;background:rgba(44,44,46,0.7);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);border:1px solid rgba(255,255,255,0.06)">
            <div style="overflow-x:auto;max-height:600px;overflow-y:auto">
              <table style="width:100%;text-align:left;border-collapse:collapse">
                <thead style="position:sticky;top:0;background:#1C1C1F;z-index:10">
                  <tr style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:#98989D;border-bottom:1px solid rgba(77,77,82,0.3)">
                    <th style="padding:8px 12px">Timestamp</th>
                    <th style="padding:8px 12px">Turn</th>
                    <th style="padding:8px 12px">Player</th>
                    <th style="padding:8px 12px">Category</th>
                    <th style="padding:8px 12px">Details</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          </div>
          <p style="font-size:12px;color:#98989D;margin:12px 0 0;font-style:italic">This section is hidden by default and contains internal program logs for troubleshooting.</p>
          <details style="margin-top:12px">
            <summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;list-style:none">
              <span style="font-size:12px;font-weight:600;color:#98989D">Show Raw JSON (for debugging)</span>
              <span style="font-size:12px;color:#98989D">+</span>
            </summary>
            <pre style="margin-top:8px;padding:12px;background:#1C1C1F;color:#F5F5F7;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;border-radius:12px;overflow-x:auto;max-height:300px;overflow-y:auto;white-space:pre-wrap"><code>${escape(this.exportJSON())}</code></pre>
          </details>
        </details>
      </div>
    </section>`;
  }
}

export const debugLogger = new DebugLogger();
