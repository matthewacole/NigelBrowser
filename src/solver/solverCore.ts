import * as configsModule from '@scrabble-solver/configs';
import { solve } from '@scrabble-solver/solver';
import { Board, Cell, Tile as SolverTile } from '@scrabble-solver/types';
import { Trie } from '@kamilmielnik/trie';
import type { SolverCandidate, CandidateCell } from '../types/AI';
import { parseWordList } from './wordList';

export { parseWordList };

interface RawCell {
  isEmpty: boolean;
  tile: { character: string; isBlank?: boolean };
  x: number;
  y: number;
}

interface RawResult {
  cells: RawCell[];
  collisions: RawCell[][];
  points: number;
}

function cellsToWord(cells: RawCell[]): string {
  return cells.map(cell => cell.tile.character).join('').toUpperCase();
}

/** Build a solver board from CGP-style rows (uppercase natural, lowercase blank). */
function solverBoardFromRows(rows: string[]): Board {
  const normalized = rows.map(row => row.padEnd(15, ' ').slice(0, 15));
  const boardRows = Array.from({ length: 15 }, (_, y) =>
    Array.from({ length: 15 }, (_, x) => {
      const ch = normalized[y][x] ?? ' ';
      if (!ch || ch === ' ' || ch === '.') {
        return new Cell({ isEmpty: true, tile: SolverTile.Null, x, y });
      }
      const isBlank = ch >= 'a' && ch <= 'z';
      return new Cell({
        isEmpty: false,
        tile: new SolverTile({ character: ch.toLowerCase(), isBlank }),
        x,
        y,
      });
    })
  );
  return new Board({ rows: boardRows });
}

function solverRackTile(letter: string): SolverTile {
  const upper = letter.toUpperCase();
  if (upper === '?' || upper === '_' || upper.trim() === '') {
    return new SolverTile({ character: '?', isBlank: true });
  }
  return new SolverTile({ character: upper.toLowerCase() });
}

/**
 * Synchronous, self-contained solver engine.
 * Runs inside Web Workers and as the Node.js/fallback path.
 */
export class SolverEngine {
  private trie: any = null;
  private config: any = null;
  private _wordCount = 0;

  get isReady(): boolean {
    return this.trie !== null && this.config !== null;
  }

  get wordCount(): number {
    return this._wordCount;
  }

  initFromWords(words: string[]): void {
    this._wordCount = words.length;
    this.trie = Trie.fromArray(words);
    this.config = (configsModule as any).languages.englishUsScrabble;
  }

  initFromText(text: string): void {
    this.initFromWords(parseWordList(text));
  }

  solveRows(rows: string[], rackLetters: string[]): SolverCandidate[] {
    if (!this.isReady) {
      throw new Error('Solver engine is not initialized');
    }

    const solverBoard = solverBoardFromRows(rows);
    const tiles = rackLetters.map(solverRackTile);

    const results = solve(this.trie, this.config, solverBoard, tiles) as RawResult[];
    return normalizeResults(results);
  }
}

export function normalizeResults(results: RawResult[]): SolverCandidate[] {
  const unique = new Map<string, SolverCandidate>();

  for (const result of results) {
    const cells = result.cells;
    if (!cells || cells.length === 0) continue;

    const newCells = cells.filter(cell => cell.isEmpty);
    if (newCells.length === 0) continue;

    const horizontal = cells.every(cell => cell.y === cells[0].y);
    const row = Math.min(...cells.map(cell => cell.y));
    const col = Math.min(...cells.map(cell => cell.x));
    const placements: CandidateCell[] = newCells.map(cell => ({
      row: cell.y,
      col: cell.x,
      letter: cell.tile.character.toUpperCase(),
      ...(cell.tile.isBlank ? { isBlank: true } : {}),
    }));

    const word = cellsToWord(cells);
    const words = [cells, ...result.collisions].map(cellsToWord);
    const key = `${row},${col},${horizontal ? 'H' : 'V'},${word}`;

    const existing = unique.get(key);
    if (!existing || result.points > existing.score) {
      unique.set(key, {
        word,
        row,
        col,
        horizontal,
        score: result.points,
        placements,
        words,
      });
    }
  }

  return Array.from(unique.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.row !== b.row) return a.row - b.row;
    if (a.col !== b.col) return a.col - b.col;
    return a.word.localeCompare(b.word);
  });
}
