import { useState } from 'react';
import type { Player, PlayerType, BotId, BotPersona } from '../../types/Player';
import {
  BOT_PERSONAS,
  BOT_BY_ID,
  botNameForInstance,
  createBotPlayer,
  createPlayer,
} from '../../types/Player';
import { NigelLogo } from '../NigelLogo/NigelLogo';

interface GameSetupProps {
  onStart: (players: Player[], options?: { analysisEnabled?: boolean }) => void;
  onCancel: () => void;
}

interface SetupPlayer {
  type: PlayerType;
  name: string;
  botId: BotId | null;
  backstoryIndex: number;
}

const ACCENTS = ['#8b5cf6', '#f59e0b', '#3b82f6', '#22c55e'];
const DEFAULT_EXTRA_BOTS: BotId[] = ['hasty-hazel', 'beginner-bella'];

function randomBackstoryIndex(botId: BotId, avoid = -1): number {
  const total = BOT_BY_ID[botId]?.backstories.length ?? 1;
  if (total <= 1) return 0;
  let next = Math.floor(Math.random() * total);
  if (next === avoid) next = (next + 1) % total;
  return next;
}

function makeBotPlayer(botId: BotId): SetupPlayer {
  return {
    type: 'computer',
    name: '',
    botId,
    backstoryIndex: randomBackstoryIndex(botId),
  };
}

