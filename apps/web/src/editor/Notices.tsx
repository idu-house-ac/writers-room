import { useRef, useState } from 'react';
import { copyText } from '../components/copy';
import type { Notice } from './collab';

/** Words that are not in the script, to copy and put somewhere safe. */
export function Words({ text, onCopied }: { text: string; onCopied?: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    area.current?.select();
    const done = await copyText(text, area.current);
    setCopied(done);
    if (done) onCopied?.();
  };
  return (
    <div className="stack" style={{ marginTop: 10 }}>
      <textarea ref={area} className="input words" readOnly rows={Math.min(8, text.split('\n').length + 1)} value={text} aria-label="Your last words" />
      <div className="row">
        <button className="btn btn-sm" onClick={copy}>
          Copy my last words
        </button>
        {copied && <span className="small muted">Copied</span>}
      </div>
    </div>
  );
}

export const COMMENT_LEFT = 'You were writing a comment. Copy it if you want to keep it.';

/** Things the writer must not miss. Each stays until it is closed. `onHistory` is null for whoever may not see versions. */
export function Notices({ notices, onHistory, onClose }: { notices: readonly Notice[]; onHistory: (() => void) | null; onClose: (notice: Notice) => void }) {
  return notices.map((notice, i) => (
    <div className="editor-notice" role="status" key={i}>
      <div className="grow">
        <p>{notice.text}</p>
        {notice.words && <Words text={notice.words} />}
      </div>
      {notice.inHistory && onHistory && (
        <button className="btn btn-sm" onClick={onHistory}>
          Open History
        </button>
      )}
      <button className="btn btn-ghost btn-icon" onClick={() => onClose(notice)} aria-label="Close this message">
        ✕
      </button>
    </div>
  ));
}
