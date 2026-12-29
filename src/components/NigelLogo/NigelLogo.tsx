interface NigelLogoProps {
  /** Tile size preset. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  /** Accessible name for standalone usage. */
  label?: string;
}

const LETTERS: [string, number][] = [
  ['N', 1],
  ['I', 1],
  ['G', 2],
  ['E', 1],
  ['L', 1],
];

/**
 * The NIGEL tile wordmark used on the New Game screen, shared across the
 * main menu and other key screens.
 */
export function NigelLogo({ size = 'md', className = '', label = 'Nigel' }: NigelLogoProps) {
  return (
    <span
      className={`nigel-logo nigel-logo-${size} ${className}`.trim()}
      role="img"
      aria-label={label}
    >
      {LETTERS.map(([letter, value]) => (
        <span key={letter} className="nigel-logo-tile" aria-hidden="true">
          {letter}
          <small>{value}</small>
        </span>
      ))}
    </span>
  );
}
