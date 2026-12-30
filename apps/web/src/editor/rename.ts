// Giving a character another name: which cues change, where else the name stands, and what is written there.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { characterName, shownText, type FormatProfile, type ScriptBlock } from '@writers-room/shared';
import { docBlocks, lineId } from './blocks';
import { inCapitals, isWhole, placesIn, putInstead, small } from './words';

export interface NameInCue {
  from: number;
  to: number;
}

/** A place where the name stands outside the cues of this person. */
export interface Mention extends NameInCue {
  /** The permanent number of its first letter. So a tick stays at its place, whatever a colleague writes meanwhile. */
  id: string;
  row: number;
  /** The name and what is around it, as the page shows it. */
  text: string;
  before: string;
  after: string;
  /** It is part of the name above somebody else's speech, such as TOM & ANN. */
  isOtherCue: boolean;
  /** Whether it changes unless somebody says otherwise. */
  ticked: boolean;
}

export interface NameUses {
  cues: NameInCue[];
  mentions: Mention[];
}

/** Names that are ordinary words too. At the beginning of a sentence nobody can tell which of the two it is. */
const ORDINARY = new Set(
  (
    'angel art autumn baby boy boss captain chance chase child coach cook dad dawn detective doctor driver faith father girl grace grant guard guy ' +
    'hope hunter joy judge king lady little major man mark may mercy miles mom mother nurse officer pat priest prince queen rich rose ' +
    'sergeant sister sky soldier son sue summer teacher waiter waitress will winter woman young'
  ).split(' '),
);

/** So much of the line is shown on each side of a name. */
const AROUND = 45;

/** Small letters, and one kind of apostrophe, each in its old place. */
const plain = (text: string) => small(text).replaceAll('’', "'");

