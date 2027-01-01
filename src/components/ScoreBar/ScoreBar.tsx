import { useState, useRef, useEffect } from 'react';
import type { Player } from '../../types/Player';
import { playerSkillLabel } from '../../types/Player';
import type { RecordedMove, GameState } from '../../types/GameState';
import type { LastMoveInfo } from '../../utils/lastMove';
import { PLAYER_COLORS, playerColor } from '../../utils/playerColors';
import { CharacterTile } from '../CharacterTile/CharacterTile';
import { MoveLogEntries, splitPlayedWords } from '../MoveLog/MoveLogEntries';
import { WordDefinition } from '../Definitions/WordDefinition';
import { MobileWinProbability } from '../WinProbability/WinProbabilityBar';

interface ScoreBarProps {
  players: Player[];
  currentPlayerIndex: number;
  moveHistory: RecordedMove[];
  bagCount: number;
  game: GameState;
  lastMove: LastMoveInfo | null;
  analysisEnabled: boolean;
  shakeToShuffle?: boolean;
  onSettingsClick: () => void;
  onOpenBag: () => void;
  onOpenAnalyzer: () => void;
  onShuffle: () => void;
  onForfeit: () => void;
}

function WaveLoader() {
  return (
    <div className="wave-loader">
      <span /><span /><span /><span /><span />
    </div>
  );
}

