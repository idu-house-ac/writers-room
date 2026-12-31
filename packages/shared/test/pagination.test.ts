import { describe, expect, it } from 'vitest';
import { FEATURE_PROFILE } from '../src/format/feature';
import { columnChars, ELEMENT_TYPES, linesPerPage, shownText, typedOffsets } from '../src/format/elements';
import { contdCue, paginate, type PageEntry, type ScriptBlock } from '../src/format/pagination';
import { sentenceEnds } from '../src/format/sentences';
import { sheets } from '../src/format/sheets';

// One blank line above headings, to count with.
const P = { ...FEATURE_PROFILE, elements: { ...FEATURE_PROFILE.elements, sceneHeading: { ...FEATURE_PROFILE.elements.sceneHeading, blankLinesBefore: 1 } } };
const CAP = linesPerPage(P); // 54
const block = (type: ScriptBlock['type'], text: string): ScriptBlock => ({ type, text });
/** An action paragraph that wraps to exactly n lines. */
const actionLines = (n: number) => block('action', Array.from({ length: n }, (_, i) => `Line ${String(i + 1).padStart(2, '0')} of action text that fills the column nicely yes.`).join(' '));
/** Dialogue of n full lines, every line a sentence. */
const dialogueLines = (n: number) => block('dialogue', Array.from({ length: n }, (_, i) => `Sentence number ${String(i + 1).padStart(2, '0')} here ok.`).join(' '));

describe('geometry', () => {
  it('derives 54 lines per page and column widths from the profile', () => {
    expect(CAP).toBe(54);
    expect(columnChars(P, 'action')).toBe(60);
    expect(columnChars(P, 'dialogue')).toBe(35);
    expect(columnChars(P, 'character')).toBe(30);
  });
  it('wraps the test fixtures to one line each', () => {
    expect(paginate([actionLines(3)], P).pages[0]!.entries[0]!.lines).toHaveLength(3);
    expect(paginate([dialogueLines(4)], P).pages[0]!.entries[0]!.lines).toHaveLength(4);
  });
});