/** Whether a piece of a cue is a name of its own there: TOM in TOM & ANN, but not in YOUNG TOM. */
const standsAlone = (cue: string, from: number, to: number) => /(^|[&/,+]|\sand\s)\s*$/i.test(cue.slice(0, from)) && /^\s*($|[&/,+(]|and\s)/i.test(cue.slice(to));

/** The beginning of a line, or behind a full stop, a dash and the like. */
const beginsSentence = (text: string, at: number) => /(^|[.!?…:;–—-])[\s"'“”‘’([]*$/.test(text.slice(0, at));

const isSmall = (text: string) => {
  const first = text.match(/\p{L}/u)?.[0] ?? '';
  return first !== first.toUpperCase();
};

/** Everything around the name is in capitals too, so its own say nothing. */
const isLoud = (around: string) => /\p{L}/u.test(around) && around === around.toUpperCase();

/** The permanent number of the letter that stands here in this document. */
export type LetterAt = (doc: PmNode, pos: number) => string | null;

/** Where the name of this person stands in the script. `name` is in capitals, as `extractCharacters` tells it. */
export function usesOf(doc: PmNode, name: string, profile: FormatProfile, letterAt: LetterAt = () => null): NameUses {
  const { blocks, positions, nodes } = docBlocks(doc);
  const uses: NameUses = { cues: [], mentions: [] };
  /** The name in the ways it was typed, because STRASSE can be Straße too. */
  const spellings = new Set([plain(name)]);
  /** Rows of the cues of this person, and where the name ends in them. */
  const own = new Map<number, number>();
  const others = new Set<string>();
  blocks.forEach(({ type, text }, row) => {
    if (type !== 'character') return;
    const cue = characterName(text);
    if (cue.toUpperCase() !== name) return void others.add(plain(cue));
    const start = text.indexOf(cue);
    spellings.add(plain(cue));
    own.set(row, start + cue.length);
    uses.cues.push({ from: positions[row]! + 1 + start, to: positions[row]! + 1 + start + cue.length });
  });
  /** Names of others that this one is a part of, and where it begins in them. */
  const longer = [...others].flatMap((other) =>
    [...spellings].flatMap((words) => placesIn(other, words, true).flatMap((at) => (standsAlone(other, at, at + words.length) ? [] : [{ other, at }]))),
  );

  const found: { block: ScriptBlock; row: number; at: number; to: number }[] = [];
  blocks.forEach((block, row) => {
    const text = plain(block.text);
    const places = new Map([...spellings].flatMap((words) => placesIn(text, words, true).map((at) => [at, at + words.length] as const)));
    for (const [at, to] of [...places].sort(([a], [b]) => a - b)) if (at >= (own.get(row) ?? 0)) found.push({ block, row, at, to });
  });

  const isShownInCapitals = ({ type }: ScriptBlock) => profile.elements[type].textCase === 'upper';
  const isOrdinary = ORDINARY.has(plain(name)) || found.some(({ block, at, to }) => !isShownInCapitals(block) && isSmall(block.text.slice(at, to)));
  const isLikeAName = (block: ScriptBlock, at: number, to: number) => {
    const { text } = block;
    const word = text.slice(at, to);
    if (isShownInCapitals(block) || isLoud(text.slice(0, at) + text.slice(to))) return !isOrdinary;
    return !isSmall(word) && (inCapitals(word) || !isOrdinary || !beginsSentence(text, at));
  };

  const count = new Map<number, number>();
  for (const { block, row, at, to } of found) {
    const { type, text } = block;
    const shown = (words: string) => shownText(profile, type, words);
    const typed = plain(text);
    const isOtherCue = type === 'character' && !own.has(row) && at < characterName(text).length;
    const isOfOther = longer.some(({ other, at: begins }) => typed.startsWith(other, at - begins) && at >= begins && isWhole(typed, at - begins, at - begins + other.length));
    const number = count.get(row) ?? 0;
    count.set(row, number + 1);
    const from = positions[row]! + 1 + at;
    uses.mentions.push({
      id: letterAt(doc, from) ?? `${lineId(nodes[row]!)}:${number}`,
      row,
      from,
      to: positions[row]! + 1 + to,
      text: shown(text.slice(at, to)),
      before: shown(at > AROUND ? `…${text.slice(at - AROUND, at).replace(/^\S*\s/, '')}` : text.slice(0, at)),
      after: shown(text.length - to > AROUND ? `${text.slice(to, to + AROUND).replace(/\s\S*$/, '')}…` : text.slice(to)),
      isOtherCue,
      ticked: isOtherCue ? standsAlone(text, at, to) : !isOfOther && isLikeAName(block, at, to),
    });
  }
  return uses;
}

/** What is written into the script: BILL where the old name was in capitals, and Bill where it was not. */
export interface NewName {
  capitals: string;
  name: string;
}

/** Initials such as TJ, and numbers such as VIII. */
const STAYS_IN_CAPITALS = /^(?:II|III|IV|VI{0,3}|IX|(?!(?:MRS?|MS|DR|ST|[JS]R|LT|SGT|NG)$)[B-DF-HJ-NP-TV-XZ]{2,3})$/;
const STAYS_SMALL = /^(?:an|and|at|for|from|in|of|on|or|the|to|with)$/;

/** MRS. O'BRIEN becomes Mrs. O'Brien. */
const written = (text: string) =>
  text.toLowerCase().replace(/[\p{L}\p{M}]+/gu, (word, at: number, all: string) => {
    if (at && STAYS_SMALL.test(word)) return word;
    // The s of "Tom's mother", but not the Brien of "O'Brien".
    if (/[\p{L}\p{M}]{2,}['’]$/u.test(all.slice(0, at))) return word;
    if (all[at + word.length] !== '.' && STAYS_IN_CAPITALS.test(word.toUpperCase())) return word.toUpperCase();
    return word.replace(/^(mc(?=\p{L}{2}))?(\p{L})/u, (_, mc: string | undefined, letter: string) => `${mc ? 'Mc' : ''}${letter.toUpperCase()}`);
  });

/** What somebody has typed as a new name, or null when there is no name in it. "(V.O.)" and the like do not belong to a name. */
export function newName(typed: string): NewName | null {
  const name = characterName(typed.replace(/\s+/g, ' '));
  if (!name) return null;
  const capitals = name.toUpperCase();
  return { capitals, name: name === capitals || name === name.toLowerCase() ? written(name) : name };
}

/** Writes the new name into all of these places. */
export function renameCharacter({ doc, tr }: EditorState, places: readonly NameInCue[], to: NewName): Transaction {
  // From the bottom up, so that places above stay valid.
  for (const place of [...places].sort((a, b) => b.from - a.from)) {
    const text = doc.textBetween(place.from, place.to);
    const isCue = doc.resolve(place.from).parent.attrs.element === 'character';
    putInstead(tr, place.from, place.to, inCapitals(text) || (isCue && text === text.toUpperCase()) ? to.capitals : to.name);
  }
  return tr;
}
