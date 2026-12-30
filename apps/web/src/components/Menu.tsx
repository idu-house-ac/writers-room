import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/** A button that opens a list. What can be chosen in it has the role "menuitem", or "menuitemradio" when one of them is what is set now. */
export function Menu({ label = 'More actions', trigger, disabled, title, children }: { label?: string; trigger?: ReactNode; disabled?: boolean; title?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false);

  useEffect(() => {
    if (!open) return;
    list.current?.scrollIntoView({ block: 'nearest' });
    const items = itemsIn(list.current);
    if (byKeyboard.current) (items.find((item) => item.ariaChecked === 'true') ?? items[0])?.focus({ preventScroll: true });
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    // A click can leave the keyboard where it was, in the script. It belongs to the open list all the same.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!wrap.current || wrap.current.contains(e.target as Node) || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      const to = { ArrowDown: 0, ArrowUp: -1 }[e.key];
      if (to === undefined) setOpen(false);
      else itemsIn(list.current).at(to)?.focus();
      if (to === undefined && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const show = (keyboard: boolean) => {
    byKeyboard.current = keyboard;
    setOpen(true);
  };
  const close = () => {
    // What had the focus is gone in a moment.
    if (list.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
    setOpen(false);
  };

  function onKeyDown(e: KeyboardEvent) {
    const down = e.key === 'ArrowDown';
    if (!open) {
      if (!down && e.key !== 'ArrowUp') return;
      e.preventDefault();
      return show(true);
    }
    if (e.key === 'Tab') return close();
    const items = itemsIn(list.current);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
    if (to === undefined && e.key !== 'Escape') return;
    // Neither the page behind it nor a dialog around it means these.
    e.preventDefault();
    e.stopPropagation();
    if (to === undefined) {
      button.current?.focus({ preventScroll: true });
      setOpen(false);
    } else items.at(to % (items.length || 1))?.focus();
  }

  return (
    <div className="menu-wrap" ref={wrap} onKeyDown={onKeyDown}>
      <button
        type="button"
        ref={button}
        className={trigger ? 'btn btn-ghost menu-trigger' : 'btn btn-ghost btn-icon'}
        aria-label={label}
        title={title}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        // A click that comes from a key has no number.
        onClick={(e) => (open ? setOpen(false) : show(e.detail === 0))}
      >
        {trigger ?? '⋯'}
      </button>
      {open && (
        <div className="menu" role="menu" aria-label={label} ref={list}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

const itemsIn = (list: HTMLElement | null) => [...(list?.querySelectorAll<HTMLElement>('[role^=menuitem]:not([disabled])') ?? [])];