describe('paginate', () => {
  it('fills a page and starts a new one', () => {
    const blocks = [block('sceneHeading', 'INT. ROOM - DAY'), actionLines(52), actionLines(10)];
    const r = paginate(blocks, P);
    // heading(1) + blank+52 = 54 exactly; next action on page 2
    expect(r.pages).toHaveLength(2);
    expect(r.pageOfBlock).toEqual([1, 1, 2]);
    expect(r.pages[0]!.usedLines).toBe(54);
    expect(r.pages[1]!.entries[0]!.blankBefore).toBe(0);
  });

  it('never ends a page with a scene heading', () => {
    const blocks = [actionLines(52), block('sceneHeading', 'INT. KITCHEN - NIGHT'), actionLines(5)];
    const r = paginate(blocks, P);
    expect(r.pageOfBlock).toEqual([1, 2, 2]);
    expect(r.pages[0]!.entries.map((e) => e.type)).toEqual(['action']);
  });

  it('never ends a page with a character cue or a parenthetical', () => {
    const blocks = [actionLines(51), block('character', 'ANNA'), block('parenthetical', '(quietly)'), dialogueLines(2)];
    // action 51 + blank + cue = 53, parenthetical would be 54: cue and parenthetical must not end the page
    const r = paginate(blocks, P);
    expect(r.pageOfBlock).toEqual([1, 2, 2, 2]);
    expect(r.pages[1]!.entries.map((e) => e.type)).toEqual(['character', 'parenthetical', 'dialogue']);
  });

  it('splits dialogue at a sentence boundary with (MORE) and the name above the rest', () => {
    const blocks = [actionLines(45), block('character', 'BOB (V.O.)'), dialogueLines(12)];
    // 45 + blank + cue = 47; dialogue starts at line 48; room for 7 lines, and (MORE) hangs below them
    const r = paginate(blocks, P);
    expect(r.pages).toHaveLength(2);
    const first = r.pages[0]!.entries.at(-1)!;
    expect(first).toMatchObject({ type: 'dialogue', more: true });
    expect(first.lines).toHaveLength(7);
    expect(r.pages[0]!.usedLines).toBe(54);
    const second = r.pages[1]!.entries[0]!;
    expect(second.contdCue).toBe("BOB (V.O.) (CONT'D)");
    expect(second.lines).toHaveLength(5);
    // The name stands above the first line of the page.
    expect(r.pages[1]!.usedLines).toBe(5);
    expect(second.charFrom).toBe(first.charTo);
    expect(r.pageOfBlock).toEqual([1, 1, 1]);
  });

  it('cuts in the middle of a line, where the sentence ends, and begins a new line on the next page', () => {
    const text = 'One short sentence stands here. Two is a good deal longer than the first one and goes on for some lines until it ends here. Three. Four is long as well and it has to stand on the page behind this one, all of it.';
    const r = paginate([actionLines(46), block('character', 'BOB'), block('dialogue', text)], P);
    const [first, second] = [r.pages[0]!.entries.at(-1)!, r.pages[1]!.entries[0]!];
    expect(first.lines.at(-1)!.text).toBe('lines until it ends here. Three.');
    expect(second.lines[0]!.text).toBe('Four is long as well and it has to');
    expect(text.slice(first.charFrom, first.charTo) + text.slice(second.charFrom, second.charTo)).toBe(text);
    // Action does the same, without any name.
    const a = paginate([actionLines(49), block('action', `${'word '.repeat(20)}ends. ${'more '.repeat(60)}ends.`)], P);
    expect(a.pages[0]!.entries[1]!.lines.map((l) => l.text).at(-1)).toMatch(/ends\.$/);
    expect(a.pages[1]!.entries[0]!.contdCue).toBeUndefined();
    expect(a.pages[0]!.entries[1]!.more).toBeUndefined();
  });

  it('says who is speaking on the next page wherever the speech is cut, with parentheticals or without', () => {
    // The speech is a name, a line, a parenthetical and more lines: it is cut behind every possible number of lines.
    for (let above = 30; above < 54; above++) {
      const blocks = [actionLines(above), block('character', 'MRS. LONGFELLOW (O.S.)'), dialogueLines(4), block('parenthetical', '(beat)'), dialogueLines(9), block('parenthetical', '(to Ben)'), dialogueLines(3), block('action', 'She goes.')];
      const r = paginate(blocks, P);
      for (const [i, page] of r.pages.entries()) {
        const [first, last] = [page.entries[0]!, page.entries.at(-1)!];
        const speech = first.type === 'dialogue' || first.type === 'parenthetical';
        expect(first.contdCue).toBe(speech ? "MRS. LONGFELLOW (O.S.) (CONT'D)" : undefined);
        if (i > 0) expect(Boolean(r.pages[i - 1]!.entries.at(-1)!.more)).toBe(speech);
        expect(['character', 'parenthetical']).not.toContain(last.type);
        expect(page.usedLines).toBeLessThanOrEqual(CAP);
      }
    }
  });

  it('a speech without a name goes on without one', () => {
    for (const name of [[], [block('character', '')], [block('character', "(CONT'D)")]]) {
      const r = paginate([...name, dialogueLines(80)], P);
      expect(r.pages.length).toBe(2);
      expect(r.pages.flatMap((p) => p.entries).some((e) => e.contdCue || e.more)).toBe(false);
    }
  });

  it('a name keeps its notes, gets only one (CONT\'D) and has room in one line', () => {
    const cues = ['bob (v.o.)', "BOB (CONT'D)", 'BOB (V.O.) (CONT’D)', 'BOB (cont.)', 'BOB (CONTINUING)', '  bob  ', '', '(V.O.)'].map((cue) => contdCue(cue, P));
    expect(cues).toEqual(["BOB (V.O.) (CONT'D)", "BOB (CONT'D)", "BOB (V.O.) (CONT'D)", "BOB (CONT'D)", "BOB (CONT'D)", "BOB (CONT'D)", null, null]);
    // From where names stand to the right margin there is room for 38 characters.
    // However somebody has written it, it is there once.
    const own = ["BEN (V.O., CONT'D)", "BEN (V.O./CONT'D)", 'BEN (CONT’D, V.O.)', "BEN (V.O. CONT'D)", "BEN (V.O. - CONT'D)", 'BEN (cont’d - v.o.)', "BEN (V.O.) CONT'D", 'BEN (V.O.) (continued)'];
    for (const cue of own) expect(contdCue(cue, P), cue).toBe("BEN (V.O.) (CONT'D)");
    expect(["BEN CONT'D", 'BEN (O.S., CONTRITE)', 'MRS. CONTI (O.S.)'].map((cue) => contdCue(cue, P))).toEqual(["BEN (CONT'D)", "BEN (O.S., CONTRITE) (CONT'D)", "MRS. CONTI (O.S.) (CONT'D)"]);
    expect(contdCue('THE SECOND WOMAN (ON THE PHONE)', P)).toBe("THE SECOND WOMAN (CONT'D)");
    expect(contdCue('THE SECOND WOMAN FROM THE FERRY (V.O.)', P)).toBe("THE SECOND WOMAN FROM THE FE… (CONT'D)");
  });

  it('moves a speech whole when no sentence ends and little room stays empty, and cuts it at the end of a line when it would be much', () => {
    const endless = (words: number) => block('dialogue', Array.from({ length: words }, () => 'and on and on it goes').join(' ') + '.');
    const little = paginate([actionLines(46), block('character', 'BOB'), endless(12)], P);
    expect(little.pageOfBlock).toEqual([1, 2, 2]);
    expect(little.pages[1]!.entries.map((e) => e.type)).toEqual(['character', 'dialogue']);
    const much = paginate([actionLines(30), block('character', 'BOB'), endless(40)], P);
    expect(much.pageOfBlock).toEqual([1, 1, 1]);
    expect(much.pages[0]!.usedLines).toBe(54);
    expect(much.pages[1]!.entries[0]!.contdCue).toBe("BOB (CONT'D)");
    // A speech of many pages without a single full stop has pages like any other.
    const r = paginate([block('character', 'BOB'), endless(800)], P);
    expect(r.pages.length).toBeGreaterThan(8);
    for (const page of r.pages.slice(0, -1)) expect(page.usedLines).toBe(CAP);
  });

  it('leaves at least two lines on each side', () => {
    const r = paginate([actionLines(50), actionLines(10)], P);
    // 50 + blank = 51, 3 lines of room → 3 lines here, 7 on the next page
    expect(r.pages[0]!.entries[1]!.lines).toHaveLength(3);
    expect(r.pages[1]!.entries[0]!.lines).toHaveLength(7);
    // only 1 line of room → do not orphan a single line
    expect(paginate([actionLines(52), actionLines(10)], P).pageOfBlock).toEqual([1, 2]);
    // One line too many: two go over, not one.
    expect(paginate([actionLines(42), actionLines(12)], P).pages[1]!.entries[0]!.lines).toHaveLength(2);
  });

  it('does not leave a heading alone at the end of a page because of an empty line behind it', () => {
    const after = (...empty: ScriptBlock['type'][]) => paginate([actionLines(48), block('sceneHeading', 'INT. BARN - DAY'), ...empty.map((type) => block(type, '')), actionLines(8)], P).pageOfBlock;
    expect(after('action')).toEqual([1, 2, 2, 2]);
    expect(after('dialogue', 'character')).toEqual([1, 2, 2, 2, 2]);
    // Whoever leaves many lines empty wants the room.
    expect(paginate([actionLines(43), block('sceneHeading', 'INT. BARN - DAY'), ...Array.from({ length: 4 }, () => block('action', '')), actionLines(8)], P).pageOfBlock).toEqual([1, 1, 1, 1, 1, 1, 2]);
    // An empty line behind anything else is no reason to go on.
    expect(paginate([actionLines(50), block('action', ''), actionLines(8)], P).pageOfBlock).toEqual([1, 1, 2]);
  });

  it('keeps a transition with the content above it', () => {
    const blocks = [actionLines(53), block('transition', 'CUT TO:'), block('sceneHeading', 'EXT. STREET - DAY')];
    // transition needs blank + 1 = 2 lines; only 1 left → split the action so 2 lines go with the transition
    const r = paginate(blocks, P);
    expect(r.pages[1]!.entries[0]!.type).toBe('action');
    expect(r.pages[1]!.entries[1]!.type).toBe('transition');
    expect(r.pages[0]!.entries[0]!.lines).toHaveLength(51);
  });

  it('no page is ever too long, none begins or ends wrongly, and no letter is lost, whatever is written', () => {
    // The same numbers every time.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const words = ['a', 'day', 'Mr.', 'house.', 'why?', '“No!”', 'half-lit', 'extraordinarily', 'groß', 'x'.repeat(70), 'and', 'then', 'she', 'ran', 'off...'];
    const text = (n: number) => Array.from({ length: n }, () => words[random(words.length)]).join(' ');
    const types: ScriptBlock['type'][] = ['sceneHeading', 'action', 'character', 'dialogue', 'parenthetical', 'dialogue', 'transition', 'shot', 'centered', 'action', 'character', 'dialogue'];
    for (let round = 0; round < 60; round++) {
      const blocks = Array.from({ length: 60 }, () => {
        const type = types[random(types.length)]!;
        return block(type, text(type === 'action' || type === 'dialogue' ? random(8) === 0 ? random(900) : random(60) : random(7)));
      });
      const r = paginate(blocks, P);
      const seen = blocks.map(() => '');
      for (const [i, page] of r.pages.entries()) {
        const rows = (e: PageEntry) => e.blankBefore + e.lines.length;
        expect(page.entries.reduce((sum, e) => sum + rows(e), 0)).toBe(page.usedLines);
        expect(page.usedLines).toBeLessThanOrEqual(CAP);
        expect(page.entries.length).toBeGreaterThan(0);
        for (const e of page.entries) seen[e.block] += blocks[e.block]!.text.slice(e.charFrom, e.charTo);
        const [last, next] = [page.entries.at(-1)!, r.pages[i + 1]?.entries[0]];
        expect(page.entries.slice(1).some((e) => e.contdCue) || page.entries.slice(0, -1).some((e) => e.more)).toBe(false);
        expect(Boolean(last.more)).toBe(Boolean(next?.contdCue));
        if (!next) continue;
        // Many lines of names or headings in a row fill more than a page: only then one of them may be the last.
        const chain = page.entries.every((e) => P.elements[e.type].keepWithNext || P.elements[e.type].keepWithPrevious);
        if (last.charTo === blocks[last.block]!.text.length && !chain) {
          expect(P.elements[last.type].keepWithNext).toBe(false);
          expect(next.type).not.toBe('transition');
        }
        expect(next.charFrom === 0 ? next.block : next.block + 1).toBe(last.block + 1);
      }
      expect(seen).toEqual(blocks.map((b) => b.text));
    }
  });

  it('numbers pages and reports page of block for a long script', () => {
    const blocks: ScriptBlock[] = [];
    for (let s = 0; s < 40; s++) {
      blocks.push(block('sceneHeading', `INT. PLACE ${s} - DAY`), actionLines(4), block('character', 'ANNA'), dialogueLines(3), block('character', 'BOB'), dialogueLines(2), actionLines(6));
    }
    const r = paginate(blocks, P);
    expect(r.pages.length).toBeGreaterThan(10);
    r.pages.forEach((p, i) => {
      expect(p.number).toBe(i + 1);
      expect(p.usedLines).toBeLessThanOrEqual(CAP);
      expect(p.entries[0]!.blankBefore).toBe(0);
      expect(['sceneHeading', 'character', 'parenthetical']).not.toContain(p.entries.at(-1)!.type);
      expect(p.entries[0]!.type).not.toBe('transition');
    });
    expect(r.pageOfBlock.length).toBe(blocks.length);
  });

  it('measures capitals as they are shown, whatever was typed', () => {
    const typed = [block('sceneHeading', 'int. straße 12 - day'), actionLines(46), block('character', 'jörg (v.o.)'), dialogueLines(8)];
    const r = paginate(typed, P);
    const caps = paginate(typed.map((b) => block(b.type, shownText(P, b.type, b.text))), P);
    const lines = (x: typeof r) => x.pages.map((p) => p.entries.map((e) => [e.block, e.contdCue, e.more, ...e.lines.map((l) => l.text)]));
    expect(lines(r)).toEqual(lines(caps));
    expect(r.pages[0]!.entries[0]!.lines[0]).toEqual({ text: 'INT. STRASSE 12 - DAY', start: 0, end: 20 });
    expect(r.pages[1]!.entries[0]!.contdCue).toBe("JÖRG (V.O.) (CONT'D)");
  });

  it('tells where a page break falls in the text as it was typed', () => {
    const word = 'groß ';
    const r = paginate([block('sceneHeading', word.repeat(24))], P);
    const { lines } = r.pages[0]!.entries[0]!;
    expect(lines[0]!.text).toBe('GROSS '.repeat(10).trim());
    expect(lines.map((l) => [l.start, l.end])).toEqual([[0, 50], [50, 100], [100, 120]]);
    expect([0, 3, 4, 5, 6, 7].map(typedOffsets('groß x'))).toEqual([0, 3, 3, 4, 5, 6]);
  });

  it('goes through a paragraph as long as a book only once', { timeout: 60_000 }, () => {
    const start = performance.now();
    expect(paginate([block('action', 'word '.repeat(4_000_000))], P).pages.length).toBeGreaterThan(6000);
    expect(paginate([block('sceneHeading', 'groß '.repeat(40_000))], P).pages).toHaveLength(75);
    // About a second. Going through all of it for every page takes minutes.
    expect(performance.now() - start).toBeLessThan(20_000);
  });

  it('is fast enough for a 120-page script', () => {
    const blocks: ScriptBlock[] = [];
    while (blocks.length < 3000) {
      blocks.push(block('sceneHeading', 'INT. PLACE - DAY'), actionLines(3), block('character', 'ANNA'), dialogueLines(2), actionLines(2));
    }
    const cache = new Map();
    paginate(blocks, P, cache);
    const t = performance.now();
    const r = paginate(blocks, P, cache);
    const ms = performance.now() - t;
    expect(r.pages.length).toBeGreaterThan(100);
    expect(ms).toBeLessThan(200);
  });
});

