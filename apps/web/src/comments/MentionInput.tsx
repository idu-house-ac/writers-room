import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { MemberSummary } from '@writers-room/shared';

/** Between the field and the names above it, in pixels, and between those and the edge of the window. */
const GAP = 4;

/** The field with its buttons, and all of the thread that it is in when there is room for that too. */
function showWhole(field: HTMLElement): void {
  for (const box of [field.closest('.thread'), field.closest('.writing')]) box?.scrollIntoView({ block: 'nearest' });
}

/** A textarea where typing @ offers project members; chosen names are inserted as "@Name" and tracked as mentions. */
export function MentionInput(props: {
  members: MemberSummary[];
  value: string;
  /** The ids of those who are mentioned in it already. */
  mentions: readonly string[];
  onChange: (value: string, mentions: string[]) => void;
  onSubmit: () => void;
  /** What the field is for, for screen readers. */
  label?: string;
  /** The id of what says more about it on the page. */
  describedBy?: string;
  placeholder?: string;
  readOnly?: boolean;
  /** It has just been opened and takes the keyboard. */
  fresh?: boolean;
  /** It has it now. */
  onTaken?: () => void;
}) {
  const { members, value, onChange, fresh, onTaken } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<{ at: number; text: string } | null>(null);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState(() => new Map(members.filter((m) => props.mentions.includes(m.id)).map((m) => [m.name, m.id]))); // name → id
  const [caret, setCaret] = useState<number | null>(null);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!fresh || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    showWhole(field);
    onTaken?.();
  }, [fresh, onTaken]);

  useLayoutEffect(() => {
    if (caret === null || !ref.current) return;
    ref.current.focus();
    ref.current.setSelectionRange(caret, caret);
    setCaret(null);
  }, [value, caret]);

  const mentionsIn = (text: string, chosen: Map<string, string>) => [...chosen.entries()].filter(([name]) => text.includes(`@${name}`)).map(([, id]) => id);

  const candidates = query ? members.filter((m) => m.name.toLowerCase().startsWith(query.text.toLowerCase())).slice(0, 6) : [];

  useEffect(() => setIndex(0), [query?.text]);

  const isOpen = candidates.length > 0;
  useLayoutEffect(() => {
    if (isOpen) showWhole(ref.current!);
  }, [isOpen]);
  // Above the field, where the names cover neither what is being written nor the buttons. The list of comments would cut them
  // off, so they are not part of it, and whatever moves the field moves them as well.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const place = () => {
      const [field, names] = [ref.current!, list.current!];
      const { top, bottom, left, width } = field.getBoundingClientRect();
      const comments = field.closest('.comments-list')!.getBoundingClientRect();
      names.hidden = bottom < comments.top || top > comments.bottom;
      Object.assign(names.style, { left: `${left}px`, width: `${width}px`, bottom: `${document.documentElement.clientHeight - top + GAP}px`, maxHeight: `${top - 2 * GAP}px` });
    };
    place();
    list.current!.children[index]?.scrollIntoView({ block: 'nearest' });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  });

  function update(text: string) {
    const el = ref.current;
    const caret = el ? el.selectionStart : text.length;
    const before = text.slice(0, caret);
    const m = before.match(/(?:^|\s)@([^\s@]*)$/);
    setQuery(m ? { at: caret - m[1]!.length - 1, text: m[1]! } : null);
    onChange(text, mentionsIn(text, picked));
  }

  function choose(member: MemberSummary) {
    if (!query) return;
    const el = ref.current;
    const caret = el ? el.selectionStart : value.length;
    const next = `${value.slice(0, query.at)}@${member.name} ${value.slice(caret)}`;
    const chosen = new Map(picked).set(member.name, member.id);
    setPicked(chosen);
    setQuery(null);
    onChange(next, mentionsIn(next, chosen));
    setCaret(query.at + member.name.length + 2);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (candidates.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => (i + 1) % candidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (i - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        choose(candidates[index]!);
        return;
      }
      if (e.key === 'Escape') {
        // Only the list of names goes away.
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      props.onSubmit();
    }
  }

  return (
    <div className="mention-input">
      <textarea
        ref={ref}
        className="input"
        rows={3}
        value={value}
        placeholder={props.placeholder ?? 'Write a comment. Type @ to mention someone. ⌘/Ctrl+Enter to send.'}
        readOnly={props.readOnly}
        onChange={(e) => update(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        aria-label={props.label ?? 'Comment'}
        aria-describedby={props.describedBy}
      />
      {isOpen && (
        <div className="mention-list" role="listbox" ref={list}>
          {candidates.map((m, i) => (
            <button key={m.id} type="button" role="option" aria-selected={i === index} className={`mention-item${i === index ? ' active' : ''}`} onMouseDown={(e) => { e.preventDefault(); choose(m); }}>
              <span className="avatar" style={{ background: m.colour, width: 20, height: 20, fontSize: 9 }}>{m.name.slice(0, 1).toUpperCase()}</span>
              {m.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
