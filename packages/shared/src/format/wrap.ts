// Where a line of the script may end: one rule for the page view, the PDF and the number of pages.
//
// Browsers do not agree about it, and no style makes them agree. The rule follows Chromium, Firefox and WebKit wherever the
// three do the same and it reads well. Everywhere else it decides, and the page view tells the browser so (see BreakHint).
// How it was measured is in docs/decisions.md, Stage 4.

export interface WrappedLine {
  /** As the page shows it. */
  text: string;
  /** Character offsets into the text as it was typed; `end` is exclusive and includes trailing spaces. */
  start: number;
  end: number;
}

/** One sign as people see it, which can be several characters, and how many places it takes. */
export interface Sign {
  from: number;
  to: number;
  cells: number;
}

/** A place where the page has to tell the browser what the rule says: `hold`: no line may end in front of this sign, `let`: one may. */
export interface BreakHint {
  at: number;
  to: number;
  kind: 'hold' | 'let';
}

/** What a sign is, for the end of a line. The order is that of the rows and columns of RULE. */
const enum C {
  Letter, // letters and everything that behaves like one: @ _ ^ ` · • × →
  Digit,
  Other, // letters of other scripts than Latin, Greek and Cyrillic; only after a hyphen it is another matter
  Sign, // # & * = ~ > and § © ½ …: like letters, but the browsers do not agree about what stands beside them
  Less, // <
  Hyphen, // - ‐ ‒ –
  Dash, // —
  Quote, // all quotes, opening and closing, and the apostrophe
  Open, // ( [ { ¿ ¡ „ ‚
  Close, // . , ; : ) ]
  Bang, // ! / }
  Bar, // |
  Question, // ? ‼ ⁉
  Dots, // … ‥
  Before, // $ € £ ¥ + \ − №
  After, // % ° ′ ″ ‰ ¢
  Wide, // ideographs, kana, Hangul, emoji
  Small, // small kana and ー
  WideOpen, // 「 （
  WideClose, // 」 。 、 ）
  Symbol, // ☎ ★ ✓ and such: some browsers take one for an emoji, some for a letter
  Glue, // no-break space, no-break hyphen, word joiner
  Space, // space and tab
  Gap, // zero-width space, en space, thin space …
  Nothing, // has no width and belongs to the sign before it: accents, joiners, soft hyphen
}

const NO = 0;
const YES = 1;
/** The rule says no (HOLD) or yes (LET), but not every browser does so by itself. */
const HOLD = 2;
const LET = 3;
/** Here a line ends: the text itself says so. */
const END = 4;

//  first sign (row), second sign (column)
//            Letter Digit Other Sign Less Hyphen Dash Quote Open Close Bang Bar Question Dots Before After Wide Small WideOpen WideClose Symbol Glue Space Gap Nothing
const RULE = [
  /* Letter    */ '0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 1 2 1 0 2 0 0 0 0',
  /* Digit     */ '0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 1 2 1 0 2 0 0 0 0',
  /* Other     */ '0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 1 2 1 0 2 0 0 0 0',
  /* Sign      */ '0 0 0 0 2 0 2 0 2 0 0 0 0 0 0 0 1 2 1 0 2 0 0 0 0',
  /* Less      */ '0 0 0 0 0 0 2 0 0 0 0 0 0 0 0 0 1 2 1 0 2 0 0 0 0',
  /* Hyphen    */ '1 1 1 1 1 2 2 2 1 2 2 2 2 0 1 1 1 2 1 0 2 2 0 0 0',
  /* Dash      */ '1 3 1 3 3 0 0 0 3 0 0 0 0 0 3 3 1 2 1 0 2 0 0 0 0',
  /* Quote     */ '0 0 0 0 2 0 0 0 2 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 0',
  /* Open      */ '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 0',
  /* Close     */ '0 0 0 0 2 0 2 0 1 0 0 0 0 0 2 2 1 2 1 0 2 0 0 0 0',
  /* Bang      */ '2 2 2 2 2 0 2 0 2 0 0 0 0 0 2 2 1 2 1 0 2 0 0 0 0',
  /* Bar       */ '2 2 2 2 2 0 2 0 2 0 0 0 0 0 2 2 1 2 1 0 2 2 0 0 0',
  /* Question  */ '1 3 1 3 3 2 2 0 3 0 0 2 0 0 3 3 1 2 1 0 2 0 0 0 0',
  /* Dots      */ '1 3 1 3 3 0 2 0 3 0 0 0 0 0 3 3 1 2 1 0 2 0 0 0 0',
  /* Before    */ '0 0 0 0 2 0 2 0 2 0 0 0 0 0 2 2 2 2 2 0 2 0 0 0 0',
  /* After     */ '0 0 0 0 2 0 2 0 2 0 0 0 0 0 2 2 1 2 2 0 2 0 0 0 0',
  /* Wide      */ '1 1 1 1 1 0 2 0 1 0 0 0 0 0 1 0 1 2 1 0 2 0 0 0 0',
  /* Small     */ '1 1 1 1 1 0 2 0 1 0 0 0 0 0 1 2 1 2 1 0 2 0 0 0 0',
  /* WideOpen  */ '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 0',
  /* WideClose */ '1 1 1 1 1 0 2 0 1 0 0 0 0 0 2 2 1 2 1 0 2 0 0 0 0',
  /* Symbol    */ '2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 2 0 0 0',
  /* Glue      */ '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0',
  /* Space     */ '1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 0 1 1',
  /* Gap       */ '1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 0 1 1',
  /* Nothing   */ '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0',
].map((row) => Uint8Array.from(row.split(' '), Number));

