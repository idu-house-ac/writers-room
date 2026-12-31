// The page of a reading link and the list of these links: what depends on the window, the address and what this browser keeps.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE, FEATURE_PROFILE, sheets, type ReadLink, type SheetLine } from '@writers-room/shared';
import { openedText, readsText, stateText, withText } from '../src/components/readingLinks';
import { isNewVisit, isReadingPath, keyIn, loadPlace, loadSize, storePlace, storeVisit } from '../src/reading/kept';
import { fit, nextSize, NO_TRIM, PX_PER_INCH, SIZES } from '../src/reading/trim';

describe('the paper in a window', () => {
  const profile = FEATURE_PROFILE;

  it('is as large as it is when it has room, with its margins', () => {
    for (const width of [864, 1280, 2560]) expect(fit(profile, width)).toEqual({ trim: NO_TRIM, scale: 1 });
  });

  it('loses only its white margins on a phone, and its letters can be read', () => {
    const { trim, scale } = fit(profile, 390);
    const { fontSizePt, widthIn, heightIn, topIn, linesPerInch, charsPerInch } = profile.page;
    expect((widthIn - trim.left - trim.right) * PX_PER_INCH * scale).toBeCloseTo(390);
    expect(((fontSizePt * PX_PER_INCH) / 72) * scale).toBeGreaterThan(10);
    // Everything that stands on a sheet is inside, also the number of the page, (MORE) and a full title page.
    const word = (text: string): SheetLine['runs'] => [{ text }];
    const long = 'He goes on and on and does not stop for anybody in the whole wide world. '.repeat(60);
    const lines: SheetLine[] = [
      { element: 'sceneHeading', runs: word('INT. ROOM - DAY') },
      { element: 'character', runs: word('ADA') },
      { element: 'dialogue', runs: word(long) },
      { element: 'transition', runs: word('CUT TO:') },
      { element: 'action', runs: word(long) },
    ];
    const titlePage = { ...EMPTY_TITLE_PAGE, title: 'Title', authors: 'Ada', draft: 'Second\nThird\nFourth', date: 'May', contact: Array(10).fill('Contact').join('\n') };
    const all = sheets(lines, profile, { title: 'Title', titlePage }).sheets;
    const kinds = new Set<string>();
    for (const { rows } of all) {
      for (const { row, xIn, runs, kind } of rows) {
        kinds.add(kind);
        const width = runs.reduce((sum, { text }) => sum + text.length, 0) / charsPerInch;
        const top = topIn + row / linesPerInch;
        expect(xIn, kind).toBeGreaterThanOrEqual(trim.left);
        expect(xIn + width, kind).toBeLessThanOrEqual(widthIn - trim.right);
        expect(top, kind).toBeGreaterThanOrEqual(trim.top);
        expect(top + 1 / linesPerInch, kind).toBeLessThanOrEqual(heightIn - trim.bottom);
      }
    }
    expect([...kinds].sort()).toEqual(['contd', 'more', 'pageNumber', 'text', 'titlePage']);
  });

  it('never gets larger than on paper by itself, and fits into every window in between', () => {
    for (let width = 280; width < 864; width += 7) {
      const { trim, scale } = fit(profile, width);
      expect(scale).toBeLessThanOrEqual(1);
      expect((profile.page.widthIn - trim.left - trim.right) * PX_PER_INCH * scale).toBeLessThanOrEqual(width + 0.001);
    }
  });

  it('gets larger and smaller in steps, as far as they go', () => {
    expect([nextSize(1, 1), nextSize(1, -1), nextSize(1.07, 1), nextSize(1.07, -1)]).toEqual([1.15, 0.9, 1.15, 1]);
    expect([nextSize(SIZES[0], -1), nextSize(SIZES.at(-1)!, 1)]).toEqual([null, null]);
  });
});

describe('the address of a reading link', () => {
  it('is recognised, and nothing that a message has put behind it counts', () => {
    for (const path of ['/read', '/read/', '/read/abc', '/read/abc/def', '/READ/ABC']) expect(isReadingPath(path), path).toBe(true);
    for (const path of ['/', '/reader', '/readers/abc', '/projects/read']) expect(isReadingPath(path), path).toBe(false);
    expect(['/read/ab2', '/read/ab2.', '/read/ab2)', '/read/ab2%22', '/read/AB2', '/read/ab2/x', '/read', '/read/'].map(keyIn)).toEqual(['ab2', 'ab2', 'ab2', 'ab2', 'ab2', 'ab2', '', '']);
  });
});

