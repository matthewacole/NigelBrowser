import { useRef, useCallback, useState, useEffect, forwardRef, useImperativeHandle } from 'react';
import type { BoardSquare } from '../../types/BoardSquare';
import type { Tile as TileType } from '../../types/Tile';
import { assignBlankLetter, isUnassignedBlank } from '../../types/Tile';
import type { Move } from '../../types/Move';
import type { HookInfo, SolverCandidate } from '../../types/AI';
import { BOARD_SIZE } from '../../types/Constants';
import { getBoardSquareSize } from '../../styles/board';
import { BoardCell } from './BoardCell';
import { BlankPicker } from './BlankPicker';
import { validatePlacement, calculateScore } from '../../engine/GameEngine';
import { wordValidator } from '../../engine/WordValidator';
import { useResponsive } from '../../hooks/useResponsive';

interface BoardGridProps {
  board: BoardSquare[][];
  onCommitMove: (move: Move) => void;
  rackTiles: TileType[];
  onRecallTiles: (tiles: { tile: TileType; row: number; col: number }[]) => void;
  onPlacedTilesChange?: (placedTileIds: string[]) => void;
  readOnly?: boolean;
  aiStaggerMap?: Map<string, number>;
  sidebarWidth?: number;
  padding?: number;
  /** Tap-to-place hint/style mode; dragging works in every mode. */
  touchMode?: boolean;
  selectedTileId?: string | null;
  onSelectRackTile?: (tile: TileType | null) => void;
  /** Analyzer preview shown as ghost tiles without staging a real move. */
  hintCandidate?: SolverCandidate | null;
  /** Hook squares to subtly mark on the board. */
  hookSquares?: HookInfo[];
}

export interface BoardGridHandle {
  handleRackPointerDown: (tile: TileType, e: React.PointerEvent) => void;
  handlePlay: () => void;
  handleRecall: () => void;
  hasPlacedTiles: () => boolean;
}

interface DragState {
  /** True once the pointer is being treated as a drag (mouse/pen immediately; touch after movement threshold). */
  active: boolean;
  /** True once the pointer has moved beyond the click/drag threshold. */
  moved: boolean;
  pointerId: number;
  pointerType: string;
  tile: TileType | null;
  fromRack: boolean;
  fromRow: number;
  fromCol: number;
  currentRow: number;
  currentCol: number;
  screenX: number;
  screenY: number;
  startX: number;
  startY: number;
}

const EMPTY_DRAG: DragState = {
  active: false,
  moved: false,
  pointerId: -1,
  pointerType: '',
  tile: null,
  fromRack: false,
  fromRow: -1,
  fromCol: -1,
  currentRow: -1,
  currentCol: -1,
  screenX: 0,
  screenY: 0,
  startX: 0,
  startY: 0,
};

interface BlankPrompt {
  row: number;
  col: number;
  tile: TileType;
}

const DRAG_THRESHOLD_MOUSE = 5;
const DRAG_THRESHOLD_TOUCH = 8;

function isPrimaryButton(e: React.PointerEvent): boolean {
  return e.pointerType !== 'mouse' || e.button === 0;
}

