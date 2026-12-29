import { BLANK_LETTER, TILE_DISTRIBUTION } from './Constants';

export interface Tile {
  id: string;
  /** Assigned letter for a blank once placed; '?' while the blank is unassigned. */
  letter: string;
  score: number;
  /** True for the two blank tiles (score 0); once played they carry the chosen letter. */
  isBlank?: boolean;
}

export function isBlankLetter(letter: string): boolean {
  const upper = letter.toUpperCase();
  return upper === BLANK_LETTER || upper === '_' || upper.trim() === '';
}

export function createTile(letter: string, id?: string): Tile {
  const upper = letter.toUpperCase();
  const blank = isBlankLetter(letter);
  return {
    id: id ?? crypto.randomUUID(),
    letter: blank ? BLANK_LETTER : upper,
    score: blank ? 0 : (TILE_DISTRIBUTION[upper]?.score ?? 0),
    ...(blank ? { isBlank: true } : {}),
  };
}

/** Create an unassigned blank tile. */
export function createBlankTile(id?: string): Tile {
  return {
    id: id ?? crypto.randomUUID(),
    letter: BLANK_LETTER,
    score: 0,
    isBlank: true,
  };
}

/** Assign a letter to a blank, keeping the same tile id and score 0. */
export function assignBlankLetter(tile: Tile, letter: string): Tile {
  return {
    ...tile,
    letter: letter.toUpperCase(),
    score: 0,
    isBlank: true,
  };
}

/** A blank that has been drawn from the bag but has not yet been given a letter. */
export function isUnassignedBlank(tile: Tile): boolean {
  return !!tile.isBlank && isBlankLetter(tile.letter);
}
