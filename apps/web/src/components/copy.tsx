import { useRef, useState } from 'react';

/** Says whether it worked. A page that is not opened with https may only copy what is selected. */
export async function copyText(text: string, field?: HTMLInputElement | HTMLTextAreaElement | null): Promise<boolean> {
  const byHand = () => {
    if (!field) return false;
    field.select();
    return document.execCommand('copy');
  };
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return byHand();
  }
}

/** A link to pass on, in a field where it can also be copied by hand. */
export function CopyLink({ link, label, button, about, copied = false }: { link: string; label: string; button: string; /** What somebody should know who sends it. */ about: string; copied?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState<'yes' | 'no' | null>(copied ? 'yes' : null);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 8 }}>
        <input ref={field} className="input" readOnly value={link} aria-label={label} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn btn-sm" onClick={async () => setDone((await copyText(link, field.current)) ? 'yes' : 'no')}>
          {button}
        </button>
      </div>
      <span className="small muted" role="status">
        {done === 'yes' ? 'Copied. ' : done === 'no' ? 'Your browser did not copy it. Select the link and copy it yourself. ' : ''}
        {about}
      </span>
    </div>
  );
}
