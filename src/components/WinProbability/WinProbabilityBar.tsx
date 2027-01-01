import { useState } from 'react';
import type { GameState } from '../../types/GameState';
import { computeWinShares } from '../../ai/winProbability';
import { PLAYER_COLORS } from '../../utils/playerColors';

interface WinProbabilityBarProps {
  game: GameState;
  compact?: boolean;
}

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

/**
 * Mobile win probability: a single slim segmented strip that expands on tap to
 * reveal each player's percentage and the estimate caveat.
 */
export function MobileWinProbability({ game }: { game: GameState }) {
  const [expanded, setExpanded] = useState(false);
  const shares = computeWinShares(game);
  if (game.players.length === 0) return null;

  const humans = game.players
    .map((player, index) => ({ player, index }))
    .filter(entry => entry.player.type === 'human');
  const focusIndex = humans.length === 1 ? humans[0].index : 0;
  const focusShare = Math.round((shares[focusIndex] ?? 0) * 100);
  const leaderIndex = shares.reduce((best, value, index) => (value > (shares[best] ?? 0) ? index : best), 0);
  const leaderName = game.players[leaderIndex]?.name ?? '';
  const aria = game.players
    .map((player, index) => `${player.name} ${Math.round((shares[index] ?? 0) * 100)}%`)
    .join(', ');

  return (
    <div className={`mobile-win-prob ${expanded ? 'is-expanded' : ''}`}>
      <button
        type="button"
        className="mobile-win-prob-summary"
        onClick={() => setExpanded(value => !value)}
        aria-expanded={expanded}
        aria-label={`Win probability estimate: ${aria}. ${expanded ? 'Hide details' : 'Show details'}`}
      >
        <span className="mwp-label">Win chance</span>
        <span className="mwp-track" aria-hidden="true">
          {game.players.map((_player, index) => (
            <span
              key={index}
              className="mwp-segment"
              style={{
                width: `${Math.max(0, (shares[index] ?? 0) * 100)}%`,
                background: PLAYER_COLORS[index % PLAYER_COLORS.length],
              }}
            />
          ))}
        </span>
        <span className="mwp-focus">
          {humans.length === 1 ? `You ${focusShare}%` : `${leaderName} ${Math.round((shares[leaderIndex] ?? 0) * 100)}%`}
        </span>
        <span className="mwp-chevron" aria-hidden="true">{expanded ? '▴' : '▾'}</span>
      </button>

      {expanded && (
        <div className="mobile-win-prob-details">
          <div className="mwp-legend">
            {game.players.map((player, index) => (
              <span key={player.id} className="mwp-legend-item">
                <span
                  className="mwp-dot"
                  style={{ background: PLAYER_COLORS[index % PLAYER_COLORS.length] }}
                />
                <span className="mwp-legend-name">{player.name}</span>
                <span className="mwp-legend-pct">{Math.round((shares[index] ?? 0) * 100)}%</span>
              </span>
            ))}
          </div>
          <p className="mwp-note">
            Estimate from the score, tiles unseen and turn. It does not account for information you cannot see.
          </p>
        </div>
      )}
    </div>
  );
}
