import type { Tile as TileType } from '../../types/Tile';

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

  return (
    <div
      className={`tile ${isSelected ? 'selected' : ''} ${isDragging ? 'dragging' : ''} ${justPlaced ? 'just-placed' : ''}`}
      style={{
        width: size,
        height: size,
        touchAction: 'manipulation',
        cursor: isDragging ? 'grabbing' : 'grab',
        ...style,
      }}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onContextMenu={e => e.preventDefault()}
      role={onClick ? 'button' : undefined}
      aria-label={`${tile.letter} ${tile.score}${isSelected ? ' selected' : ''}`}
      aria-pressed={onClick ? !!isSelected : undefined}
    >
      <span className="tile-letter" style={{ fontSize: letterSize }}>{tile.letter}</span>
      <span className="tile-score" style={{ fontSize: scoreSize }}>{tile.score}</span>
    </div>
  );
}
