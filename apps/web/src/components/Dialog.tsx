import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { focusAgain } from '../lib/focus';

/** What Tab stops at. */
const STOPS = ['a[href]', 'button', 'input', 'select', 'textarea', '[tabindex="0"]'].map((what) => `${what}:not(:disabled)`).join();

/** `wide`: 680 px, so many pixels, or as wide as the window ("xl"). `stays`: a click beside the window does not close it, because what is in it would be lost. */
export function Dialog({ title, onClose, children, wide, stays }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean | 'xl' | number; stays?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useId();
  const [before] = useState(() => document.activeElement);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Another window can lie over this one: the question before leaving. It is gone by the time this one hears of the same key.
      // While a word is being composed, Esc is about that word.
      if (e.key !== 'Escape' || e.isComposing || [...document.querySelectorAll('.dialog')].at(-1) !== box.current) return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // The keyboard goes into the window, and back to where it was afterwards.
  useEffect(() => {
    // A window that this one takes over from, such as the one that says "Loading", has just put it back.
    const back = document.activeElement;
    if (!box.current?.contains(back)) box.current?.focus();
    return () => focusAgain(before, back);
  }, [before]);

  /** In front of the window and behind it. Whoever gets there with Tab goes round to its other end, and not to the page that it covers. */
  const edge = (other: 0 | -1) => <span className="sr-only" tabIndex={0} onFocus={() => [...box.current!.querySelectorAll<HTMLElement>(STOPS)].at(other)?.focus()} />;

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        // The browser would take the keyboard away from where it goes back to.
        e.preventDefault();
        if (!stays) onClose();
      }}
    >
      {edge(-1)}
      <div
        className={`card dialog${wide === 'xl' ? ' dialog-xl' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        ref={box}
        tabIndex={-1}
        style={wide && wide !== 'xl' ? { maxWidth: wide === true ? 680 : wide } : undefined}
      >
        <div className="dialog-head">
          <h2 id={heading}>{title}</h2>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
      {edge(0)}
    </div>
  );
}
