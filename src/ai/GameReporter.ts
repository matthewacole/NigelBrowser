import type { AppState } from '../state/gameReducer';
import { calculateFinalScores } from '../state/gameReducer';
import { TILE_DISTRIBUTION } from '../types/Constants';
import { playerSkillLabel } from '../types/Player';

export const TOTAL_TILES = Object.values(TILE_DISTRIBUTION).reduce((sum, info) => sum + info.count, 0);

export interface TurnRecord {
  turnNumber: number;
  playerIndex: number;
  action: 'play' | 'pass' | 'exchange';
  word: string;
  score: number;
  isBingo: boolean;
  /** Number of solver candidates rejected by engine/dictionary validation before the chosen action. */
  candidateErrors?: number;
  /** True when a play was chosen only after rejecting one or more invalid candidates. */
  fallbackPlay?: boolean;
  /** True when the AI passed only after rejecting invalid candidates (not a normal scoreless pass). */
  fallbackPass?: boolean;
  /** Safety check: should always be false (illegal moves are never committed). */
  illegalMove?: boolean;
}

export interface PlayerReport {
  name: string;
  difficulty: string;
  score: number;
  wordsPlayed: string[];
  bingos: number;
  avgWordScore: number;
  rackAtEnd: string[];
}

export interface GameReport {
  players: PlayerReport[];
  turns: TurnRecord[];
  totalTurns: number;
  highestScoringWord: { word: string; score: number; player: string };
  longestWord: string;
  totalBingos: number;
  bingoBreakdown: { player: string; words: string[] }[];
  /** Percentage of the 98 tiles that have left the bag (placed or on racks). */
  bagUsagePercent: number;
  /** Tiles still in the bag at game end (precise source for tile usage). */
  bagRemaining: number;
  /** False when the game hit the safety turn limit instead of ending normally. */
  completed: boolean;
}

export interface BatchResult {
  games: GameReport[];
  totalGames: number;
  completedGames: number;
  winCounts: Record<string, number>;
  avgScores: Record<string, number>;
  avgTurnsPerGame: number;
  avgBingosPerGame: number;
  avgScorePerGame: number;
  avgBagUsage: number;
  totalIllegalMoves: number;
  totalFallbackPasses: number;
}

export function generateReport(state: AppState, turnRecords: TurnRecord[]): GameReport {
  const game = state.game;
  // Final scores include end-of-game rack adjustments (same values the Game
  // Over screen and winner list use).
  const finalScores = new Map(calculateFinalScores(game).map(r => [r.player.id, r.finalScore]));
  const players: PlayerReport[] = game.players.map((p, i) => {
    const playerTurns = turnRecords.filter(t => t.playerIndex === i && t.action === 'play');
    const wordsPlayed = playerTurns.map(t => t.word);
    const bingos = playerTurns.filter(t => t.isBingo).length;
    const avgWordScore = playerTurns.length > 0
      ? Math.round(playerTurns.reduce((s, t) => s + t.score, 0) / playerTurns.length)
      : 0;
    return {
      name: p.name,
      difficulty: playerSkillLabel(p),
      score: finalScores.get(p.id) ?? p.score,
      wordsPlayed,
      bingos,
      avgWordScore,
      rackAtEnd: p.rack.map(t => t.letter),
    };
  });

  const allPlayTurns = turnRecords.filter(t => t.action === 'play');
  const highestScoringWord = allPlayTurns.reduce(
    (best, t) => (t.score > best.score ? { word: t.word, score: t.score, player: game.players[t.playerIndex]?.name ?? '' } : best),
    { word: '', score: 0, player: '' }
  );
  const longestWord = allPlayTurns.reduce(
    (longest, t) => (t.word.length > longest.length ? t.word : longest),
    ''
  );

  const totalBingos = allPlayTurns.filter(t => t.isBingo).length;
  const bingoBreakdown: Record<string, string[]> = {};
  for (const t of allPlayTurns) {
    if (t.isBingo) {
      const name = game.players[t.playerIndex]?.name ?? '';
      if (!bingoBreakdown[name]) bingoBreakdown[name] = [];
      bingoBreakdown[name].push(t.word);
    }
  }

  const tilesUsed = TOTAL_TILES - game.bag.count;
  const bagUsagePercent = Math.round((tilesUsed / TOTAL_TILES) * 100);

  return {
    players,
    turns: turnRecords,
    totalTurns: turnRecords.length,
    highestScoringWord,
    longestWord,
    totalBingos,
    bingoBreakdown: Object.entries(bingoBreakdown).map(([player, words]) => ({ player, words })),
    bagUsagePercent,
    bagRemaining: game.bag.count,
    completed: game.phase !== 'playing',
  };
}

export function aggregateBatch(reports: GameReport[]): BatchResult {
  const winCounts: Record<string, number> = {};
  const totalScores: Record<string, number> = {};
  let totalTurns = 0;
  let totalBingos = 0;
  let totalScoreSum = 0;
  let totalBagUsage = 0;
  let totalIllegalMoves = 0;
  let totalFallbackPasses = 0;

  for (const report of reports) {
    totalIllegalMoves += report.turns.filter(t => t.illegalMove).length;
    totalFallbackPasses += report.turns.filter(t => t.fallbackPass).length;
    const winner = report.players.reduce(
      (best, p) => (p.score > best.score ? p : best),
      { name: '', score: -1, difficulty: '', wordsPlayed: [], bingos: 0, avgWordScore: 0, rackAtEnd: [] }
    );
    winCounts[winner.name] = (winCounts[winner.name] ?? 0) + 1;

    for (const p of report.players) {
      totalScores[p.name] = (totalScores[p.name] ?? 0) + p.score;
    }

    totalTurns += report.totalTurns;
    totalBingos += report.totalBingos;
    totalBagUsage += report.bagUsagePercent;
    for (const p of report.players) {
      totalScoreSum += p.score;
    }
  }

  const avgScores: Record<string, number> = {};
  for (const [name, total] of Object.entries(totalScores)) {
    avgScores[name] = Math.round(total / reports.length);
  }

  return {
    games: reports,
    totalGames: reports.length,
    completedGames: reports.filter(r => r.completed).length,
    winCounts,
    avgScores,
    avgTurnsPerGame: reports.length ? Math.round(totalTurns / reports.length) : 0,
    avgBingosPerGame: reports.length ? Math.round(totalBingos / reports.length * 10) / 10 : 0,
    avgScorePerGame: reports.length ? Math.round(totalScoreSum / reports.length) : 0,
    avgBagUsage: reports.length ? Math.round(totalBagUsage / reports.length) : 0,
    totalIllegalMoves,
    totalFallbackPasses,
  };
}
