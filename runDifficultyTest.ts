/**
 * Seeded AI difficulty benchmark.
 *
 * Runs full AI-vs-AI games through the same shared policy the live game uses
 * (decideAITurn -> chooseAIPlan -> SolverEngine) and reports:
 *   - completion (games finishing normally vs hitting the turn safety limit)
 *   - illegal moves (engine/dictionary validation failures; expected 0)
 *   - fallback passes / candidate errors (expected 0)
 *   - win rates and average final scores per player and per difficulty
 *   - tile usage (98 - tiles remaining in bag) and bingos
 *
 * Deterministic: every game uses seed = baseSeed + gameIndex, so re-running
 * the same flags reproduces identical results.
 *
 * Usage:
 *   npx tsx runDifficultyTest.ts [--games=1] [--seed=20260401]
 *                                [--only="Expert"] [--quick] [--json=path]
 */
import { createPlayer, type Difficulty, type Player } from './src/types/Player';
import { getNodeSimulationEngine, runSimulatedGame } from './src/ai/simulationCore';
import { TOTAL_TILES, type GameReport } from './src/ai/GameReporter';

interface Matchup {
  name: string;
  players: Player[];
}

function makePlayer(name: string, difficulty: Difficulty): Player {
  return createPlayer(name, 'computer', difficulty);
}

function buildMatchups(): Matchup[] {
  const matchups: Matchup[] = [];

  // Group 1: all same level
  for (const d of ['beginner', 'intermediate', 'expert'] as Difficulty[]) {
    const label = d.charAt(0).toUpperCase() + d.slice(1);
    matchups.push({
      name: `4 ${label}`,
      players: Array.from({ length: 4 }, (_, i) => makePlayer(`${label} ${i + 1}`, d)),
    });
  }

  // Group 2: 3 of one level, 1 of another
  const groups: [Difficulty, Difficulty][] = [
    ['beginner', 'intermediate'],
    ['beginner', 'expert'],
    ['intermediate', 'beginner'],
    ['intermediate', 'expert'],
    ['expert', 'beginner'],
    ['expert', 'intermediate'],
  ];
  for (const [majority, minority] of groups) {
    const label = (d: Difficulty) => d.charAt(0).toUpperCase() + d.slice(1);
    matchups.push({
      name: `3 ${label(majority)} + 1 ${label(minority)}`,
      players: [
        makePlayer(`${label(majority)} 1`, majority),
        makePlayer(`${label(majority)} 2`, majority),
        makePlayer(`${label(majority)} 3`, majority),
        makePlayer(`${label(minority)} 1`, minority),
      ],
    });
  }

  // Group 3: 2 of one level, 2 of another
  const pairs: [Difficulty, Difficulty][] = [
    ['beginner', 'intermediate'],
    ['beginner', 'expert'],
    ['intermediate', 'expert'],
  ];
  for (const [a, b] of pairs) {
    const label = (d: Difficulty) => d.charAt(0).toUpperCase() + d.slice(1);
    matchups.push({
      name: `2 ${label(a)} + 2 ${label(b)}`,
      players: [
        makePlayer(`${label(a)} 1`, a),
        makePlayer(`${label(a)} 2`, a),
        makePlayer(`${label(b)} 1`, b),
        makePlayer(`${label(b)} 2`, b),
      ],
    });
  }

  // Group 4: one level doubled, one of each other level
  const mixes: [Difficulty, Difficulty, Difficulty][] = [
    ['beginner', 'intermediate', 'expert'],
    ['intermediate', 'beginner', 'expert'],
    ['expert', 'beginner', 'intermediate'],
  ];
  for (const [doubled, otherA, otherB] of mixes) {
    const label = (d: Difficulty) => d.charAt(0).toUpperCase() + d.slice(1);
    matchups.push({
      name: `2 ${label(doubled)} + 1 ${label(otherA)} + 1 ${label(otherB)}`,
      players: [
        makePlayer(`${label(doubled)} 1`, doubled),
        makePlayer(`${label(doubled)} 2`, doubled),
        makePlayer(`${label(otherA)} 1`, otherA),
        makePlayer(`${label(otherB)} 1`, otherB),
      ],
    });
  }

  return matchups;
}

interface GameOutcome {
  seed: number;
  completed: boolean;
  hitsTurnLimit: boolean;
  report: GameReport;
  tileUsagePercent: number;
  plays: number;
  passes: number;
  exchanges: number;
  illegalMoves: number;
  fallbackPasses: number;
  fallbackPlays: number;
  candidateErrors: number;
  winners: string[];
}

