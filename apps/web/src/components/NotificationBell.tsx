import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Notification } from '@writers-room/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { focusAgain } from '../lib/focus';
import { timeAgo } from '../lib/time';
import { Invitations, useInvitations } from './Invitations';
import { newsLine, newsPlace } from './news';

/** News after which somebody is, or may do, something else here. The page behind the message has to show it. */
const aboutMe = ({ type, readAt }: Notification) => !readAt && (type === 'standing' || type === 'address');

export function NotificationBell() {
  const { check } = useAuth();
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const { invitations, hidden } = useInvitations();
  const ref = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const waiting = invitations.length + hidden;
  const count = unread + waiting;
  const known = useRef<ReadonlySet<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const r = await api<{ notifications: Notification[]; unread: number }>('/notifications');
      setItems(r.notifications);
      setUnread(r.unread);
      const news = r.notifications.filter((n) => aboutMe(n) && !known.current.has(n.id));
      known.current = new Set(r.notifications.map(({ id }) => id));
      if (news.length) await check();
    } catch {
      /* offline */
    }
  }, [check]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    void load();
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    // A click can leave the keyboard where it was, in the script. Any key there closes the list, and Esc does nothing else.
    const onKey = (e: KeyboardEvent) => {
      if (!ref.current || ref.current.contains(e.target as Node) || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      setOpen(false);
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      focusAgain(bell.current);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, load]);

  const markRead = (ids?: string[]) => {
    // When that fails, they are unread again as soon as the list is loaded next.
    api('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }).catch(() => undefined);
    const now = new Date().toISOString();
    setUnread((n) => (ids ? Math.max(0, n - ids.length) : 0));
    setItems((list) => list.map((n) => (ids && !ids.includes(n.id) ? n : { ...n, readAt: n.readAt ?? now })));
  };

  return (
    <div
      className="menu-wrap"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        setOpen(false);
        bell.current?.focus();
      }}
      // The keyboard has gone somewhere else from here, for example to Find.
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <button className="btn btn-ghost btn-icon bell" ref={bell} aria-label={`Notifications${count ? `, ${count} new` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        🔔
        {count > 0 && <span className="bell-count">{count > 9 ? '9+' : count}</span>}
      </button>
      {open && (
        <div className="menu notifications" role="dialog" aria-label="Notifications">
          <div className="row between" style={{ padding: '6px 8px' }}>
            <b className="small">Notifications</b>
            {unread > 0 && (
              <button className="btn btn-ghost btn-sm" onClick={() => markRead()}>
                Mark all read
              </button>
            )}
          </div>
          <Invitations onJoined={() => setOpen(false)} />
          {items.length === 0 && waiting === 0 && <p className="small muted" style={{ padding: '4px 10px 10px' }}>Nothing yet. You will see invitations, mentions and replies here.</p>}
          {items.map((n) => {
            const place = newsPlace(n);
            const className = `notification${n.readAt ? '' : ' unread'}`;
            const read = () => !n.readAt && markRead([n.id]);
            const what = (
              <>
                <span>{newsLine(n)}</span>
                {n.payload.excerpt && <span className="small muted truncate">“{n.payload.excerpt}”</span>}
                <span className="small faint">{timeAgo(n.createdAt)}</span>
              </>
            );
            return place ? (
              <Link
                key={n.id}
                className={className}
                to={place}
                onClick={() => {
                  setOpen(false);
                  read();
                }}
              >
                {what}
              </Link>
            ) : (
              <button key={n.id} type="button" className={className} onClick={read}>
                {what}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