export function GameSetup({ onStart, onCancel }: GameSetupProps) {
  const [playerCount, setPlayerCount] = useState(2);
  const [analysisEnabled, setAnalysisEnabled] = useState(true);
  const [players, setPlayers] = useState<SetupPlayer[]>(() => [
    { type: 'human', name: 'You', botId: null, backstoryIndex: -1 },
    makeBotPlayer('nigel'),
  ]);

  const displayNames = (() => {
    const counts: Partial<Record<BotId, number>> = {};
    return players.map(player => {
      if (player.type !== 'computer' || !player.botId) return player.name;
      const index = counts[player.botId] ?? 0;
      counts[player.botId] = index + 1;
      return botNameForInstance(player.botId, index) ?? BOT_BY_ID[player.botId].name;
    });
  })();

  const setCount = (nextCount: number) => {
    setPlayerCount(nextCount);
    setPlayers(prev => {
      if (prev.length >= nextCount) return prev;
      const additions: SetupPlayer[] = [];
      for (let i = prev.length; i < nextCount; i++) {
        const botId = DEFAULT_EXTRA_BOTS[i - 2] ?? DEFAULT_EXTRA_BOTS[DEFAULT_EXTRA_BOTS.length - 1];
        additions.push(makeBotPlayer(botId));
      }
      return [...prev, ...additions];
    });
  };

  const updateType = (index: number, type: PlayerType) => {
    setPlayers(prev => prev.map((player, i) => {
      if (i !== index) return player;
      if (type === 'human') {
        return {
          ...player,
          type: 'human',
          name: player.type === 'human' ? player.name : 'You',
          botId: null,
          backstoryIndex: -1,
        };
      }
      const botId = player.botId ?? 'better-beatrice';
      return {
        ...player,
        type: 'computer',
        botId,
        backstoryIndex: randomBackstoryIndex(botId, player.backstoryIndex),
      };
    }));
  };

  const updateName = (index: number, name: string) => {
    setPlayers(prev => prev.map((player, i) => (i === index ? { ...player, name } : player)));
  };

  const updateBot = (index: number, botId: BotId) => {
    setPlayers(prev => prev.map((player, i) => {
      if (i !== index) return player;
      return {
        ...player,
        type: 'computer',
        botId,
        backstoryIndex: randomBackstoryIndex(botId, player.backstoryIndex),
      };
    }));
  };

  const handleStart = () => {
    const built: Player[] = [];
    for (let i = 0; i < playerCount; i++) {
      const config = players[i];
      if (!config) continue;
      if (config.type === 'computer' && config.botId) {
        built.push(createBotPlayer(config.botId, displayNames[i]));
      } else {
        built.push(createPlayer(config.name.trim() || `Player ${i + 1}`, 'human'));
      }
    }
    onStart(built, { analysisEnabled });
  };

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        className="modal game-setup game-setup-modal"
        role="dialog"
        aria-modal="true"
        aria-label="New Game"
        onClick={event => event.stopPropagation()}
      >
        <div className="modal-head">
          <NigelLogo size="md" className="setup-logo" />
          <h2>New Game</h2>
          <p className="modal-subtitle">Assemble your table, choose a rival, and let the tiles fall where they may.</p>
        </div>

        <div className="count-row">
          <label>Number of Players</label>
          <div className="player-count-selector" role="group" aria-label="Number of players">
            {[2, 3, 4].map(n => (
              <button
                key={n}
                type="button"
                className={`btn count-btn ${n === playerCount ? 'btn-primary' : 'btn-secondary'}`}
                aria-pressed={n === playerCount}
                onClick={() => setCount(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        {players.slice(0, playerCount).map((player, index) => {
          const isAI = player.type === 'computer' && !!player.botId;
          const bot: BotPersona | null = isAI && player.botId ? BOT_BY_ID[player.botId] : null;
          const emoji = bot ? bot.emoji : isAI ? '🤖' : '🧑';
          const tileLetter = bot
            ? bot.name[0]
            : isAI
              ? 'A'
              : (player.name.trim()[0] || 'Y').toUpperCase();
          const displayName = isAI ? displayNames[index] : player.name;
          const rating = bot?.rating ?? 1000;
          const meter = Math.max(8, Math.min(100, Math.round(((rating - 400) / 1800) * 100)));

          return (
            <div
              key={index}
              className="player-card"
              style={{ '--accent': ACCENTS[index % ACCENTS.length] } as React.CSSProperties}
            >
              <div className="player-card-head">
                <div className="character-tile mini" aria-hidden="true">
                  <span className="tile-letter-mark">{tileLetter}</span>
                  <span className="tile-emoji">{emoji}</span>
                </div>
                <div className="player-title">
                  <span className="player-label">Player {index + 1}</span>
                  <span className="player-role-pill">
                    {isAI ? 'Computer opponent' : 'Human player'}
                  </span>
                </div>
                <select
                  className="select type-select"
                  aria-label={`Player ${index + 1} type`}
                  value={player.type}
                  onChange={event => updateType(index, event.target.value as PlayerType)}
                >
                  <option value="human">Human</option>
                  <option value="computer">AI</option>
                </select>
              </div>

              <div className="player-row">
                {isAI ? (
                  <div className="input ai-name-display" aria-label="AI opponent name">
                    <span className="name-lock" aria-hidden="true">🔒</span>
                    <span>{displayName}</span>
                  </div>
                ) : (
                  <input
                    type="text"
                    className="input name-input"
                    value={player.name}
                    onChange={event => updateName(index, event.target.value)}
                    placeholder={`Player ${index + 1}`}
                    aria-label={`Player ${index + 1} name`}
                    maxLength={24}
                  />
                )}
              </div>

              {isAI && bot && (
                <>
                  <select
                    className="select bot-select"
                    aria-label={`Choose AI opponent for player ${index + 1}`}
                    value={player.botId ?? undefined}
                    onChange={event => updateBot(index, event.target.value as BotId)}
                  >
                    {BOT_PERSONAS.map(option => (
                      <option key={option.id} value={option.id}>
                        {option.emoji} {option.name} — {option.skill} · {option.rating}
                      </option>
                    ))}
                  </select>

                  <div className="bot-box">
                    <div className="bot-top">
                      <div className="character-tile" aria-hidden="true">
                        <span className="tile-letter-mark">{bot.name[0]}</span>
                        <span className="tile-star-mark">★</span>
                        <span className="tile-emoji">{bot.emoji}</span>
                      </div>
                      <div className="bot-meta-wrap">
                        <div className="bot-meta">
                          <strong>{bot.skill} · {bot.rating}</strong>
                          <span>Inspired by {bot.source}</span>
                        </div>
                        <div className="rating-meter">
                          <span className="rating-fill" style={{ width: `${meter}%` }} />
                        </div>
                      </div>
                    </div>
                    <div className="bot-text">
                      {bot.backstories[player.backstoryIndex] ?? bot.backstories[0]}
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })}

        <label className="setup-analysis-toggle">
          <input
            type="checkbox"
            checked={analysisEnabled}
            onChange={event => setAnalysisEnabled(event.target.checked)}
          />
          <span className="setup-analysis-text">
            <strong>Analysis &amp; hints</strong>
            <small>
              {analysisEnabled
                ? 'Show best moves, hints and move feedback during play. Post-game review is always available.'
                : 'Off — no best moves, hints or move feedback during play. Post-game review is still available.'}
            </small>
          </span>
        </label>

        <div className="setup-actions">
          <button type="button" className="btn btn-primary start-btn" onClick={handleStart}>
            ✦ Start Game
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
