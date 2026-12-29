import { useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { can, getProfile, type CommentThread, type MemberSummary, type ProjectDetail } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { Avatar } from '../components/Avatar';
import { Words } from '../editor/Notices';
import type { ScriptBinding } from '../editor/sync/binding';
import { timeAgo } from '../lib/time';
import { anchorsOf, type Anchors } from './anchors';
import { commentMarksKey } from './commentMarks';
import { MentionInput } from './MentionInput';

type Filter = 'open' | 'resolved' | 'mine';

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
  onApply: (thread: CommentThread | null, removedId?: string) => void;
  draft: Anchors | null;
  onDraftDone: () => void;
  /** Always holds what is half-written here, for whoever has to close this panel. */
  halfWritten: { current: string };
  onClose: () => void;
}) {
  const { project, editor, threads, activeId, draft } = props;
  const { user } = useAuth();
  const canComment = can(project.myRole, 'comment');
  const [filter, setFilter] = useState<Filter>('open');
  const [error, setError] = useState<string | null>(null);
  const [composer, setComposer] = useState<{ text: string; mentions: string[] }>({ text: '', mentions: [] });
  const [reply, setReply] = useState<{ threadId: string; text: string; mentions: string[] } | null>(null);
  const [editing, setEditing] = useState<{ commentId: string; was: string; text: string; mentions: string[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const ranges = editor && props.loaded ? commentMarksKey.getState(editor.state)?.ranges : undefined;

  const visible = useMemo(() => {
    const withPlace = threads.map((t) => {
      const range = ranges?.get(t.id);
      return { t, from: range?.from ?? 0, loose: range === null };
    });
    const filtered = withPlace.filter(({ t }) => {
      if (filter === 'mine') return t.comments.some((c) => c.author.id === user?.id) || t.comments.some((c) => c.mentions.includes(user?.id ?? ''));
      return t.status === filter;
    });
    // In the order of the script. Comments whose words are gone are not hidden, they come last.
    return filtered.sort((a, b) => Number(a.loose) - Number(b.loose) || a.from - b.from || a.t.createdAt.localeCompare(b.t.createdAt));
  }, [threads, ranges, filter, user?.id]);

  useEffect(() => {
    if (activeId) document.getElementById(`thread-${activeId}`)?.scrollIntoView({ block: 'nearest' });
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

  const jump = (t: CommentThread) => {
    props.onActive(t.id);
    const r = ranges?.get(t.id);
    if (!editor || !r) return;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, r.from, r.to)).scrollIntoView());
  };

  const submitNew = () =>
    run(async () => {
      if (!draft) return;
      const r = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments`, { method: 'POST', body: { ...draft, body: composer.text, mentions: composer.mentions } });
      props.onApply(r.thread);
      setComposer({ text: '', mentions: [] });
      props.onDraftDone();
      props.onActive(r.thread.id);
    });

  const submitReply = () =>
    run(async () => {
      if (!reply) return;
      const r = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments/${reply.threadId}/replies`, { method: 'POST', body: { body: reply.text, mentions: reply.mentions } });
      props.onApply(r.thread);
      setReply(null);
    });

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

  const saveEdit = (t: CommentThread) =>
    run(async () => {
      if (!editing) return;
      const r = await api<{ thread: CommentThread }>(`/projects/${project.id}/comments/${t.id}/replies/${editing.commentId}`, { method: 'PATCH', body: { body: editing.text, mentions: editing.mentions } });
      props.onApply(r.thread);
      setEditing(null);
    });

  const remove = (t: CommentThread, commentId: string) =>
    run(async () => {
      if (!confirm('Delete this comment?')) return;
      const r = await api<{ thread: CommentThread | null }>(`/projects/${project.id}/comments/${t.id}/replies/${commentId}`, { method: 'DELETE' });
      props.onApply(r.thread, t.id);
    });

  const unsent = [draft && composer.text, reply?.text, editing && editing.text !== editing.was && editing.text].filter((text) => text && text.trim()).join('\n\n');
  const { halfWritten } = props;
  useEffect(() => {
    halfWritten.current = unsent;
    return () => void (halfWritten.current = '');
  }, [halfWritten, unsent]);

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

      <div className="comments-list">
        {unsent && !canComment && (
          <div className="thread composing">
            <p className="small">You can no longer comment here. Copy this if you want to keep it.</p>
            <Words text={unsent} />
          </div>
        )}
        {draft && canComment && (
          <div className="thread composing">
            <blockquote className="quote">{draft.quotedText || '(selection)'}</blockquote>
            <MentionInput members={project.members} value={composer.text} onChange={(text, mentions) => setComposer({ text, mentions })} onSubmit={submitNew} autoFocus placeholder="Comment on this selection. Type @ to mention someone." />
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
              <button className="btn btn-ghost btn-sm" onClick={props.onDraftDone}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" disabled={busy || !composer.text.trim()} onClick={submitNew}>
                Comment
              </button>
            </div>
          </div>
        )}

        {visible.length === 0 && !(draft && canComment) && !props.failed && (
          <p className="hint">
            {filter === 'open' ? (canComment ? 'No open comments. Select some text and press Comment.' : 'No open comments.') : filter === 'resolved' ? 'Nothing resolved yet.' : 'No comments involve you yet.'}
          </p>
        )}

        {visible.map(({ t, loose }) => {
          return (
            <div key={t.id} id={`thread-${t.id}`} className={`thread${t.id === activeId ? ' active' : ''}${loose ? ' loose' : ''}`} onClick={() => props.onActive(t.id)}>
              <blockquote className="quote" onClick={() => jump(t)} title={loose ? undefined : 'Jump to this text'}>
                {t.quotedText || '(selection)'}
              </blockquote>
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
                          <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ commentId: c.id, was: c.body, text: c.body, mentions: c.mentions })}>
                            Edit
                          </button>
                        )}
                        <button className="btn btn-ghost btn-sm btn-danger" onClick={() => remove(t, c.id)}>
                          Delete
                        </button>
                      </span>
                    )}
                  </div>
                  {canComment && editing?.commentId === c.id ? (
                    <div style={{ marginTop: 6 }}>
                      <MentionInput members={project.members} value={editing.text} onChange={(text, mentions) => setEditing({ ...editing, text, mentions })} onSubmit={() => saveEdit(t)} autoFocus />
                      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                        <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => saveEdit(t)}>
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="comment-body">
                      <Body text={c.body} members={project.members} />
                    </p>
                  )}
                </div>
              ))}
              {canComment && (
                <div className="thread-foot">
                  {reply?.threadId === t.id ? (
                    <div>
                      <MentionInput members={project.members} value={reply.text} onChange={(text, mentions) => setReply({ threadId: t.id, text, mentions })} onSubmit={submitReply} autoFocus placeholder="Reply. Type @ to mention someone." />
                      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
                        <button className="btn btn-ghost btn-sm" onClick={() => setReply(null)}>
                          Cancel
                        </button>
                        <button className="btn btn-primary btn-sm" disabled={busy || !reply.text.trim()} onClick={submitReply}>
                          Reply
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="row">
                      <button className="btn btn-ghost btn-sm" onClick={() => setReply({ threadId: t.id, text: '', mentions: [] })}>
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
