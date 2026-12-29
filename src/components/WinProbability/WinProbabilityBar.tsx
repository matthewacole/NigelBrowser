import type { GameState } from '../../types/GameState';
import { computeWinShares } from '../../ai/winProbability';

interface WinProbabilityBarProps {
  game: GameState;
  compact?: boolean;
}

const PLAYER_COLORS = ['#875EF7', '#FF9500', '#34C759', '#FF2D55'];

export function WinProbabilityBar({ game, compact = false }: WinProbabilityBarProps) {
  const shares = computeWinShares(game);
  if (game.players.length === 0) return null;

  const humans = game.players
    .map((player, index) => ({ player, index }))
    .filter(entry => entry.player.type === 'human');
  const focusIndex = humans.length === 1 ? humans[0].index : 0;
  const focusShare = Math.round((shares[focusIndex] ?? 0) * 100);
  const aria = game.players
    .map((player, index) => `${player.name} ${Math.round((shares[index] ?? 0) * 100)}%`)
    .join(', ');

  return (
    <div
      className={`win-prob ${compact ? 'win-prob-compact' : ''}`}
      role="img"
      aria-label={`Estimated win probability: ${aria}`}
      title="Estimated win probability from the current score, tiles unseen and turn"
    >
      <div className="win-prob-header">
        <span className="win-prob-title">Win probability</span>
        <span className="win-prob-note">
          {humans.length === 1 ? `You ${focusShare}%` : 'estimate'}
        </span>
      </div>
      <div className="win-prob-track">
        {game.players.map((_player, index) => (
          <div
            key={index}
            className="win-prob-segment"
            style={{
              width: `${Math.max(0, (shares[index] ?? 0) * 100)}%`,
              background: PLAYER_COLORS[index % PLAYER_COLORS.length],
            }}
          />
        ))}
      </div>
      <div className="win-prob-legend">
        {game.players.map((player, index) => (
          <span key={player.id} className="win-prob-legend-item">
            <span
              className="win-prob-dot"
              style={{ background: PLAYER_COLORS[index % PLAYER_COLORS.length] }}
            />
            <span className="win-prob-name">{player.name}</span>
            <span className="win-prob-pct">{Math.round((shares[index] ?? 0) * 100)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}
