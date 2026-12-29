import type { SolverCandidate } from '../types/AI';

/** Relative keep value of letters when deciding which tiles to leave on the rack. */
const LETTER_KEEP_BONUS: Record<string, number> = {
  E: 1.2, R: 1.0, T: 0.9, N: 0.8, L: 0.7, S: 1.8,
  A: 0.5, I: 0.5, O: 0.5, U: 0.3, D: 0.5, G: 0.4,
  B: -0.2, C: -0.2, M: -0.2, P: -0.2, F: -0.3, H: -0.2,
  W: -0.3, Y: -0.3, V: -0.4, K: -0.4, X: -0.8, J: -1.2,
  Q: -1.5, Z: -1.2,
};

const LETTER_SCORES: Record<string, number> = {
  A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1,
  J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1,
  S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10,
};

const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

export function tileScore(letter: string): number {
  return LETTER_SCORES[letter.toUpperCase()] ?? 0;
}

export function letterKeepValue(letter: string): number {
  const upper = letter.toUpperCase();
  // A blank is the most flexible tile on the rack; value keeping it highly.
  if (upper === '?' || upper === '_' || upper === '') return 22;
  return (LETTER_KEEP_BONUS[upper] ?? 0) + tileScore(upper) * 0.15;
}

export function getLeftoverLetters(rackLetters: string[], candidate: SolverCandidate): string[] {
  const remaining = rackLetters.map(letter => letter.toUpperCase());
  for (const placement of candidate.placements) {
    const letter = placement.isBlank ? '?' : placement.letter.toUpperCase();
    const idx = remaining.indexOf(letter);
    if (idx >= 0) remaining.splice(idx, 1);
  }
  return remaining;
}

/**
 * Value of the tiles left behind. Mid-game this rewards flexible, low-point
 * leaves (with a bonus for S and a balanced vowel/consonant split). Once the
 * bag is empty, leftover tiles are a liability because they are deducted at
 * the end of the game.
 */
export function computeLeaveValue(leftoverLetters: string[], bagCount: number): number {
  const leftoverScore = leftoverLetters.reduce((sum, letter) => sum + letterKeepValue(letter), 0);

  if (bagCount === 0) {
    return -leftoverLetters.reduce((sum, letter) => sum + tileScore(letter), 0);
  }

  if (leftoverLetters.length === 0) return 0;

  const nonBlanks = leftoverLetters.filter(letter => letter !== '?');
  const vowels = nonBlanks.filter(letter => VOWELS.has(letter)).length;
  const consonants = nonBlanks.length - vowels;
  let balance = 0;

  if (vowels === 0) balance -= 2.2;
  else if (vowels >= 4) balance -= 2.0;
  else if (vowels <= 1 && leftoverLetters.length >= 4) balance -= 1.0;

  if (consonants === 0) balance -= 2.2;
  else if (consonants >= 5) balance -= 1.5;
  else if (consonants <= 1 && leftoverLetters.length >= 4) balance -= 1.0;

  const counts = new Map<string, number>();
  for (const letter of leftoverLetters) counts.set(letter, (counts.get(letter) ?? 0) + 1);
  for (const count of counts.values()) {
    if (count > 1) balance -= 0.45 * (count - 1);
  }

  // Synergy: a consonant next to a vowel is easier to fit into a future play.
  const sorted = leftoverLetters.map(letter => letter.toUpperCase());
  let synergy = 0;
  for (const letter of sorted) {
    if (VOWELS.has(letter)) continue;
    if (sorted.some(other => VOWELS.has(other))) synergy += 0.15;
  }
  if (sorted.length >= 2 && sorted.some(letter => letter === 'S')) synergy += 0.4;

  const bagWeight = bagCount >= 14 ? 1 : 0.45 + 0.55 * (bagCount / 14);
  return (leftoverScore + balance + synergy) * bagWeight;
}

export function leaveValueForCandidate(
  rackLetters: string[],
  candidate: SolverCandidate,
  bagCount: number,
): { leave: string; leaveValue: number } {
  const leftover = getLeftoverLetters(rackLetters, candidate);
  return {
    leave: leftover.join(''),
    leaveValue: computeLeaveValue(leftover, bagCount),
  };
}
