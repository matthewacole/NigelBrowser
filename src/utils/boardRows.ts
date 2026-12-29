import type { BoardSquare } from '../types/BoardSquare';

/** Convert a board into the 15 lowercase rows expected by the solver. */
export function boardToRows(board: BoardSquare[][]): string[] {
  return board.map(row => row.map(sq => (sq.tile ? sq.tile.letter.toLowerCase() : ' ')).join(''));
}
