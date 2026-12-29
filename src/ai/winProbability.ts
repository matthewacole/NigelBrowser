import type { GameState } from '../types/GameState';
import { TOTAL_TILES } from '../types/Constants';

/**
 * Instant scoreboard-based win probability estimate.
 *
 * A logistic curve centred on 0 with a scale that widens as more tiles remain
 * unseen. This is deliberately cheap enough to evaluate on every render; it is
 * an estimate, not a solved endgame result.
 */
export function estimateWinProbability(spread: number, unseen: number): number {
  const scale = 18 + 5.2 * Math.sqrt(Math.max(0, unseen));
  const x = Math.max(-40, Math.min(40, spread / scale));
  return 1 / (1 + Math.exp(-x));
}

/** Unseen tiles for the player on move (bag + opponents' racks). */
export function unseenForPlayer(game: GameState, playerIndex: number): number {
  const placed = countPlacedTiles(game.board);
  const rackSize = game.players[playerIndex]?.rack.length ?? 7;
  return Math.max(0, game.bag.count + Math.max(0, TOTAL_TILES - placed - rackSize - game.bag.count));
}

function countPlacedTiles(board: GameState['board']): number {
  let count = 0;
  for (const row of board) {
    for (const square of row) {
      if (square.tile) count += 1;
    }
  }
  return count;
}

/** Estimated win shares for an arbitrary score list at a given unseen count. */
export function computeWinSharesFromScores(scores: number[], unseen: number): number[] {
  const count = scores.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  if (count === 2) {
    const p0 = estimateWinProbability(scores[0] - scores[1], unseen);
    return [p0, 1 - p0];
  }

  const scale = 18 + 5.2 * Math.sqrt(Math.max(0, unseen));
  const weights = scores.map(score => Math.exp(Math.max(-40, Math.min(40, score / scale))));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map(weight => weight / total);
}

/** Estimated chance each player wins (sums to 1), from current scores. */
export function computeWinShares(game: GameState): number[] {
  const count = game.players.length;
  if (count === 0) return [];
  if (count === 1) return [1];

  const placed = countPlacedTiles(game.board);
  const averageRack = game.players.reduce((sum, player) => sum + player.rack.length, 0) / count;
  const unseen = Math.max(0, TOTAL_TILES - placed - averageRack);
  return computeWinSharesFromScores(game.players.map(player => player.score), unseen);
}

/** Estimate a player's win chance if they held a given lead over the field. */
export function winChanceAtSpread(spread: number, unseen: number): number {
  return estimateWinProbability(spread, unseen);
}
