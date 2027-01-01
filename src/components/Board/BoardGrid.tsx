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
  /** Enable the mobile 1×/2× zoom, pan and pinch viewport. */
  zoomable?: boolean;
  /** When true, a new `cameraKey` zooms to 2× centred on `focusCell`. */
  autoCamera?: boolean;
  /** Changes once per human turn to trigger the automatic camera. */
  cameraKey?: string | number | null;
  /** Preferred cell to centre on for auto-zoom / recentering. */
  focusCell?: { row: number; col: number } | null;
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

type ZoomLevel = 1 | 2;

interface PanPoint {
  x: number;
  y: number;
}

interface PanGestureState {
  pointerId: number;
  startX: number;
  startY: number;
  startPan: PanPoint;
  active: boolean;
  target: EventTarget | null;
}

interface PinchState {
  startDistance: number;
  /** Grid-space point (in 1× board pixels) that stays under the pinch midpoint. */
  anchor: PanPoint;
}

interface TapCandidate {
  pointerId: number;
  startX: number;
  startY: number;
  time: number;
}

const DRAG_THRESHOLD_MOUSE = 5;
const DRAG_THRESHOLD_TOUCH = 8;
const PAN_THRESHOLD_MOUSE = 5;
const PAN_THRESHOLD_TOUCH = 7;
const PINCH_OUT_SCALE = 1.3;
const PINCH_IN_SCALE = 0.75;
const DEFAULT_FOCUS: { row: number; col: number } = { row: 7, col: 7 };

function isPrimaryButton(e: React.PointerEvent): boolean {
  return e.pointerType !== 'mouse' || e.button === 0;
}

function clampPan(pan: PanPoint, zoom: ZoomLevel, viewportSize: number): PanPoint {
  if (zoom <= 1 || viewportSize <= 0) return { x: 0, y: 0 };
  const min = viewportSize - viewportSize * zoom;
  return {
    x: Math.min(0, Math.max(min, pan.x)),
    y: Math.min(0, Math.max(min, pan.y)),
  };
}

