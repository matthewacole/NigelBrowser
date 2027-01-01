import type { GameState } from '../types/GameState';
import type {
  GameReviewData,
  ReviewClassCounts,
  ReviewFactorKind,
} from './gameReview';
import { playerSkillLabel, BOT_BY_ID } from '../types/Player';
import { debugLogger } from '../utils/DebugLogger';

const HISTORY_KEY = 'nigel_player_history_v1';
const MAX_ENTRIES = 250;
const MAX_HISTORY_BYTES = 256 * 1024;

export interface HistoryBotResult {
  botId: string | null;
  name: string;
  skill: string;
  rating: number | null;
  accuracy: number;
}

export interface PlayerHistoryEntry {
  gameId: string;
  date: string;
  basis: 'simulation' | 'static';
  endedByForfeit: boolean;
  won: boolean;
  margin: number;
  strategy: number | null;
  luck: number;
  accuracy: number;
  gradedMoves: number;
  classCounts: ReviewClassCounts;
  factorCounts: Partial<Record<ReviewFactorKind, number>>;
  bingos: number;
  costlyScoreless: number;
  bots: HistoryBotResult[];
}

export interface BotAggregate {
  key: string;
  name: string;
  skill: string;
  rating: number | null;
  games: number;
  strategySum: number;
  strategyGames: number;
  wins: number;
}

export interface LifetimeAggregates {
  games: number;
  gradedMoves: number;
  strategySum: number;
  strategyGames: number;
  luckSum: number;
  luckGames: number;
  classCounts: ReviewClassCounts;
  factorCounts: Partial<Record<ReviewFactorKind, number>>;
  perBot: Record<string, BotAggregate>;
}

export interface PlayerHistoryData {
  version: 1;
  entries: PlayerHistoryEntry[];
  aggregates: LifetimeAggregates;
  lastExportAt: string | null;
}

function emptyClassCounts(): ReviewClassCounts {
  return { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
}

function emptyAggregates(): LifetimeAggregates {
  return {
    games: 0,
    gradedMoves: 0,
    strategySum: 0,
    strategyGames: 0,
    luckSum: 0,
    luckGames: 0,
    classCounts: emptyClassCounts(),
    factorCounts: {},
    perBot: {},
  };
}

function emptyHistory(): PlayerHistoryData {
  return { version: 1, entries: [], aggregates: emptyAggregates(), lastExportAt: null };
}

export function loadPlayerHistory(): PlayerHistoryData {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return emptyHistory();
    const parsed = JSON.parse(raw) as PlayerHistoryData;
    if (parsed.version !== 1 || !Array.isArray(parsed.entries) || !parsed.aggregates) return emptyHistory();
    // Drop malformed entries individually rather than losing everything.
    parsed.entries = parsed.entries.filter(entry =>
      !!entry && typeof entry.gameId === 'string' && typeof entry.date === 'string' && !!entry.classCounts);
    return parsed;
  } catch {
    return emptyHistory();
  }
}

function botKey(bot: HistoryBotResult): string {
  return bot.botId ?? bot.name;
}

function applyContribution(aggregates: LifetimeAggregates, entry: PlayerHistoryEntry, sign: 1 | -1): void {
  aggregates.games += sign;
  aggregates.gradedMoves += sign * entry.gradedMoves;
  if (entry.strategy !== null) {
    aggregates.strategySum += sign * entry.strategy;
    aggregates.strategyGames += sign;
  }
  aggregates.luckSum += sign * entry.luck;
  aggregates.luckGames += sign;
  for (const cls of Object.keys(entry.classCounts) as (keyof ReviewClassCounts)[]) {
    aggregates.classCounts[cls] = Math.max(0, (aggregates.classCounts[cls] ?? 0) + sign * entry.classCounts[cls]);
  }
  for (const [kind, count] of Object.entries(entry.factorCounts)) {
    const key = kind as ReviewFactorKind;
    aggregates.factorCounts[key] = Math.max(0, (aggregates.factorCounts[key] ?? 0) + sign * count);
  }
  for (const bot of entry.bots) {
    const key = botKey(bot);
    const existing = aggregates.perBot[key] ?? {
      key,
      name: bot.name,
      skill: bot.skill,
      rating: bot.rating,
      games: 0,
      strategySum: 0,
      strategyGames: 0,
      wins: 0,
    };
    if (entry.strategy !== null) {
      existing.strategySum += sign * entry.strategy;
      existing.strategyGames = Math.max(0, (existing.strategyGames ?? 0) + sign);
    }
    existing.wins += sign * (entry.won ? 1 : 0);
    existing.games += sign;
    if (existing.games <= 0) delete aggregates.perBot[key];
    else aggregates.perBot[key] = existing;
  }
}

