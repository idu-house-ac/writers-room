import { Words } from '../editor/Notices';
import type { Behind } from '../lib/signOut';
import { Dialog } from './Dialog';

/** Asked before somebody signs out while the server does not have all their words, or goes to another page over a half-written comment. */
export function LeaveDialog({ behind: { titles, inPage, comment }, signsOut = true, covered = false, onAnswer }: {
  behind: Behind;
  signsOut?: boolean;
  /** Whoever looks at this screen now is perhaps not the one who has written the comment. */
  covered?: boolean;
  onAnswer: (leave: boolean) => void;
}) {
  const inScript = titles.length > 0 || inPage;
  return (
    <Dialog title={inScript ? 'Some words have not reached the server yet' : 'Your comment has not been sent'} onClose={() => onAnswer(false)}>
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
        {comment && (
          <div>
            <p>
              {inScript ? 'You are also still writing a comment. It' : 'What you have written'} is lost if you {signsOut ? 'sign out' : 'leave this page'} now.
            </p>
            {!covered && <Words text={comment} />}
          </div>
        )}
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={() => onAnswer(true)}>
            {signsOut ? 'Sign out anyway' : 'Leave anyway'}
          </button>
          <button className="btn btn-primary" onClick={() => onAnswer(false)} autoFocus>
            {signsOut ? 'Stay signed in' : 'Stay here'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
