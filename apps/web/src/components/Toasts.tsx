import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { errorMessage } from '../api';
import { focusAgain } from '../lib/focus';

/** Something to be told in passing, at the bottom of the window. */
export interface Toast {
  id: number;
  text: string;
  /** More for those who hear it. */
  aside?: string;
  /** What can be done about it. */
  button?: ToastButton;
  /** So long it can be seen, and longer while the mouse or the keyboard is on it. */
  seconds: number;
}
export interface ToastButton {
  label: string;
  run: () => Promise<unknown>;
}

const PASSING = 8;
let count = 0;

/** One message in passing and one that stays longer can be seen at the same time. Each takes the place of the one of its kind. */
export function useToasts() {
  const [staying, setStaying] = useState<Toast | null>(null);
  const [passing, setPassing] = useState<Toast | null>(null);
  const say = useCallback((text: string) => setPassing({ id: ++count, text, seconds: PASSING }), []);
  const stay = useCallback((text: string, seconds: number, button?: ToastButton, aside?: string): number => {
    const id = ++count;
    setStaying({ id, text, seconds, button, aside });
    return id;
  }, []);
  /** What the button of this one would do is not right any more. The words stay. */
  const withoutButton = useCallback((id: number) => setStaying((toast) => (toast?.id === id ? { ...toast, button: undefined, aside: undefined } : toast)), []);
  const close = useCallback((id: number) => {
    const without = (toast: Toast | null) => (toast?.id === id ? null : toast);
    setStaying(without);
    setPassing(without);
  }, []);
  return { toasts: [staying, passing].filter((toast) => toast !== null), say, stay, withoutButton, close };
}

/** `onLeft`: whoever has closed one with the keyboard or the mouse on it goes on somewhere else. */
export function Toasts({ toasts, onClose, onLeft }: { toasts: readonly Toast[]; onClose: (id: number) => void; onLeft: () => void }) {
  return (
    // It is always there, because a screen reader only reads out what changes in something that it knows.
    <div className="toasts" role="status" aria-atomic="false">
      {toasts.map((toast) => (
        <Card key={toast.id} toast={toast} onClose={() => onClose(toast.id)} onLeft={onLeft} />
      ))}
    </div>
  );
}

function Card({ toast: { text, aside, button, seconds }, onClose, onLeft }: { toast: Toast; onClose: () => void; onLeft: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState({ mouse: false, keyboard: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const stays = held.mouse || held.keyboard || busy;
  useEffect(() => {
    if (stays) return;
    const timer = setTimeout(() => close.current(), seconds * 1000);
    return () => clearTimeout(timer);
  }, [stays, seconds]);
  // What was pressed to get here can be gone. Then the next press of Tab comes to the button. That can go while the keyboard is on it.
  const hasButton = Boolean(button);
  useEffect(() => {
    if (hasButton || held.keyboard) focusAgain(card.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasButton]);

  const leave = () => {
    const { activeElement } = document;
    // The next message can be there already, and have the keyboard.
    if (!activeElement || activeElement === document.body || card.current?.contains(activeElement)) onLeft();
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    leave();
  };
  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await button!.run();
      leave();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div
      className="toast"
      ref={card}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // Whoever uses the mouse here goes on writing where they were.
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => setHeld((now) => ({ ...now, mouse: true }))}
      onMouseLeave={() => setHeld((now) => ({ ...now, mouse: false }))}
      onFocus={() => setHeld((now) => ({ ...now, keyboard: true }))}
      onBlur={() => setHeld((now) => ({ ...now, keyboard: false }))}
    >
      <div className="grow">
        <p>{text}</p>
        {aside && <p className="sr-only">{aside}</p>}
        {error && <p className="error">{error}</p>}
      </div>
      {button && (
        // The second click of a double click can come to the next message, which would take back what the first one did.
        <button type="button" className="btn btn-sm" aria-disabled={busy} onClick={(e) => e.detail < 2 && void run()}>
          {button.label}
        </button>
      )}
      {seconds > PASSING && (
        <button type="button" className="btn btn-ghost btn-icon" onClick={leave} aria-label="Close this message">
          ✕
        </button>
      )}
    </div>
  );
}
