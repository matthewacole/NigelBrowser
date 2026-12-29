import type { AnalyzedMove, MoveGrade } from '../types/GameState';
import { estimateWinProbability } from './winProbability';

export const GRADE_LABELS: Record<MoveGrade, string> = {
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

export function gradeMoveLoss(winLoss: number): MoveGrade {
  if (winLoss <= 0.005) return 'best';
  if (winLoss <= 0.02) return 'excellent';
  if (winLoss <= 0.05) return 'good';
  if (winLoss <= 0.10) return 'inaccuracy';
  if (winLoss <= 0.20) return 'mistake';
  return 'blunder';
}

/**
 * Compare the played move with the best candidate using the scoreboard win
 * model. `spreadBefore` is the mover's score minus the best opponent's score
 * before the move.
 */
export function evaluateMoveQuality(
  playedScore: number,
  analyses: AnalyzedMove[],
  spreadBefore: number,
  unseen: number
): { grade: MoveGrade; winLoss: number; bestScore: number; bestWord: string; bestMove?: AnalyzedMove } {
  if (!analyses || analyses.length === 0) {
    return {
      grade: 'best',
      winLoss: 0,
      bestScore: playedScore,
      bestWord: '',
    };
  }

  let best = analyses[0];
  for (const move of analyses) {
    if (move.score > best.score || (move.score === best.score && (move.equity ?? 0) > (best.equity ?? 0))) {
      best = move;
    }
  }

  const bestScore = best.score;
  const before = estimateWinProbability(spreadBefore, unseen);
  const ifBest = estimateWinProbability(spreadBefore + bestScore, unseen);
  const ifPlayed = estimateWinProbability(spreadBefore + playedScore, unseen);
  // Clamp to zero so an equal-or-better played move is never penalized.
  const winLoss = Math.max(0, ifBest - ifPlayed);

  return {
    grade: gradeMoveLoss(winLoss),
    winLoss,
    bestScore,
    bestWord: best.word,
    bestMove: best,
  };
}

/** Best distinct moves sorted descending by score then equity, limited to `count`. */
export function topAnalyses(analyses: AnalyzedMove[], count = 3): AnalyzedMove[] {
  const sorted = [...analyses].sort(
    (a, b) => b.score - a.score || (b.equity ?? 0) - (a.equity ?? 0),
  );
  const seen = new Set<string>();
  const result: AnalyzedMove[] = [];
  for (const move of sorted) {
    const key = `${move.word}:${move.score}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(move);
    if (result.length >= count) break;
  }
  return result;
}