function summarizeOutcome(outcome: GameOutcome): string {
  const { report } = outcome;
  const top = Math.max(...report.players.map(p => p.score));
  return [
    `seed=${outcome.seed}`,
    `completed=${outcome.completed}`,
    `turns=${report.totalTurns}`,
    `tileUse=${outcome.tileUsagePercent.toFixed(1)}%`,
    `illegal=${outcome.illegalMoves}`,
    `fallbackPass=${outcome.fallbackPasses}`,
    `fallbackPlay=${outcome.fallbackPlays}`,
    `candidateErrors=${outcome.candidateErrors}`,
    `passes=${outcome.passes}`,
    `exchanges=${outcome.exchanges}`,
    `top=${top}`,
  ].join(' ');
}

interface PlayerAggregate {
  name: string;
  difficulty: string;
  games: number;
  wins: number;
  totalScore: number;
  totalBingos: number;
  totalWords: number;
  totalWordScore: number;
}

interface DifficultyAggregate {
  slots: number;
  wins: number;
  totalScore: number;
  totalBingos: number;
  totalWords: number;
  totalWordScore: number;
}

interface MatchupSummary {
  name: string;
  games: number;
  completed: number;
  avgTileUsagePercent: number;
  illegalMoves: number;
  fallbackPasses: number;
  fallbackPlays: number;
  candidateErrors: number;
  avgTurns: number;
  avgBingos: number;
  totalPasses: number;
  totalExchanges: number;
  players: PlayerAggregate[];
  byDifficulty: Record<string, DifficultyAggregate>;
  tileUsagePass: boolean;
}

function emptyDifficultyAggregate(): DifficultyAggregate {
  return { slots: 0, wins: 0, totalScore: 0, totalBingos: 0, totalWords: 0, totalWordScore: 0 };
}

function aggregateMatchup(name: string, outcomes: GameOutcome[], players: Player[]): MatchupSummary {
  const playerMap = new Map<string, PlayerAggregate>();
  for (const p of players) {
    playerMap.set(p.name, {
      name: p.name,
      difficulty: p.difficulty ?? 'human',
      games: 0,
      wins: 0,
      totalScore: 0,
      totalBingos: 0,
      totalWords: 0,
      totalWordScore: 0,
    });
  }
  const byDifficulty: Record<string, DifficultyAggregate> = {};

  let completed = 0;
  let tileUsageSum = 0;
  let illegalMoves = 0;
  let fallbackPasses = 0;
  let fallbackPlays = 0;
  let candidateErrors = 0;
  let totalTurns = 0;
  let totalBingos = 0;
  let totalPasses = 0;
  let totalExchanges = 0;

  for (const outcome of outcomes) {
    const { report } = outcome;
    if (outcome.completed) completed++;
    tileUsageSum += outcome.tileUsagePercent;
    illegalMoves += outcome.illegalMoves;
    fallbackPasses += outcome.fallbackPasses;
    fallbackPlays += outcome.fallbackPlays;
    candidateErrors += outcome.candidateErrors;
    totalTurns += report.totalTurns;
    totalBingos += report.totalBingos;
    totalPasses += outcome.passes;
    totalExchanges += outcome.exchanges;

    for (const p of report.players) {
      const diff = p.difficulty;
      if (!byDifficulty[diff]) byDifficulty[diff] = emptyDifficultyAggregate();
      const dAgg = byDifficulty[diff];
      dAgg.slots++;
      dAgg.totalScore += p.score;
      dAgg.totalBingos += p.bingos;
      dAgg.totalWords += p.wordsPlayed.length;
      dAgg.totalWordScore += p.wordsPlayed.length * p.avgWordScore;
      if (outcome.winners.includes(p.name)) dAgg.wins++;

      const pAgg = playerMap.get(p.name);
      if (pAgg) {
        pAgg.games++;
        pAgg.totalScore += p.score;
        pAgg.totalBingos += p.bingos;
        pAgg.totalWords += p.wordsPlayed.length;
        pAgg.totalWordScore += p.wordsPlayed.length * p.avgWordScore;
        if (outcome.winners.includes(p.name)) pAgg.wins++;
      }
    }
  }

  const games = outcomes.length;
  const avgTileUsagePercent = games ? tileUsageSum / games : 0;
  return {
    name,
    games,
    completed,
    avgTileUsagePercent,
    illegalMoves,
    fallbackPasses,
    fallbackPlays,
    candidateErrors,
    avgTurns: games ? totalTurns / games : 0,
    avgBingos: games ? totalBingos / games : 0,
    totalPasses,
    totalExchanges,
    players: Array.from(playerMap.values()),
    byDifficulty,
    tileUsagePass: games > 0 && avgTileUsagePercent >= 85,
  };
}

