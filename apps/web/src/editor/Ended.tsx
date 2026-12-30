import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import type { LiveRefusal } from '@writers-room/shared';
import { SIGNED_OUT } from '../api';
import { OTHER_PERSON, STILL_HERE, useAuth } from '../auth';
import { SignInForm } from '../components/SignInForm';
import type { OpenScript } from './collab';
import { COMMENT_LEFT, Words } from './Notices';

/** Over the script when this page is not connected any more: why, and how to go on. `comment`: what is half-written in the comments. */
export function Ended({ script, refusal, comment }: { script: OpenScript; refusal: Exclude<LiveRefusal, 'not-converted'>; comment: string }) {
  const { user } = useAuth();
  const { unsaved } = script;
  const { kept } = script.getState();
  // Somebody who is typing when this appears must not type into one of its fields.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), [refusal]);
  // The live connection hears of it first, and sometimes alone.
  useEffect(() => void (refusal === 'signed-out' && window.dispatchEvent(new Event(SIGNED_OUT))), [refusal]);

  const id = user?.id;
  /** Nobody else may take this page then. */
  const onlyHere = useCallback(() => script.unsaved && !script.getState().kept, [script]);
  useEffect(() => {
    if (refusal !== 'signed-out' && refusal !== 'other-person') return;
    // They have signed in again in another tab.
    const goOn = (e: Event) => void ((e as CustomEvent<string>).detail === id && script.reconnect());
    // The page goes to whoever signs in, but not with words that are only in it.
    const hold = (e: Event) => onlyHere() && e.preventDefault();
    window.addEventListener(STILL_HERE, goOn);
    window.addEventListener(OTHER_PERSON, hold);
    return () => {
      window.removeEventListener(STILL_HERE, goOn);
      window.removeEventListener(OTHER_PERSON, hold);
    };
  }, [script, refusal, id, onlyHere]);

  const reload = (
    <button className="btn btn-primary" onClick={() => location.reload()}>
      Reload the page
    </button>
  );
  /** Nothing else has the comment. It is not shown to somebody else who has signed in here. */
  const copyAndReload = (
    <>
      {comment && (
        <div>
          <p>{COMMENT_LEFT}</p>
          <Words text={comment} />
        </div>
      )}
      {reload}
    </>
  );
  /** `covered`: whoever looks at this screen now is perhaps not the one who had the script open. */
  const card = (title: string, text: string, more: ReactNode, words: boolean, covered = false) => (
    <div className={`ended${covered ? ' ended-covered' : ''}`} role="alertdialog" aria-modal="true" aria-labelledby="ended-title" aria-describedby="ended-text" ref={box} tabIndex={-1}>
      <div className="card ended-card stack" style={{ gap: 14 }}>
        <h2 id="ended-title">{title}</h2>
        <p id="ended-text">{text}</p>
        {more}
        {words && <Words text={script.unsent()} />}
      </div>
    </div>
  );
  switch (refusal) {
    case 'signed-out':
      return card(
        'You are signed out',
        !unsaved
          ? 'Sign in again to go on.'
          : kept
            ? 'Sign in again to go on. Your last words are kept in this browser, and are sent when you have signed in.'
            : 'Sign in again to go on. Your last words are still here, and are sent when you have signed in.',
        // Somebody else who signs in here starts with a fresh page. When that is held up by words that are only in this one, they read why.
        <SignInForm key={user?.id} email={user?.email} focus={false} onDone={(now) => (now.id === id ? script.reconnect() : onlyHere() && script.end('other-person'))} />,
        unsaved && !kept,
        true,
      );
    case 'other-person':
      return card(
        'Somebody else is signed in in this browser now',
        !unsaved
          ? 'This page belongs to the person before. Reload it to go on.'
          : kept
            ? 'This page belongs to the person before. Their last words are kept in this browser, and are sent when they sign in here again. Reload the page to go on.'
            : 'This page belongs to the person before. Copy their last words first, they are not saved. Then reload the page to go on.',
        reload,
        unsaved && !kept,
        true,
      );
    case 'update-required':
      return card(
        'Writers Room was updated',
        !unsaved ? 'Reload the page to go on.' : kept ? 'Reload the page to go on. Your last words are kept in this browser and go into the script after that.' : 'Copy your last words first, they are not saved. Then reload the page to go on.',
        copyAndReload,
        unsaved && !kept,
      );
    case 'other-edition':
      return card('This script was put back from a backup', unsaved && !kept ? 'Your last words could not be saved. Copy them, then reload the page.' : 'One moment, it is being opened again.', unsaved && !kept ? copyAndReload : null, unsaved && !kept);
    // The page around the script says these in place of it.
    case 'no-access':
    case 'account-closed':
    case 'not-in-backup':
      return null;
  }
}
