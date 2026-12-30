import { Fragment, memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { can, type ProjectDetail, type SnapshotDetail, type SnapshotList, type SnapshotPage, type SnapshotSummary } from '@writers-room/shared';
import { api, errorMessage } from '../api';
import { Avatar } from '../components/Avatar';
import { listOf } from '../components/sharing';
import { docBlocks } from '../editor/blocks';
import { focusAgain } from '../lib/focus';
import { pagesText } from '../lib/pages';
import { clockOf, dayOf } from '../lib/time';
import { bindingOf } from '../editor/sync/binding';
import { goBackTo } from './goBack';
import { snapshotLabel, snapshotName, snapshotTitle } from './names';
import { VersionDialog } from './VersionDialog';

/** So many versions are shown at first, and so many more each time. */
const PIECE = 50;

const LISTS: { list: SnapshotList; title: string }[] = [
  { list: 'named', title: 'Named drafts' },
  { list: 'others', title: 'Automatic' },
];

interface Props {
  project: ProjectDetail;
  editor: Editor | null;
  /** The script is there, so versions can be compared with it. */
  loaded: boolean;
  onClose: () => void;
  refreshKey: number;
}

/** A script can have thousands of versions, so the list is not drawn again with every letter that is typed. */
export const HistoryPanel = memo(Panel, (a, b) => a.project === b.project && a.editor === b.editor && a.loaded === b.loaded && a.refreshKey === b.refreshKey);

const writtenBy = ({ authors }: SnapshotSummary): string => (authors.length ? `Edited by ${listOf(authors.map(({ name }) => name))}` : 'It is not known who wrote this');

function Panel(props: Props) {
  const { project, editor, loaded } = props;
  const canName = can(project.myRole, 'name_draft');
  const canRestore = can(project.myRole, 'restore_version');
  const [pages, setPages] = useState<Record<SnapshotList, SnapshotPage> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [naming, setNaming] = useState<{ byMouse: boolean } | null>(null);
  const nameButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [compareA, setCompareA] = useState<SnapshotSummary | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'preview'; a: SnapshotDetail } | { mode: 'compare'; a: SnapshotDetail | 'current'; b: SnapshotDetail | 'current' } | null>(null);

  /** How many of each list are shown. */
  const shown = useRef<Record<SnapshotList, number>>({ named: PIECE, others: PIECE });
  /** An older answer does not replace a newer one. */
  const asked = useRef(0);
  const load = useCallback(async () => {
    const turn = ++asked.current;
    setError(null);
    const get = (list: SnapshotList) => api<SnapshotPage>(`/projects/${project.id}/snapshots?list=${list}&limit=${shown.current[list]}`);
    try {
      const [named, others] = await Promise.all([get('named'), get('others')]);
      if (turn === asked.current) setPages({ named, others });
      return true;
    } catch (err) {
      if (turn === asked.current) setError(errorMessage(err));
      return false;
    }
  }, [project.id]);
  useEffect(() => {
    void load();
  }, [load, props.refreshKey]);

  const panel = useRef<HTMLElement>(null);
  /** The last version that was there before somebody asked for older ones. */
  const last = useRef<string | null>(null);
  const showOlder = async (list: SnapshotList) => {
    last.current = pages![list].snapshots.at(-1)!.id;
    shown.current[list] += PIECE;
    if (await load()) return;
    shown.current[list] -= PIECE;
    last.current = null;
  };
  // Whoever uses the keyboard goes on at the first of the older ones.
  useEffect(() => {
    if (!last.current) return;
    const rows = [...(panel.current?.querySelectorAll('.version') ?? [])];
    rows[rows.findIndex((row) => row.id === `version-${last.current}`) + 1]?.querySelector('button')?.focus({ preventScroll: true });
    last.current = null;
  }, [pages]);

  // At midnight, "Today" is another day.
  const [, setDay] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setDay(new Date().toDateString()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const fetchDetail = (id: string) => api<{ snapshot: SnapshotDetail }>(`/projects/${project.id}/snapshots/${id}`).then((r) => r.snapshot);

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

  /** The field goes away, and what is in it. Whoever came with the mouse goes on writing, unless they are somewhere else already. */
  const stopNaming = () => {
    flushSync(() => {
      setNaming(null);
      setDraftName('');
    });
    if (naming?.byMouse && (document.activeElement ?? document.body) === document.body) editor?.view.focus();
    focusAgain(nameButton.current);
  };
  const onNameKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && draftName.trim()) void nameDraft();
    if (e.key !== 'Escape') return;
    // Only this field goes away. Find and focus mode stay as they are.
    e.stopPropagation();
    stopNaming();
  };
  const nameDraft = async () => {
    if (busy) return;
    await run(async () => {
      await api(`/projects/${project.id}/snapshots?brief=1`, { method: 'POST', body: { name: draftName } });
      stopNaming();
      await load();
    });
  };

  const restore = (s: SnapshotSummary, byMouse: boolean) =>
    run(async () => {
      if (!confirm(`Restore ${snapshotLabel(s)}? Everybody in the project gets this version. What is in the script now stays in History, under \u201cBefore restore\u201d.`)) return;
      setDialog(null);
      if (byMouse) editor?.view.focus();
      if (editor) bindingOf(editor.state)?.letGo();
      await goBackTo(project.id, s.id);
      await load();
    });

  const currentBlocks = () => (editor ? docBlocks(editor.state.doc).blocks : []);
  const row = (s: SnapshotSummary) => (
    <div className={`version${compareA?.id === s.id ? ' selected' : ''}`} key={s.id} id={`version-${s.id}`} role="group" aria-label={snapshotName(s)}>
      <div className="row" style={{ gap: 8 }}>
        <div className="grow">
          <b className="version-name truncate" title={s.name ?? undefined}>
            {snapshotTitle(s)}
          </b>
          <div className="small muted">
            {clockOf(s.createdAt, s.sameMinute)} · {pagesText(s.pageCount, 'nothing written')}
            {s.createdBy && s.kind !== 'offline' ? ` · ${s.kind === 'named' ? 'named by' : 'by'} ${s.createdBy.name}` : ''}
          </div>
        </div>
        <div className="avatar-stack" role="img" aria-label={writtenBy(s)} title={writtenBy(s)}>
          {s.authors.slice(0, 3).map((a) => (
            <Avatar key={a.id} user={a} />
          ))}
        </div>
      </div>
      <div className="row version-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => run(async () => setDialog({ mode: 'preview', a: await fetchDetail(s.id) }))}>
          Preview
        </button>
        {compareA && compareA.id !== s.id ? (
          <button className="btn btn-sm" onClick={() => run(async () => { setDialog({ mode: 'compare', a: await fetchDetail(compareA.id), b: await fetchDetail(s.id) }); setCompareA(null); })}>
            Compare with selected
          </button>
        ) : (
          <button className="btn btn-ghost btn-sm" aria-pressed={compareA?.id === s.id} onClick={() => setCompareA(compareA?.id === s.id ? null : s)}>
            {compareA?.id === s.id ? 'Selected' : 'Compare…'}
          </button>
        )}
        <button className="btn btn-ghost btn-sm" disabled={!loaded} onClick={() => run(async () => setDialog({ mode: 'compare', a: await fetchDetail(s.id), b: 'current' }))} title="Compare with the script as it is now">
          vs now
        </button>
        <div className="grow" />
        {canRestore && (
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={(e) => restore(s, e.detail > 0)}>
            Restore
          </button>
        )}
      </div>
    </div>
  );

  return (
    <aside className="comments-panel history-panel" aria-label="Version history" ref={panel}>
      <div className="comments-head">
        <h3>History</h3>
        <div className="grow" />
        <button className="btn btn-ghost btn-icon" onClick={props.onClose} aria-label="Close history">
          ✕
        </button>
      </div>
      <div style={{ padding: '0 12px 10px' }}>
        {canName &&
          (naming ? (
            <div className="row">
              <input className="input" placeholder="Draft 2 – table read" value={draftName} autoFocus onChange={(e) => setDraftName(e.target.value)} onKeyDown={onNameKey} aria-label="Draft name" />
              <button className="btn btn-primary btn-sm" disabled={!draftName.trim()} aria-disabled={busy} onClick={nameDraft}>
                Save
              </button>
              <button className="btn btn-ghost btn-sm" onClick={stopNaming}>
                Cancel
              </button>
            </div>
          ) : (
            <button className="btn btn-sm btn-block" ref={nameButton} onClick={(e) => setNaming({ byMouse: e.detail > 0 })}>
              Name the current version
            </button>
          ))}
        {compareA && <p className="small muted" style={{ marginTop: 8 }}>Comparing from <b>{snapshotLabel(compareA)}</b>. Pick the other version.</p>}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="comments-list">
        {pages === null && error ? (
          <button className="btn btn-sm" onClick={load}>
            Try again
          </button>
        ) : pages === null ? (
          <div className="spinner" role="status" aria-label="Loading history" />
        ) : pages.named.snapshots.length + pages.others.snapshots.length === 0 ? (
          <p className="hint">No versions yet. Writers Room saves a copy automatically every 10 minutes of editing and whenever the last person leaves. Name a version to keep a draft.</p>
        ) : (
          LISTS.map(({ list, title }) => {
            const { snapshots, more } = pages[list];
            if (!snapshots.length) return null;
            return (
              <section key={list} aria-label={title}>
                <h4 className="history-group">{title}</h4>
                {snapshots.map((s, i) => {
                  const day = dayOf(s.createdAt);
                  const isNew = i === 0 || day !== dayOf(snapshots[i - 1]!.createdAt);
                  return (
                    <Fragment key={s.id}>
                      {isNew && <h5 className="history-day">{day}</h5>}
                      {row(s)}
                    </Fragment>
                  );
                })}
                {more && (
                  <button className="btn btn-sm btn-block" onClick={() => void showOlder(list)}>
                    Show older ones
                  </button>
                )}
              </section>
            );
          })
        )}
      </div>
      {dialog && (
        <VersionDialog
          project={project}
          mode={dialog.mode}
          a={dialog.a}
          b={dialog.mode === 'compare' ? dialog.b : undefined}
          currentBlocks={currentBlocks}
          canRestore={canRestore}
          onRestore={restore}
          onClose={() => setDialog(null)}
        />
      )}
    </aside>
  );
}