export const BoardGrid = forwardRef<BoardGridHandle, BoardGridProps>(function BoardGrid({
  board, onCommitMove, rackTiles, onRecallTiles, readOnly, onPlacedTilesChange, aiStaggerMap,
  sidebarWidth = 0, padding = 32, touchMode, selectedTileId = null, onSelectRackTile,
  hintCandidate = null, hookSquares,
}, ref) {
  const responsive = useResponsive();
  const effectiveTouch = touchMode ?? responsive.isTouchDevice;

  const [drag, setDrag] = useState<DragState>(EMPTY_DRAG);
  const [pointerActive, setPointerActive] = useState(false);
  const [placedTiles, setPlacedTiles] = useState<Map<string, { tile: TileType; row: number; col: number }>>(new Map());
  const [justPlacedIds, setJustPlacedIds] = useState<Set<string>>(new Set());
  const [dropFlash, setDropFlash] = useState<{ row: number; col: number; success: boolean } | null>(null);
  const [blankPrompt, setBlankPrompt] = useState<BlankPrompt | null>(null);
  const calcCellSize = useCallback(() => {
    return getBoardSquareSize(window.innerWidth, sidebarWidth, padding);
  }, [sidebarWidth, padding]);

  const [cellSize, setCellSize] = useState(calcCellSize);
  const boardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState>(EMPTY_DRAG);
  const pendingRef = useRef<DragState | null>(null);
  const captureRef = useRef<Element | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const placedRef = useRef<Map<string, { tile: TileType; row: number; col: number }>>(new Map());
  const blankPromptRef = useRef<BlankPrompt | null>(null);
  blankPromptRef.current = blankPrompt;

  useEffect(() => {
    const handleResize = () => {
      setCellSize(calcCellSize());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [calcCellSize]);

  useEffect(() => {
    setCellSize(calcCellSize());
  }, [calcCellSize]);

  dragRef.current = drag;

  useEffect(() => {
    onPlacedTilesChange?.(Array.from(placedTiles.values()).map(p => p.tile.id));
  }, [placedTiles, onPlacedTilesChange]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const commitPlaced = useCallback((next: Map<string, { tile: TileType; row: number; col: number }>) => {
    placedRef.current = next;
    setPlacedTiles(next);
  }, []);

  const markJustPlaced = useCallback((tileId: string) => {
    setJustPlacedIds(prev => new Set(prev).add(tileId));
    setTimeout(() => {
      setJustPlacedIds(prev => {
        const next = new Set(prev);
        next.delete(tileId);
        return next;
      });
    }, 400);
  }, []);

  const flashCell = useCallback((row: number, col: number, success: boolean) => {
    setDropFlash({ row, col, success });
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setDropFlash(null), 300);
  }, []);

  // After a real drag the browser may still dispatch a click on the tile or
  // cell that started the gesture. Swallow only a click on that source element;
  // a fast follow-up click elsewhere (for example a blank-picker button) runs.
  const suppressNextClick = useCallback((source: EventTarget | null) => {
    const sourceNode = source instanceof Node ? source : null;
    let timer = 0;
    const cleanup = () => {
      window.removeEventListener('click', onClick, true);
      window.clearTimeout(timer);
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (sourceNode && target && sourceNode !== target && !sourceNode.contains(target)) {
        cleanup();
        return;
      }
      event.stopPropagation();
      event.preventDefault();
      cleanup();
    };
    window.addEventListener('click', onClick, true);
    timer = window.setTimeout(cleanup, 250);
  }, []);

  const getBoardCell = useCallback((clientX: number, clientY: number): { row: number; col: number } | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    const col = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }, [cellSize]);

  const isBoardSquareOccupied = useCallback((row: number, col: number): boolean => {
    if (board[row][col].tile !== null) return true;
    return placedRef.current.has(`${row},${col}`);
  }, [board]);

  const releaseCapture = useCallback(() => {
    const el = captureRef.current as (Element & { releasePointerCapture?: (id: number) => void }) | null;
    const id = pendingRef.current?.pointerId ?? dragRef.current.pointerId;
    if (el && id !== undefined && id >= 0) {
      try { el.releasePointerCapture?.(id); } catch { /* already released */ }
    }
    captureRef.current = null;
  }, []);

  const beginPointer = useCallback((
    tile: TileType,
    fromRack: boolean,
    fromRow: number,
    fromCol: number,
    e: React.PointerEvent
  ) => {
    if (readOnly || blankPromptRef.current || !isPrimaryButton(e)) return;
    const cell = getBoardCell(e.clientX, e.clientY);
    const base: DragState = {
      active: false,
      moved: false,
      pointerId: e.pointerId,
      pointerType: e.pointerType || 'mouse',
      tile,
      fromRack,
      fromRow,
      fromCol,
      currentRow: cell?.row ?? -1,
      currentCol: cell?.col ?? -1,
      screenX: e.clientX,
      screenY: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
    };
    try {
      const target = e.currentTarget as Element & { setPointerCapture?: (id: number) => void };
      target.setPointerCapture?.(e.pointerId);
      captureRef.current = e.currentTarget as Element;
    } catch {
      captureRef.current = null;
    }
    // Mouse and pen start a visual drag immediately; touch waits for movement
    // so a plain tap still selects a rack tile or recalls a staged tile.
    if (base.pointerType !== 'touch') {
      base.active = true;
      dragRef.current = base;
      setDrag(base);
      pendingRef.current = null;
    } else {
      pendingRef.current = base;
    }
    setPointerActive(true);
  }, [readOnly, getBoardCell]);

  const handleRackPointerDown = useCallback((tile: TileType, e: React.PointerEvent) => {
    beginPointer(tile, true, -1, -1, e);
  }, [beginPointer]);

  const handleBoardPointerDown = useCallback((row: number, col: number, e: React.PointerEvent) => {
    if (readOnly) return;
    const placed = placedRef.current.get(`${row},${col}`);
    if (!placed) return;
    beginPointer(placed.tile, false, row, col, e);
  }, [readOnly, beginPointer]);

  const stageTile = useCallback((row: number, col: number, tile: TileType) => {
    const next = new Map(placedRef.current);
    next.set(`${row},${col}`, { tile, row, col });
    commitPlaced(next);
    markJustPlaced(tile.id);
  }, [commitPlaced, markJustPlaced]);

  const handleDrop = useCallback((d: DragState, clientX: number, clientY: number) => {
    const tile = d.tile;
    if (!tile) return;
    const cell = getBoardCell(clientX, clientY);

    if (cell && !isBoardSquareOccupied(cell.row, cell.col)) {
      if (d.fromRack) {
        if (isUnassignedBlank(tile)) {
          // Let the player choose the blank's letter before staging it.
          setBlankPrompt({ row: cell.row, col: cell.col, tile });
          onSelectRackTile?.(null);
          return;
        }
        stageTile(cell.row, cell.col, tile);
        flashCell(cell.row, cell.col, true);
        onSelectRackTile?.(null);
      } else {
        const fromKey = `${d.fromRow},${d.fromCol}`;
        const next = new Map(placedRef.current);
        const moved = next.get(fromKey);
        next.delete(fromKey);
        next.set(`${cell.row},${cell.col}`, { tile: moved?.tile ?? tile, row: cell.row, col: cell.col });
        commitPlaced(next);
        flashCell(cell.row, cell.col, true);
      }
      return;
    }

    if (!d.fromRack && cell === null) {
      const fromKey = `${d.fromRow},${d.fromCol}`;
      const removed = placedRef.current.get(fromKey);
      if (removed) {
        const next = new Map(placedRef.current);
        next.delete(fromKey);
        commitPlaced(next);
        markJustPlaced(removed.tile.id);
        onRecallTiles([removed]);
      }
      flashCell(d.fromRow, d.fromCol, false);
      return;
    }

    if (cell && isBoardSquareOccupied(cell.row, cell.col)) {
      flashCell(cell.row, cell.col, false);
    }
  }, [commitPlaced, flashCell, getBoardCell, isBoardSquareOccupied, markJustPlaced, onRecallTiles, onSelectRackTile, stageTile]);

  // One set of window listeners handles mouse, pen and touch pointers while a
  // gesture is in progress. Pointer capture keeps events flowing when the
  // pointer leaves the originating tile or the board.
  useEffect(() => {
    if (!pointerActive) return;

    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingRef.current;
      const current = dragRef.current;
      const trackedId = pending ? pending.pointerId : current.pointerId;
      if (trackedId >= 0 && e.pointerId !== trackedId) return;

      if (pending) {
        const distance = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        const threshold = pending.pointerType === 'touch' ? DRAG_THRESHOLD_TOUCH : DRAG_THRESHOLD_MOUSE;
        if (distance < threshold) return;
        const cell = getBoardCell(e.clientX, e.clientY);
        const next: DragState = {
          ...pending,
          active: true,
          moved: true,
          currentRow: cell?.row ?? -1,
          currentCol: cell?.col ?? -1,
          screenX: e.clientX,
          screenY: e.clientY,
        };
        pendingRef.current = null;
        dragRef.current = next;
        setDrag(next);
        return;
      }

      if (!current.active) return;
      const distance = Math.hypot(e.clientX - current.startX, e.clientY - current.startY);
      const threshold = current.pointerType === 'touch' ? DRAG_THRESHOLD_TOUCH : DRAG_THRESHOLD_MOUSE;
      const cell = getBoardCell(e.clientX, e.clientY);
      const next: DragState = {
        ...current,
        moved: current.moved || distance >= threshold,
        currentRow: cell?.row ?? -1,
        currentCol: cell?.col ?? -1,
        screenX: e.clientX,
        screenY: e.clientY,
      };
      dragRef.current = next;
      setDrag(next);
    };

    const finishPointer = (e: PointerEvent, cancelled: boolean) => {
      const pending = pendingRef.current;
      const current = dragRef.current;
      const trackedId = pending ? pending.pointerId : current.pointerId;
      if (trackedId >= 0 && e.pointerId !== trackedId) return;

      const source = captureRef.current ?? e.target;
      releaseCapture();
      pendingRef.current = null;
      dragRef.current = EMPTY_DRAG;
      setDrag(EMPTY_DRAG);
      setPointerActive(false);

      if (cancelled || !current.active || !current.moved) {
        // A plain tap or mouse click: let the normal click handler run
        // (rack select / tap-to-place / recall a staged tile).
        return;
      }
      suppressNextClick(source);
      handleDrop(current, e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => finishPointer(e, false);
    const onPointerCancel = (e: PointerEvent) => finishPointer(e, true);
    const onWindowBlur = () => {
      releaseCapture();
      pendingRef.current = null;
      dragRef.current = EMPTY_DRAG;
      setDrag(EMPTY_DRAG);
      setPointerActive(false);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [pointerActive, getBoardCell, handleDrop, releaseCapture, suppressNextClick]);

  const handleCellClick = useCallback((row: number, col: number) => {
    if (readOnly) return;
    const key = `${row},${col}`;
    const placed = placedRef.current.get(key);

    // Tapping/clicking a staged tile returns it to the rack.
    if (placed) {
      const next = new Map(placedRef.current);
      next.delete(key);
      commitPlaced(next);
      onRecallTiles([placed]);
      return;
    }

    // Tap or click an empty square while a rack tile is selected to stage it.
    if (!selectedTileId || board[row][col].tile !== null) return;
    const tile = rackTiles.find(t => t.id === selectedTileId);
    if (!tile) return;

    if (isUnassignedBlank(tile)) {
      setBlankPrompt({ row, col, tile });
      return;
    }

    stageTile(row, col, tile);
    flashCell(row, col, true);
    onSelectRackTile?.(null);
  }, [readOnly, selectedTileId, rackTiles, board, commitPlaced, onRecallTiles, onSelectRackTile, stageTile, flashCell]);

  const handleBlankPick = useCallback((letter: string) => {
    const prompt = blankPromptRef.current;
    if (!prompt) return;
    const assigned = assignBlankLetter(prompt.tile, letter);
    const next = new Map(placedRef.current);
    next.set(`${prompt.row},${prompt.col}`, { tile: assigned, row: prompt.row, col: prompt.col });
    commitPlaced(next);
    markJustPlaced(assigned.id);
    flashCell(prompt.row, prompt.col, true);
    setBlankPrompt(null);
    onSelectRackTile?.(null);
  }, [commitPlaced, markJustPlaced, flashCell, onSelectRackTile]);

  const handleBlankCancel = useCallback(() => {
    setBlankPrompt(null);
    onSelectRackTile?.(null);
  }, [onSelectRackTile]);

  const getPreviewState = useCallback(() => {
    const placed = Array.from(placedRef.current.values());
    if (placed.length === 0) return null;

    const newTiles = placed.map(t => ({ tile: t.tile, row: t.row, col: t.col }));

    const validation = validatePlacement(newTiles, board);

    if (!validation.valid) {
      return { valid: false, error: validation.error ?? null, score: null, words: null };
    }

    const words = validation.words!.map(w => {
      return w.positions.map(p => {
        const placedTile = placedRef.current.get(`${p.row},${p.col}`);
        return placedTile ? placedTile.tile.letter : (board[p.row][p.col].tile?.letter ?? '');
      }).join('');
    });

    const { valid, invalidWords } = wordValidator.validateWords(words);
    if (!valid) {
      return { valid: false, error: `Not in dictionary: ${invalidWords.join(', ')}`, score: null, words: null };
    }

    const { score, isBingo, words: scoredWords } = calculateScore(
      newTiles,
      validation.direction!,
      board
    );

    return { valid: true, error: null, score, isBingo, words: scoredWords };
  }, [board]);

  const preview = getPreviewState();

  const handlePlay = useCallback(() => {
    if (!preview || !preview.valid || preview.score === null) return;
    const tiles = Array.from(placedRef.current.values());
    const validation = validatePlacement(
      tiles.map(t => ({ tile: t.tile, row: t.row, col: t.col })),
      board
    );
    if (!validation.valid || !validation.direction) return;
    const direction = validation.direction;
    const words = preview.words?.map(w => w.word) ?? [];
    const move: Move = {
      tiles: tiles.map(t => ({ tile: t.tile, row: t.row, col: t.col })),
      direction,
      score: preview.score,
      wordsFormed: words,
      isBingo: preview.isBingo ?? false,
      startRow: Math.min(...tiles.map(t => t.row)),
      startCol: Math.min(...tiles.map(t => t.col)),
      tileCount: tiles.length,
    };
    onCommitMove(move);
    commitPlaced(new Map());
    setJustPlacedIds(new Set());
    onSelectRackTile?.(null);
  }, [preview, board, onCommitMove, onSelectRackTile, commitPlaced]);

  const handleRecall = useCallback(() => {
    const tiles = Array.from(placedRef.current.values());
    onRecallTiles(tiles.map(t => ({ tile: t.tile, row: t.row, col: t.col })));
    commitPlaced(new Map());
    setJustPlacedIds(new Set());
    setBlankPrompt(null);
    onSelectRackTile?.(null);
  }, [onRecallTiles, onSelectRackTile, commitPlaced]);

  useImperativeHandle(ref, () => ({
    handleRackPointerDown,
    handlePlay,
    handleRecall,
    hasPlacedTiles: () => placedRef.current.size > 0,
  }), [handleRackPointerDown, handlePlay, handleRecall]);

  const hintMap = new Map<string, string>();
  if (hintCandidate) {
    for (const placement of hintCandidate.placements) {
      hintMap.set(`${placement.row},${placement.col}`, placement.letter);
    }
  }
  const hookSet = new Set<string>();
  for (const hook of hookSquares ?? []) {
    hookSet.add(`${hook.row},${hook.col}`);
  }

  const showDragGhost = drag.active && drag.moved && drag.tile;
  const ghostTop = drag.pointerType === 'touch'
    ? drag.screenY - cellSize * 1.4
    : drag.screenY - cellSize / 2;
  const ghostBlank = showDragGhost && drag.tile!.isBlank;
  const ghostUnassigned = ghostBlank && isUnassignedBlank(drag.tile!);
  const ghostTile = showDragGhost ? (
    <div
      className={`drag-preview tile ${ghostBlank ? 'tile-blank' : ''} ${ghostUnassigned ? 'tile-blank-unassigned' : ''}`}
      style={{
        left: drag.screenX - cellSize / 2,
        top: ghostTop,
        width: cellSize,
        height: cellSize,
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: 999,
      }}
    >
      <span className="tile-letter">{ghostUnassigned ? '★' : ghostBlank ? drag.tile!.letter.toLowerCase() : drag.tile!.letter}</span>
      {!ghostBlank && <span className="tile-score">{drag.tile!.score}</span>}
    </div>
  ) : null;

  if (!board || board.length === 0) {
    return <div className="board-grid-wrapper" style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>Board unavailable</div>;
  }

  return (
    <div
      className="board-grid-wrapper"
      data-input-mode={effectiveTouch ? 'touch' : 'drag'}
      data-dragging={drag.active && drag.moved ? 'true' : undefined}
      onContextMenu={e => e.preventDefault()}
      style={{ position: 'relative', marginBottom: readOnly ? 0 : undefined }}
    >
      <div
        ref={boardRef}
        className="board-grid"
        onDragStart={e => e.preventDefault()}
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${BOARD_SIZE}, ${cellSize}px)`,
          gridTemplateRows: `repeat(${BOARD_SIZE}, ${cellSize}px)`,
          gap: 0,
          position: 'relative',
        }}
      >
        {board.map((row, ri) =>
          row.map((square, ci) => {
            const placedKey = `${ri},${ci}`;
            const placed = placedTiles.get(placedKey);
            const isJustPlaced = placed && justPlacedIds.has(placed.tile.id);
            const showFlash: { row: number; col: number; success: boolean } | null = dropFlash !== null && dropFlash.row === ri && dropFlash.col === ci ? dropFlash : null;
            const staggerDelay = aiStaggerMap?.get(`${ri},${ci}`);
            const isTapTarget = !readOnly && !!selectedTileId && !placed && square.tile === null;

            return (
              <BoardCell
                key={square.id}
                square={{
                  ...square,
                  tile: placed ? placed.tile : square.tile,
                }}
                cellSize={cellSize}
                tileJustPlaced={isJustPlaced}
                tileStaggerDelay={staggerDelay}
                dropFlash={showFlash}
                isDropTarget={drag.active && drag.moved && drag.currentRow === ri && drag.currentCol === ci}
                dropValid={!isBoardSquareOccupied(ri, ci)}
                isTapTarget={isTapTarget}
                hintLetter={hintMap.get(`${ri},${ci}`) ?? null}
                isHookTarget={hookSet.has(`${ri},${ci}`) && !placed && square.tile === null}
                onClick={() => handleCellClick(ri, ci)}
                onPointerDown={(e) => handleBoardPointerDown(ri, ci, e)}
              />
            );
          })
        )}
      </div>

      {ghostTile}

      {!readOnly && preview ? (
        <div className={`preview-bar ${preview.valid ? 'valid' : 'invalid'}`}>
          {preview.valid ? (
            <span>✓ {preview.words?.map(w => `${w.word} (${w.score})`).join(', ')} — {preview.score} pts</span>
          ) : (
            <span>✗ {preview.error}</span>
          )}
        </div>
      ) : hintCandidate ? (
        <div className="preview-bar hint-preview-bar">
          <span>
            Hint preview: {hintCandidate.word} for {hintCandidate.score} pts
            {typeof hintCandidate.leaveValue === 'number' ? ` · leave ${hintCandidate.leave || '—'}` : ''}
          </span>
        </div>
      ) : null}

      {!readOnly && (
        <div className="board-actions">
          <button className="btn btn-primary" disabled={!preview?.valid} onClick={handlePlay}>
            Play
          </button>
          <button className="btn btn-secondary" disabled={placedTiles.size === 0} onClick={handleRecall}>
            Recall
          </button>
        </div>
      )}

      {blankPrompt && (
        <BlankPicker onPick={handleBlankPick} onCancel={handleBlankCancel} />
      )}
    </div>
  );
});
