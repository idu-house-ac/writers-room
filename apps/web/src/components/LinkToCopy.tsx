import { useRef, useState } from 'react';
import { copyText } from './copy';

/** A link that somebody passes on by hand. */
export function LinkToCopy({ link, label }: { link: string; label: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="row wrap">
      <input ref={field} className="input grow link-field" readOnly value={link} aria-label={label} onFocus={(e) => e.target.select()} />
      <button type="button" className="btn btn-sm" onClick={async () => setCopied(await copyText(link, field.current))}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
      <span className={copied ? 'sr-only' : 'small muted'} role="status">
        {copied === false ? 'Your browser did not copy it. Select the link and copy it yourself.' : copied && 'Copied'}
      </span>
    </div>
  );
}
