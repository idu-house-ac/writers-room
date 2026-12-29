import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import type { MyInvitation, MyInvitations } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { ConfirmEmailButton } from './ConfirmEmailNotice';
import { Question } from './Question';
import { aRole } from './sharing';

const NONE: MyInvitations = { invitations: [], hidden: 0 };
const EVERY_MS = 20_000;

/** The bell and the page show the same ones, so they are asked for once and an answer to one is seen by both. */
let known: { of: string; answer: MyInvitations } | null = null;
let turn = 0;
let asking: { of: string; done: Promise<void> } | null = null;
const readers = new Set<() => void>();

function learn(of: string, answer: MyInvitations): void {
  turn++;
  known = { of, answer };
  for (const reader of readers) reader();
}

function look(of: string): Promise<void> {
  if (asking?.of === of) return asking.done;
  const now = ++turn;
  const done = api<MyInvitations>('/invitations')
    .then(
      // An older answer does not bring back what was accepted or declined in the meantime.
      (answer) => now === turn && learn(of, answer),
      () => undefined,
    )
    .then(() => {
      if (asking?.done === done) asking = null;
    });
  asking = { of, done };
  return done;
}

const subscribe = (reader: () => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};

/** The invitations that are open for whoever is signed in. */
export function useInvitations(): MyInvitations {
  const { user } = useAuth();
  const id = user?.id;
  const now = useSyncExternalStore(subscribe, () => known);
  useEffect(() => {
    if (!id) return;
    void look(id);
    const timer = setInterval(() => void look(id), EVERY_MS);
    return () => clearInterval(timer);
  }, [id]);
  return now && now.of === id ? now.answer : NONE;
}

/** Each with "Join" and "No thanks". Nothing at all when there is none. */
export function Invitations({ onJoined }: { onJoined?: (projectId: string) => void }) {
  const { user } = useAuth();
  const { invitations, hidden } = useInvitations();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [refusing, setRefusing] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const id = user?.id ?? '';

  const answer = useCallback(
    async (invitation: MyInvitation, yes: boolean) => {
      setBusy(true);
      setError(null);
      setSaid(null);
      const without = () => learn(id, { hidden: known?.answer.hidden ?? 0, invitations: (known?.answer.invitations ?? []).filter((other) => other.id !== invitation.id) });
      try {
        if (yes) {
          const { projectId } = await api<{ projectId: string }>(`/invitations/${invitation.id}/accept`, { method: 'POST' });
          without();
          onJoined?.(projectId);
          navigate(`/projects/${projectId}`);
        } else {
          await api(`/invitations/${invitation.id}/decline`, { method: 'POST' });
          without();
          setSaid(`You said no to ${invitation.project.title}. ${invitation.invitedBy.name} is told.`);
        }
      } catch (err) {
        setError({ id: invitation.id, text: errorMessage(err) });
        void look(id);
      } finally {
        setBusy(false);
        setRefusing(null);
      }
    },
    [id, navigate, onJoined],
  );

  if (!invitations.length && !hidden && !said && !error) return null;
  const gone = error && !invitations.some((invitation) => invitation.id === error.id);
  return (
    <section className="invitations" aria-label="Invitations">
      {invitations.map((invitation) => (
        <div className="invitation" key={invitation.id}>
          <p>
            <b>{invitation.invitedBy.name}</b> invited you to <b>{invitation.project.title}</b> as {aRole(invitation.role)}.
          </p>
          {error?.id === invitation.id && (
            <p className="error" role="alert">
              {error.text}
            </p>
          )}
          {refusing === invitation.id ? (
            <Question text={`${invitation.invitedBy.name} is told that you said no.`} yes="Say no" busy={busy} onYes={() => void answer(invitation, false)} onNo={() => setRefusing(null)} />
          ) : (
            <div className="row">
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void answer(invitation, true)}>
                Join
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRefusing(invitation.id)}>
                No thanks
              </button>
            </div>
          )}
        </div>
      ))}
      {hidden > 0 && (
        <div className="invitation">
          <p>
            {hidden === 1 ? 'There is an invitation for you.' : `There are ${hidden} invitations for you.`} Confirm your address to see {hidden === 1 ? 'it' : 'them'}.
          </p>
          <ConfirmEmailButton />
        </div>
      )}
      {gone && (
        <p className="error" role="alert">
          {error.text}
        </p>
      )}
      {said && (
        <p className="small muted" role="status">
          {said}
        </p>
      )}
    </section>
  );
}
