import type { ScriptState } from './collab';

/** Where what was written is stored, in the line at the foot of the script and of the title page. */
export function statusText({ status, kept, editable }: ScriptState): string {
  switch (status) {
    case 'connecting':
      return 'Connecting…';
    case 'saving':
      return 'Saving…';
    case 'saved':
      return 'Saved';
    case 'not-saved':
      return 'Not saved on the server. Keep this tab open.';
    case 'offline':
      return !editable ? 'Offline' : kept ? 'Offline, changes saved locally' : 'Offline. Keep this tab open: this browser keeps no copy.';
    case 'readonly':
      return 'Read only';
    case 'ended':
      return 'Not connected';
  }
}

/** The same for somebody who presses Ctrl+S. */
export const savedText = (state: ScriptState): string => (state.status === 'saved' ? 'Saved. Writers Room saves while you type.' : statusText(state));