export const BoardGrid = forwardRef<BoardGridHandle, BoardGridProps>(function BoardGrid({
  board, onCommitMove, rackTiles, onRecallTiles, readOnly, onPlacedTilesChange, aiStaggerMap,
  sidebarWidth = 0, padding = 32, touchMode, selectedTileId = null, onSelectRackTile,
  hintCandidate = null, hookSquares,
  zoomable = false, autoCamera = false, cameraKey = null, focusCell = null,
}, ref) {
  const responsive = useResponsive();
  const effectiveTouch = touchMode ?? responsive.isTouchDevice;

  const [drag, setDrag] = useState<DragState>(EMPTY_DRAG);
  const [pointerActive, setPointerActive] = useState(false);
  const [placedTiles, setPlacedTiles] = useState<Map<string, { tile: TileType; row: number; col: number }>>(new Map());
  const [justPlacedIds, setJustPlacedIds] = useState<Set<string>>(new Set());
  const [dropFlash, setDropFlash] = useState<{ row: number; col: number; success: boolean } | null>(null);
  const [blankPrompt, setBlankPrompt] = useState<BlankPrompt | null>(null);

  // Mobile viewport state: 1× = whole board, 2× = zoomed and pannable.
  const [zoom, setZoom] = useState<ZoomLevel>(1);
  const [pan, setPan] = useState<PanPoint>({ x: 0, y: 0 });
  const [panningViewport, setPanningViewport] = useState(false);
  const zoomRef = useRef<ZoomLevel>(1);
  const panRef = useRef<PanPoint>({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, PanPoint>>(new Map());
  const panGestureRef = useRef<PanGestureState | null>(null);
  const pinchRef = useRef<PinchState | null>(null);
  const tapCandidateRef = useRef<TapCandidate | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastFocusRef = useRef<{ row: number; col: number }>(DEFAULT_FOCUS);
  const focusCellRef = useRef<{ row: number; col: number } | null>(focusCell);
  const appliedCameraKeyRef = useRef<string | number | null>(null);
  const toggleZoomRef = useRef<() => void>(() => {});
  focusCellRef.current = focusCell;
  zoomRef.current = zoom;
  panRef.current = pan;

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

  const zoomedCellSize = cellSize * zoom;
  const boardPx = cellSize * BOARD_SIZE;
  const zoomedBoardPx = zoomedCellSize * BOARD_SIZE;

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
  // With no source element the very next click anywhere is swallowed.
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

  // Viewport-space helpers for the mobile zoom/pan layer. The board is drawn
  // at `cellSize * zoom` pixels inside a `cellSize * 15` viewport, shifted by
  // `pan` (negative values move the enlarged board up/left).
  const getViewportMetrics = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return null;
    const rect = vp.getBoundingClientRect();
    return {
      left: rect.left + vp.clientLeft,
      top: rect.top + vp.clientTop,
      size: vp.clientWidth,
    };
  }, []);

  const getBoardCell = useCallback((clientX: number, clientY: number, panOverride?: PanPoint, zoomOverride?: ZoomLevel): { row: number; col: number } | null => {
    const metrics = getViewportMetrics();
    if (!metrics || metrics.size <= 0) return null;
    const z = zoomOverride ?? zoomRef.current;
    const p = panOverride ?? panRef.current;
    const cell = (metrics.size * z) / BOARD_SIZE;
    const x = clientX - metrics.left - p.x;
    const y = clientY - metrics.top - p.y;
    const boardSize = cell * BOARD_SIZE;
    if (x < 0 || y < 0 || x >= boardSize || y >= boardSize) return null;
    const col = Math.floor(x / cell);
    const row = Math.floor(y / cell);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }, [getViewportMetrics]);

  const setView = useCallback((nextZoom: ZoomLevel, nextPan: PanPoint) => {
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  const zoomTo = useCallback((target: ZoomLevel, focus?: { row: number; col: number } | null) => {
    if (!zoomable || target === 1) {
      setView(1, { x: 0, y: 0 });
      return;
    }
    const metrics = getViewportMetrics();
    const size = metrics?.size || cellSize * BOARD_SIZE;
    if (size <= 0) return;
    const cell = (size / BOARD_SIZE) * target;
    const targetCell = focus ?? lastFocusRef.current ?? DEFAULT_FOCUS;
    lastFocusRef.current = targetCell;
    const gx = (targetCell.col + 0.5) * cell;
    const gy = (targetCell.row + 0.5) * cell;
    const nextPan = clampPan({ x: size / 2 - gx, y: size / 2 - gy }, target, size);
    setView(target, nextPan);
  }, [zoomable, cellSize, getViewportMetrics, setView]);

  const toggleZoom = useCallback(() => {
    if (!zoomable) return;
    if (zoomRef.current > 1) {
      setView(1, { x: 0, y: 0 });
      return;
    }
    zoomTo(2, focusCellRef.current ?? lastFocusRef.current);
  }, [zoomable, setView, zoomTo]);
  toggleZoomRef.current = toggleZoom;

  const recenterBoard = useCallback(() => {
    if (!zoomable) return;
    zoomTo(2, focusCellRef.current ?? lastFocusRef.current);
  }, [zoomable, zoomTo]);

  // Keep the viewport state consistent when resizing or leaving zoomable mode.
  useEffect(() => {
    if (!zoomable) {
      if (zoomRef.current !== 1 || panRef.current.x !== 0 || panRef.current.y !== 0) {
        setView(1, { x: 0, y: 0 });
      }
      pointersRef.current.clear();
      panGestureRef.current = null;
      pinchRef.current = null;
      tapCandidateRef.current = null;
      setPanningViewport(false);
      return;
    }
    if (zoomRef.current > 1) {
      const metrics = getViewportMetrics();
      if (!metrics) return;
      const clamped = clampPan(panRef.current, zoomRef.current, metrics.size);
      if (clamped.x !== panRef.current.x || clamped.y !== panRef.current.y) {
        setView(zoomRef.current, clamped);
      }
    }
  }, [zoomable, cellSize, getViewportMetrics, setView]);

  // Automatic camera: each new human-turn key snaps to 2× around the latest
  // move. Manual zoom changes during the turn are left alone until the next key.
  useEffect(() => {
    if (!zoomable || !autoCamera) return;
    if (cameraKey === null || cameraKey === undefined) return;
    if (appliedCameraKeyRef.current === cameraKey) return;
    appliedCameraKeyRef.current = cameraKey;
    const target = focusCell ?? lastFocusRef.current;
    lastFocusRef.current = target;
    zoomTo(2, target);
  }, [zoomable, autoCamera, cameraKey, focusCell, zoomTo]);

  const releaseCapture = useCallback(() => {
    const el = captureRef.current as (Element & { releasePointerCapture?: (id: number) => void }) | null;
    const id = pendingRef.current?.pointerId ?? dragRef.current.pointerId;
    if (el && id !== undefined && id >= 0) {
      try { el.releasePointerCapture?.(id); } catch { /* already released */ }
    }
    captureRef.current = null;
  }, []);

  const cancelTileDrag = useCallback(() => {
    releaseCapture();
    pendingRef.current = null;
    dragRef.current = EMPTY_DRAG;
    setDrag(EMPTY_DRAG);
    setPointerActive(false);
  }, [releaseCapture]);

  const isBoardSquareOccupied = useCallback((row: number, col: number): boolean => {
    if (board[row][col].tile !== null) return true;
    return placedRef.current.has(`${row},${col}`);
  }, [board]);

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

  // One set of window listeners handles mouse, pen and touch tile drags while
  // a gesture is in progress. Pointer capture keeps events flowing when the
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
      cancelTileDrag();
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
  }, [pointerActive, getBoardCell, handleDrop, releaseCapture, suppressNextClick, cancelTileDrag]);

  // Edge auto-pan: while dragging a tile at 2×, holding it near an edge of the
  // viewport scrolls the board so cells outside the current view are reachable.
  useEffect(() => {
    if (!zoomable || zoom <= 1 || !drag.active || !drag.moved) return;
    let raf = 0;
    const tick = () => {
      const d = dragRef.current;
      const metrics = getViewportMetrics();
      if (!d.active || !d.moved || !metrics) return;
      const right = metrics.left + metrics.size;
      const bottom = metrics.top + metrics.size;
      if (d.screenX < metrics.left || d.screenX > right || d.screenY < metrics.top || d.screenY > bottom) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const zone = Math.min(64, Math.max(36, metrics.size * 0.16));
      const speed = Math.min(10, Math.max(5, metrics.size * 0.024));
      let dx = 0;
      let dy = 0;
      if (d.screenX < metrics.left + zone) dx = speed;
      else if (d.screenX > right - zone) dx = -speed;
      if (d.screenY < metrics.top + zone) dy = speed;
      else if (d.screenY > bottom - zone) dy = -speed;
      if (dx !== 0 || dy !== 0) {
        const current = panRef.current;
        const next = clampPan({ x: current.x + dx, y: current.y + dy }, 2, metrics.size);
        if (next.x !== current.x || next.y !== current.y) {
          setView(2, next);
          const cell = getBoardCell(d.screenX, d.screenY, next, 2);
          const row = cell?.row ?? -1;
          const col = cell?.col ?? -1;
          if (row !== d.currentRow || col !== d.currentCol) {
            const updated: DragState = { ...d, currentRow: row, currentCol: col };
            dragRef.current = updated;
            setDrag(updated);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [zoomable, zoom, drag.active, drag.moved, getBoardCell, getViewportMetrics, setView]);

  // Viewport pan / pinch / double-tap tracking. Pointers that start on the rack
  // never enter this map; staged board tiles are tracked only so a second
  // finger can turn the gesture into a pinch and cancel the tile drag.
  const handleViewportPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!zoomable) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const targetEl = event.target as Element | null;
    if (targetEl?.closest?.('.board-zoom-controls')) return;
    if (blankPromptRef.current) return;

    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      cancelTileDrag();
      panGestureRef.current = null;
      setPanningViewport(false);
      tapCandidateRef.current = null;
      lastTapRef.current = null;
      const metrics = getViewportMetrics();
      if (metrics) {
        const pts = Array.from(pointers.values());
        const midX = (pts[0].x + pts[1].x) / 2 - metrics.left;
        const midY = (pts[0].y + pts[1].y) / 2 - metrics.top;
        const distance = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const p = panRef.current;
        const z = zoomRef.current;
        pinchRef.current = {
          startDistance: distance,
          anchor: { x: (midX - p.x) / z, y: (midY - p.y) / z },
        };
      }
      return;
    }
    if (pointers.size > 2) return;

    const cellEl = targetEl?.closest?.('[data-row][data-col]') as HTMLElement | null;
    const cellKey = cellEl ? `${cellEl.dataset.row},${cellEl.dataset.col}` : null;
    const isStaged = cellKey !== null && placedRef.current.has(cellKey);

    if (zoomRef.current > 1 && !isStaged) {
      panGestureRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startPan: panRef.current,
        active: false,
        target: event.target,
      };
    } else {
      panGestureRef.current = null;
    }

    const tapEligible = !!cellEl && !isStaged && !selectedTileId;
    tapCandidateRef.current = tapEligible
      ? { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, time: performance.now() }
      : null;
    if (!tapEligible) lastTapRef.current = null;
  }, [zoomable, selectedTileId, cancelTileDrag, getViewportMetrics]);

  useEffect(() => {
    if (!zoomable) return;

    const onPointerMove = (event: PointerEvent) => {
      const pointers = pointersRef.current;
      const tracked = pointers.get(event.pointerId);
      if (!tracked) return;
      tracked.x = event.clientX;
      tracked.y = event.clientY;

      const pinch = pinchRef.current;
      if (pinch && pointers.size >= 2) {
        const metrics = getViewportMetrics();
        if (!metrics) return;
        const pts = Array.from(pointers.values());
        const distance = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const midX = (pts[0].x + pts[1].x) / 2 - metrics.left;
        const midY = (pts[0].y + pts[1].y) / 2 - metrics.top;
        const scale = distance / pinch.startDistance;
        if (zoomRef.current === 1) {
          if (scale > PINCH_OUT_SCALE) {
            const nextPan = clampPan({ x: midX - pinch.anchor.x * 2, y: midY - pinch.anchor.y * 2 }, 2, metrics.size);
            setView(2, nextPan);
          }
        } else if (scale < PINCH_IN_SCALE) {
          setView(1, { x: 0, y: 0 });
          pinchRef.current = null;
        } else {
          const nextPan = clampPan({ x: midX - pinch.anchor.x * 2, y: midY - pinch.anchor.y * 2 }, 2, metrics.size);
          if (nextPan.x !== panRef.current.x || nextPan.y !== panRef.current.y) setView(2, nextPan);
        }
        return;
      }

      const panGesture = panGestureRef.current;
      if (panGesture && panGesture.pointerId === event.pointerId && zoomRef.current > 1) {
        const dx = event.clientX - panGesture.startX;
        const dy = event.clientY - panGesture.startY;
        if (!panGesture.active) {
          const threshold = event.pointerType === 'touch' ? PAN_THRESHOLD_TOUCH : PAN_THRESHOLD_MOUSE;
          if (Math.hypot(dx, dy) < threshold) return;
          panGesture.active = true;
          setPanningViewport(true);
          tapCandidateRef.current = null;
        }
        const metrics = getViewportMetrics();
        if (!metrics) return;
        const next = clampPan({ x: panGesture.startPan.x + dx, y: panGesture.startPan.y + dy }, 2, metrics.size);
        if (next.x !== panRef.current.x || next.y !== panRef.current.y) setView(2, next);
      }
    };

    const finishPointer = (event: PointerEvent, cancelled: boolean) => {
      const pointers = pointersRef.current;
      if (!pointers.has(event.pointerId)) return;
      const wasPinch = pinchRef.current !== null;
      const panGesture = panGestureRef.current && panGestureRef.current.pointerId === event.pointerId
        ? panGestureRef.current
        : null;
      pointers.delete(event.pointerId);

      if (pointers.size < 2) pinchRef.current = null;

      if (panGesture) {
        if (panGesture.active) {
          suppressNextClick(null);
          setPanningViewport(false);
        }
        panGestureRef.current = null;
      }

      if (wasPinch) return;
      if (cancelled) {
        tapCandidateRef.current = null;
        return;
      }

      const tap = tapCandidateRef.current;
      if (tap && tap.pointerId === event.pointerId) {
        tapCandidateRef.current = null;
        if (panGesture?.active) return;
        const distance = Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY);
        const elapsed = performance.now() - tap.time;
        if (distance <= 8 && elapsed <= 350) {
          const now = performance.now();
          const last = lastTapRef.current;
          if (last && now - last.time <= 320 && Math.hypot(event.clientX - last.x, event.clientY - last.y) <= 30) {
            lastTapRef.current = null;
            toggleZoomRef.current();
          } else {
            lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
          }
        }
      }
    };

    const onPointerUp = (event: PointerEvent) => finishPointer(event, false);
    const onPointerCancel = (event: PointerEvent) => finishPointer(event, true);
    const onWindowBlur = () => {
      pointersRef.current.clear();
      panGestureRef.current = null;
      pinchRef.current = null;
      tapCandidateRef.current = null;
      lastTapRef.current = null;
      setPanningViewport(false);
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
  }, [zoomable, getViewportMetrics, setView, suppressNextClick]);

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
  const ghostSize = zoomedCellSize;
  const ghostTop = drag.pointerType === 'touch'
    ? drag.screenY - ghostSize * 1.4
    : drag.screenY - ghostSize / 2;
  const ghostBlank = showDragGhost && drag.tile!.isBlank;
  const ghostUnassigned = ghostBlank && isUnassignedBlank(drag.tile!);
  const ghostTile = showDragGhost ? (
    <div
      className={`drag-preview tile ${ghostBlank ? 'tile-blank' : ''} ${ghostUnassigned ? 'tile-blank-unassigned' : ''}`}
      style={{
        left: drag.screenX - ghostSize / 2,
        top: ghostTop,
        width: ghostSize,
        height: ghostSize,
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
        ref={viewportRef}
        className={`board-viewport ${zoom > 1 ? 'is-zoomed' : ''} ${panningViewport ? 'is-panning' : ''}`}
        data-zoomable={zoomable ? 'true' : undefined}
        data-zoom={zoomable ? zoom : undefined}
        onPointerDown={handleViewportPointerDown}
        style={{ width: boardPx, height: boardPx }}
      >
        <div
          className="board-zoom-layer"
          style={{
            width: zoomedBoardPx,
            height: zoomedBoardPx,
            transform: `translate(${pan.x}px, ${pan.y}px)`,
          }}
        >
          <div
            ref={boardRef}
            className="board-grid"
            onDragStart={e => e.preventDefault()}
            style={{
              width: zoomedBoardPx,
              height: zoomedBoardPx,
              display: 'grid',
              gridTemplateColumns: `repeat(${BOARD_SIZE}, ${zoomedCellSize}px)`,
              gridTemplateRows: `repeat(${BOARD_SIZE}, ${zoomedCellSize}px)`,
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
                    cellSize={zoomedCellSize}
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
        </div>

        {zoomable && (
          <div className="board-zoom-controls">
            {zoom > 1 && (
              <button
                type="button"
                className="board-zoom-btn"
                onClick={recenterBoard}
                aria-label="Recentre board on the latest move"
                title="Recentre on latest move"
              >
                ◎
              </button>
            )}
            <button
              type="button"
              className={`board-zoom-btn ${zoom > 1 ? 'is-fit-label' : ''}`}
              onClick={toggleZoom}
              aria-label={zoom > 1 ? 'Show whole board' : 'Zoom in on board'}
              aria-pressed={zoom > 1}
              title={zoom > 1 ? 'Show whole board' : 'Zoom in on board'}
            >
              {zoom > 1 ? '1×' : '🔍'}
            </button>
          </div>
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
