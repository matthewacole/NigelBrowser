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
import type { LastMoveInfo } from '../../utils/lastMove';
import { playerColor } from '../../utils/playerColors';

export interface BoardGridPreview {
  valid: boolean;
  error: string | null;
  score: number | null;
  words: { word: string; score: number }[] | null;
  isBingo?: boolean;
}

interface BoardGridProps {
  board: BoardSquare[][];
  onCommitMove: (move: Move) => void;
  rackTiles: TileType[];
  onRecallTiles: (tiles: { tile: TileType; row: number; col: number }[]) => void;
  onPlacedTilesChange?: (placedTileIds: string[]) => void;
  onPreviewChange?: (preview: BoardGridPreview | null) => void;
  onDraggingChange?: (dragging: boolean) => void;
  readOnly?: boolean;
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
  /** Render the Play/Recall row under the board. Main games use one shared bar instead. */
  showBoardActions?: boolean;
  /** Enable the mobile continuous zoom, pan and pinch viewport. */
  zoomable?: boolean;
  /** When true, a new `cameraKey` flies the camera to `cameraCells`. */
  autoCamera?: boolean;
  /** Changes whenever a new move should draw the camera. */
  cameraKey?: string | number | null;
  /** Cells of the move to frame (bounding box plus margin). */
  cameraCells?: { row: number; col: number }[] | null;
  /** Most recent move, used for tile entrance animation and persistent highlights. */
  lastMove?: LastMoveInfo | null;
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

interface PanPoint {
  x: number;
  y: number;
}

interface CameraView {
  /** 1 = whole board fits; up to MAX_ZOOM for close editing. */
  scale: number;
  /** Screen-space translation of the scaled board inside the viewport. */
  pan: PanPoint;
}

interface PanGestureState {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startPan: PanPoint;
  active: boolean;
  lastX: number;
  lastY: number;
  lastTime: number;
  vx: number;
  vy: number;
}

interface PinchState {
  startDistance: number;
  startScale: number;
  startPan: PanPoint;
  /** Content-space point (unscaled board pixels) under the initial pinch midpoint. */
  anchor: PanPoint;
}

interface TapCandidate {
  pointerId: number;
  startX: number;
  startY: number;
  time: number;
  cell: { row: number; col: number } | null;
}

interface EnteringMove {
  key: string;
  delays: Map<string, number>;
}

const DRAG_THRESHOLD_MOUSE = 5;
const DRAG_THRESHOLD_TOUCH = 8;
const PAN_THRESHOLD_MOUSE = 5;
const PAN_THRESHOLD_TOUCH = 7;
const MIN_ZOOM = 1;
const MAX_ZOOM = 2.25;
const ZOOMED_EPSILON = 1.012;
const CAMERA_DURATION_MS = 380;
const PINCH_SNAP_IN = 1.12;
const PINCH_SNAP_HIGH = 1.8;
/** Extra cells visible around the latest move when the camera frames it. */
const CAMERA_MARGIN_CELLS = 1.75;
const DEFAULT_FOCUS: { row: number; col: number } = { row: 7, col: 7 };
const IDLE_CAMERA: CameraView = { scale: 1, pan: { x: 0, y: 0 } };

function isPrimaryButton(e: React.PointerEvent): boolean {
  return e.pointerType !== 'mouse' || e.button === 0;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Clamp pan so the scaled board always covers the viewport. At the fit scale
 * the board exactly fills the viewport, so pan is always zero.
 */
function clampPan(pan: PanPoint, scale: number, viewportSize: number): PanPoint {
  if (scale <= 1 || viewportSize <= 0) return { x: 0, y: 0 };
  const min = viewportSize - viewportSize * scale;
  return {
    x: clampNumber(pan.x, min, 0),
    y: clampNumber(pan.y, min, 0),
  };
}

function clampCamera(view: CameraView, viewportSize: number): CameraView {
  const scale = clampNumber(view.scale, MIN_ZOOM, MAX_ZOOM);
  return { scale, pan: clampPan(view.pan, scale, viewportSize) };
}

export const BoardGrid = forwardRef<BoardGridHandle, BoardGridProps>(function BoardGrid({
  board, onCommitMove, rackTiles, onRecallTiles, readOnly, onPlacedTilesChange, onPreviewChange, onDraggingChange,
  sidebarWidth = 0, padding = 32, touchMode, selectedTileId = null, onSelectRackTile,
  hintCandidate = null, hookSquares,
  showBoardActions = true,
  zoomable = false, autoCamera = false, cameraKey = null, cameraCells = null, lastMove = null,
}, ref) {
  const responsive = useResponsive();
  const effectiveTouch = touchMode ?? responsive.isTouchDevice;

  const [drag, setDrag] = useState<DragState>(EMPTY_DRAG);
  const [pointerActive, setPointerActive] = useState(false);
  const [placedTiles, setPlacedTiles] = useState<Map<string, { tile: TileType; row: number; col: number }>>(new Map());
  const [justPlacedIds, setJustPlacedIds] = useState<Set<string>>(new Set());
  const [dropFlash, setDropFlash] = useState<{ row: number; col: number; success: boolean } | null>(null);
  const [blankPrompt, setBlankPrompt] = useState<BlankPrompt | null>(null);
  const [enteringMove, setEnteringMove] = useState<EnteringMove | null>(null);

  // Continuous mobile camera: a GPU transform (scale + pan) on the board
  // layer. Direct DOM updates during animations/gestures keep 60fps without
  // re-rendering 225 cells every frame; React state only tracks the zoomed
  // flag, animation class and panning cursor.
  const [zoomedUi, setZoomedUi] = useState(false);
  const [cameraAnimating, setCameraAnimating] = useState(false);
  const [panningViewport, setPanningViewport] = useState(false);
  const cameraRef = useRef<CameraView>(IDLE_CAMERA);
  const cameraAnimRef = useRef<number | null>(null);
  const inertiaRafRef = useRef<number | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, PanPoint>>(new Map());
  const panGestureRef = useRef<PanGestureState | null>(null);
  const pinchRef = useRef<PinchState | null>(null);
  const tapCandidateRef = useRef<TapCandidate | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const cameraCellsRef = useRef<{ row: number; col: number }[] | null>(cameraCells);
  const lastCameraCellsRef = useRef<{ row: number; col: number }[] | null>(cameraCells);
  const appliedCameraKeyRef = useRef<string | number | null>(null);
  const toggleZoomRef = useRef<() => void>(() => {});
  cameraCellsRef.current = cameraCells;
  if (cameraCells && cameraCells.length > 0) {
    lastCameraCellsRef.current = cameraCells;
  }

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

  const boardPx = cellSize * BOARD_SIZE;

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
    onDraggingChange?.(drag.active && drag.moved);
  }, [drag.active, drag.moved, onDraggingChange]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Animate each newly committed play once. Tiles enter in placement order
  // with a short stagger; the very first render of a resumed game keeps its
  // persistent highlight but does not replay an old animation.
  const lastMoveKey = lastMove?.key ?? null;
  const seenLastMoveKeyRef = useRef<string | null>(lastMoveKey);
  useEffect(() => {
    if (!lastMoveKey || lastMove?.actionType !== 'play' || !lastMove.placements.length) {
      setEnteringMove(null);
      return;
    }
    if (seenLastMoveKeyRef.current === lastMoveKey) return;
    seenLastMoveKeyRef.current = lastMoveKey;
    const delays = new Map<string, number>();
    lastMove.placements.forEach((p, index) => {
      const key = `${p.row},${p.col}`;
      if (!delays.has(key)) delays.set(key, index * 0.085);
    });
    setEnteringMove({ key: lastMoveKey, delays });
    const totalMs = Math.max(0, delays.size - 1) * 85 + 520;
    const timer = window.setTimeout(() => {
      setEnteringMove(prev => (prev?.key === lastMoveKey ? null : prev));
    }, totalMs);
    return () => window.clearTimeout(timer);
    // The key changes once per committed move; placements are stable for that key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMoveKey]);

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

  // Viewport-space helpers for the mobile camera layer. The board renders at
  // its base cell size inside a square viewport; the layer is translated by
  // `pan` and then scaled, so a content point `p` maps to `pan + p * scale`.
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

  const applyCameraToDom = useCallback((view: CameraView) => {
    const layer = layerRef.current;
    if (layer) {
      layer.style.transform = `translate3d(${view.pan.x}px, ${view.pan.y}px, 0) scale(${view.scale})`;
    }
  }, []);

  const setCamera = useCallback((view: CameraView) => {
    const prev = cameraRef.current;
    if (prev.scale === view.scale && prev.pan.x === view.pan.x && prev.pan.y === view.pan.y) return;
    cameraRef.current = view;
    applyCameraToDom(view);
    const zoomed = view.scale > ZOOMED_EPSILON;
    setZoomedUi(previous => (previous === zoomed ? previous : zoomed));
  }, [applyCameraToDom]);

  const stopCameraMotion = useCallback(() => {
    if (cameraAnimRef.current !== null) {
      cancelAnimationFrame(cameraAnimRef.current);
      cameraAnimRef.current = null;
    }
    if (inertiaRafRef.current !== null) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
    setCameraAnimating(false);
  }, []);

  const animateCamera = useCallback((target: CameraView, duration = CAMERA_DURATION_MS) => {
    stopCameraMotion();
    const metrics = getViewportMetrics();
    const destination = metrics ? clampCamera(target, metrics.size) : target;
    const start = cameraRef.current;
    const same = (
      Math.abs(destination.scale - start.scale) < 0.0005 &&
      Math.abs(destination.pan.x - start.pan.x) < 1 &&
      Math.abs(destination.pan.y - start.pan.y) < 1
    );
    if (same) {
      setCamera(destination);
      return;
    }
    if (prefersReducedMotion() || duration <= 0) {
      setCamera(destination);
      return;
    }
    const startedAt = performance.now();
    setCameraAnimating(true);
    const step = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      if (t < 1) {
        setCamera({
          scale: start.scale + (destination.scale - start.scale) * eased,
          pan: {
            x: start.pan.x + (destination.pan.x - start.pan.x) * eased,
            y: start.pan.y + (destination.pan.y - start.pan.y) * eased,
          },
        });
        cameraAnimRef.current = requestAnimationFrame(step);
      } else {
        cameraAnimRef.current = null;
        setCamera(destination);
        setCameraAnimating(false);
      }
    };
    cameraAnimRef.current = requestAnimationFrame(step);
  }, [getViewportMetrics, setCamera, stopCameraMotion]);

  const getBoardCell = useCallback((clientX: number, clientY: number, viewOverride?: CameraView): { row: number; col: number } | null => {
    const metrics = getViewportMetrics();
    if (!metrics || metrics.size <= 0) return null;
    const view = viewOverride ?? cameraRef.current;
    const cell = metrics.size / BOARD_SIZE;
    const x = (clientX - metrics.left - view.pan.x) / view.scale;
    const y = (clientY - metrics.top - view.pan.y) / view.scale;
    if (x < 0 || y < 0 || x >= metrics.size || y >= metrics.size) return null;
    const col = Math.floor(x / cell);
    const row = Math.floor(y / cell);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }, [getViewportMetrics]);

  // Contextual fit: frame the latest move's bounding box with a comfortable
  // margin of neighbouring squares. Returns the scale and the board-space
  // centre of that box.
  const getContextFit = useCallback((cells?: { row: number; col: number }[] | null) => {
    const size = getViewportMetrics()?.size || cellSize * BOARD_SIZE;
    const cell = size / BOARD_SIZE;
    const points = cells && cells.length > 0 ? cells : [DEFAULT_FOCUS];
    let minRow = BOARD_SIZE - 1;
    let maxRow = 0;
    let minCol = BOARD_SIZE - 1;
    let maxCol = 0;
    for (const point of points) {
      minRow = Math.min(minRow, point.row);
      maxRow = Math.max(maxRow, point.row);
      minCol = Math.min(minCol, point.col);
      maxCol = Math.max(maxCol, point.col);
    }
    const neededCols = (maxCol - minCol + 1) + CAMERA_MARGIN_CELLS * 2;
    const neededRows = (maxRow - minRow + 1) + CAMERA_MARGIN_CELLS * 2;
    const scale = size > 0
      ? clampNumber(Math.min(size / (cell * neededCols), size / (cell * neededRows)), MIN_ZOOM, MAX_ZOOM)
      : 1;
    return {
      scale,
      center: {
        x: ((minCol + maxCol + 1) / 2) * cell,
        y: ((minRow + maxRow + 1) / 2) * cell,
      },
    };
  }, [cellSize, getViewportMetrics]);

  const getCameraForCells = useCallback((cells?: { row: number; col: number }[] | null): CameraView => {
    const size = getViewportMetrics()?.size || cellSize * BOARD_SIZE;
    if (size <= 0) return IDLE_CAMERA;
    const { scale, center } = getContextFit(cells);
    return {
      scale,
      pan: clampPan({ x: size / 2 - center.x * scale, y: size / 2 - center.y * scale }, scale, size),
    };
  }, [cellSize, getContextFit, getViewportMetrics]);

  const cameraForScaleAtContent = useCallback((targetScale: number, contentPoint: PanPoint): CameraView => {
    const size = getViewportMetrics()?.size || cellSize * BOARD_SIZE;
    if (size <= 0) return IDLE_CAMERA;
    const scale = clampNumber(targetScale, MIN_ZOOM, MAX_ZOOM);
    return {
      scale,
      pan: clampPan({ x: size / 2 - contentPoint.x * scale, y: size / 2 - contentPoint.y * scale }, scale, size),
    };
  }, [cellSize, getViewportMetrics]);

  // On finger release a pinch settles onto one of three discrete states:
  // whole board (1×), the contextual fit scale, or 2× focused/zoomed. The
  // viewport centre is preserved so the board never jumps to a different area.
  const settlePinch = useCallback(() => {
    const metrics = getViewportMetrics();
    if (!metrics) return;
    const current = cameraRef.current;
    const centerContent = {
      x: (metrics.size / 2 - current.pan.x) / current.scale,
      y: (metrics.size / 2 - current.pan.y) / current.scale,
    };
    if (current.scale <= PINCH_SNAP_IN) {
      animateCamera(IDLE_CAMERA, 260);
    } else if (current.scale >= PINCH_SNAP_HIGH) {
      animateCamera(cameraForScaleAtContent(2, centerContent), 260);
    } else {
      const fit = getContextFit(lastCameraCellsRef.current);
      animateCamera(cameraForScaleAtContent(fit.scale, centerContent), 280);
    }
  }, [animateCamera, cameraForScaleAtContent, getContextFit, getViewportMetrics]);

  const toggleZoom = useCallback(() => {
    if (!zoomable) return;
    if (cameraRef.current.scale > ZOOMED_EPSILON) {
      animateCamera(IDLE_CAMERA, 300);
      return;
    }
    const cells = lastCameraCellsRef.current?.length ? lastCameraCellsRef.current : [DEFAULT_FOCUS];
    animateCamera(getCameraForCells(cells), CAMERA_DURATION_MS);
  }, [zoomable, animateCamera, getCameraForCells]);
  toggleZoomRef.current = toggleZoom;

  const recenterBoard = useCallback(() => {
    if (!zoomable) return;
    const cells = lastCameraCellsRef.current?.length ? lastCameraCellsRef.current : [DEFAULT_FOCUS];
    animateCamera(getCameraForCells(cells), 320);
  }, [zoomable, animateCamera, getCameraForCells]);

  // Keep the camera consistent when resizing, leaving zoomable mode, or
  // switching between the mobile and desktop layouts.
  useEffect(() => {
    if (!zoomable) {
      stopCameraMotion();
      cameraRef.current = IDLE_CAMERA;
      applyCameraToDom(IDLE_CAMERA);
      setZoomedUi(false);
      pointersRef.current.clear();
      panGestureRef.current = null;
      pinchRef.current = null;
      tapCandidateRef.current = null;
      lastTapRef.current = null;
      setPanningViewport(false);
      return;
    }
    const metrics = getViewportMetrics();
    if (!metrics) return;
    const clamped = clampCamera(cameraRef.current, metrics.size);
    if (
      Math.abs(clamped.scale - cameraRef.current.scale) > 0.0005 ||
      Math.abs(clamped.pan.x - cameraRef.current.pan.x) > 0.5 ||
      Math.abs(clamped.pan.y - cameraRef.current.pan.y) > 0.5
    ) {
      setCamera(clamped);
    }
  }, [zoomable, cellSize, getViewportMetrics, setCamera, applyCameraToDom, stopCameraMotion]);

  useEffect(() => {
    return () => {
      if (cameraAnimRef.current !== null) cancelAnimationFrame(cameraAnimRef.current);
      if (inertiaRafRef.current !== null) cancelAnimationFrame(inertiaRafRef.current);
    };
  }, []);

  // Automatic camera: every new play (human or computer) flies to the tile
  // bounding box. Manual pinch/pan/zoom changes are respected until the next
  // move key changes.
  useEffect(() => {
    if (!zoomable || !autoCamera) return;
    if (cameraKey === null || cameraKey === undefined) return;
    if (appliedCameraKeyRef.current === cameraKey) return;
    appliedCameraKeyRef.current = cameraKey;
    const cells = cameraCellsRef.current?.length ? cameraCellsRef.current : [DEFAULT_FOCUS];
    lastCameraCellsRef.current = cells;
    animateCamera(getCameraForCells(cells), 440);
  }, [zoomable, autoCamera, cameraKey, animateCamera, getCameraForCells]);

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
    stopCameraMotion();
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
  }, [readOnly, getBoardCell, stopCameraMotion]);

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

  // Edge auto-pan: while dragging a tile while zoomed, holding it near a
  // viewport edge scrolls the board so off-screen squares stay reachable.
  useEffect(() => {
    if (!zoomable || !zoomedUi || !drag.active || !drag.moved) return;
    let raf = 0;
    const tick = () => {
      const d = dragRef.current;
      const metrics = getViewportMetrics();
      if (!d.active || !d.moved || !metrics) return;
      const view = cameraRef.current;
      if (view.scale <= ZOOMED_EPSILON) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const right = metrics.left + metrics.size;
      const bottom = metrics.top + metrics.size;
      if (d.screenX < metrics.left || d.screenX > right || d.screenY < metrics.top || d.screenY > bottom) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const zone = Math.min(64, Math.max(36, metrics.size * 0.16));
      const speed = Math.min(11, Math.max(6, metrics.size * 0.028));
      let dx = 0;
      let dy = 0;
      if (d.screenX < metrics.left + zone) dx = speed;
      else if (d.screenX > right - zone) dx = -speed;
      if (d.screenY < metrics.top + zone) dy = speed;
      else if (d.screenY > bottom - zone) dy = -speed;
      if (dx !== 0 || dy !== 0) {
        const nextPan = clampPan({ x: view.pan.x + dx, y: view.pan.y + dy }, view.scale, metrics.size);
        if (nextPan.x !== view.pan.x || nextPan.y !== view.pan.y) {
          const nextView = { scale: view.scale, pan: nextPan };
          setCamera(nextView);
          const cell = getBoardCell(d.screenX, d.screenY, nextView);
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
  }, [zoomable, zoomedUi, drag.active, drag.moved, getBoardCell, getViewportMetrics, setCamera]);

  // Viewport pan / pinch / double-tap tracking. Pointers that start on the rack
  // never enter this map; staged board tiles are tracked only so a second
  // finger can turn the gesture into a pinch and cancel the tile drag.
  const handleViewportPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!zoomable) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const targetEl = event.target as Element | null;
    if (targetEl?.closest?.('.board-zoom-controls')) return;
    if (blankPromptRef.current) return;

    stopCameraMotion();
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const view = cameraRef.current;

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
        pinchRef.current = {
          startDistance: distance,
          startScale: view.scale,
          startPan: view.pan,
          anchor: {
            x: (midX - view.pan.x) / view.scale,
            y: (midY - view.pan.y) / view.scale,
          },
        };
      }
      return;
    }
    if (pointers.size > 2) return;

    const cellEl = targetEl?.closest?.('[data-row][data-col]') as HTMLElement | null;
    const cellKey = cellEl ? `${cellEl.dataset.row},${cellEl.dataset.col}` : null;
    const isStaged = cellKey !== null && placedRef.current.has(cellKey);

    if (view.scale > ZOOMED_EPSILON && !isStaged) {
      panGestureRef.current = {
        pointerId: event.pointerId,
        pointerType: event.pointerType || 'mouse',
        startX: event.clientX,
        startY: event.clientY,
        startPan: view.pan,
        active: false,
        lastX: event.clientX,
        lastY: event.clientY,
        lastTime: performance.now(),
        vx: 0,
        vy: 0,
      };
    } else {
      panGestureRef.current = null;
    }

    const tapEligible = !!cellEl && !isStaged && !selectedTileId;
    tapCandidateRef.current = tapEligible && cellEl
      ? {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        time: performance.now(),
        cell: { row: Number(cellEl.dataset.row), col: Number(cellEl.dataset.col) },
      }
      : null;
    if (!tapEligible) lastTapRef.current = null;
  }, [zoomable, selectedTileId, cancelTileDrag, getViewportMetrics, stopCameraMotion]);

  useEffect(() => {
    if (!zoomable) return;

    const startInertia = (vx: number, vy: number) => {
      // vx/vy are pixels per millisecond; convert to pixels per 60fps frame.
      let velocity = { x: vx * 16, y: vy * 16 };
      if (Math.hypot(velocity.x, velocity.y) < 0.8) return;
      const tick = () => {
        const metrics = getViewportMetrics();
        if (!metrics) {
          inertiaRafRef.current = null;
          return;
        }
        const current = cameraRef.current;
        const rawX = current.pan.x + velocity.x;
        const rawY = current.pan.y + velocity.y;
        const nextPan = clampPan({ x: rawX, y: rawY }, current.scale, metrics.size);
        setCamera({ scale: current.scale, pan: nextPan });
        velocity = {
          x: nextPan.x === rawX ? velocity.x * 0.92 : 0,
          y: nextPan.y === rawY ? velocity.y * 0.92 : 0,
        };
        if (Math.hypot(velocity.x, velocity.y) < 0.35) {
          inertiaRafRef.current = null;
          return;
        }
        inertiaRafRef.current = requestAnimationFrame(tick);
      };
      inertiaRafRef.current = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      const pointers = pointersRef.current;
      const tracked = pointers.get(event.pointerId);
      if (!tracked) return;
      tracked.x = event.clientX;
      tracked.y = event.clientY;

      const metrics = getViewportMetrics();
      if (!metrics) return;

      // Continuous pinch: scale and pan follow the fingers every frame, with
      // the content under the midpoint staying anchored.
      const pinch = pinchRef.current;
      if (pinch && pointers.size >= 2) {
        const pts = Array.from(pointers.values());
        const distance = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const midX = (pts[0].x + pts[1].x) / 2 - metrics.left;
        const midY = (pts[0].y + pts[1].y) / 2 - metrics.top;
        const scale = clampNumber(pinch.startScale * (distance / pinch.startDistance), MIN_ZOOM, MAX_ZOOM);
        const pan = clampPan({
          x: midX - pinch.anchor.x * scale,
          y: midY - pinch.anchor.y * scale,
        }, scale, metrics.size);
        setCamera({ scale, pan });
        return;
      }

      const panGesture = panGestureRef.current;
      if (panGesture && panGesture.pointerId === event.pointerId && cameraRef.current.scale > ZOOMED_EPSILON) {
        const dx = event.clientX - panGesture.startX;
        const dy = event.clientY - panGesture.startY;
        if (!panGesture.active) {
          const threshold = panGesture.pointerType === 'touch' ? PAN_THRESHOLD_TOUCH : PAN_THRESHOLD_MOUSE;
          if (Math.hypot(dx, dy) < threshold) return;
          panGesture.active = true;
          stopCameraMotion();
          setPanningViewport(true);
          tapCandidateRef.current = null;
        }
        const now = performance.now();
        const dt = Math.max(1, now - panGesture.lastTime);
        panGesture.vx = (event.clientX - panGesture.lastX) / dt;
        panGesture.vy = (event.clientY - panGesture.lastY) / dt;
        panGesture.lastX = event.clientX;
        panGesture.lastY = event.clientY;
        panGesture.lastTime = now;
        const scale = cameraRef.current.scale;
        const pan = clampPan({
          x: panGesture.startPan.x + dx,
          y: panGesture.startPan.y + dy,
        }, scale, metrics.size);
        setCamera({ scale, pan });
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

      if (wasPinch && pointers.size < 2) {
        pinchRef.current = null;
        setPanningViewport(false);
        settlePinch();
        // If one finger remains, it can keep panning from where it is.
        const remaining = Array.from(pointers.entries())[0];
        if (remaining && cameraRef.current.scale > ZOOMED_EPSILON) {
          const current = cameraRef.current;
          panGestureRef.current = {
            pointerId: remaining[0],
            pointerType: event.pointerType || 'touch',
            startX: remaining[1].x,
            startY: remaining[1].y,
            startPan: current.pan,
            active: false,
            lastX: remaining[1].x,
            lastY: remaining[1].y,
            lastTime: performance.now(),
            vx: 0,
            vy: 0,
          };
        } else {
          panGestureRef.current = null;
        }
        return;
      }

      if (panGesture) {
        if (panGesture.active) {
          suppressNextClick(null);
          setPanningViewport(false);
          if (!cancelled && !prefersReducedMotion()) {
            startInertia(panGesture.vx, panGesture.vy);
          }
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
      stopCameraMotion();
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
  }, [zoomable, getViewportMetrics, setCamera, settlePinch, suppressNextClick, stopCameraMotion]);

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
  const previewWordsKey = preview?.words?.map(w => `${w.word}:${w.score}`).join('|') ?? '';
  useEffect(() => {
    onPreviewChange?.(preview);
    // The preview object is recreated every render; these primitive fields
    // capture every meaningful change for the shared action bar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.valid, preview?.error, preview?.score, preview?.isBingo, previewWordsKey, onPreviewChange]);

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

  // Latest-play highlight/animation sets.
  const lastMovePlacements = lastMove?.actionType === 'play' ? lastMove.placements : [];
  const lastMoveCellSet = new Set(lastMovePlacements.map(p => `${p.row},${p.col}`));
  const highlightActive = placedTiles.size === 0 && lastMoveCellSet.size > 0;
  const highlightColor = lastMove ? playerColor(lastMove.playerIndex) : undefined;
  const enteringDelays = enteringMove && enteringMove.key === lastMoveKey ? enteringMove.delays : null;
  const enteringDelayAt = (key: string): number | undefined => {
    if (!enteringDelays?.has(key)) return undefined;
    const delay = enteringDelays.get(key);
    return delay === undefined ? undefined : delay;
  };

  const showDragGhost = drag.active && drag.moved && drag.tile;
  const ghostSize = cellSize * Math.max(1, cameraRef.current.scale);
  const ghostLetterSize = Math.max(11, Math.round(ghostSize * 0.42));
  const ghostScoreSize = Math.max(7, Math.round(ghostSize * 0.2));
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
      <span className="tile-letter" style={{ fontSize: ghostUnassigned ? Math.round(ghostSize * 0.5) : ghostLetterSize }}>
        {ghostUnassigned ? '★' : ghostBlank ? drag.tile!.letter.toLowerCase() : drag.tile!.letter}
      </span>
      {!ghostBlank && <span className="tile-score" style={{ fontSize: ghostScoreSize }}>{drag.tile!.score}</span>}
    </div>
  ) : null;

  if (!board || board.length === 0) {
    return <div className="board-grid-wrapper" style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>Board unavailable</div>;
  }

  const camera = cameraRef.current;

  return (
    <div
      className={`board-grid-wrapper ${showBoardActions ? '' : 'external-actions'} ${readOnly ? 'is-readonly' : ''}`}
      data-input-mode={effectiveTouch ? 'touch' : 'drag'}
      data-dragging={drag.active && drag.moved ? 'true' : undefined}
      onContextMenu={e => e.preventDefault()}
      style={{ position: 'relative' }}
    >
      <div
        ref={viewportRef}
        className={`board-viewport ${zoomedUi ? 'is-zoomed' : ''} ${panningViewport ? 'is-panning' : ''}`}
        data-zoomable={zoomable ? 'true' : undefined}
        data-zoom={zoomable ? (zoomedUi ? 'in' : 'fit') : undefined}
        onPointerDown={handleViewportPointerDown}
        style={{ width: boardPx, height: boardPx }}
      >
        <div
          ref={layerRef}
          className={`board-zoom-layer ${cameraAnimating ? 'is-animating' : ''}`}
          style={{
            width: boardPx,
            height: boardPx,
            transform: `translate3d(${camera.pan.x}px, ${camera.pan.y}px, 0) scale(${camera.scale})`,
            transformOrigin: '0 0',
          }}
        >
          <div
            ref={boardRef}
            className="board-grid"
            onDragStart={e => e.preventDefault()}
            style={{
              width: boardPx,
              height: boardPx,
              display: 'grid',
              gridTemplateColumns: `repeat(${BOARD_SIZE}, ${cellSize}px)`,
              gridTemplateRows: `repeat(${BOARD_SIZE}, ${cellSize}px)`,
              gap: 0,
              position: 'relative',
            }}
          >
            {board.map((row, ri) =>
              row.map((square, ci) => {
                const key = `${ri},${ci}`;
                const placedKey = key;
                const placed = placedTiles.get(placedKey);
                const isJustPlaced = !!placed && justPlacedIds.has(placed.tile.id);
                const enterDelay = enteringDelayAt(key);
                const isEntering = enterDelay !== undefined;
                const showFlash: { row: number; col: number; success: boolean } | null = dropFlash !== null && dropFlash.row === ri && dropFlash.col === ci ? dropFlash : null;
                const isTapTarget = !readOnly && !!selectedTileId && !placed && square.tile === null;
                const lastMoveKind = highlightActive && lastMoveCellSet.has(key)
                  ? (lastMove?.isComputer ? 'computer' : 'human')
                  : null;

                return (
                  <BoardCell
                    key={square.id}
                    square={{
                      ...square,
                      tile: placed ? placed.tile : square.tile,
                    }}
                    cellSize={cellSize}
                    tileJustPlaced={isJustPlaced || isEntering}
                    tileStaggerDelay={isEntering ? enterDelay : undefined}
                    dropFlash={showFlash}
                    isDropTarget={drag.active && drag.moved && drag.currentRow === ri && drag.currentCol === ci}
                    dropValid={!isBoardSquareOccupied(ri, ci)}
                    isTapTarget={isTapTarget}
                    hintLetter={hintMap.get(key) ?? null}
                    isHookTarget={hookSet.has(key) && !placed && square.tile === null}
                    tileLastMove={lastMoveKind}
                    lastMoveColor={highlightColor}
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
            {zoomedUi && (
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
              className={`board-zoom-btn ${zoomedUi ? 'is-fit-label' : ''}`}
              onClick={toggleZoom}
              aria-label={zoomedUi ? 'Show whole board' : 'Zoom in on board'}
              aria-pressed={zoomedUi}
              title={zoomedUi ? 'Show whole board' : 'Zoom in on board'}
            >
              {zoomedUi ? '1×' : '🔍'}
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

      {!readOnly && showBoardActions && (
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
