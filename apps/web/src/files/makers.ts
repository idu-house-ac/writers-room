// How the files are made that this page makes itself, from the script that is open in it. The PDF comes from the server.
import { toFdx, toFountain, toText, type FileKind, type ScriptFile } from '@writers-room/shared';

export type OwnKind = Exclude<FileKind, 'pdf'>;

export const MAKERS: Record<OwnKind, (script: ScriptFile) => string> = { fdx: toFdx, fountain: toFountain, txt: toText };
