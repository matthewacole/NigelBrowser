import type { Tile as TileType } from '../../types/Tile';
import { RACK_SIZE } from '../../types/Constants';
import { Tile } from '../Tile/Tile';

interface RackProps {
  tiles: TileType[];
  selectedTileId: string | null;
  onTileClick: (tile: TileType) => void;
  onTilePointerDown: (tile: TileType, e: React.PointerEvent) => void;
  /** When true (touch devices), tapping selects a tile instead of starting a drag. */
  tapToPlace?: boolean;
}

export function Rack({ tiles, selectedTileId, onTileClick, onTilePointerDown, tapToPlace }: RackProps) {
  // Keep the rack in game order — shuffling reorders the underlying tiles array.
  const displayTiles = tiles.slice(0, RACK_SIZE);
  const emptySlots = RACK_SIZE - displayTiles.length;

  return (
    <div className={`rack ${tapToPlace ? 'rack-tap-mode' : ''}`}>
      <div className="rack-tiles">
        {displayTiles.map(tile => (
          <Tile
            key={tile.id}
            tile={tile}
            isSelected={tile.id === selectedTileId}
            onClick={tapToPlace ? () => onTileClick(tile) : undefined}
            onPointerDown={tapToPlace ? undefined : (e) => onTilePointerDown(tile, e)}
          />
        ))}
        {Array.from({ length: emptySlots }).map((_, i) => (
          <div key={`empty-${i}`} className="tile empty" style={{ width: 44, height: 44 }} />
        ))}
      </div>
    </div>
  );
}
