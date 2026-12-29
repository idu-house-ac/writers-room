import { isOnServer, strayCopies } from '../editor/browserCopy';
import { unsentWords } from '../editor/collab';

export interface LeftWords {
  text: string;
  forget: () => void;
}

/**
 * Whoever may not open a project does not keep a copy of its script in this browser, apart from words
 * of their own that the server never got. Those can be copied first. When the server has another script
 * now, because a backup was put back, nobody knows whether it is the last copy. Then it stays.
 */
export async function clearCopies(projectId: string, by: string): Promise<LeftWords | null> {
  const mine: { words: string; remove: () => void }[] = [];
  for (const copy of await strayCopies(projectId, '')) {
    if (!copy.old && !(await isOnServer(projectId, copy.edition))) continue;
    const words = unsentWords(copy, by);
    if (words) mine.push({ words, remove: copy.remove });
    // What somebody else has written here, or an earlier version of Writers Room had stored, is not lost without a word.
    else if (!copy.old && copy.unsent.every((note) => note.by === by)) copy.remove();
  }
  return mine.length ? { text: mine.map(({ words }) => words).join('\n'), forget: () => mine.forEach(({ remove }) => remove()) } : null;
}