describe('what the reading page keeps', () => {
  afterEach(() => vi.unstubAllGlobals());
  const storage = () => {
    const kept = new Map<string, string>();
    return { kept, getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => void kept.set(name, value) };
  };
  const key = `${'0'.repeat(31)}1${'s'.repeat(26)}`;

  it('is the place, under a name with which nobody can open the script', () => {
    const local = storage();
    vi.stubGlobal('localStorage', local);
    expect(loadPlace(key)).toBeNull();
    storePlace(key, { sheet: 31, part: 0.25 });
    expect(loadPlace(key)).toEqual({ sheet: 31, part: 0.25 });
    expect(JSON.stringify([...local.kept])).not.toContain('sss');
    for (const wrong of ['{', '7', '{"sheet":-1,"part":0}', '{"sheet":1}', '{"sheet":1,"part":3}', 'null']) {
      local.kept.set([...local.kept.keys()][0]!, wrong);
      expect(loadPlace(key), wrong).toBeNull();
    }
  });

  it('is nothing when the browser does not allow that', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } });
    storePlace(key, { sheet: 1, part: 0 });
    expect([loadPlace(key), loadSize()]).toEqual([null, null]);
  });

  it('tells one visit from the next', () => {
    vi.stubGlobal('sessionStorage', storage());
    const hour = 3_600_000;
    expect(isNewVisit(key)).toBe(true);
    storeVisit(key, 100 * hour);
    expect([isNewVisit(key, 101 * hour), isNewVisit(key, 107 * hour)]).toEqual([false, true]);
  });
});

describe('the list of reading links', () => {
  const now = new Date(2026, 5, 15, 12).getTime();
  const link = (more: Partial<ReadLink>) => ({ createdBy: { name: 'Ben' }, expiresAt: null, endedAt: null, stoppedBy: null, ...more }) as ReadLink;
  const day = new Date(2026, 5, 12, 12).toISOString();
  const shown = new Date(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  it('says how often one was opened, and never that it was read', () => {
    const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    expect(openedText({ opened: 0, openedAt: null }, now)).toBe('not opened yet');
    expect(openedText({ opened: 1, openedAt: ago(2) }, now)).toBe('opened once, 2 h ago');
    expect(openedText({ opened: 3, openedAt: ago(24) }, now)).toBe('opened 3 times, last yesterday');
  });

  it('says how long one works, or why it does not', () => {
    const says = (more: Partial<ReadLink>, at = now) => stateText(link(more), at);
    // Two days before its end: on that one it still works from the morning to the evening, for everybody.
    const end = new Date(2026, 5, 14, 12).toISOString();
    expect(says({ state: 'works', expiresAt: end })).toBe(`works until ${shown}`);
    expect(says({ state: 'works' })).toBe('works until you stop it');
    expect(says({ state: 'over', expiresAt: end, endedAt: end })).toBe(`worked until ${shown}`);
    expect(says({ state: 'stopped', endedAt: day, stoppedBy: { name: 'Ada' } })).toBe(`stopped by Ada ${shown}`);
    expect(says({ state: 'maker', endedAt: day })).toBe(`ended ${shown}, because Ben was no longer an Owner`);
    expect(says({ state: 'backup', endedAt: day })).toBe(`ended ${shown}, when a backup was put back`);
    expect(says({ state: 'broken' })).toBe('does not work any more. Make a new one');
    // In another year the day alone does not say enough.
    const withYear = new Date(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    expect(says({ state: 'stopped', endedAt: day, stoppedBy: { name: 'Ada' } }, new Date(2027, 0, 2).getTime())).toBe(`stopped by Ada ${withYear}`);
    expect(openedText({ opened: 1, openedAt: day }, new Date(2027, 5, 15).getTime())).toBe(`opened once, ${withYear}`);
  });

  it('says what somebody reads, and not once more for whom it is', () => {
    expect(readsText({ draft: null })).toBe('Always the newest script');
    expect(readsText({ draft: { name: 'Second draft', createdAt: day } })).toBe('Second draft');
    expect(readsText({ draft: { name: 'Sent to Dana Reed', createdAt: day } }, now)).toBe(`The script as it was on ${shown}`);
  });

  it('only mentions what is not the usual', () => {
    expect(withText({ titlePage: true, watermark: null, buttons: true })).toBe('');
    expect(withText({ titlePage: false, watermark: 'Dana', buttons: false })).toBe('Without the title page · “Dana” across every page · no buttons for downloading and printing');
  });
});
