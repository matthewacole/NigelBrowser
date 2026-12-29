import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getCachedDefinition,
  lookupDefinition,
  normalizeDefinitionWord,
  type DefinitionResult,
} from '../../services/definitionService';

interface WordDefinitionProps {
  word: string;
  className?: string;
}

interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
}

const CLOSE_DELAY_MS = 160;

export function WordDefinition({ word, className }: WordDefinitionProps) {
  const displayWord = normalizeDefinitionWord(word);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [result, setResult] = useState<DefinitionResult | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, []);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (blurTimerRef.current) {
      clearTimeout(blurTimerRef.current);
      blurTimerRef.current = null;
    }
  }, []);

  const closeNow = useCallback(() => {
    cancelClose();
    setOpen(false);
    setPinned(false);
  }, [cancelClose]);

  const loadDefinition = useCallback((force = false) => {
    if (!force) {
      const cached = getCachedDefinition(displayWord);
      if (cached) {
        setResult(cached);
        return;
      }
    }
    const requestId = ++requestRef.current;
    setResult({ word: displayWord, status: 'loading' });
    lookupDefinition(displayWord).then(next => {
      if (!mountedRef.current || requestRef.current !== requestId) return;
      setResult(next);
    });
  }, [displayWord]);

  const openPopover = useCallback((pin: boolean) => {
    cancelClose();
    setOpen(true);
    if (pin) setPinned(true);
    setResult(prev => {
      if (prev && prev.word === displayWord) return prev;
      const cached = getCachedDefinition(displayWord);
      return cached ?? { word: displayWord, status: 'loading' };
    });
    // Only start a network request when the word is not cached yet.
    if (!getCachedDefinition(displayWord)) {
      const requestId = ++requestRef.current;
      lookupDefinition(displayWord).then(next => {
        if (!mountedRef.current || requestRef.current !== requestId) return;
        setResult(next);
      });
    }
  }, [cancelClose, displayWord]);

  const scheduleClose = useCallback(() => {
    if (pinned) return;
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (!mountedRef.current) return;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  }, [pinned]);

  // Reposition when opened and close on outside interaction / scroll / resize.
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    const place = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const width = Math.min(320, viewportWidth - 16);
      const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
      const spaceBelow = viewportHeight - rect.bottom - 10;
      const spaceAbove = rect.top - 10;
      if (spaceBelow >= 180 || spaceBelow >= spaceAbove) {
        setPosition({
          left,
          top: rect.bottom + 6,
          width,
          maxHeight: Math.max(120, Math.min(320, spaceBelow)),
        });
      } else {
        setPosition({
          left,
          bottom: viewportHeight - rect.top + 6,
          width,
          maxHeight: Math.max(120, Math.min(320, spaceAbove)),
        });
      }
    };

    place();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      closeNow();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNow();
    };
    const handleViewportChange = (event?: Event) => {
      if (event && event.target instanceof Node && popoverRef.current?.contains(event.target)) return;
      closeNow();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, closeNow]);

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (open && pinned) {
      closeNow();
      return;
    }
    cancelClose();
    setOpen(true);
    setPinned(true);
    if (!result || result.word !== displayWord) {
      const cached = getCachedDefinition(displayWord);
      if (cached) {
        setResult(cached);
      } else {
        loadDefinition();
      }
    }
  };

  const handleBlur = () => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    blurTimerRef.current = setTimeout(() => {
      blurTimerRef.current = null;
      if (!mountedRef.current) return;
      const active = document.activeElement;
      if (popoverRef.current && active && popoverRef.current.contains(active)) return;
      if (triggerRef.current && active === triggerRef.current) return;
      closeNow();
    }, 120);
  };

  const popoverContent = (() => {
    if (!result || result.status === 'loading') {
      return <div className="definition-status definition-loading">Looking up…</div>;
    }
    if (result.status === 'found' && result.entries && result.entries.length > 0) {
      const entries = result.entries.slice(0, 1);
      return (
        <>
          {entries.map((entry, entryIndex) => (
            <div key={entryIndex} className="definition-entries">
              {entry.meanings.slice(0, 3).map((meaning, meaningIndex) => (
                <div key={meaningIndex} className="definition-meaning">
                  {meaning.partOfSpeech && (
                    <span className="definition-pos">{meaning.partOfSpeech}</span>
                  )}
                  <ol className="definition-list">
                    {meaning.definitions.slice(0, 2).map((item, defIndex) => (
                      <li key={defIndex}>
                        <span>{item.definition}</span>
                        {item.example && (
                          <span className="definition-example">“{item.example}”</span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          ))}
        </>
      );
    }
    if (result.status === 'not-found') {
      return (
        <>
          <div className="definition-status">No definition found for “{displayWord}”.</div>
          <div className="definition-note">
            It is valid in this game's word list, but the online dictionary has no entry.
          </div>
        </>
      );
    }
    if (result.status === 'offline') {
      return (
        <>
          <div className="definition-status definition-offline">
            {result.message ?? 'Offline — definitions unavailable.'}
          </div>
          <button
            type="button"
            className="definition-retry"
            onClick={() => loadDefinition(true)}
          >
            Try again
          </button>
        </>
      );
    }
    return (
      <>
        <div className="definition-status definition-error">
          {result.message ?? 'Definition unavailable.'}
        </div>
        <button
          type="button"
          className="definition-retry"
          onClick={() => loadDefinition(true)}
        >
          Try again
        </button>
      </>
    );
  })();

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`word-definition-trigger ${className ?? ''}`}
        data-word={displayWord}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Definition of ${displayWord}`}
        onMouseEnter={() => openPopover(false)}
        onMouseLeave={scheduleClose}
        onFocus={() => openPopover(false)}
        onBlur={handleBlur}
        onClick={handleClick}
        onPointerDown={event => event.stopPropagation()}
      >
        {word}
      </button>
      {open && position && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          className="definition-popover"
          data-definition-popover
          role="dialog"
          aria-label={`Definition of ${displayWord}`}
          style={{
            position: 'fixed',
            left: position.left,
            top: position.top,
            bottom: position.bottom,
            width: position.width,
            maxHeight: position.maxHeight,
          }}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onClick={event => event.stopPropagation()}
          onPointerDown={event => event.stopPropagation()}
        >
          <div className="definition-header">
            <span className="definition-word">{displayWord}</span>
            {result?.status === 'found' && result.entries?.[0]?.phonetic && (
              <span className="definition-phonetic">{result.entries[0].phonetic}</span>
            )}
          </div>
          <div className="definition-body">{popoverContent}</div>
          <div className="definition-source">dictionaryapi.dev</div>
        </div>,
        document.body,
      )}
    </>
  );
}
