// How the files are made that this page makes itself, from the script that is open in it. The PDF comes from the server.
import { runsText, type FileKind, type ScriptFile } from '@writers-room/shared';

export type OwnKind = Exclude<FileKind, 'pdf'>;

/** Until `toFdx`, `toFountain` and `toText` of the shared package are there: only the words, one line below the other. */
const placeholder = ({ lines }: ScriptFile): string => `${lines.map(({ runs }) => runsText(runs)).join('\n')}\n`;

export const MAKERS: Record<OwnKind, (script: ScriptFile) => string> = {
  fdx: placeholder,
  fountain: placeholder,
  txt: placeholder,
};
