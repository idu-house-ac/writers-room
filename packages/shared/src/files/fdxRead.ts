// Final Draft's own files (.fdx), read. Its maker describes the format nowhere that we know of; everything here was learned
// from files that Final Draft 8 to 13 and other programs wrote.
import { parseXml, XmlElement, XmlText } from '@rgrove/parse-xml';
import type { ElementType } from '../format/elements';
import { getProfile } from '../format/profiles';
import { EMPTY_TITLE_PAGE, TITLE_PAGE_LABELS, type TitlePage } from '../format/titlePage';
import { MARKS, pushRun, runsText, type MarkName, type TextRun } from '../script/runs';
import { nameOf, oneLine, tidy, type FileLine, type Left, type ReadScript, type What } from './script';
import { draftAndDate, fitTitlePage, isAboutDraft, isDay } from './titlePages';
import { UnreadableFile } from './unreadable';

// ---------------------------------------------------------------- XML

const isElement = (node: unknown): node is XmlElement => node instanceof XmlElement;
const elementsOf = (node: XmlElement | undefined): XmlElement[] => (node?.children ?? []).filter(isElement);
const children = (node: XmlElement | undefined, name: string) => elementsOf(node).filter((child) => child.name === name);
const child = (node: XmlElement | undefined, name: string) => children(node, name)[0];
/** All words in it. Other programs put more elements around some of them. `without`: gets the elements of this kind, and their words are not among these. */
const ownText = (node: XmlElement, name?: string, without?: XmlElement[]): string =>
  node.children.map((part) => (part instanceof XmlText ? part.text : !isElement(part) ? '' : part.name === name ? (without?.push(part), '') : ownText(part, name, without))).join('');

/** Characters that XML does not allow, also when they are written as numbers. Other programs leave them in now and then. */
const cleanXml = (xml: string) =>
  xml
    // eslint-disable-next-line no-control-regex
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
    .replace(/&#(?:x0*([0-9a-f]{1,6})|0*(\d{1,7}));/gi, (all, hex: string | undefined, dec: string | undefined) => {
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code === 9 || code === 10 || code === 13 || (code >= 0x20 && code < 0xd800) || (code >= 0xe000 && code < 0xfffe) || (code >= 0x10000 && code < 0x110000) ? all : '';
    })
    .replace(/^[\s\ufeff]+/, '');

/** Tags, and letters that are written as "&amp;". Many more than the longest script needs, and few enough to be read within a second. */
const MOST_SIGNS = 600_000;

function parse(file: string): XmlElement {
  let signs = 0;
  for (const sign of '<&\n') for (let at = file.indexOf(sign); at >= 0; at = file.indexOf(sign, at + 1)) if (++signs > MOST_SIGNS) throw new UnreadableFile('too large');
  const xml = cleanXml(file);
  let root: XmlElement | null;
  try {
    // The parser never opens another file and never replaces names that a file defines itself: they stay as they are written.
    root = parseXml(xml, { ignoreUndefinedEntities: true }).root;
  } catch (cause) {
    throw new UnreadableFile('damaged', { cause });
  }
  if (root?.name !== 'FinalDraft' || !child(root, 'Content')) throw new UnreadableFile('not Final Draft');
  return root;
}

// ---------------------------------------------------------------- what a paragraph is

const key = (type: string | undefined) => (type ?? '').trim().toLowerCase();

const OURS = new Map<string, ElementType>([
  ['scene heading', 'sceneHeading'], ['action', 'action'], ['general', 'action'], ['character', 'character'], ['parenthetical', 'parenthetical'],
  ['dialogue', 'dialogue'], ['transition', 'transition'], ['shot', 'shot'], ['', 'action'],
]);
/** Centred between the acts, whatever the file says about their looks. */
const ACTS = new Set(['new act', 'end of act', 'act break']);
const SONGS = new Set(['lyrics', 'lyric', 'singing']);

interface Look {
  styles: Set<string>;
  align: string;
  paginateAs: string;
  spaceBefore: number | null;
}

const styles = (value: string | undefined) => new Set((value ?? '').split('+').map(key).filter(Boolean));

function looks(root: XmlElement): Map<string, Look> {
  const all = new Map<string, Look>();
  for (const settings of children(root, 'ElementSettings')) {
    const spec = child(settings, 'ParagraphSpec')?.attributes ?? {};
    all.set(key(settings.attributes['Type']), {
      styles: styles(child(settings, 'FontSpec')?.attributes['Style']),
      align: key(spec['Alignment']),
      paginateAs: key(child(settings, 'Behavior')?.attributes['PaginateAs']),
      spaceBefore: spec['SpaceBefore'] ? Number(spec['SpaceBefore']) : null,
    });
  }
  return all;
}

