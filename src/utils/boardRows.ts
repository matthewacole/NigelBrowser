import type { BoardSquare } from '../types/BoardSquare';

/**
 * Convert a board into the 15 rows expected by the solver.
 *
 * CGP convention: uppercase letters are natural tiles, lowercase letters are
 * blank tiles that have been assigned that letter, and spaces are empty.
 * The Wolges bridge translates lowercase letters to negative tile codes.
 */
export function boardToRows(board: BoardSquare[][]): string[] {
  return board.map(row => row.map(sq => {
    if (!sq.tile) return ' ';
    return sq.tile.isBlank ? sq.tile.letter.toLowerCase() : sq.tile.letter.toUpperCase();
  }).join(''));
}