describe('the end of a sentence', () => {
  const parts = (text: string) => {
    const ends = [0, ...sentenceEnds(text, 0, text.length)];
    return ends.map((from, i) => text.slice(from, ends[i + 1])).filter(Boolean);
  };
  it('is behind a dot, a question or an exclamation mark, with what closes behind them', () => {
    expect(parts('Go. Now! Why? He said “no.” So (what?) Well… Go; or not. Yes...')).toEqual(['Go. ', 'Now! ', 'Why? ', 'He said “no.” ', 'So (what?) ', 'Well… ', 'Go; ', 'or not. ', 'Yes...']);
  });
  it('is not behind a title, a letter or a number, and not where the sentence goes on', () => {
    expect(parts('Mr. Smith and Dr. No met J. R. Ewing at St. Mary’s. So am I. “What?” he asks. Pay 3.50 at 9.30. “Wait...” what?')).toEqual([
      'Mr. Smith and Dr. No met J. R. Ewing at St. Mary’s. ', 'So am I. ', '“What?” he asks. ', 'Pay 3.50 at 9.30. ', '“Wait...” what?',
    ]);
  });
});

describe('files made to hurt', () => {
  it('a line of 200,000 signs, of whatever kind, is laid out at once', () => {
    for (const type of ELEMENT_TYPES) {
      for (const sign of [' ', 'a', 'a ', '(', 'A (', '. ', '-', 'é', '😀']) {
        const text = `X${sign.repeat(200_000 / sign.length)}X`;
        const started = performance.now();
        sheets([{ element: 'character', runs: [{ text: 'ADA' }] }, { element: type, runs: [{ text }] }, { element: 'dialogue', runs: [{ text }] }], P, { title: text });
        expect(performance.now() - started, `${type}: ${JSON.stringify(sign)}`).toBeLessThan(1_000);
      }
    }
  });
});