const LOW = 0x2800;
const CLASS = new Uint8Array(LOW);
const CELLS = new Uint8Array(LOW).fill(1);
{
  const own: [C, string][] = [
    [C.Sign, '#&*=~>½¼¾²³¹ªº§¶©®¦¬'], [C.Less, '<'], [C.Hyphen, '-‐‒–'], [C.Dash, '—'], [C.Quote, '\'"“”‘’‛‟«»‹›'], [C.Open, '([{¿¡„‚'],
    [C.Close, '.,;:)]'], [C.Bang, '!/}'], [C.Bar, '|'], [C.Question, '?‼⁇⁈⁉'], [C.Dots, '…‥'], [C.Before, '$€£¥¤+\\−№±₣₩₹₽'], [C.After, '%°′″‴‰¢℃℉'],
    [C.Glue, '\u00a0\u202f\u2007\u2011\u2060'], [C.Space, ' \t'], [C.Gap, '\u200b\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2008\u2009\u200a\u205f'],
  ];
  const simple = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
  for (let code = 0x80; code < LOW; code++) {
    const sign = String.fromCharCode(code);
    if (code === 0xad || /[\p{M}\p{Default_Ignorable_Code_Point}]/u.test(sign)) [CLASS[code], CELLS[code]] = [C.Nothing, 0];
    else if (code >= 0x2190 && /\p{Extended_Pictographic}/u.test(sign)) [CLASS[code], CELLS[code]] = [C.Symbol, /\p{Emoji_Presentation}/u.test(sign) ? 2 : 1];
    else if (code >= 0x1100 && code < 0x1200) [CLASS[code], CELLS[code]] = [C.Wide, 2];
    else if (/\p{Nd}/u.test(sign) || (/\p{L}/u.test(sign) && !simple.test(sign))) CLASS[code] = C.Other;
  }
  for (let code = 48; code < 58; code++) CLASS[code] = C.Digit;
  for (const [kind, signs] of own) for (const sign of signs) CLASS[sign.charCodeAt(0)] = kind;
  CELLS[0x200b] = CELLS[0x2060] = 0;
}

const SMALL = /[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶー々〻ゝゞヽヾ・ㇰ-ㇿ゛゜〜]/;
const WIDE_OPEN = /[「『（［｛〈《【〔〖〘〚｟〝]/;
const WIDE_CLOSE = /[」』）］｝〉》】〕〗〙〛｠、。，．：；！？〞〟]/;

