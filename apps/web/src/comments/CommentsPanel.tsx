import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { can, getProfile, type CommentThread, type MemberSummary, type ProjectDetail } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Avatar } from '../components/Avatar';
import { Words } from '../editor/Notices';
import type { ScriptBinding } from '../editor/sync/binding';
import { focusAgain } from '../lib/focus';
import { timeAgo } from '../lib/time';
import { anchorsOf, type Anchors } from './anchors';
import { commentMarksKey } from './commentMarks';
import { MentionInput } from './MentionInput';
import { isNew, isUnsent, NOTHING, orphans, type Field, type Unsent } from './useUnsent';

/** An Enter that comes so soon after another one is still meant for the same button. */
const TWICE_MS = 500;

type Filter = 'open' | 'resolved' | 'mine';

const MOVED = 'What you have written is now about these words';

const anchorsIn = ({ anchorStart, anchorEnd, quotedText }: Anchors): Anchors => ({ anchorStart, anchorEnd, quotedText });

/** Render "@Name" for mentioned members in the comment's own colour. */
function Body({ text, members }: { text: string; members: MemberSummary[] }) {
  const names = members.map((m) => m.name).sort((a, b) => b.length - a.length);
  if (!names.length) return <>{text}</>;
  const re = new RegExp(`@(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  const parts: (string | { name: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    parts.push(text.slice(last, m.index), { name: m[1]! });
    last = m.index! + m[0].length;
  }
  parts.push(text.slice(last));
  return (
    <>
      {parts.map((p, i) => (typeof p === 'string' ? <span key={i}>{p}</span> : <span key={i} className="mention">@{p.name}</span>))}
    </>
  );
}

export function CommentsPanel(props: {
  project: ProjectDetail;
  editor: Editor | null;
  binding: ScriptBinding;
  /** The script is there, so it can be told whether the words of a comment are in it. */
  loaded: boolean;
  threads: CommentThread[];
  /** They could not be loaded just now. */
  failed: boolean;
  activeId: string | null;
  /** The thread that somebody has just asked for, for example with a click in the bell. */
  wanted: string | null;
  onSeen: () => void;
  onActive: (id: string | null) => void;
  /** Takes the window to the words of a thread. */
  onShowWords: (id: string) => void;
  onApply: (thread: CommentThread | null, removedId?: string) => void;
  /** What is half-written here. It stays when this panel is closed. */
  unsent: Unsent;
  /** Says something in passing to somebody who has closed this panel. */
  say: (text: string) => void;
  onClose: () => void;
}) {
  const { project, editor, threads, activeId, unsent } = props;
  const { fields, closed } = unsent;
  const { user } = useAuth();
  const canComment = can(project.myRole, 'comment');
  const [filter, setFilter] = useState<Filter>('open');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => closed, [closed]);

  const ranges = editor && props.loaded ? commentMarksKey.getState(editor.state)?.ranges : undefined;

  const visible = useMemo(() => {
    const withPlace = threads.map((t) => {
      const range = ranges?.get(t.id);
      return { t, from: range?.from ?? 0, loose: range === null };
    });
    const filtered = withPlace.filter(({ t }) => {
      // Somebody can resolve it while this person is still answering.
      if (fields.has(`reply:${t.id}`) || t.comments.some((c) => fields.has(`edit:${c.id}`))) return true;
      if (filter === 'mine') return t.comments.some((c) => c.author.id === user?.id) || t.comments.some((c) => c.mentions.includes(user?.id ?? ''));
      return t.status === filter;
    });
    // In the order of the script. Comments whose words are gone are not hidden, they come last.
    return filtered.sort((a, b) => Number(a.loose) - Number(b.loose) || a.from - b.from || a.t.createdAt.localeCompare(b.t.createdAt));
  }, [threads, ranges, filter, user?.id, fields]);

  useEffect(() => {
    // One that was sent before can arrive while the next one is being written. That stays in view.
    if (activeId && !document.activeElement?.matches('.comments-panel textarea')) document.getElementById(`thread-${activeId}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, filter]);
  const { wanted, onSeen } = props;
  useEffect(() => {
    const thread = threads.find((t) => t.id === wanted);
    if (!thread) return;
    const inList = document.getElementById(`thread-${thread.id}`);
    // It can be resolved, or not be among one's own.
    if (inList) inList.scrollIntoView({ block: 'nearest' });
    else setFilter(thread.status);
    onSeen();
  }, [wanted, threads, onSeen]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  /** Whether the keyboard was in the script when the mouse was pressed here. */
  const wasWriting = useRef(false);
  const goTo = (t: CommentThread, { detail }: MouseEvent) => {
    props.onActive(t.id);
    props.onShowWords(t.id);
    // A click that comes from a key has no number. Whoever marks some words of a comment wants to copy them.
    if (detail && wasWriting.current && getSelection()?.isCollapsed) editor?.view.focus();
  };
  const onThread = (t: CommentThread, e: MouseEvent) => {
    if (e.target instanceof Element && !e.target.closest('button, a, input, textarea')) goTo(t, e);
  };

  // Whoever used the keyboard in a field that is gone now goes on in the thread that it was in, or in the script.
  const before = useRef(fields);
  useEffect(() => {
    const gone = [...before.current.keys()].find((field) => !fields.has(field));
    before.current = fields;
    if (!gone) return;
    const thread = isNew(gone) ? activeId : threads.find((t) => gone === `reply:${t.id}` || t.comments.some((c) => gone === `edit:${c.id}`))?.id;
    const places = [document.querySelector(`#thread-${thread} button`), editor?.isEditable ? editor.view.dom : null];
    focusAgain(...(isNew(gone) ? places.reverse() : places), document.querySelector('.comments-panel button'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields]);

  /** Holding down Enter on a button, or pressing it twice, does not mean the script, where the keyboard is by then. */
  const hold = (twiceMs: number) => {
    const until = Date.now() + twiceMs;
    const onKey = (e: KeyboardEvent) => {
      if (!e.repeat && !(e.key === 'Enter' && Date.now() < until && editor?.view.hasFocus())) return window.removeEventListener('keydown', onKey, true);
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
  };

  /** Whoever has written a comment goes on in the script at once, and behind the words that are selected there: the next letters must not replace them. */
  const writeOn = () => {
    if (!editor?.isEditable) return;
    const { state, view } = editor;
    hold(document.activeElement instanceof HTMLButtonElement ? TWICE_MS : 0);
    view.dispatch(state.tr.setSelection(Selection.near(state.selection.$to, -1)));
    view.focus();
  };

  /** This panel can be closed, and opened again, before the answer comes. So everything about it is kept with the words. */
  const send = async (field: Field, path: string, method: 'POST' | 'PATCH') => {
    const written = fields.get(field);
    if (!written?.text.trim() || written.sending) return;
    // It reads as before. It can have been changed in another window since, and that is not put back.
    if (!isUnsent(written)) return unsent.drop(field);
    unsent.write(field, { sending: true, error: undefined });
    if (isNew(field)) writeOn();
    const { text, mentions, place } = written;
    try {
      const { thread } = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments${path}`, { method, body: { body: text, mentions, ...(place && anchorsIn(place)) } });
      props.onApply(thread);
      unsent.drop(field);
      if (!isNew(field)) return;
      setFilter((now) => (now === 'resolved' ? 'open' : now));
      props.onActive(thread.id);
    } catch (err) {
      unsent.write(field, { sending: false, error: errorMessage(err) });
      if (!document.querySelector('aside[aria-label=Comments]')) props.say(`Your comment has not been sent, it is still in Comments. ${errorMessage(err)}`);
      // The button that was pressed has been off in the meantime, and has lost the keyboard.
      else if ((document.activeElement ?? document.body) === document.body) unsent.open(field);
    }
  };

  const setStatus = (t: CommentThread, status: 'open' | 'resolved') =>
    run(async () => {
      const r = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments/${t.id}`, { method: 'PATCH', body: { status } });
      props.onApply(r.thread);
    });

  const attach = (t: CommentThread) =>
    run(async () => {
      const anchors = editor && anchorsOf(props.binding, editor.state, getProfile(project.formatProfile));
      if (!anchors) return;
      const r = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments/${t.id}`, { method: 'PATCH', body: anchors });
      props.onApply(r.thread);
    });

  const remove = (t: CommentThread, commentId: string) =>
    run(async () => {
      if (!confirm('Delete this comment?')) return;
      const r = await api<{ thread: CommentThread | null }>(`/projects/${project.id}/comments/${t.id}/replies/${commentId}`, { method: 'DELETE' });
      props.onApply(r.thread, t.id);
    });

  const lost = orphans(fields, threads).filter((field) => isUnsent(fields.get(field)!));
  /** The new comments. The last one is on top, so that it does not move when those before it have arrived. */
  const begun = canComment ? [...fields].reverse().flatMap(([field, { place }]) => (place ? [{ field, place }] : [])) : [];

  /** A field for writing with its two buttons. */
  const writing = (field: Field, onSend: () => void, button: string, texts: { label?: string; describedBy?: string; placeholder?: string }) => {
    const { text, mentions, sending, error: failed } = fields.get(field) ?? NOTHING;
    return (
      <div className="writing">
        <MentionInput
          {...texts}
          members={project.members}
          value={text}
          mentions={mentions}
          onChange={(text, mentions) => unsent.write(field, { text, mentions })}
          onSubmit={onSend}
          readOnly={sending}
          fresh={unsent.fresh === field}
          onTaken={unsent.taken}
        />
        {failed && (
          <p className="error" role="alert">
            {failed}
          </p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
          <button className="btn btn-ghost btn-sm" disabled={sending} onClick={(e) => (hold(e.detail ? 0 : TWICE_MS), unsent.drop(field))}>
            Cancel
          </button>
          <button className="btn btn-primary btn-sm" disabled={sending || !text.trim()} onClick={onSend}>
            {sending ? 'Sending…' : button}
          </button>
        </div>
      </div>
    );
  };

  const counts = { open: threads.filter((t) => t.status === 'open').length, resolved: threads.filter((t) => t.status === 'resolved').length };

  return (
    <aside className="comments-panel" aria-label="Comments">
      <div className="comments-head">
        <h3>Comments</h3>
        <div className="grow" />
        <button className="btn btn-ghost btn-icon" onClick={props.onClose} aria-label="Close comments">
          ✕
        </button>
      </div>
      <div className="chips" style={{ padding: '0 12px 10px' }} role="group" aria-label="Filter comments">
        <button className="chip" aria-pressed={filter === 'open'} onClick={() => setFilter('open')}>
          Open {counts.open ? `(${counts.open})` : ''}
        </button>
        <button className="chip" aria-pressed={filter === 'resolved'} onClick={() => setFilter('resolved')}>
          Resolved {counts.resolved ? `(${counts.resolved})` : ''}
        </button>
        <button className="chip" aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>
          Mine
        </button>
      </div>
      {error && <p className="error" style={{ padding: '0 12px 8px' }}>{error}</p>}
      {props.failed && <p className="small muted" style={{ padding: '0 12px 8px' }}>Comments could not be loaded just now. Trying again…</p>}

      <div className="comments-list" onMouseDown={() => void (wasWriting.current = Boolean(editor?.view.hasFocus()))}>
        {unsent.text && !canComment && (
          <div className="thread composing">
            <p className="small">You can no longer comment here. Copy this if you want to keep it.</p>
            <Words text={unsent.text} />
          </div>
        )}
        {canComment &&
          lost.map((field) => (
            <div className="thread composing" key={field}>
              <p className="small">Somebody has deleted the comment that you were writing this for. Copy it if you want to keep it.</p>
              <Words text={fields.get(field)!.text} />
              <button className="btn btn-ghost btn-sm" onClick={() => unsent.drop(field)}>
                Throw it away
              </button>
            </div>
          ))}
        {begun.map(({ field, place }) => (
          <div className="thread composing" key={field}>
            {place.moved && <p className="small muted">{MOVED}:</p>}
            <blockquote className="quote" id={`words-${field}`}>
              {place.quotedText || '(selection)'}
            </blockquote>
            {writing(field, () => send(field, '', 'POST'), 'Comment', {
              label: place.moved ? MOVED : undefined,
              describedBy: `words-${field}`,
              placeholder: 'Comment on this selection. Type @ to mention someone.',
            })}
          </div>
        ))}

        {visible.length === 0 && !begun.length && !props.failed && (
          <p className="hint">
            {filter === 'open' ? (canComment ? 'No open comments. Select some text and press Comment.' : 'No open comments.') : filter === 'resolved' ? 'Nothing resolved yet.' : 'No comments involve you yet.'}
          </p>
        )}

        {visible.map(({ t, loose }) => {
          return (
            <div key={t.id} id={`thread-${t.id}`} className={`thread${t.id === activeId ? ' active' : ''}${loose ? ' loose' : ''}`} onClick={(e) => onThread(t, e)}>
              {loose ? (
                <blockquote className="quote">{t.quotedText || '(selection)'}</blockquote>
              ) : (
                <button type="button" className="quote" onClick={(e) => goTo(t, e)} title="Show these words in the script">
                  {t.quotedText || '(selection)'}
                </button>
              )}
              {loose && (
                <div className="row wrap" style={{ margin: '0 0 6px' }}>
                  <span className="small faint grow">The words this comment was about are no longer in the script.</span>
                  {canComment && t.status === 'open' && (
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={busy || !editor || editor.state.selection.empty}
                      onClick={() => attach(t)}
                      title="Select the words in the script that this comment is about, then press this"
                    >
                      Attach to selected text
                    </button>
                  )}
                </div>
              )}
              {t.comments.map((c) => (
                <div className="comment" key={c.id}>
                  <div className="row" style={{ gap: 8 }}>
                    <Avatar user={c.author} />
                    <span className="grow truncate">
                      <b>{c.author.name}</b> <span className="faint small">{timeAgo(c.createdAt)}{c.editedAt ? ' · edited' : ''}</span>
                    </span>
                    {canComment && (c.author.id === user?.id || project.myRole === 'owner') && (
                      <span className="comment-actions">
                        {c.author.id === user?.id && (
                          <button className="btn btn-ghost btn-sm" onClick={() => unsent.open(`edit:${c.id}`, { was: c.body, text: c.body, mentions: c.mentions })}>
                            Edit
                          </button>
                        )}
                        <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(t, c.id)}>
                          Delete
                        </button>
                      </span>
                    )}
                  </div>
                  {canComment && fields.has(`edit:${c.id}`) ? (
                    <div style={{ marginTop: 6 }}>{writing(`edit:${c.id}`, () => send(`edit:${c.id}`, `/${t.id}/replies/${c.id}`, 'PATCH'), 'Save', { label: 'Change this comment' })}</div>
                  ) : (
                    <p className="comment-body">
                      <Body text={c.body} members={project.members} />
                    </p>
                  )}
                </div>
              ))}
              {canComment && (
                <div className="thread-foot">
                  {/* Somebody has done that while this person is still answering. Otherwise it is not in this list. */}
                  {t.status === 'resolved' && filter === 'open' && <p className="small muted">{t.resolvedBy ? `${t.resolvedBy.name} has resolved this.` : 'This has been resolved.'}</p>}
                  {fields.has(`reply:${t.id}`) ? (
                    <div>{writing(`reply:${t.id}`, () => send(`reply:${t.id}`, `/${t.id}/replies`, 'POST'), 'Reply', {
                        label: `Reply to ${t.createdBy.name}`,
                        placeholder: 'Reply. Type @ to mention someone.',
                      })}</div>
                  ) : (
                    <div className="row">
                      <button className="btn btn-ghost btn-sm" onClick={() => unsent.open(`reply:${t.id}`)}>
                        Reply
                      </button>
                      <div className="grow" />
                      {t.status === 'resolved' ? (
                        <button className="btn btn-ghost btn-sm" onClick={() => setStatus(t, 'open')} title={t.resolvedBy ? `Resolved by ${t.resolvedBy.name}` : undefined}>
                          Reopen
                        </button>
                      ) : (
                        <button className="btn btn-ghost btn-sm" onClick={() => setStatus(t, 'resolved')}>
                          Resolve
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
