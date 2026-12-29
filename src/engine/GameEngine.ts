import type { BoardSquare } from '../types/BoardSquare';
import type { Tile } from '../types/Tile';
import type { MoveDirection, PlacedTile } from '../types/Move';
import { BOARD_SIZE, RACK_SIZE, STARTING_SQUARE, BINGO_BONUS, bonusScoreMultiplier } from '../types/Constants';

export interface ValidationResult {
  valid: boolean;
  error?: string;
  words?: { word: string; positions: { row: number; col: number }[] }[];
  direction?: MoveDirection;
  placedTiles?: PlacedTile[];
}

export interface EvaluatedPlacement extends ValidationResult {
  score?: number;
  isBingo?: boolean;
  wordsFormed?: string[];
  scoredWords?: { word: string; score: number }[];
}

const cellKey = (row: number, col: number): string => `${row},${col}`;

function buildPlacedMap(tiles: PlacedTile[]): Map<string, PlacedTile> {
  const map = new Map<string, PlacedTile>();
  for (const tile of tiles) {
    map.set(cellKey(tile.row, tile.col), tile);
  }
  return map;
}

function tileAt(
  board: BoardSquare[][],
  placed: Map<string, PlacedTile>,
  row: number,
  col: number
): Tile | null {
  if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
  return placed.get(cellKey(row, col))?.tile ?? board[row][col].tile;
}

export function validatePlacement(
  tiles: PlacedTile[],
  board: BoardSquare[][]
): ValidationResult {
  if (tiles.length === 0) {
    return { valid: false, error: 'No tiles placed' };
  }

  for (const tile of tiles) {
    if (
      tile.row < 0 || tile.row >= BOARD_SIZE ||
      tile.col < 0 || tile.col >= BOARD_SIZE ||
      board[tile.row][tile.col].tile !== null
    ) {
      return { valid: false, error: 'Tiles must be placed on empty board squares' };
    }
  }

  const placedPositions = new Set(tiles.map(t => cellKey(t.row, t.col)));
  const hasExistingTiles = board.some(row =>
    row.some(sq => sq.tile !== null && !placedPositions.has(cellKey(sq.row, sq.col)))
  );

  if (!hasExistingTiles) {
    const coversCenter = tiles.some(t => t.row === STARTING_SQUARE.row && t.col === STARTING_SQUARE.col);
    if (!coversCenter) {
      return { valid: false, error: 'First move must cover the center square' };
    }
  } else {
    const touchesExisting = tiles.some(pt =>
      hasAdjacentPlacedTile(pt.row, pt.col, board, tiles.map(t => ({ row: t.row, col: t.col })))
    );
    if (!touchesExisting) {
      return { valid: false, error: 'Tiles must connect to existing words on the board' };
    }
  }

  const rows = new Set(tiles.map(t => t.row));
  const cols = new Set(tiles.map(t => t.col));

  let direction: MoveDirection;
  if (tiles.length === 1) {
    direction = 'horizontal';
  } else if (rows.size === 1) {
    direction = 'horizontal';
  } else if (cols.size === 1) {
    direction = 'vertical';
  } else {
    return { valid: false, error: 'Tiles must be placed in a single row or column' };
  }

  const sorted = direction === 'horizontal'
    ? [...tiles].sort((a, b) => a.col - b.col)
    : [...tiles].sort((a, b) => a.row - b.row);

  if (direction === 'horizontal') {
    for (let i = 0; i < sorted.length - 1; i++) {
      let col = sorted[i].col + 1;
      while (col < sorted[i + 1].col) {
        if (board[sorted[i].row][col].tile === null) {
          return { valid: false, error: 'Gaps are not allowed in a word' };
        }
        col++;
      }
    }
  } else {
    for (let i = 0; i < sorted.length - 1; i++) {
      let row = sorted[i].row + 1;
      while (row < sorted[i + 1].row) {
        if (board[row][sorted[i].col].tile === null) {
          return { valid: false, error: 'Gaps are not allowed in a word' };
        }
        row++;
      }
    }
  }

  const words = extractWords(sorted, direction, board);
  if (words.length === 0) {
    return { valid: false, error: 'No word formed — add at least one more letter' };
  }

  return { valid: true, words, direction, placedTiles: sorted };
}

