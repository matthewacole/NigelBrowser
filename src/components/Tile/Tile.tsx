import type { Tile as TileType } from '../../types/Tile';
import { isUnassignedBlank } from '../../types/Tile';

interface TileProps {
  tile: TileType;
  isSelected?: boolean;
  isDragging?: boolean;
  justPlaced?: boolean;
  onClick?: () => void;
  onPointerDown?: (e: React.PointerEvent) => void;
  size?: number;
  style?: React.CSSProperties;
}

export function Tile({
  tile,
  isSelected,
  isDragging,
  justPlaced,
  onClick,
  onPointerDown,
  size = 44,
  style,
}: TileProps) {
  const letterSize = Math.max(11, Math.round(size * 0.42));
  const scoreSize = Math.max(7, Math.round(size * 0.2));
  const blank = !!tile.isBlank;
  const unassigned = isUnassignedBlank(tile);
  const face = unassigned ? '★' : blank ? tile.letter.toLowerCase() : tile.letter;
  const label = unassigned ? 'Blank tile' : blank ? `Blank ${tile.letter}` : `${tile.letter} ${tile.score}`;

  return (
    <div
      className={`tile ${blank ? 'tile-blank' : ''} ${unassigned ? 'tile-blank-unassigned' : ''} ${isSelected ? 'selected' : ''} ${isDragging ? 'dragging' : ''} ${justPlaced ? 'just-placed' : ''}`}
      style={{
        width: size,
        height: size,
        touchAction: 'none',
        cursor: isDragging ? 'grabbing' : 'grab',
        ...style,
      }}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onContextMenu={e => e.preventDefault()}
      role={onClick ? 'button' : undefined}
      aria-label={`${label}${isSelected ? ' selected' : ''}`}
      aria-pressed={onClick ? !!isSelected : undefined}
    >
      <span
        className="tile-letter"
        style={{ fontSize: unassigned ? Math.round(size * 0.5) : letterSize }}
      >
        {face}
      </span>
      {!blank && <span className="tile-score" style={{ fontSize: scoreSize }}>{tile.score}</span>}
    </div>
  );
}
