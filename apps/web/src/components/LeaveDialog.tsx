import type { Behind } from '../lib/signOut';
import { Dialog } from './Dialog';

/** Asked before somebody signs out while the server does not have all their words. */
export function LeaveDialog({ behind: { titles, inPage }, onAnswer }: { behind: Behind; onAnswer: (leave: boolean) => void }) {
  return (
    <Dialog title="Some words have not reached the server yet" onClose={() => onAnswer(false)}>
      <div className="stack" style={{ gap: 14 }}>
        {titles.length > 0 && (
          <>
            <p>They are in {titles.length === 1 ? 'this script' : 'these scripts'}:</p>
            <ul className="plain-list">
              {titles.map((title, i) => (
                <li key={i}>
                  <b>{title}</b>
                </li>
              ))}
            </ul>
            <p>If you sign out now, they stay in this browser. They are sent when you sign in here again and open the script.</p>
          </>
        )}
        {inPage && (
          <p className="notice notice-error">
            {titles.length > 0 ? 'The script that is open has more words, which this browser could not keep.' : 'This browser could not keep them.'} They are lost if you sign out now.
          </p>
        )}
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={() => onAnswer(true)}>
            Sign out anyway
          </button>
          <button className="btn btn-primary" onClick={() => onAnswer(false)} autoFocus>
            Stay signed in
          </button>
        </div>
      </div>
    </Dialog>
  );
}
