import { SolverEngine } from '../solver/solverCore';
import initWolges, {
  analyze as wolgesAnalyze,
  hooks as wolgesHooks,
  precache_kwg,
  sim_new,
  sim_add,
  sim_step,
  sim_free,
} from '../wolges/wolges_wasm.js';
import type { EnginePlay, HookInfo, SolverCandidate, CandidateCell } from '../types/AI';
import type {
  SimulateCandidateResult,
  SolverWorkerRequest,
  SolverWorkerResponse,
} from '../solver/protocol';

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SolverWorkerRequest>) => void) | null;
  postMessage: (message: SolverWorkerResponse) => void;
};

interface WolgesPlay {
  equity?: number;
  action?: string;
  down?: boolean;
  lane?: number;
  idx?: number;
  word?: number[];
  score?: number;
}

interface WolgesHooksAnswer {
  squares?: Array<{
    row: number;
    col: number;
    across?: number[] | null;
    down?: number[] | null;
  }>;
}

let wolgesReady = false;
let legacy = new SolverEngine();
let legacyReady = false;
let lexiconName = 'twl06';

function tileLetter(tile: number): string {
  const abs = Math.abs(tile);
  if (abs < 1 || abs > 26) return '?';
  return String.fromCharCode(64 + abs);
}

function rowsToBoard(rows: string[]): number[][] {
  // CGP-style board encoding for Wolges: uppercase letters are natural tiles
  // (positive codes), lowercase letters are blanks (negative codes), empty = 0.
  return Array.from({ length: 15 }, (_, row) => {
    const text = (rows[row] ?? '').padEnd(15, ' ');
    return Array.from({ length: 15 }, (_, col) => {
      const ch = text[col] ?? ' ';
      const code = ch.charCodeAt(0);
      if (ch >= 'a' && ch <= 'z') return -(code - 96);
      if (ch >= 'A' && ch <= 'Z') return code - 64;
      return 0;
    });
  });
}

function rackCode(letter: string): number {
  const upper = letter.toUpperCase();
  if (upper === '?' || upper === '_' || upper.trim() === '') return 0;
  const code = upper.charCodeAt(0) - 64;
  return code >= 1 && code <= 26 ? code : 0;
}

function leftoverLetters(rackLetters: string[], placements: CandidateCell[]): string {
  const remaining = rackLetters.map(letter => letter.toUpperCase());
  for (const placement of placements) {
    // A blank placement consumes an unassigned blank ('?') from the rack.
    const target = placement.isBlank ? '?' : placement.letter.toUpperCase();
    const idx = remaining.indexOf(target);
    if (idx >= 0) remaining.splice(idx, 1);
  }
  return remaining.sort().join('');
}

function analyzeWithWolges(
  rows: string[],
  rackLetters: string[],
  exchanges: number
): SolverCandidate[] {
  const board = rowsToBoard(rows);
  // Keep 0 entries: Wolges uses tile code 0 for a blank tile in the rack.
  const rack = rackLetters.map(rackCode);
  const request = {
    rack,
    board,
    count: 500,
    lexicon: lexiconName,
    leave: 'noleave',
    rules: 'CrosswordGame',
    exchanges: Math.max(0, exchanges),
    pass_as_candidate: false,
  };
  const raw = JSON.parse(wolgesAnalyze(JSON.stringify(request))) as WolgesPlay[];
  const candidates: SolverCandidate[] = [];

  for (const entry of raw) {
    if (entry.action !== 'play' || !Array.isArray(entry.word)) continue;
    const down = !!entry.down;
    const startRow = down ? (entry.idx ?? 0) : (entry.lane ?? 0);
    const startCol = down ? (entry.lane ?? 0) : (entry.idx ?? 0);
    let row = startRow;
    let col = startCol;
    let word = '';
    const placements: CandidateCell[] = [];

    for (const value of entry.word) {
      const boardTile = board[row]?.[col] ?? 0;
      if (value === 0) {
        // Existing tile the new play runs through.
        if (boardTile > 0) word += tileLetter(boardTile);
      } else {
        const letter = tileLetter(value);
        if (row >= 0 && row < 15 && col >= 0 && col < 15) {
          // Negative codes are tiles played as a blank.
          placements.push({ row, col, letter, ...(value < 0 ? { isBlank: true } : {}) });
        }
        word += letter;
      }
      if (down) row += 1;
      else col += 1;
    }

    if (placements.length === 0) continue;
    candidates.push({
      word,
      row: startRow,
      col: startCol,
      horizontal: !down,
      score: typeof entry.score === 'number' ? entry.score : 0,
      placements,
      words: [word],
      equity: typeof entry.equity === 'number' ? entry.equity : undefined,
      leave: leftoverLetters(rackLetters, placements),
      enginePlay: {
        down,
        lane: entry.lane ?? 0,
        idx: entry.idx ?? 0,
        word: entry.word,
        score: typeof entry.score === 'number' ? entry.score : 0,
      },
    });
  }

  return candidates;
}

function hooksWithWolges(rows: string[]): HookInfo[] {
  const answer = JSON.parse(wolgesHooks(JSON.stringify({
    board: rowsToBoard(rows),
    lexicon: lexiconName,
    rules: 'CrosswordGame',
  }))) as WolgesHooksAnswer;
  const hooks: HookInfo[] = [];
  for (const square of answer.squares ?? []) {
    const across = (square.across ?? []).map(tileLetter).filter(letter => letter !== '?');
    const down = (square.down ?? []).map(tileLetter).filter(letter => letter !== '?');
    if (across.length === 0 && down.length === 0) continue;
    hooks.push({ row: square.row, col: square.col, across, down });
  }
  return hooks;
}