/** `null`: it is not printed. */
function elementOf(type: string, look: Look | undefined, align: string): { element: ElementType; song?: true } | null {
  const own = OURS.get(type);
  if (own === 'action' && align === 'center') return { element: 'centered' };
  if (own) return { element: own };
  if (look?.styles.has('hiddentext') || /^(outline|summary|note|notations)\b/.test(type)) return null;
  if (SONGS.has(type)) return { element: 'dialogue', song: true };
  if (ACTS.has(type) || (align || look?.align) === 'center') return { element: 'centered' };
  switch (look?.paginateAs) {
    case 'transition':
    case 'dialogue':
    case 'parenthetical':
    case 'character':
      return { element: look.paginateAs };
    case 'scene heading':
      return { element: 'shot' };
  }
  return { element: 'action' };
}

/** Looks that a script here cannot have. */
const isOtherLook = (style: string) => ['strikeout', 'smallcaps', 'superscript', 'subscript'].includes(style);
/** Neither black on white nor, in a dark window, white on black. */
const isColour = (value: string | undefined) => value !== undefined && !/^#?(?:0+|f+)$/i.test(value);

// ---------------------------------------------------------------- reading

/** What is shown in capitals here, whatever the letters are. */
const { elements } = getProfile({ formatProfile: 'feature' });