function AnimatedScore({ score }: { score: number }) {
  const [display, setDisplay] = useState(score);
  const prevRef = useRef(score);
  const frameRef = useRef<number>(0);

  useEffect(() => {
    const start = prevRef.current;
    const diff = score - start;
    if (diff === 0) { setDisplay(score); return; }
    const duration = score >= 15 ? 1200 : 650;
    const startTime = performance.now();
    function animate(now: number) {
      const elapsed = now - startTime;
      const p = Math.min(elapsed / duration, 1);
      setDisplay(Math.round(start + diff * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frameRef.current = requestAnimationFrame(animate);
      else { setDisplay(score); prevRef.current = score; }
    }
    frameRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameRef.current);
  }, [score]);

  return <>{display}</>;
}

function ComputerScore({ isThinking, score }: { isThinking: boolean; score: number }) {
  const [phase, setPhase] = useState<'score' | 'entering' | 'overlay' | 'exiting'>('score');

  useEffect(() => {
    if (isThinking && (phase === 'score' || phase === 'exiting')) {
      requestAnimationFrame(() => requestAnimationFrame(() => setPhase('entering')));
    } else if (!isThinking && (phase === 'overlay' || phase === 'entering')) {
      setPhase('exiting');
      const timer = setTimeout(() => setPhase('score'), 360);
      return () => clearTimeout(timer);
    }
  }, [isThinking]);

  useEffect(() => {
    if (phase === 'entering') {
      const timer = setTimeout(() => setPhase('overlay'), 360);
      return () => clearTimeout(timer);
    }
  }, [phase]);

  return (
    <div className="computer-score" data-phase={phase}>
      <div className="cs-content"><AnimatedScore score={score} /></div>
      <div className="cs-overlay"><WaveLoader /></div>
    </div>
  );
}

function BagIcon() {
  return (
    <svg className="bag-chip-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 8.5h13l1.2 11H4.3l1.2-11Z" />
      <path d="M9 8.5V6.8a3 3 0 0 1 6 0v1.7" />
    </svg>
  );
}

function LastMoveTicker({ lastMove }: { lastMove: LastMoveInfo }) {
  const accent = playerColor(lastMove.playerIndex);
  const words = lastMove.actionType === 'play' ? splitPlayedWords(lastMove.word) : [];
  return (
    <div
      className={`last-move-ticker ${lastMove.isComputer ? 'is-computer' : 'is-human'}`}
      style={{ ['--last-move-accent' as string]: accent }}
    >
      {/* Screen-reader announcement kept separate from the interactive word buttons. */}
      <span className="sr-only" role="status" aria-live="polite">{lastMove.summary}</span>
      <span className="last-move-dot" aria-hidden="true" />
      <span className="last-move-text">
        <strong className="last-move-player">{lastMove.playerName}</strong>{' '}
        {lastMove.actionType === 'play' ? (
          <>
            played{' '}
            {words.map((word, index) => (
              <span key={`${word}-${index}`} className="last-move-word-item">
                {index > 0 && <span aria-hidden="true">, </span>}
                <WordDefinition word={word} className="last-move-word" />
              </span>
            ))}{' '}
            <span className="last-move-score">+{lastMove.score}</span>
          </>
        ) : lastMove.actionType === 'exchange' ? (
          <>exchanged tiles</>
        ) : (
          <>passed</>
        )}
      </span>
    </div>
  );
}

export function ScoreBar({
  players,
  currentPlayerIndex,
  moveHistory,
  bagCount,
  game,
  lastMove,
  analysisEnabled,
  shakeToShuffle,
  onSettingsClick,
  onOpenBag,
  onOpenAnalyzer,
  onShuffle,
  onForfeit,
}: ScoreBarProps) {
  const [showMoveLog, setShowMoveLog] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const currentPlayer = players[currentPlayerIndex];
  const isAIThinking = currentPlayer?.type === 'computer';
  const bagClass = bagCount <= 7 ? 'critical' : bagCount <= 14 ? 'low' : '';

  // Close open panels when tapping anywhere outside them (popovers rendered in
  // a portal are ignored so word definitions stay usable inside the move log).
  useEffect(() => {
    if (!showMoveLog && !showMenu) return;
    const handleOutside = (e: Event) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-definition-popover]')) return;
      if (dropdownRef.current?.contains(target as Node)) return;
      if (menuRef.current?.contains(target as Node)) return;
      if (target?.closest?.('.score-pane')) return;
      setShowMoveLog(false);
      setShowMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [showMoveLog, showMenu]);

  const closePanels = () => {
    setShowMoveLog(false);
    setShowMenu(false);
  };

  const toggleMoveLog = () => {
    setShowMenu(false);
    setShowMoveLog(value => !value);
  };

  const toggleMenu = () => {
    setShowMoveLog(false);
    setShowMenu(value => !value);
  };

  return (
    <div className="score-bar">
      <div className="score-bar-top">
        <div
          className="score-pane"
          role="button"
          tabIndex={0}
          aria-expanded={showMoveLog}
          aria-label="Scores and move log"
          title="Tap for the move log"
          onClick={toggleMoveLog}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleMoveLog();
            }
          }}
        >
          <div className={`score-pane-players count-${Math.min(Math.max(players.length, 1), 4)}`}>
            {players.map((player, idx) => {
              const fullName = `${player.name}${player.type === 'computer' ? ` (${playerSkillLabel(player)})` : ''}`;
              const isThinking = idx === currentPlayerIndex && player.type === 'computer';
              return (
                <div
                  key={player.id}
                  className={`score-pane-player ${idx === currentPlayerIndex ? 'active' : ''} ${isThinking ? 'is-thinking' : ''}`}
                  style={{ ['--seat-color' as string]: PLAYER_COLORS[idx % PLAYER_COLORS.length] }}
                >
                  <CharacterTile player={player} mini />
                  <span className="score-pane-name" title={fullName}>{player.name}</span>
                  <span className="score-pane-score">
                    {player.type === 'computer' ? (
                      <ComputerScore isThinking={isThinking} score={player.score} />
                    ) : (
                      <AnimatedScore score={player.score} />
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="score-pane-meta">
          {analysisEnabled && (
            <button
              type="button"
              className="score-pane-icon score-pane-analyzer"
              disabled={isAIThinking}
              onClick={() => { closePanels(); onOpenAnalyzer(); }}
              aria-label="Open Analyzer"
              title="Analyzer"
            >
              💡
            </button>
          )}
          <button
            type="button"
            className={`bag-chip ${bagClass}`}
            onClick={() => { closePanels(); onOpenBag(); }}
            aria-label={`Tile bag: ${bagCount} tiles remaining. Open tile bag`}
            title={`${bagCount} tiles left in the bag`}
          >
            <BagIcon />
            <span className="bag-chip-label">Bag</span>
            <span className="bag-chip-count">{bagCount}</span>
          </button>
          <button
            type="button"
            className="score-pane-icon score-bar-settings"
            onClick={() => { closePanels(); onSettingsClick(); }}
            aria-label="Settings"
            title="Settings"
          >
            ⚙
          </button>
          <button
            type="button"
            className="score-pane-icon score-pane-more"
            onClick={toggleMenu}
            aria-label="More game actions"
            aria-haspopup="menu"
            aria-expanded={showMenu}
            title="More actions"
          >
            ⋯
          </button>
        </div>
      </div>

      <MobileWinProbability game={game} />

      {lastMove && <LastMoveTicker lastMove={lastMove} />}

      {showMoveLog && (
        <div
          className="score-bar-dropdown"
          ref={dropdownRef}
          onClick={e => e.stopPropagation()}
        >
          <div className="score-bar-dropdown-header">Move Log</div>
          <div className="score-bar-dropdown-body">
            {moveHistory.length === 0 ? (
              <div className="score-bar-dropdown-empty">No moves yet</div>
            ) : (
              <div className="score-bar-dropdown-list">
                <MoveLogEntries moveHistory={moveHistory} players={players} variant="mobile" />
              </div>
            )}
          </div>
          <div className="score-bar-dropdown-tilebag">
            {bagCount} tile{bagCount === 1 ? '' : 's'} left in the bag
          </div>
        </div>
      )}

      {showMenu && (
        <div className="score-bar-menu" ref={menuRef} role="menu" aria-label="More game actions">
          {analysisEnabled && (
            <button
              type="button"
              role="menuitem"
              className="score-bar-menu-item"
              disabled={isAIThinking}
              onClick={() => { closePanels(); onOpenAnalyzer(); }}
            >
              <span aria-hidden="true">💡</span> Analyzer
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="score-bar-menu-item"
            disabled={isAIThinking}
            onClick={() => { closePanels(); onShuffle(); }}
          >
            <span aria-hidden="true">🔀</span> Shuffle rack
          </button>
          {shakeToShuffle && (
            <div className="score-bar-menu-hint">Tip: shake your phone to shuffle the rack.</div>
          )}
          <button
            type="button"
            role="menuitem"
            className="score-bar-menu-item is-danger"
            disabled={isAIThinking}
            onClick={() => { closePanels(); onForfeit(); }}
          >
            <span aria-hidden="true">🏳️</span> Forfeit game
          </button>
        </div>
      )}
    </div>
  );
}
