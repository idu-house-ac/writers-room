import type { ScriptFile } from '@writers-room/shared';
import { MAKERS, type OwnKind } from './makers';

/** Told that something is plain text, some browsers put ".txt" behind a name with an ending that they do not know. */
const TYPES: Record<OwnKind, string> = { fdx: 'application/octet-stream', fountain: 'application/octet-stream', txt: 'text/plain;charset=utf-8' };

export const makeFile = (kind: OwnKind, script: ScriptFile): Blob => new Blob([MAKERS[kind](script)], { type: TYPES[kind] });

/** By then every browser has read the file. */
const READ_MS = 60_000;

/** Gives a file to whoever has asked for it. Safari only follows a link that is in the page. */
export function saveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), READ_MS);
}
