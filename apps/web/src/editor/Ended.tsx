import { useEffect, useRef, type ReactNode } from 'react';
import type { LiveRefusal } from '@writers-room/shared';
import { useAuth } from '../auth';
import { SignInForm } from '../components/SignInForm';
import type { OpenScript } from './collab';
import { Words } from './Notices';

/** Over the script when this page is not connected any more: why, and how to go on. */
export function Ended({ script, refusal }: { script: OpenScript; refusal: Exclude<LiveRefusal, 'not-converted'> }) {
  const { user } = useAuth();
  const { unsaved } = script;
  const { kept } = script.getState();
  // Somebody who is typing when this appears must not type into one of its fields.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), [refusal]);
  const reload = (
    <button className="btn btn-primary" onClick={() => location.reload()}>
      Reload the page
    </button>
  );
  const card = (title: string, text: string, more: ReactNode, words: boolean) => (
    <div className="ended" role="alertdialog" aria-labelledby="ended-title" aria-describedby="ended-text" ref={box} tabIndex={-1}>
      <div className="card ended-card stack" style={{ gap: 14 }}>
        <h2 id="ended-title">{title}</h2>
        <p id="ended-text">{text}</p>
        {more}
        {words && <Words text={script.unsent()} />}
      </div>
    </div>
  );
  if (refusal === 'signed-out') {
    return card(
      'You are signed out',
      unsaved ? 'Sign in again to go on. Your last words are still here, and are sent when you have signed in.' : 'Sign in again to go on.',
      // Somebody else who signs in here starts with a fresh page.
      <SignInForm key={user?.id} email={user?.email} focus={false} onDone={({ id }) => id === user?.id && script.reconnect()} />,
      unsaved,
    );
  }
  if (refusal === 'update-required') {
    return card(
      'Writers Room was updated',
      !unsaved ? 'Reload the page to go on.' : kept ? 'Reload the page to go on. Your last words are kept in this browser and go into the script after that.' : 'Copy your last words first, they are not saved. Then reload the page to go on.',
      reload,
      unsaved && !kept,
    );
  }
  return card('This script was put back from a backup', unsaved && !kept ? 'Your last words could not be saved. Copy them, then reload the page.' : 'One moment, it is being opened again.', unsaved && !kept ? reload : null, unsaved && !kept);
}
