import { useState, useEffect } from 'react';
import { useGame } from '../../state/GameContext';
import { GameSetup } from './GameSetup';
import { wordValidator } from '../../engine/WordValidator';
import { lookupDefinition, normalizeDefinitionWord, type DefinitionResult } from '../../services/definitionService';
import { FallingTiles } from './FallingTiles';
import { Settings } from '../Settings/Settings';
import { NigelLogo } from '../NigelLogo/NigelLogo';
import type { Player } from '../../types/Player';

const TAGLINES = [
  "It's not about the words you know, it's about the ones you can fake",
  "Where Q is a queen and nobody talks about U",
  "Seven tiles, infinite possibilities",
  "Bingo! (That means 50 extra points, not a game of chance)",
  "Your rack is full of vowels again, isn't it",
  "Triple word score: where dreams go to die",
  "Building words, crushing dreams",
  "The dictionary is law. We wrote it down.",
  "Not all who wander are lost, but you might want to check your rack",
  "Blank tiles? We don't need no stinking blank tiles.",
];

interface MainMenuProps {
  onSimulatorLaunch?: () => void;
  onProgressLaunch?: () => void;
}

export function MainMenu({ onSimulatorLaunch, onProgressLaunch }: MainMenuProps) {
  const { startNewGame, getSavedGameExists, loadSavedGame } = useGame();
  const [showSetup, setShowSetup] = useState(false);
  const [showDict, setShowDict] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [tagline, setTagline] = useState('');
  const [hasSave, setHasSave] = useState(false);

  useEffect(() => {
    setTagline(TAGLINES[Math.floor(Math.random() * TAGLINES.length)]);
    setHasSave(getSavedGameExists());
  }, [getSavedGameExists]);

  const handleNewGame = (players: Player[], options?: { analysisEnabled?: boolean }) => {
    startNewGame(players, options);
    setShowSetup(false);
  };

  return (
    <div className="main-menu">
      <FallingTiles paused={showSetup || showDict || showTutorial || showSettings} />

      <button
        className="main-menu-settings"
        onClick={() => setShowSettings(true)}
        aria-label="Settings"
      >
        ⚙
      </button>

      <div className="menu-content">
        <div className="menu-logo">
          <NigelLogo size="xl" className="menu-nigel-logo" />
          <p className="tagline">{tagline}</p>
        </div>

        <div className="menu-cards">
          {hasSave && (
            <button className="menu-card" onClick={() => loadSavedGame()}>
              <span className="menu-icon">▶</span>
              <div>
                <span className="menu-card-title">Resume Game</span>
                <span className="menu-card-subtitle">Continue your last game</span>
              </div>
            </button>
          )}

          <button className="menu-card" onClick={() => setShowSetup(true)}>
            <span className="menu-icon">+</span>
            <div>
              <span className="menu-card-title">New Game</span>
              <span className="menu-card-subtitle">Start a fresh game</span>
            </div>
          </button>

          {onProgressLaunch && (
            <button className="menu-card" onClick={onProgressLaunch}>
              <span className="menu-icon">📈</span>
              <div>
                <span className="menu-card-title">Player Progress</span>
                <span className="menu-card-subtitle">Your growth, tips and history</span>
              </div>
            </button>
          )}

          <button className="menu-card" onClick={() => setShowDict(true)}>
            <span className="menu-icon">📖</span>
            <div>
              <span className="menu-card-title">Dictionary</span>
              <span className="menu-card-subtitle">Look up valid words</span>
            </div>
          </button>

          <button className="menu-card" onClick={() => setShowTutorial(true)}>
            <span className="menu-icon">💡</span>
            <div>
              <span className="menu-card-title">Tutorial</span>
              <span className="menu-card-subtitle">Learn how to play</span>
            </div>
          </button>
        </div>
      </div>

      {showSetup && (
        <GameSetup onStart={handleNewGame} onCancel={() => setShowSetup(false)} />
      )}

      {showDict && (
        <div className="modal-overlay" onClick={() => setShowDict(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>Dictionary</h2>
            <DictionaryContent onClose={() => setShowDict(false)} />
          </div>
        </div>
      )}

      {showTutorial && (
        <div className="modal-overlay" onClick={() => setShowTutorial(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <h2>How to Play</h2>
            <TutorialContent onClose={() => setShowTutorial(false)} />
          </div>
        </div>
      )}

      {showSettings && (
        <Settings
          onClose={() => setShowSettings(false)}
          onSimulatorClick={onSimulatorLaunch}
        />
      )}
    </div>
  );
}

function DictionaryContent({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [definition, setDefinition] = useState<DefinitionResult | null>(null);
  const [requestId, setRequestId] = useState(0);

  const checkWord = () => {
    const word = normalizeDefinitionWord(query);
    if (!word) return;
    const valid = wordValidator.isValidWord(word);
    setResult(valid ? `${word} is valid` : `${word} is not valid`);
    const current = requestId + 1;
    setRequestId(current);
    setDefinition({ word, status: 'loading' });
    lookupDefinition(word).then(next => {
      setDefinition(prev => (prev && prev.word === word ? next : prev));
    });
  };

  const renderDefinition = () => {
    if (!definition) return null;
    if (definition.status === 'loading') {
      return <div className="definition-status definition-loading">Looking up definition…</div>;
    }
    if (definition.status === 'found') {
      return (
        <div className="dictionary-definition">
          {definition.entries?.slice(0, 1).map((entry, entryIndex) => (
            <div key={entryIndex} className="definition-entries">
              {entry.meanings.slice(0, 2).map((meaning, meaningIndex) => (
                <div key={meaningIndex} className="definition-meaning">
                  {meaning.partOfSpeech && <span className="definition-pos">{meaning.partOfSpeech}</span>}
                  <ol className="definition-list">
                    {meaning.definitions.slice(0, 2).map((item, defIndex) => (
                      <li key={defIndex}>
                        <span>{item.definition}</span>
                        {item.example && <span className="definition-example">“{item.example}”</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          ))}
        </div>
      );
    }
    if (definition.status === 'not-found') {
      return <div className="definition-status">No definition found in the online dictionary.</div>;
    }
    return (
      <div className={`definition-status ${definition.status === 'offline' ? 'definition-offline' : 'definition-error'}`}>
        {definition.message ?? 'Definition unavailable.'}
      </div>
    );
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && checkWord()}
          placeholder="Enter a word..."
          className="input"
          autoFocus
        />
        <button className="btn btn-primary" onClick={checkWord}>Look Up</button>
      </div>
      {result && <p style={{ fontWeight: 600 }}>{result}</p>}
      {renderDefinition()}
      <button className="btn btn-secondary" onClick={onClose} style={{ marginTop: 12 }}>Close</button>
    </div>
  );
}

function TutorialContent({ onClose }: { onClose: () => void }) {
  return (
    <div className="tutorial-content">
      <h3>Objective</h3>
      <p>Score the most points by forming words on the 15×15 board.</p>
      <h3>How to Play</h3>
      <ul>
        <li>On a computer, drag tiles from your rack onto the board</li>
        <li>On a phone or tablet, tap a rack tile to select it, then tap an empty square to place it</li>
        <li>Tap or drag a placed tile to take it back; use <strong>Recall</strong> to return all staged tiles</li>
        <li>Words must read left-to-right or top-to-bottom</li>
        <li>Each new word must connect to existing tiles</li>
        <li>Press <strong>Play</strong> to submit your move</li>
        <li>Hover, focus, or tap a played word in the Move Log to see its definition</li>
      </ul>
      <h3>Scoring</h3>
      <ul>
        <li>Each tile has a point value (A=1, Q=10, etc.)</li>
        <li>Double/Triple Letter squares multiply that tile's value</li>
        <li>Double/Triple Word squares multiply the whole word</li>
        <li>Using all 7 tiles = Bingo! +50 bonus points</li>
      </ul>
      <h3>AI Opponents</h3>
      <ul>
        <li><strong>Novice Nina</strong> — Mostly short, weak plays with the occasional lucky find</li>
        <li><strong>Casual Carl</strong> — Familiar words and solid scores, with frequent slips</li>
        <li><strong>Intermediate Ivy</strong> — Consistent club-level play and sensible leaves</li>
        <li><strong>Advanced Arthur</strong> — Strong static play with the occasional ambitious slip</li>
        <li><strong>Expert Evelyn</strong> — Always plays the best score-plus-leave move, no simulation</li>
        <li><strong>Nigel</strong> — Best static move refined by a 2-player Wolges simulation</li>
      </ul>
      <p>Bot names are locked. Choose the same bot more than once and it automatically takes an alternate name.</p>
      <button className="btn btn-secondary" onClick={onClose}>Close</button>
    </div>
  );
}
