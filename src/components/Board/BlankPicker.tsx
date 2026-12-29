import { useEffect } from 'react';

interface BlankPickerProps {
  onPick: (letter: string) => void;
  onCancel: () => void;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Modal letter chooser shown when a blank tile is placed on the board. */
export function BlankPicker({ onPick, onCancel }: BlankPickerProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Capture phase so game shortcuts (Enter/E/R/P/Esc) don't fire behind the picker.
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key.length === 1 && /^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        onPick(event.key.toUpperCase());
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onPick, onCancel]);

  return (
    <div className="blank-picker-overlay" role="presentation" onClick={onCancel}>
      <div
        className="blank-picker-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Choose a letter for the blank"
        onClick={event => event.stopPropagation()}
      >
        <h3>Choose a letter for the blank</h3>
        <p>The blank tile scores 0 points.</p>
        <div className="blank-picker-grid">
          {LETTERS.map(letter => (
            <button
              key={letter}
              type="button"
              className="blank-letter-btn"
              autoFocus={letter === 'A'}
              onClick={() => onPick(letter)}
            >
              {letter}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-secondary blank-picker-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
