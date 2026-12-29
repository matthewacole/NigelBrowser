import type { PlayerCharacter } from '../../types/Player';
import { playerEmoji, playerTileLetter } from '../../types/Player';

interface CharacterTileProps {
  player: PlayerCharacter;
  /** Compact variant used in scoreboards, lists and headings. */
  mini?: boolean;
  className?: string;
  title?: string;
}

/**
 * The single character placeholder used throughout the game: a Scrabble-style
 * tile with the character's emoji sitting directly on it.
 */
export function CharacterTile({ player, mini = false, className = '', title }: CharacterTileProps) {
  const emoji = playerEmoji(player);
  const letter = playerTileLetter(player);
  return (
    <span
      className={`character-tile ${mini ? 'mini' : ''} ${className}`.trim()}
      aria-hidden="true"
      title={title}
    >
      <span className="tile-letter-mark">{letter}</span>
      {!mini && <span className="tile-star-mark">★</span>}
      <span className="tile-emoji">{emoji}</span>
    </span>
  );
}