interface RawSimCandidate {
  static_equity?: number;
  n?: number;
  win?: { mean?: number; variance?: number };
  equity?: { mean?: number; variance?: number };
  spread?: { mean?: number; variance?: number };
  state?: string;
  play?: {
    down?: boolean;
    lane?: number;
    idx?: number;
    word?: number[];
    score?: number;
  };
}

function simulateWithWolges(message: Extract<SolverWorkerRequest, { type: 'simulate' }>): SimulateCandidateResult[] {
  const board = rowsToBoard(message.rows);
  // Keep 0 entries so blank tiles participate in simulation.
  const rack = message.rack.map(rackCode);
  const simRequest = {
    shortlist: null,
    rack,
    rack_whole: true,
    board,
    lexicon: lexiconName,
    leave: 'noleave',
    rules: 'CrosswordGame',
    scores: message.scores,
    turn: message.turn ?? 0,
    zero_turns: message.zeroTurns ?? 0,
    pass_turns: message.passTurns ?? 0,
    known: [],
    kept: [],
    inferred: null,
    opponents_pass: false,
    plies: message.plies === undefined ? 2 : message.plies,
    seed: message.seed ?? 7,
    part: 0,
    parts: 1,
    max_memory_mb: 64,
    pruned: false,
    positional: null,
    endgame_search: null,
    emptying_search: null,
    exact_emptying: false,
    exact_split: 0,
    opponent_unknown: [],
    compare_random: false,
    stratified: false,
  };
  const handle = sim_new(JSON.stringify(simRequest));
  try {
    const plays = message.plays.map(play => ({
      action: 'play',
      down: play.down,
      lane: play.lane,
      idx: play.idx,
      word: play.word,
      score: play.score,
    }));
    sim_add(handle, JSON.stringify(plays));
    const step = sim_step(handle, JSON.stringify({
      iterations: message.iterations ?? 80,
      ms: message.maxMs ?? 800,
      prune: false,
      compact: false,
    }));
    const report = JSON.parse(step) as { candidates?: RawSimCandidate[] };
    const results: SimulateCandidateResult[] = [];
    for (const candidate of report.candidates ?? []) {
      const play = candidate.play;
      if (!play || !Array.isArray(play.word)) continue;
      results.push({
        play: {
          down: !!play.down,
          lane: play.lane ?? 0,
          idx: play.idx ?? 0,
          word: play.word,
          score: play.score ?? 0,
        },
        win: candidate.win?.mean ?? 0.5,
        winVariance: candidate.win?.variance,
        equity: candidate.equity?.mean ?? 0,
        spread: candidate.spread?.mean,
        staticEquity: candidate.static_equity,
        iterations: candidate.n ?? 0,
      });
    }
    return results;
  } finally {
    try { sim_free(handle); } catch { /* ignore */ }
  }
}

workerScope.onmessage = async (event: MessageEvent<SolverWorkerRequest>) => {
  const message = event.data;

  if (message.type === 'init') {
    legacyReady = false;
    wolgesReady = false;
    try {
      await initWolges();
      const baseUrl = message.baseUrl ?? '/';
      const kwgResponse = await fetch(`${baseUrl}wolges/twl06.kwg`);
      if (!kwgResponse.ok) {
        throw new Error(`Failed to load Wolges word graph (${kwgResponse.status})`);
      }
      const kwgBytes = new Uint8Array(await kwgResponse.arrayBuffer());
      precache_kwg(lexiconName, kwgBytes);
      wolgesReady = true;
      workerScope.postMessage({
        type: 'init',
        requestId: message.requestId,
        ok: true,
        wordCount: 178691,
      });
      return;
    } catch (error) {
      console.warn('[Solver] Wolges init failed, falling back to legacy solver:', error);
      wolgesReady = false;
    }

    try {
      legacy = new SolverEngine();
      legacy.initFromText(message.text);
      legacyReady = true;
      workerScope.postMessage({
        type: 'init',
        requestId: message.requestId,
        ok: true,
        wordCount: legacy.wordCount,
      });
    } catch (error) {
      workerScope.postMessage({
        type: 'init',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (message.type === 'solve') {
    try {
      if (wolgesReady) {
        const candidates = analyzeWithWolges(
          message.rows,
          message.rack,
          message.exchanges ?? 0
        );
        workerScope.postMessage({
          type: 'solve',
          requestId: message.requestId,
          ok: true,
          candidates,
        });
      } else if (legacyReady) {
        const candidates = legacy.solveRows(message.rows, message.rack);
        workerScope.postMessage({
          type: 'solve',
          requestId: message.requestId,
          ok: true,
          candidates,
        });
      } else {
        throw new Error('Solver is not initialized');
      }
    } catch (error) {
      workerScope.postMessage({
        type: 'solve',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (message.type === 'hooks') {
    try {
      if (!wolgesReady) throw new Error('Wolges hook analysis is unavailable');
      const hooks = hooksWithWolges(message.rows);
      workerScope.postMessage({
        type: 'hooks',
        requestId: message.requestId,
        ok: true,
        hooks,
      });
    } catch (error) {
      workerScope.postMessage({
        type: 'hooks',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  if (message.type === 'simulate') {
    try {
      if (!wolgesReady) throw new Error('Wolges simulation is unavailable');
      const results = simulateWithWolges(message);
      workerScope.postMessage({
        type: 'simulate',
        requestId: message.requestId,
        ok: true,
        results,
      });
    } catch (error) {
      workerScope.postMessage({
        type: 'simulate',
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