export function calculateScore(
  tiles: PlacedTile[],
  direction: MoveDirection,
  board: BoardSquare[][]
): { score: number; isBingo: boolean; words: { word: string; score: number }[] } {
  const words = extractWords(tiles, direction, board);
  return scoreExtractedWords(tiles, words, board);
}

/** Validate, score, and list formed words in one pass. Used by the AI and preview UI. */
export function evaluatePlacement(
  tiles: PlacedTile[],
  board: BoardSquare[][]
): EvaluatedPlacement {
  const validation = validatePlacement(tiles, board);
  if (!validation.valid || !validation.direction || !validation.words) {
    return validation;
  }

  const scored = scoreExtractedWords(validation.placedTiles ?? tiles, validation.words, board);
  return {
    ...validation,
    score: scored.score,
    isBingo: scored.isBingo,
    scoredWords: scored.words,
    wordsFormed: scored.words.map(w => w.word),
  };
}

function scoreExtractedWords(
  tiles: PlacedTile[],
  words: { word: string; positions: { row: number; col: number }[] }[],
  board: BoardSquare[][]
): { score: number; isBingo: boolean; words: { word: string; score: number }[] } {
  const placedMap = buildPlacedMap(tiles);
  let totalScore = 0;
  const scoredWords: { word: string; score: number }[] = [];

  for (const { positions, word } of words) {
    let wordMultiplier = 1;
    let wordScore = 0;

    for (const { row, col } of positions) {
      const placedTile = placedMap.get(cellKey(row, col));
      if (placedTile) {
        const mult = bonusScoreMultiplier(board[row][col].bonus);
        wordMultiplier *= mult.word;
        wordScore += placedTile.tile.score * mult.letter;
      } else {
        const existing = board[row][col].tile;
        if (existing) wordScore += existing.score;
      }
    }

    wordScore *= wordMultiplier;
    totalScore += wordScore;
    scoredWords.push({ word, score: wordScore });
  }

  const isBingo = tiles.length === RACK_SIZE;
  if (isBingo) {
    totalScore += BINGO_BONUS;
  }

  return { score: totalScore, isBingo, words: scoredWords };
}

function hasAdjacentPlacedTile(
  row: number,
  col: number,
  board: BoardSquare[][],
  placedTiles: { row: number; col: number }[]
): boolean {
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (const [dr, dc] of dirs) {
    const nr = row + dr;
    const nc = col + dc;
    if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) continue;
    if (board[nr][nc].tile !== null && !placedTiles.some(p => p.row === nr && p.col === nc)) {
      return true;
    }
  }
  return false;
}

function extractWords(
  tiles: PlacedTile[],
  direction: MoveDirection,
  board: BoardSquare[][]
): { word: string; positions: { row: number; col: number }[] }[] {
  const placed = buildPlacedMap(tiles);
  const words: { word: string; positions: { row: number; col: number }[] }[] = [];

  const firstTile = tiles[0];
  const mainWord = extractLine(firstTile.row, firstTile.col, direction, placed, board);
  if (mainWord) words.push(mainWord);

  const crossDirection: MoveDirection = direction === 'horizontal' ? 'vertical' : 'horizontal';
  for (const pt of tiles) {
    const cross = extractLine(pt.row, pt.col, crossDirection, placed, board);
    if (cross) words.push(cross);
  }

  return words;
}

function extractLine(
  row: number,
  col: number,
  direction: MoveDirection,
  placed: Map<string, PlacedTile>,
  board: BoardSquare[][]
): { word: string; positions: { row: number; col: number }[] } | null {
  const positions: { row: number; col: number }[] = [];
  const letters: string[] = [];

  if (direction === 'horizontal') {
    let startCol = col;
    while (startCol > 0 && tileAt(board, placed, row, startCol - 1) !== null) startCol--;
    let c = startCol;
    while (c < BOARD_SIZE) {
      const tile = tileAt(board, placed, row, c);
      if (!tile) break;
      positions.push({ row, col: c });
      letters.push(tile.letter);
      c++;
    }
  } else {
    let startRow = row;
    while (startRow > 0 && tileAt(board, placed, startRow - 1, col) !== null) startRow--;
    let r = startRow;
    while (r < BOARD_SIZE) {
      const tile = tileAt(board, placed, r, col);
      if (!tile) break;
      positions.push({ row: r, col });
      letters.push(tile.letter);
      r++;
    }
  }

  if (positions.length < 2) return null;
  return { word: letters.join(''), positions };
}