export function readFdx(xml: string): ReadScript {
  const root = parse(xml);
  const settings = looks(root);
  const lines: FileLine[] = [];
  const left: Left[] = [];
  const leave = (what: What, text: string, line: number | null = lines.length - 1) => void left.push({ what, line, text });
  /** Which line each paragraph has become, and how many letters stand in front of it. The end of a paragraph counts as one. */
  const places: { from: number; line: number }[] = [];
  let letters = 0;
  let scenes = 0;
  /** Who spoke last in this scene, and whether something stood between. */
  let speaker = '';
  let interrupted = false;
  const continued = child(child(root, 'MoresAndContinueds'), 'DialogueBreaks')?.attributes['AutomaticCharacterContinueds'] === 'Yes';

  /** The words of a paragraph, and what else there is about them. */
  function runsOf(paragraph: XmlElement, look: Look | undefined, ours: boolean, upper: boolean): { runs: TextRun[]; whats: Set<What>; inside: XmlElement[] } {
    const runs: TextRun[] = [];
    const whats = new Set<What>();
    /** Whole paragraphs in the middle of its words, by mistake of another program. */
    const inside: XmlElement[] = [];
    for (const part of paragraph.children) {
      if (part instanceof XmlText && part.text.trim()) pushRun(runs, part.text.replace(/\s+/g, ' '));
      if (!isElement(part)) continue;
      if (part.name === 'Picture') whats.add('picture');
      if (part.name !== 'Text') continue;
      const own = part.attributes['Style'] === undefined ? (look?.styles ?? new Set<string>()) : styles(part.attributes['Style']);
      if ([...own].some(isOtherLook)) whats.add('look');
      if (Number(part.attributes['RevisionID'] ?? 0) > 0) whats.add('revision');
      else if (isColour(part.attributes['Color']) || isColour(part.attributes['Background'])) whats.add('look');
      if (part.attributes['TagNumber'] !== undefined) whats.add('tag');
      // What a kind of line always is (bold headings) is no emphasis of these words.
      const marks: MarkName[] = MARKS.filter((mark) => own.has(mark) && !(ours && look?.styles.has(mark)));
      const text = ownText(part, 'Paragraph', inside);
      pushRun(runs, own.has('allcaps') && upper ? text.toUpperCase() : text, marks);
    }
    return { runs, whats, inside };
  }

  function read(paragraph: XmlElement): void {
    const dual = child(paragraph, 'DualDialogue');
    if (dual) {
      readDual(dual);
      leaveOthers(paragraph, ['DualDialogue', 'SceneProperties']);
      return;
    }
    places.push({ from: letters, line: lines.length });
    letters += children(paragraph, 'Text').reduce((sum, part) => sum + ownText(part, 'Paragraph', []).length, 1);
    const type = key(paragraph.attributes['Type']);
    const look = settings.get(type);
    const kind = elementOf(type, look, key(paragraph.attributes['Alignment']));
    if (!kind) {
      const text = plainText(paragraph);
      if (text) leave(type === 'note' ? 'note' : 'outline', text);
      return;
    }
    const { element, song } = kind;
    const { runs, whats, inside } = runsOf(paragraph, look, OURS.has(type), elements[element].textCase !== 'upper');
    const text = runsText(runs).trim();
    if (paragraph.attributes['StartsNewPage'] === 'Yes') leave('pageBreak', '');
    lines.push({ element, runs: song ? runs.map((run) => ({ ...run, marks: MARKS.filter((mark) => mark === 'italic' || run.marks?.includes(mark)) })) : runs });
    // Such lines stand directly below each other in the file.
    if (element === 'action' || element === 'centered') for (const line of text.split('\n').slice(1)) if (line.trim()) leave('tight', line.trim());
    for (const note of children(paragraph, 'ScriptNote')) leave('note', plainText(note));
    if (text) for (const what of whats) leave(what, text);
    if (song && text) leave('song', text);
    if (!OURS.has(type) && !song && text) leave('otherKind', `${(paragraph.attributes['Type'] ?? '').trim()}: ${text}`);
    if (element === 'sceneHeading' && text) {
      scenes++;
      speaker = '';
      const number = paragraph.attributes['Number']?.trim();
      if (number && number !== String(scenes)) leave('sceneNumber', number);
    } else if (element === 'character' && text) {
      const name = nameOf(lines[lines.length - 1]!).toUpperCase();
      if (continued && interrupted && name === speaker && !/\(\s*cont/i.test(text)) leave('continued', name);
      [speaker, interrupted] = [name, false];
    } else if (text && element !== 'dialogue' && element !== 'parenthetical') interrupted = true;
    const properties = child(paragraph, 'SceneProperties');
    const about = [properties?.attributes['Title']?.trim(), ...elementsOf(properties).filter((part) => part.name !== 'SceneArcBeats').map(plainText)].filter(Boolean).join(': ');
    if (about) leave('synopsis', about);
    for (const beat of children(child(properties, 'SceneArcBeats'), 'CharacterArcBeat')) {
      const words = oneLine(ownText(beat));
      if (words) leave('outline', [beat.attributes['Name']?.trim(), words].filter(Boolean).join(': '));
    }
    const omitted = child(paragraph, 'OmittedScene');
    if (omitted) leave('omittedScene', plainText(omitted));
    leaveOthers(paragraph, ['Text', 'ScriptNote', 'SceneProperties', 'OmittedScene', 'Alts'], false);
    inside.forEach(read);
  }

  /** What Final Draft does not have in this place. Some program has written it, and nobody else says that it is gone. */
  function leaveOthers(node: XmlElement, known: readonly string[], loose = true): void {
    for (const part of node.children) {
      const words = part instanceof XmlText ? (loose ? oneLine(part.text) : '') : isElement(part) && !known.includes(part.name) ? plainText(part) : '';
      if (words) leave('note', words);
    }
  }

  function readDual(dual: XmlElement): void {
    const from = lines.length;
    children(dual, 'Paragraph').forEach(read);
    const names = lines.slice(from).flatMap((line) => (line.element === 'character' && runsText(line.runs).trim() ? [nameOf(line)] : []));
    leave('dual', names.join(' and '));
    leaveOthers(dual, ['Paragraph']);
  }

  for (const part of elementsOf(child(root, 'Content'))) {
    const words = part.name === 'Paragraph' ? read(part) : part.name === 'DualDialogue' ? readDual(part) : plainText(part);
    if (words) leave('note', words);
  }

  for (const [type, name] of [['scene heading', 'Scene headings'], ['character', 'Names'], ['dialogue', 'Dialogue'], ['action', 'Action']] as const) {
    const marks = MARKS.filter((mark) => settings.get(type)?.styles.has(mark));
    if (marks.length) leave('look', `${name}: ${marks.join(', ')}`, null);
  }
  const header = child(root, 'HeaderAndFooter');
  const above = [child(header, 'Header'), child(header, 'Footer')].map(plainText).join(' ').replace(/[\s.]+/g, ' ').trim();
  if (/\p{L}/u.test(above)) leave('header', above, null);
  for (const card of children(child(root, 'ListItems'), 'ListItem')) {
    const words = [card.attributes['Title']?.trim(), plainText(card)].filter(Boolean).join('\n');
    if (words) leave('boards', words, null);
  }
  // In files of Final Draft 13 all notes stand at the end, with the number of letters in front of the words that they are about.
  const notes = ['ScriptNotes', 'UnanchoredScriptNotes'].flatMap((place) => children(child(root, place), 'ScriptNote')).flatMap((note) => {
    const from = /^\d+(?=,\d+$)/.exec(note.attributes['Range'] ?? '')?.[0];
    const words = [note.attributes['Name']?.trim(), plainText(note)].filter(Boolean).join('\n');
    return words ? [{ words, from: from && Number(from) < letters ? Number(from) : Infinity }] : [];
  });
  let place = 0;
  for (const { words, from } of notes.sort((a, b) => a.from - b.from || 0)) {
    while (from < Infinity && places[place + 1] && places[place + 1]!.from <= from) place++;
    leave('note', words, from < Infinity ? places[place]!.line : null);
  }
  const written = new Set(lines.map(({ runs }) => oneLine(runsText(runs))));
  for (const other of children(child(root, 'AltCollection'), 'Alt')) {
    const words = plainText(other);
    if (words && !written.has(oneLine(words))) leave('alternative', words, null);
  }

  const { lines: clean, at } = tidy(lines);
  for (const one of left) if (one.line !== null) one.line = at[one.line] ?? -1;
  const { titlePage, rest } = readTitlePage(root);
  for (const text of rest) left.push({ what: 'titlePage', line: -1, text });
  const space = settings.get('scene heading')?.spaceBefore ?? null;
  return { lines: clean, titlePage, headingSpace: space === null || !Number.isFinite(space) ? null : space >= 24 ? 2 : 1, left };
}

/** All words of the paragraphs in it, one line each. */
function plainText(node: XmlElement | undefined): string {
  if (!node) return '';
  const own = node.children.map((part) => (part instanceof XmlText ? oneLine(part.text) : isElement(part) && part.name === 'Text' ? ownText(part) : '')).join('').trim();
  return [own, ...elementsOf(node).filter(({ name }) => name !== 'Text').map(plainText)].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- the title page

/** What Final Draft writes on an empty title page. */
const PLACEHOLDERS = new Set(['script title', 'name of first writer', 'based on, if any', 'address', 'phone number', 'draft\ninformation', 'contact\ninformation', 'draft information', 'contact information']);
const CREDIT = /^((?:(?:original |a |an )?(?:screen|tele)?play|story|script|written|created|adapted|adaptation|book|idea)\b[^:]{0,60}\bby|by)(?:\s*:)?(?:\s+(\S.*))?$/i;
/** The line above the names, whatever it says and in whichever language: "A film from", "Ein Film von", "Escrito por". */
const ABOVE_NAMES = /^(?:.{0,55}(?:^|\s)(?:by|from|de|du|par|por|von|da|di|do|av|af)|(?:geschreven|verhaal|scenario) door|(?:original )?(?:screenplay|teleplay|script|story))\s*:?$/i;
const BASED = /^(?:based|inspired|adapted from|from the)\b/i;
/** Part of an address. */
const CONTACT = /@|\bwww\.|\d{3}\W{0,3}\d{3}|^\d+\w? \p{L}/u;

/** How surely a line is the one above the names. */
function creditScore(line: string, side: string, first: boolean): number {
  const credit = CREDIT.exec(line);
  if (side === 'right' || BASED.test(line)) return 0;
  if (credit && !credit[2]) return 3;
  // "Story by the Sea" at the top is a title.
  if (first) return /^(?:written )?by\b/i.test(line) ? 1 : 0;
  return side === 'center' && ABOVE_NAMES.test(line) ? 2 : credit ? 1 : 0;
}

/** A title page is only text with places. The first centred words are the title, those under "Written by" the names, the rest is sorted by its words. */
function readTitlePage(root: XmlElement): { titlePage: TitlePage | null; rest: string[] } {
  /** Lines that stand directly below each other. */
  const groups: { side: string; lines: string[] }[] = [];
  let open = false;
  for (const paragraph of children(child(child(root, 'TitlePage'), 'Content'), 'Paragraph')) {
    const text = children(paragraph, 'Text').map((part) => ownText(part)).join('').replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').trim();
    if (!text) {
      open = false;
      continue;
    }
    if (PLACEHOLDERS.has(text.toLowerCase())) continue;
    const side = key(paragraph.attributes['Alignment']);
    const found = text.split('\n').map((line) => line.trim()).filter(Boolean);
    const last = groups[groups.length - 1];
    if (open && last?.side === side) last.lines.push(...found);
    else groups.push({ side, lines: found });
    open = true;
  }
  const page = { ...EMPTY_TITLE_PAGE };
  const put = (field: keyof TitlePage, lines: readonly string[], between = '\n') => {
    if (lines.length) page[field] = [page[field], lines.join('\n')].filter(Boolean).join(between);
  };
  const putDraft = (lines: readonly string[]) => {
    const { draft, date } = draftAndDate(lines);
    if (draft) put('draft', [draft]);
    if (date) put(page.date ? 'draft' : 'date', [date]);
  };
  const isDraft = (lines: readonly string[]) => lines.some(isAboutDraft);
  /** Only the draft and its day stand on the right. A page that has something there has at most the day on the left. */
  const divided = groups.some(({ side }) => side === 'right');
  const sort = (lines: readonly string[]) => {
    if ((divided && !lines.every(isDay)) || !isDraft(lines)) return put('contact', lines, '\n\n');
    if (lines.length <= 3 && !lines.some((line) => CONTACT.test(line))) return putDraft(lines);
    // In one block with an address only the lines that speak of the draft belong to it.
    putDraft(lines.filter(isAboutDraft));
    put('contact', lines.filter((line) => !isAboutDraft(line)), '\n\n');
  };
  const scores = groups.map(({ side, lines }, i) => lines.map((line, at) => creditScore(line, side, !i && !at)));
  // What only looks like it is the line above the names if there is something below it. Otherwise it is a part of the title.
  const below = (i: number, at: number) => at + 1 < groups[i]!.lines.length || groups.slice(i + 1).some(({ side }) => side === 'center');
  scores.forEach((group, i) => group.forEach((score, at) => score === 2 && !below(i, at) && (group[at] = 0)));
  const best = Math.max(0, ...scores.flat());
  const creditAt = best ? scores.findIndex((group) => group.includes(best)) : -1;
  // "Story and screenplay", "Drehbuch": one short line between the title and the names is what stands above the names, whatever it says.
  const middle = groups.filter(({ side }) => side === 'center');
  const isPlain = (group: (typeof groups)[number] | undefined) => group !== undefined && !isDraft(group.lines) && !group.lines.some((line) => BASED.test(line) || CONTACT.test(line));
  const unknownCredit = creditAt < 0 && middle[1]?.lines.length === 1 && isPlain(middle[1]) && isPlain(middle[2]) ? middle[1] : null;
  let next: 'title' | 'names' | 'rest' = 'title';
  groups.forEach((group, i) => {
    const { side, lines } = group;
    if (side === 'right') return putDraft(lines);
    if (group === unknownCredit) {
      page.credit = lines[0]!;
      next = 'names';
      return;
    }
    const credit = i === creditAt ? scores[i]!.indexOf(best) : -1;
    if (side !== 'center' && credit < 0 && next !== 'names') return sort(lines);
    const based = lines.findIndex((line) => BASED.test(line));
    if (credit >= 0) {
      const before = lines.slice(0, credit);
      put('title', before);
      const [, words = lines[credit]!.replace(/\s*:$/, ''), name] = CREDIT.exec(lines[credit]!) ?? [];
      page.credit = words;
      const after = [...(name ? [name] : []), ...lines.slice(credit + 1)];
      const stop = after.findIndex((line) => BASED.test(line));
      put('authors', stop < 0 ? after : after.slice(0, stop));
      if (stop >= 0) put('basedOn', after.slice(stop));
      next = page.authors ? 'rest' : 'names';
    } else if (based >= 0 && (page.title || next !== 'title')) {
      put(next === 'names' ? 'authors' : 'basedOn', lines.slice(0, based));
      put('basedOn', lines.slice(based));
      next = 'rest';
    } else if (next === 'title') {
      // Whatever stands above "Written by" belongs to the title: the name of the episode.
      if (!page.title || i < creditAt) put('title', lines);
      else if (isDraft(lines)) putDraft(lines);
      else {
        put('authors', lines);
        next = 'rest';
      }
    } else if (next === 'names' || /^(?:&|and)$/i.test(lines[0]!) || /\n?(?:&|and)$/i.test(page.authors)) {
      put('authors', lines);
      next = 'rest';
    } else if (isDraft(lines)) putDraft(lines);
    else put(page.basedOn ? 'contact' : 'basedOn', lines);
  });
  if (page.authors) return fitTitlePage(page);
  // Final Draft has "Written by" on every new title page, also when nobody fills it in. Other words are somebody's own.
  const { titlePage, rest } = fitTitlePage({ ...page, credit: '' });
  return { titlePage, rest: /^(?:(?:written )?by)?$/i.test(page.credit) ? rest : [`${TITLE_PAGE_LABELS.credit}: ${page.credit}`, ...rest] };
}
