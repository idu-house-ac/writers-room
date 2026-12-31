// Reads a file that somebody has brought, beside the page. The readers and the XML parser are only in here.
import { leftOut, MOST_BYTES, readScriptFile, UnreadableFile } from '@writers-room/shared/files-in';
import type { Answer } from './readFile';

const answer = (what: Answer) => self.postMessage(what);

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  let bytes: Uint8Array;
  try {
    // One byte more shows that a file is too large. Nobody has to wait for a whole film.
    bytes = new Uint8Array(await file.slice(0, MOST_BYTES.fdx + 1).arrayBuffer());
  } catch {
    // A folder, or a file on a drive that is gone.
    return answer({ refused: 'Your browser could not open this file. See whether it is still there, and choose it again.' });
  }
  try {
    const { left, ...script } = readScriptFile(file.name, bytes);
    answer({ script: { ...script, left: leftOut(left, script.lines) } });
  } catch (error) {
    if (error instanceof UnreadableFile) return answer({ refused: error.message });
    console.error(error);
    answer({ refused: 'Something in this file cannot be read. Open it in the program it comes from, save it as Fountain or plain text, and choose that one.' });
  }
};