/** What a sign outside the table is, and its width. */
function rare(code: number): [kind: C, cells: number] {
  if (code < 0x2e80) return [code >= 0x2b00 && code < 0x2c00 ? C.Symbol : C.Other, code === 0x2b1b || code === 0x2b1c || code === 0x2b50 || code === 0x2b55 ? 2 : 1];
  const sign = String.fromCodePoint(code);
  if (code === 0xfeff || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0000 && code < 0xe1000) || /\p{M}/u.test(sign)) return [C.Nothing, 0];
  if (code === 0x3000) return [C.Gap, 2];
  if (code < 0x3100 || (code >= 0x31f0 && code < 0x3200) || (code >= 0xff00 && code < 0xff61)) return [WIDE_OPEN.test(sign) ? C.WideOpen : WIDE_CLOSE.test(sign) ? C.WideClose : SMALL.test(sign) ? C.Small : C.Wide, 2];
  const isWide = code < 0xa4d0 || (code >= 0xac00 && code < 0xd7a4) || (code >= 0xf900 && code < 0xfb00) || (code >= 0xffe0 && code < 0xffe7) || (code >= 0x1f000 && code < 0x1fb00) || (code >= 0x20000 && code < 0x40000);
  return isWide ? [C.Wide, 2] : [C.Other, 1];
}

const EMOJI = /\p{Extended_Pictographic}/u;
/** An ASCII letter or digit. */
const isPlain = (code: number) => (code >= 48 && code < 58) || (code >= 65 && code < 91) || (code >= 97 && code < 123);
const isFlag = (code: number) => code >= 0x1f1e6 && code <= 0x1f1ff;

/**
 * Goes through a text sign by sign. `see` hears where each one is, how wide it is, whether a line may end in front of it, and
 * what it is. When it says true, that is enough.
 */
function walk(text: string, see: (at: number, cells: number, verdict: number, kind: C) => boolean | void, from = 0): void {
  const n = text.length;
  let prev = -1; // what the sign before is; -1 at the beginning
  let last = 0; // its code
  let start = true; // does a word begin here: nothing but a space, a quote or a bracket before it?
  let run = 0; // hyphens and dashes in a row that end here
  let runStart = true; // did a word begin with that run?
  let beforeRun = 0; // the code of the sign before the run
  let joined = false; // a joiner stands before
  let flag = false; // the first half of a flag stands before
  for (let i = from; i < n; ) {
    let code = text.charCodeAt(i);
    let size = 1;
    let kind: C;
    let cells: number;
    if (code === 10) {
      if (see(i, 0, END, C.Space)) return;
      i++;
      prev = -1;
      start = true;
      run = 0;
      continue;
    }
    if (code < LOW) {
      kind = CLASS[code]!;
      cells = CELLS[code]!;
    } else {
      code = text.codePointAt(i)!;
      if (code > 0xffff) size = 2;
      [kind, cells] = rare(code);
    }
    if (prev >= 0 && (kind === C.Nothing || (joined && EMOJI.test(String.fromCodePoint(code))) || (flag && isFlag(code)) || (code >= 0x1f3fb && code <= 0x1f3ff && prev === C.Wide))) {
      // Belongs to the sign before it.
      if (see(i, 0, NO, C.Nothing)) return;
      joined = code === 0x200d;
      flag = false;
      i += size;
      continue;
    }
    joined = false;
    flag = isFlag(code);
    if (flag) kind = C.Symbol;
    // With the sign for "as a picture" behind it, a symbol is drawn as wide as an emoji.
    else if (kind === C.Symbol && text.charCodeAt(i + 1) === 0xfe0f) cells = 2;

    let verdict = NO;
    if (prev >= 0) {
      verdict = RULE[prev]![kind]!;
      if (prev === C.Hyphen) {
        const minus = last === 45; // "-", for which Chromium and WebKit have rules of their own
        if (kind === C.Hyphen) verdict = minus && code === 45 ? HOLD : NO;
        else if (kind === C.Quote) verdict = minus && code < 128 ? HOLD : NO;
        else if (kind === C.Close || kind === C.Bang || kind === C.Question) verdict = minus && code < 128 && code !== 46 && code !== 44 ? HOLD : NO;
        else if (verdict === YES && kind !== C.Wide && kind !== C.WideOpen) {
          if (run === 1 && (runStart || kind === C.Digit)) verdict = HOLD; // "-ing", "-5" belong together, and so do 10-12 and 555-0123
          else if (minus) {
            // Before a plain letter or a bracket the browsers agree, whatever stands in front. For the rest it depends on that.
            if ((kind === C.Letter && code < 128) || kind === C.Open) verdict = YES;
            else if (run > 1) verdict = LET; // word--1987, word--élan
            else verdict = kind === C.Letter && beforeRun < 0x590 && (isPlain(beforeRun) || beforeRun > 0xbf) ? YES : HOLD;
          } else if (kind === C.Other || (beforeRun >= 0x590 && beforeRun < 0x2000)) verdict = LET; // Hebrew holds the hyphen to the next word
        }
      } else if (prev === C.Dots && start && kind <= C.Other) verdict = HOLD; // "…and": the dots belong to what follows
      else if (prev === C.Question && kind === C.Hyphen) verdict = last === 63 && code === 45 ? HOLD : NO;
      else if (prev === C.Quote && (kind === C.Open || kind === C.Less)) verdict = last === 34 ? HOLD : NO;
      else if (prev === C.Bang && last === 47 && kind === C.Digit) verdict = NO; // 24/7
    }
    if (see(i, cells, verdict, kind)) return;
    if (kind === C.Hyphen || kind === C.Dash) {
      if (run === 0) [runStart, beforeRun] = [prev < 0 || start, last];
      run++;
      start = false;
    } else {
      run = 0;
      start = kind === C.Space || kind === C.Gap || kind === C.Quote || kind === C.Open || kind === C.WideOpen || (kind === C.Dots && start);
    }
    prev = kind;
    last = code;
    i += size;
  }
}

