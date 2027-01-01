import { useState } from 'react';
import { useSettings } from '../../state/SettingsContext';
import { requestMotionPermission } from '../../hooks/useShakeToShuffle';
import { DebugPanel } from '../DebugPanel';
import { NigelLogo } from '../NigelLogo/NigelLogo';

const APP_VERSION = 'Nigel Browser v0.9.0-beta';

interface SettingsProps {
  onClose: () => void;
  onSimulatorClick?: () => void;
}

interface Credit {
  name: string;
  detail: string;
  license?: string;
  href?: string;
}

const CREDITS: Credit[] = [
  {
    name: 'Wolges',
    detail: 'Move generation, static analysis, Monte Carlo simulation and endgame solving, compiled to WebAssembly. By Andy Kurnia.',
    license: 'MIT License',
    href: 'https://github.com/andy-k/wolges',
  },
  {
    name: 'TWL06 word list',
    detail: 'Tournament Word List used for move validation, solving and game analysis.',
  },
  {
    name: 'Free Dictionary API',
    detail: 'Word definitions and examples from dictionaryapi.dev.',
    href: 'https://dictionaryapi.dev/',
  },
  {
    name: 'React & Vite',
    detail: 'User interface and build tooling.',
    license: 'MIT License',
    href: 'https://react.dev/',
  },
  {
    name: '@scrabble-solver packages & @kamilmielnik/trie',
    detail: 'Fallback solver engine and trie data structure.',
    license: 'MIT License',
    href: 'https://github.com/kamilmielnik/scrabble-solver',
  },
  {
    name: 'Woogles.io & Tilefish',
    detail: 'Inspiration for the bot skill ladder and the post-game review style. Nigel Browser is an independent project and is not affiliated with either.',
    href: 'https://woogles.io/',
  },
  {
    name: 'Character emoji',
    detail: 'System emoji rendered by your device, placed directly on Scrabble-style tiles. No third-party avatar images are bundled.',
  },
];

export function Settings({ onClose, onSimulatorClick }: SettingsProps) {
  const { settings, updateSettings } = useSettings();
  const [showDebug, setShowDebug] = useState(false);
  const [showThanks, setShowThanks] = useState(false);
  const [motionDenied, setMotionDenied] = useState(false);

  const handleShakeToggle = async (checked: boolean) => {
    if (!checked) {
      setMotionDenied(false);
      updateSettings({ shakeToShuffle: false });
      return;
    }
    const granted = await requestMotionPermission();
    if (!granted) {
      setMotionDenied(true);
      updateSettings({ shakeToShuffle: false });
      return;
    }
    setMotionDenied(false);
    updateSettings({ shakeToShuffle: true });
  };

  if (showDebug) {
    return <DebugPanel onClose={() => setShowDebug(false)} />;
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal settings-modal" onClick={e => e.stopPropagation()}>
        {showThanks ? (
          <div className="thanks-page">
            <div className="settings-title-row">
              <NigelLogo size="sm" />
              <h2>Thanks &amp; Credits</h2>
            </div>
            <p className="thanks-intro">
              Nigel Browser is built on the work of these projects and people.
            </p>
            <ul className="thanks-list">
              {CREDITS.map(credit => (
                <li key={credit.name} className="thanks-item">
                  <div className="thanks-item-head">
                    <strong>{credit.name}</strong>
                    {credit.license && <span className="thanks-license">{credit.license}</span>}
                  </div>
                  <p>{credit.detail}</p>
                  {credit.href && (
                    <a href={credit.href} target="_blank" rel="noopener noreferrer">
                      {credit.href}
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <div className="settings-version">{APP_VERSION}</div>
            <button className="btn btn-secondary" onClick={() => setShowThanks(false)}>
              Back to Settings
            </button>
          </div>
        ) : (
          <>
            <div className="settings-title-row">
              <NigelLogo size="sm" />
              <h2>Settings</h2>
            </div>

            <div className="settings-group">
              <label className="setting-row">
                <span>Dark Mode</span>
                <input
                  type="checkbox"
                  checked={settings.darkMode}
                  onChange={e => updateSettings({ darkMode: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Show Board Coordinates</span>
                <input
                  type="checkbox"
                  checked={settings.showBoardCoordinates}
                  onChange={e => updateSettings({ showBoardCoordinates: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Highlight Valid Words</span>
                <input
                  type="checkbox"
                  checked={settings.highlightValidWords}
                  onChange={e => updateSettings({ highlightValidWords: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Auto-Recall on Invalid</span>
                <input
                  type="checkbox"
                  checked={settings.autoRecallOnInvalid}
                  onChange={e => updateSettings({ autoRecallOnInvalid: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Sound Effects</span>
                <input
                  type="checkbox"
                  checked={settings.soundEnabled}
                  onChange={e => updateSettings({ soundEnabled: e.target.checked })}
                />
              </label>

              <label className="setting-row">
                <span>Move Feedback</span>
                <input
                  type="checkbox"
                  checked={settings.moveFeedbackEnabled}
                  onChange={e => updateSettings({ moveFeedbackEnabled: e.target.checked })}
                />
              </label>

              <label
                className="setting-row"
                title="On phones, slide and zoom the board contextually to the latest move (including the computer's moves). You can still pinch, drag or use the board zoom button."
              >
                <span>Contextual Camera Zoom on Mobile</span>
                <input
                  type="checkbox"
                  checked={settings.cameraZoom}
                  onChange={e => updateSettings({ cameraZoom: e.target.checked })}
                />
              </label>

              <label
                className="setting-row"
                title="On phones with motion sensors, shake the device to shuffle your rack. Shuffle also stays available from the board menu."
              >
                <span>Shake to Shuffle on Mobile</span>
                <input
                  type="checkbox"
                  checked={settings.shakeToShuffle}
                  onChange={e => { void handleShakeToggle(e.target.checked); }}
                />
              </label>
              {motionDenied && (
                <p className="setting-note setting-note-error">
                  Motion access was blocked. Allow motion sensors for this site in your browser settings, or use Shuffle rack from the board menu.
                </p>
              )}
            </div>

            <div className="settings-version">{APP_VERSION}</div>

            {onSimulatorClick && (
              <>
                <hr className="settings-divider" />
                <button
                  className="btn btn-primary settings-simulator-btn"
                  onClick={() => { onClose(); onSimulatorClick(); }}
                >
                  AI vs AI Simulator
                </button>
              </>
            )}

            <hr className="settings-divider" />
            <button
              className="btn btn-ghost settings-thanks-btn"
              onClick={() => setShowThanks(true)}
            >
              ♥ Thanks &amp; Credits
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => setShowDebug(true)}
              style={{ fontSize: 12, color: 'var(--text-muted)' }}
            >
              View Debug Logs
            </button>

            <button className="btn btn-secondary" onClick={onClose}>Close</button>
          </>
        )}
      </div>
    </div>
  );
}