function persistHistory(history: PlayerHistoryData): boolean {
  // Byte budget: evict oldest entries (aggregates are lifetime and unaffected).
  while (history.entries.length > 10 && JSON.stringify(history).length > MAX_HISTORY_BYTES) {
    history.entries.shift();
  }
  while (history.entries.length > MAX_ENTRIES) {
    history.entries.shift();
  }
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    return true;
  } catch {
    // Quota pressure: evict half the retained entries and retry once.
    try {
      history.entries.splice(0, Math.floor(history.entries.length / 2));
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      return true;
    } catch {
      // Last resort: the full-review cache is regenerable.
      try {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('nigel_review_v')) localStorage.removeItem(key);
        }
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
        return true;
      } catch {
        return false;
      }
    }
  }
}

export function buildHistoryEntry(game: GameState, review: GameReviewData, humanIndex: number, endedByForfeit: boolean): PlayerHistoryEntry | null {
  const stats = review.players[humanIndex];
  if (!stats) return null;
  const humanScore = game.players[humanIndex]?.score ?? 0;
  const opponentScores = game.players.filter((_, index) => index !== humanIndex).map(player => player.score);
  const bestOpponent = opponentScores.length ? Math.max(...opponentScores) : 0;
  const costlyScoreless = review.turns.filter(turn =>
    turn.playerIndex === humanIndex
    && turn.action !== 'play'
    && !turn.ungraded
    && (turn.moveClass === 'inaccuracy' || turn.moveClass === 'mistake' || turn.moveClass === 'blunder'),
  ).length;
  return {
    gameId: game.gameId,
    date: new Date().toISOString(),
    basis: review.basis,
    endedByForfeit,
    won: humanScore > bestOpponent,
    margin: humanScore - bestOpponent,
    strategy: stats.strategyScore > 0 ? stats.strategyScore : null,
    luck: stats.luckScore,
    accuracy: stats.accuracy,
    gradedMoves: stats.gradedMoves,
    classCounts: { ...stats.classCounts },
    factorCounts: { ...stats.factorCounts },
    bingos: stats.bingos,
    costlyScoreless,
    bots: game.players
      .map((player, index) => ({ player, index }))
      .filter(({ player, index }) => player.type === 'computer' && index !== humanIndex)
      .map(({ player, index }) => ({
        botId: player.botId ?? null,
        name: player.name,
        skill: playerSkillLabel(player),
        rating: player.botId ? (BOT_BY_ID[player.botId]?.rating ?? null) : null,
        accuracy: review.players[index]?.accuracy ?? 0,
      })),
  };
}

/** Record (or replace) a finished game's condensed history entry. */
export function recordGameHistory(game: GameState, review: GameReviewData, endedByForfeit: boolean): boolean {
  const humanIndex = game.players.findIndex(player => player.type === 'human');
  if (humanIndex < 0) return false;
  const entry = buildHistoryEntry(game, review, humanIndex, endedByForfeit);
  if (!entry) return false;

  const history = loadPlayerHistory();
  const existingIndex = history.entries.findIndex(item => item.gameId === entry.gameId);
  if (existingIndex >= 0) {
    applyContribution(history.aggregates, history.entries[existingIndex], -1);
    history.entries.splice(existingIndex, 1);
  }
  history.entries.push(entry);
  history.entries.sort((a, b) => a.date.localeCompare(b.date));
  applyContribution(history.aggregates, entry, 1);

  const saved = persistHistory(history);
  if (saved) {
    try {
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch {
      // Persistent storage is a bonus layer only.
    }
  } else {
    debugLogger.log(0, '', 'STATE', 'Player history could not be saved (storage full)');
  }
  return saved;
}

export function hasHistoryEntry(gameId: string): boolean {
  return loadPlayerHistory().entries.some(entry => entry.gameId === gameId);
}

/** Merge an exported history file into local storage, deduped by gameId. */
export function importHistoryJson(text: string): { imported: number; skipped: number } {
  const parsed = JSON.parse(text) as PlayerHistoryData;
  if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error('This file does not look like a NigelBrowser history backup.');
  }
  const history = loadPlayerHistory();
  let imported = 0;
  let skipped = 0;
  for (const incoming of parsed.entries) {
    if (!incoming || typeof incoming.gameId !== 'string' || !incoming.classCounts) {
      skipped++;
      continue;
    }
    const existingIndex = history.entries.findIndex(item => item.gameId === incoming.gameId);
    if (existingIndex >= 0) {
      const existing = history.entries[existingIndex];
      if (existing.date >= incoming.date) {
        skipped++;
        continue;
      }
      applyContribution(history.aggregates, existing, -1);
      history.entries.splice(existingIndex, 1);
    }
    history.entries.push(incoming);
    applyContribution(history.aggregates, incoming, 1);
    imported++;
  }
  history.entries.sort((a, b) => a.date.localeCompare(b.date));
  persistHistory(history);
  return { imported, skipped };
}