/**
 * Greedy word wrap, as browsers do it in a column of letters that are all equally wide: only spaces hang over the edge, and a
 * word that is longer than the column is cut there. Returns at least one line. It can begin in the middle of the text and stop
 * after some lines.
 *
 * With `hints`, it also collects the places where the page has to tell the browser what the rule says: only those that count,
 * because a line would end somewhere else otherwise.
 */
export function wrapText(text: string, width: number, from = 0, most = Infinity, hints?: BreakHint[]): WrappedLine[] {
  if (width < 1) width = 1;
  const lines: WrappedLine[] = [];
  let lineStart = from;
  let col = 0;
  /** The last place where this line may end, how far it is from the left, and whether every browser knows it. */
  let place = { at: -1, col: 0, let: false };
  /** Places behind it that a browser could take for one. */
  let held: number[] = [];
  const cut = (end: number) => {
    let to = end;
    while (to > lineStart && [9, 10, 32].includes(text.charCodeAt(to - 1))) to--;
    lines.push({ text: text.slice(lineStart, to), start: lineStart, end });
    lineStart = end;
    place = { at: -1, col: 0, let: false };
    return lines.length >= most;
  };
  const hint = (at: number, kind: BreakHint['kind']) => hints?.push({ at, to: at + (text.codePointAt(at)! > 0xffff ? 2 : 1), kind });

  walk(
    text,
    (at, cells, verdict, kind) => {
      if (verdict === END) {
        col = 0;
        held = [];
        return cut(at + 1);
      }
      if (verdict === YES || verdict === LET) {
        place = { at, col, let: verdict === LET };
        held = [];
      } else if (verdict === HOLD) held.push(at);
      if (kind !== C.Space && cells > 0 && col + cells > width && at > lineStart) {
        if (place.let) hint(place.at, 'let');
        for (const each of held) hint(each, 'hold');
        held = [];
        if (place.at > lineStart) {
          col -= place.col;
          if (cut(place.at)) return true;
        }
        if (col + cells > width && at > lineStart) {
          col = 0;
          if (cut(at)) return true;
        }
      }
      col += cells;
    },
    from,
  );
  if (lines.length < most && (lineStart < text.length || lines.length === 0)) cut(text.length);
  return lines;
}

/** All places where a line may end. */
export function breakPlaces(text: string): number[] {
  const places: number[] = [];
  walk(text, (at, _cells, verdict) => {
    if (verdict === YES || verdict === LET) places.push(at);
  });
  return places;
}

// eslint-disable-next-line no-control-regex
const PLAIN = /^[\x00-\x7f]*$/;

/** How many places of the width of one letter a text takes. */
export function cellsOf(text: string): number {
  if (PLAIN.test(text)) return text.length;
  let sum = 0;
  walk(text, (_at, cells) => {
    sum += cells;
  });
  return sum;
}

export function signsOf(text: string): Sign[] {
  const signs: Sign[] = [];
  walk(text, (at, cells, _verdict, kind) => {
    const before = signs.at(-1);
    if (before) before.to = at;
    if (kind === C.Nothing && before) before.cells += cells;
    else signs.push({ from: at, to: text.length, cells });
  });
  const last = signs.at(-1);
  if (last) last.to = text.length;
  return signs;
}