function parseArgs(argv: string[]): { games: number; seed: number; only: string; jsonPath: string | null; quick: boolean } {
  let games = 1;
  let seed = 20260401;
  let only = '';
  let jsonPath: string | null = null;
  let quick = false;
  for (const arg of argv) {
    if (arg === '--quick') {
      quick = true;
    } else if (arg.startsWith('--games=')) {
      games = Math.max(1, parseInt(arg.slice('--games='.length), 10) || 1);
    } else if (arg.startsWith('--seed=')) {
      seed = Math.abs(parseInt(arg.slice('--seed='.length), 10)) >>> 0;
    } else if (arg.startsWith('--only=')) {
      only = arg.slice('--only='.length).toLowerCase();
    } else if (arg.startsWith('--json=')) {
      jsonPath = arg.slice('--json='.length);
    }
  }
  return { games, seed, only, jsonPath, quick };
}

const QUICK_MATCHUPS = new Set([
  '4 Beginner',
  '4 Intermediate',
  '4 Expert',
  '2 Beginner + 2 Expert',
  '2 Intermediate + 2 Expert',
  '2 Beginner + 1 Intermediate + 1 Expert',
]);

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  let matchups = buildMatchups();
  if (args.quick) matchups = matchups.filter(m => QUICK_MATCHUPS.has(m.name));
  if (args.only) matchups = matchups.filter(m => m.name.toLowerCase().includes(args.only));

  if (matchups.length === 0) {
    console.error('No matchups matched the filter.');
    return 1;
  }

  console.log('AI difficulty benchmark (seeded)');
  console.log(`Base seed: ${args.seed} | Games per matchup: ${args.games} | Matchups: ${matchups.length}`);
  console.log('Targets: all games complete, 0 illegal moves, 0 fallback passes, >=85% avg tile usage\n');

  const engine = await getNodeSimulationEngine();
  const summaries: MatchupSummary[] = [];
  const allOutcomes: GameOutcome[] = [];
  const overallByDifficulty: Record<string, DifficultyAggregate> = {};
  const failures: string[] = [];

  let gameIndex = 0;
  const startedAt = Date.now();

  for (const matchup of matchups) {
    const outcomes: GameOutcome[] = [];
    for (let g = 0; g < args.games; g++) {
      const seed = (args.seed + gameIndex * 0x9e3779b1) >>> 0;
      gameIndex++;
      const result = await runSimulatedGame(matchup.players, seed, engine);
      const report = result.report;
      const tileUsagePercent = ((TOTAL_TILES - report.bagRemaining) / TOTAL_TILES) * 100;
      const topScore = Math.max(...report.players.map(p => p.score));
      const winners = report.players.filter(p => p.score === topScore).map(p => p.name);
      const outcome: GameOutcome = {
        seed,
        completed: result.completed,
        hitsTurnLimit: result.hitsTurnLimit,
        report,
        tileUsagePercent,
        plays: report.turns.filter(t => t.action === 'play').length,
        passes: report.turns.filter(t => t.action === 'pass').length,
        exchanges: report.turns.filter(t => t.action === 'exchange').length,
        illegalMoves: report.turns.filter(t => t.illegalMove).length,
        fallbackPasses: report.turns.filter(t => t.fallbackPass).length,
        fallbackPlays: report.turns.filter(t => t.fallbackPlay).length,
        candidateErrors: report.turns.reduce((sum, t) => sum + (t.candidateErrors ?? 0), 0),
        winners,
      };
      outcomes.push(outcome);
      allOutcomes.push(outcome);
      console.log(`  [${matchup.name}] ${summarizeOutcome(outcome)} winner=${winners.join('/')}`);
    }

    const summary = aggregateMatchup(matchup.name, outcomes, matchup.players);
    summaries.push(summary);

    console.log(`\n=== ${matchup.name} ===`);
    console.log(
      `Completed ${summary.completed}/${summary.games} | avg tile usage ${summary.avgTileUsagePercent.toFixed(1)}% | ` +
      `illegal ${summary.illegalMoves} | fallback passes ${summary.fallbackPasses} | fallback plays ${summary.fallbackPlays} | ` +
      `candidate errors ${summary.candidateErrors} | avg turns ${summary.avgTurns.toFixed(1)} | avg bingos ${summary.avgBingos.toFixed(1)}`
    );
    for (const p of summary.players) {
      console.log(
        `  ${p.name.padEnd(16)} ${p.games} games | wins ${p.wins} (${p.games ? Math.round((p.wins / p.games) * 100) : 0}%) | ` +
        `avg score ${p.games ? Math.round(p.totalScore / p.games) : 0} | avg words ${p.games ? (p.totalWords / p.games).toFixed(1) : '0'} | bingos ${p.totalBingos}`
      );
    }

    for (const [diff, agg] of Object.entries(summary.byDifficulty)) {
      if (!overallByDifficulty[diff]) overallByDifficulty[diff] = emptyDifficultyAggregate();
      const target = overallByDifficulty[diff];
      target.slots += agg.slots;
      target.wins += agg.wins;
      target.totalScore += agg.totalScore;
      target.totalBingos += agg.totalBingos;
      target.totalWords += agg.totalWords;
      target.totalWordScore += agg.totalWordScore;
    }

    if (summary.completed !== summary.games) failures.push(`${matchup.name}: only ${summary.completed}/${summary.games} games completed`);
    if (summary.illegalMoves > 0) failures.push(`${matchup.name}: ${summary.illegalMoves} illegal moves`);
    if (summary.fallbackPasses > 0) failures.push(`${matchup.name}: ${summary.fallbackPasses} fallback passes`);
    if (summary.fallbackPlays > 0) failures.push(`${matchup.name}: ${summary.fallbackPlays} fallback plays (candidate validation errors)`);
    if (!summary.tileUsagePass) failures.push(`${matchup.name}: avg tile usage ${summary.avgTileUsagePercent.toFixed(1)}% < 85%`);
  }

  console.log('\n' + '='.repeat(78));
  console.log('Overall by difficulty');
  const difficultyOrder: Difficulty[] = ['beginner', 'intermediate', 'expert'];
  for (const diff of difficultyOrder) {
    const agg = overallByDifficulty[diff];
    if (!agg) continue;
    console.log(
      `  ${diff.padEnd(13)} slots=${agg.slots} wins=${agg.wins} winRate=${agg.slots ? ((agg.wins / agg.slots) * 100).toFixed(1) : '0.0'}% ` +
      `avgScore=${agg.slots ? (agg.totalScore / agg.slots).toFixed(1) : '0.0'} avgWords=${agg.slots ? (agg.totalWords / agg.slots).toFixed(1) : '0.0'} ` +
      `bingos=${agg.totalBingos}`
    );
  }

  // Difficulty ordering should hold in aggregate: expert > intermediate > beginner.
  const rates = difficultyOrder.map(d => {
    const agg = overallByDifficulty[d];
    return agg && agg.slots > 0 ? agg.wins / agg.slots : null;
  });
  const scores = difficultyOrder.map(d => {
    const agg = overallByDifficulty[d];
    return agg && agg.slots > 0 ? agg.totalScore / agg.slots : null;
  });
  const orderingChecks: string[] = [];
  if (rates.every(r => r !== null)) {
    if (!(rates[2]! > rates[1]! && rates[1]! > rates[0]!)) {
      failures.push(`Win-rate ordering not strictly expert > intermediate > beginner (${rates.map(r => (r! * 100).toFixed(1) + '%').join(' / ')})`);
    } else {
      orderingChecks.push('win rates expert > intermediate > beginner');
    }
  }
  if (scores.every(s => s !== null)) {
    if (!(scores[2]! > scores[1]! && scores[1]! > scores[0]!)) {
      failures.push(`Avg-score ordering not strictly expert > intermediate > beginner (${scores.map(s => s!.toFixed(1)).join(' / ')})`);
    } else {
      orderingChecks.push('avg scores expert > intermediate > beginner');
    }
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\nElapsed: ${elapsed}s for ${allOutcomes.length} games`);
  if (orderingChecks.length > 0) console.log(`Ordering checks passed: ${orderingChecks.join('; ')}`);

  if (args.jsonPath) {
    const fsName = 'node:fs';
    const fs = await import(/* @vite-ignore */ fsName) as { writeFileSync: (path: string, data: string) => void };
    fs.writeFileSync(args.jsonPath, JSON.stringify({
      baseSeed: args.seed,
      gamesPerMatchup: args.games,
      generatedAt: new Date().toISOString(),
      elapsedSeconds: Number(elapsed),
      summaries,
      overallByDifficulty,
      outcomes: allOutcomes.map(o => ({
        seed: o.seed,
        completed: o.completed,
        hitsTurnLimit: o.hitsTurnLimit,
        tileUsagePercent: Number(o.tileUsagePercent.toFixed(2)),
        plays: o.plays,
        passes: o.passes,
        exchanges: o.exchanges,
        illegalMoves: o.illegalMoves,
        fallbackPasses: o.fallbackPasses,
        fallbackPlays: o.fallbackPlays,
        candidateErrors: o.candidateErrors,
        winners: o.winners,
        players: o.report.players.map(p => ({ name: p.name, difficulty: p.difficulty, score: p.score, bingos: p.bingos, words: p.wordsPlayed.length })),
      })),
      failures,
    }, null, 2));
    console.log(`JSON report written to ${args.jsonPath}`);
  }

  if (failures.length > 0) {
    console.log('\n❌ BENCHMARK FAILED:');
    for (const f of failures) console.log(`  - ${f}`);
    return 1;
  }

  console.log('\n✅ BENCHMARK PASSED');
  return 0;
}

main().then(code => {
  process.exit(code);
}).catch(err => {
  console.error('Unexpected error during benchmark:', err);
  process.exit(1);
});