export function markHistoryExported(): void {
  const history = loadPlayerHistory();
  history.lastExportAt = new Date().toISOString();
  persistHistory(history);
}

export function clearPlayerHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Storage unavailable; nothing to clear.
  }
}

export interface ProgressTip {
  title: string;
  detail: string;
  evidence: string;
}

const FACTOR_TIPS: Partial<Record<ReviewFactorKind, { when: string; tip: string }>> = {
  leave: {
    when: 'weak leaves are costing you',
    tip: 'Before playing, compare leaves — not just points. Keep flexible tiles (keep S and blanks, avoid leaving Q without U or doubled hard tiles) even if it scores a few points less now.',
  },
  bingo: {
    when: 'bingos are being missed',
    tip: 'Scan for 7-tile bingos before committing to a shorter play. Check your rack for a bingo first on every turn, especially with vowels like AEINRST.',
  },
  score: {
    when: 'points are being left behind',
    tip: 'Check premium-square plays (double/triple letters and words) before settling — the best-scoring option is often several points clear once bonuses are counted.',
  },
  win: {
    when: 'win-chance decisions are slipping',
    tip: 'When two plays score similarly, choose the one that blocks the opponent’s best lane or keeps your next turn strong — simulation shows those swings decide close games.',
  },
  endgame: {
    when: 'endgames are leaking points',
    tip: 'With the bag empty, shed low-value tiles and avoid leaving tiles that will be deducted at face value if the game ends on the next turns.',
  },
  rack: {
    when: 'hard racks are costing turns',
    tip: 'When your rack is clogged (duplicates, no vowels, Q without U), exchanging early is usually better than forcing a tiny play — re-draw before the position worsens.',
  },
};

/** Generate up to three evidence-backed tips from the most recent games. */
export function generateTips(entries: PlayerHistoryEntry[]): ProgressTip[] {
  const recent = entries.slice(-5);
  if (recent.length === 0) return [];
  const factorTotals = new Map<ReviewFactorKind, number>();
  let graded = 0;
  let costly = 0;
  let scorelessCostly = 0;
  for (const entry of recent) {
    graded += entry.gradedMoves;
    costly += entry.classCounts.inaccuracy + entry.classCounts.mistake + entry.classCounts.blunder;
    scorelessCostly += entry.costlyScoreless;
    for (const [kind, count] of Object.entries(entry.factorCounts)) {
      factorTotals.set(kind as ReviewFactorKind, (factorTotals.get(kind as ReviewFactorKind) ?? 0) + count);
    }
  }

  const tips: ProgressTip[] = [];
  const ranked = [...factorTotals.entries()].sort((a, b) => b[1] - a[1]);
  for (const [kind, count] of ranked) {
    const spec = FACTOR_TIPS[kind];
    if (!spec || count < 2) continue;
    tips.push({
      title: `Focus: ${spec.when}`,
      detail: spec.tip,
      evidence: `${count} costly occurrences in your last ${recent.length} game${recent.length === 1 ? '' : 's'}`,
    });
    if (tips.length >= 3) break;
  }

  if (tips.length < 3 && scorelessCostly >= 2) {
    tips.push({
      title: 'Focus: costly scoreless turns',
      detail: 'When a scoring play is available, taking even a modest score usually beats passing or exchanging — check the best available play first.',
      evidence: `${scorelessCostly} costly passes/exchanges in your last ${recent.length} games`,
    });
  }

  if (tips.length < 3 && graded >= 10 && costly / graded > 0.25) {
    tips.push({
      title: 'Focus: slow down on swing turns',
      detail: 'A large share of your recent moves gave up real equity. Before committing, check what the new word lets your opponent score next — especially open premium squares.',
      evidence: `${costly} of ${graded} recent graded moves were inaccuracies or worse`,
    });
  }

  if (tips.length === 0) {
    tips.push({
      title: 'Keep reviewing key moments',
      detail: 'Your recent games show no single recurring leak. Open the Key moments in each review and name the deciding factor before reading the engine’s verdict — that habit builds the fastest.',
      evidence: `Based on your last ${recent.length} game${recent.length === 1 ? '' : 's'}`,
    });
  }

  return tips.slice(0, 3);
}
