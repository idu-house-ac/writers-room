import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

/** Asks in place before something is done that others notice, or that cannot be taken back by whoever does it. */
export function Question(props: {
  text: string;
  /** What is done, in words that also make sense alone. */
  yes: string;
  danger?: boolean;
  busy?: boolean;
  error?: string | null;
  /** Leave the keyboard where it is, for example in a list that is still being looked through. */
  keepFocus?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const { keepFocus = false } = props;
  const [before] = useState(() => document.activeElement);
  useEffect(() => {
    // On the harmless button: whoever holds down Enter must not say yes by accident.
    if (!keepFocus) no.current?.focus();
    box.current?.scrollIntoView({ block: 'nearest' });
    return () => {
      if (before instanceof HTMLElement && before.isConnected && (document.activeElement ?? document.body) === document.body) before.focus();
    };
  }, [keepFocus, before]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Only the question goes away, not the window that it is in.
    e.stopPropagation();
    props.onNo();
  };
  return (
    <div className="question" role="group" aria-label="Question" ref={box} onKeyDown={onKeyDown}>
      <p role="alert">{props.text}</p>
      {props.error && (
        <p className="error" role="alert">
          {props.error}
        </p>
      )}
      <div className="row wrap">
        <button type="button" className={`btn btn-sm ${props.danger ? 'btn-danger' : 'btn-primary'}`} disabled={props.busy} onClick={props.onYes}>
          {props.yes}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" ref={no} onClick={props.onNo}>
          Cancel
        </button>
      </div>
    </div>
  );
}
