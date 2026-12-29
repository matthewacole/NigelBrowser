import type { RecordedMove, GameState } from '../../types/GameState';
import { WordDefinition } from '../Definitions/WordDefinition';

type MoveLogVariant = 'desktop' | 'mobile';

interface MoveLogEntriesProps {
  moveHistory: RecordedMove[];
  players: GameState['players'];
  variant?: MoveLogVariant;
}

const CLASS_MAP: Record<MoveLogVariant, Record<string, string>> = {
  desktop: {
    row: 'move-row',
    player: 'move-player',
    badge: 'move-badge',
    text: 'move-text',
  },
  mobile: {
    row: 'score-bar-move-row',
    player: 'score-bar-move-player',
    badge: 'score-bar-move-badge',
    text: 'score-bar-move-text',
  },
};

export function splitPlayedWords(actionWord: string): string[] {
  return actionWord
    .split(',')
    .map(word => word.trim())
    .filter(word => word.length > 0);
}

export function MoveLogEntries({ moveHistory, players, variant = 'desktop' }: MoveLogEntriesProps) {
  const classes = CLASS_MAP[variant];

  return (
    <>
      {[...moveHistory].reverse().map((record, idx) => {
        const moveIndex = moveHistory.length - 1 - idx;
        const player = players[record.playerIndex];
        const pName = player?.name ?? '?';
        let actionLabel = '';
        let actionClass = '';

        if (record.action.type === 'play') {
          actionLabel = 'PLAY';
          actionClass = 'play';
        } else if (record.action.type === 'exchange') {
          actionLabel = 'EXCH';
          actionClass = 'exchange';
        } else {
          actionLabel = 'PASS';
          actionClass = 'pass';
        }

        const isNewest = idx === 0;
        const rowClass = [
          classes.row,
          actionClass,
          variant === 'desktop' && isNewest ? 'new-entry' : '',
        ].filter(Boolean).join(' ');

        return (
          <div key={moveIndex} className={rowClass} data-move-index={moveIndex}>
            <span className={classes.player}>{pName}</span>
            <span className={`${classes.badge} ${actionClass}`}>{actionLabel}</span>
            {record.action.type === 'play' && (
              <span className={`${classes.text} move-played-words`}>
                {splitPlayedWords(record.action.word).map((word, wordIndex) => (
                  <span key={`${word}-${wordIndex}`} className="move-word-item">
                    {wordIndex > 0 && <span className="move-word-sep">, </span>}
                    <WordDefinition word={word} />
                  </span>
                ))}
                <span className="move-score">+{record.scoreGained}</span>
              </span>
            )}
            {record.action.type === 'exchange' && (
              <span className={classes.text}>{record.action.tileCount} tiles</span>
            )}
          </div>
        );
      })}
    </>
  );
}
