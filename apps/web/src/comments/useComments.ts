import { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { CommentThread } from '@writers-room/shared';
import { api } from '../api';
import type { OpenScript } from '../editor/collab';
import { hearCaret } from '../editor/steady';
import { commentMarksKey } from './commentMarks';

/** Loads the project's threads, keeps the editor highlights in sync, refreshes when anyone changes them. */
export function useComments(projectId: string, editor: Editor | null, script: OpenScript) {
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [failed, setFailed] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    hearCaret(editor.view);
    editor.view.dispatch(editor.state.tr.setMeta(commentMarksKey, { threads, activeId }));
  }, [editor, threads, activeId]);

  /** Counts what is asked for and what is changed here, so that an older answer does not replace a newer one. */
  const latest = useRef(0);
  /** What the server has answered, or null when it did not. */
  const reload = useCallback(async (): Promise<CommentThread[] | null> => {
    const turn = ++latest.current;
    try {
      const r = await api<{ threads: CommentThread[] }>(`/projects/${projectId}/comments`);
      if (turn === latest.current) {
        setFailed(false);
        setThreads(r.threads);
      }
      return r.threads;
    } catch {
      // What was loaded before stays. The next try is not far away.
      if (turn === latest.current) setFailed(true);
      return null;
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
    const stop = script.onLive((message) => {
      if (message.type === 'comments') void reload();
    });
    const t = setInterval(() => void reload(), 30_000);
    return () => {
      stop();
      clearInterval(t);
      latest.current++;
    };
  }, [script, reload]);

  const apply = useCallback((thread: CommentThread | null, removedId?: string) => {
    latest.current++;
    setThreads((list) => {
      if (!thread) return list.filter((t) => t.id !== removedId);
      return list.some((t) => t.id === thread.id) ? list.map((t) => (t.id === thread.id ? thread : t)) : [...list, thread];
    });
  }, []);

  /** The thread that somebody has just asked for. The panel brings it into view, also when it is the active one already. */
  const [wanted, setWanted] = useState<string | null>(null);
  const show = useCallback((id: string) => {
    setActiveId(id);
    setWanted(id);
  }, []);
  const seen = useCallback(() => setWanted(null), []);

  return { threads, failed, activeId, setActiveId, wanted, show, seen, reload, apply };
}
