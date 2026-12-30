import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { diffText } from '@writers-room/shared/script';
import { carry, choiceAfter, endOf, placeAfter, type Letters } from './places';

/** What Yjs says when `before` becomes `after` by one replacement. */
function changeOf(before: string, after: string): Letters {
  const text = new Y.Doc().getText('t');
  text.insert(0, before);
  let said: Letters = [];
  text.observe((event) => (said = event.delta as Letters));
  text.doc!.transact(() => {
    const { start, removed, inserted } = diffText(before, after)!;
    text.delete(start, removed);
    if (inserted) text.insert(start, inserted);
  });
  expect(text.toString()).toBe(after);
  return said;
}
/** The caret is drawn as "|", and both ends of a selection as "[" and "]". */
const caretIn = (marked: string) => marked.indexOf('|');
const plain = (marked: string) => marked.replace(/[[\]|]/g, '');
const after = (marked: string, next: string) => {
  const at = placeAfter(caretIn(marked), changeOf(plain(marked), next));
  return `${next.slice(0, at)}|${next.slice(at)}`;
};
const chosenAfter = (marked: string, next: string) => {
  const [from, to] = choiceAfter([marked.indexOf('['), marked.indexOf(']') - 1], changeOf(plain(marked), next));
  return `${next.slice(0, from)}[${next.slice(from, to)}]${next.slice(to)}`;
};

describe('a caret, when a colleague writes in the same field', () => {
  it('stays beside its letter', () => {
    expect(after('Dana Re|ed', 'By Dana Reed')).toBe('By Dana Re|ed');
    expect(after('Dana Re|ed', 'Dana Reed & Ben')).toBe('Dana Re|ed & Ben');
    expect(after('Dana Re|ed', 'D. Reed')).toBe('D. Re|ed');
    expect(after('|Dana', 'Dana Reed')).toBe('|Dana Reed');
    expect(after('Dana|', 'Dan')).toBe('Dan|');
  });

  it('stays in front of what comes in right behind its letter, so that its own word goes on in one piece', () => {
    expect(after('Agency|', 'Agency 555')).toBe('Agency| 555');
    expect(after('|', 'Ben')).toBe('|Ben');
  });

  it('goes to where its letter was when that is taken out', () => {
    expect(after('one si|x three', 'one three')).toBe('one |three');
    expect(after('one si|x three', 'one 6 three')).toMatch(/^one (\|6|6\|) three$/);
  });

  it('is there after every change that anybody can make', () => {
    const letters = 'ab c\n';
    let seed = 11;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const word = () => Array.from({ length: random(7) }, () => letters[random(letters.length)]).join('');
    for (let i = 0; i < 2_000; i++) {
      const [before, next] = [word(), word()];
      const change = diffText(before, next);
      if (!change) continue;
      const said = changeOf(before, next);
      const { start, removed, inserted } = change;
      for (let at = 0; at <= before.length; at++) {
        const place = placeAfter(at, said);
        if (at < start) expect(place).toBe(at);
        else if (at > start + removed) expect(place).toBe(at - removed + inserted.length);
        else expect(place >= start && place <= start + inserted.length).toBe(true);
      }
      expect(endOf(said)).toBe(start + inserted.length);
    }
  });
});

describe('a selection, when a colleague writes in the same field', () => {
  it('does not take in letters that come in beside it', () => {
    expect(chosenAfter('Dana [Reed]', 'Dana B. Reed')).toBe('Dana B. [Reed]');
    expect(chosenAfter('Dana [Reed]', 'Dana Reed & Ben')).toBe('Dana [Reed] & Ben');
    expect(chosenAfter('[Dana] Reed', 'By Dana Reed')).toBe('By [Dana] Reed');
  });

  it('keeps what is left of it', () => {
    expect(chosenAfter('Da[na Re]ed', 'Da Reed')).toBe('Da[ Re]ed');
    expect(chosenAfter('Dana [Reed]', 'Dana ')).toBe('Dana []');
  });
});

describe('a word that was being composed while a colleague was writing', () => {
  /** `shown` is what the field had when the word was begun, `field` what it says at the end, `now` what everybody else has. */
  const both = (shown: string, field: string, ...now: string[]) => {
    const since = now.map((next, i) => changeOf(now[i - 1] ?? shown, next));
    const { text, placeOf } = carry(now.at(-1) ?? shown, diffText(shown, plain(field))!, since);
    const at = placeOf(caretIn(field));
    return `${text.slice(0, at)}|${text.slice(at)}`;
  };

  it('goes in where it was written, and nothing of the colleague is lost', () => {
    expect(both('Dana', 'Dana José|', 'By Dana')).toBe('By Dana José|');
    expect(both('Dana', 'Dana José|', 'Dana, London')).toBe('Dana José|, London');
    expect(both('Dana Reed', 'Dana é| Reed', 'By Dana Reed', 'By Dana Reed & Ben')).toBe('By Dana é| Reed & Ben');
    expect(both('Dana Reed', 'é|Dana Reed', 'Dana')).toBe('é|Dana');
  });

  it('takes the place of the letters that it was written over, but not of those that came in between them', () => {
    expect(both('Dana Reed', 'Dana 李|', 'Dana Reed & Ben')).toBe('Dana 李| & Ben');
    expect(both('Dana Reed', 'Dana 李|', 'Dana ReXYed')).toBe('Dana 李|XY');
    expect(both('Dana Reed', 'Dana 李|', 'Dana ')).toBe('Dana 李|');
    // The caret can stand somewhere else by then.
    expect(both('Dana Reed, London', 'Dana 李, Lon|don', 'Dana ReXYed, London')).toBe('Dana 李XY, Lon|don');
  });
});
