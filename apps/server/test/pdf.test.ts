// The PDF, read back with a reader that has nothing to do with the program that wrote it.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { EMPTY_TITLE_PAGE, getProfile, MOST_PAGES, sheets, type ElementType, type ProjectDetail, type SheetLine, type SheetRow } from '@writers-room/shared';
import { runsText, type MarkName, type TextRun } from '@writers-room/shared/script';
import { makePdf, Press } from '../src/pdf';
import { piecesOf } from '../src/pdf/fonts';
import type { Customer } from '../src/pdf/press';
import { addMember, createTestApp, makeUser, type TestContext, type TestUser } from './helpers';

const line = (element: ElementType, text: string, ...marks: MarkName[]): SheetLine => ({ element, runs: [{ text, ...(marks.length && { marks }) }] });
const setup = { formatProfile: 'feature' } as const;
const profile = getProfile(setup);

/** What the reader finds: every piece of text with its place in points, from the left edge and from the foot of the paper. */
async function readBack(pdf: Buffer) {
  const document = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= document.numPages; i++) {
    const page = await document.getPage(i);
    const { items } = await page.getTextContent();
    pages.push(items.flatMap((item) => ('str' in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, width: item.width }] : [])));
  }
  return { document, pages };
}
const wordsOf = async (pdf: Buffer) => (await readBack(pdf)).pages.map((items) => items.map(({ text }) => text).join('\n'));
const bookmarks = async (document: PDFDocumentProxy) =>
  Promise.all(((await document.getOutline()) ?? []).map(async ({ title, dest }) => {
    const [page, kind, x, y] = dest as unknown as [never, { name: string }, number, number];
    return { title, page: (await document.getPageIndex(page)) + 1, kind: kind.name, x, y };
  }));

/** An invented script with everything in it. */
const script: SheetLine[] = Array.from({ length: 60 }, (_, i) => [
  line('sceneHeading', `int. office ${i + 1} - night`),
  line('action', 'The rain has stopped. Water runs down the windows, and the lights of the last bus move over the ceiling. Nobody has noticed that the door is open. '.repeat(2).trim()),
  line('character', 'Ada (V.O.)'),
  line('parenthetical', 'quietly'),
  line('dialogue', 'You said that you would be back before midnight. I have counted every hour. Then I stopped counting, and that was better.'),
  line('transition', 'Cut to:'),
]).flat();

describe('a PDF', () => {
  it('has the same pages as the script, and every letter stands where it should', async () => {
    const titlePage = { ...EMPTY_TITLE_PAGE, authors: 'Ada Example' };
    const pdf = await makePdf({ title: 'Night Office', lines: script, titlePage, setup }, { sceneNumbers: true });
    const { document, pages } = await readBack(pdf);
    const { sheets: expected, result } = sheets(script, profile, { title: 'Night Office', titlePage, sceneNumbers: true });
    expect(document.numPages).toBe(result.pages.length + 1);
    expect(result.pages.length).toBeGreaterThan(15);

    /** Where a row begins, in points, and how long it is. */
    const placeOf = ({ row, xIn, runs }: SheetRow) => ({ text: runsText(runs), x: xIn * 72, y: 792 - (72 + 12 * row + 8.637), width: 7.2 * runsText(runs).length });
    expected.forEach(({ rows }, i) => {
      const wanted = rows.map(placeOf);
      const found = pages[i]!;
      expect(found.map(({ text }) => text)).toEqual(wanted.map(({ text }) => text));
      found.forEach((item, at) => {
        expect(item.x).toBeCloseTo(wanted[at]!.x, 2);
        expect(item.y).toBeCloseTo(wanted[at]!.y, 2);
        expect(item.width).toBeCloseTo(wanted[at]!.width, 2);
      });
    });
    const { info } = await document.getMetadata();
    expect(info).toMatchObject({ Title: 'Night Office', Author: 'Ada Example', Language: 'en-US' });
  });

  it('has a list of the scenes that leads to each of them', async () => {
    const { document } = await readBack(await makePdf({ title: 'x', lines: script, titlePage: { ...EMPTY_TITLE_PAGE, title: 'x' }, setup }));
    const found = await bookmarks(document);
    expect(found).toHaveLength(60);
    expect(found[0]).toEqual({ title: 'INT. OFFICE 1 - NIGHT', page: 2, kind: 'XYZ', x: 0, y: 792 - 60 });
    const { sheets: expected } = sheets(script, profile, { title: 'x' });
    expected.forEach(({ number, scenes }) => scenes.forEach(({ heading, row }) => expect(found.find(({ title }) => title === heading)).toMatchObject({ page: number! + 1, x: 0, y: 792 - 72 - 12 * (row - 1) })));
  });

  it('gives two places to "fi" and "ff" in italics', async () => {
    const { pages } = await readBack(await makePdf({ title: 'x', lines: [{ element: 'action', runs: [{ text: 'The ' }, { text: 'office staff', marks: ['italic'] }, { text: ' waits.' }] }], titlePage: null, setup }));
    expect(pages[0]!.map(({ text, x }) => [text, Math.round((x - 108) / 7.2)])).toEqual([
      ['The', 0],
      ['office staff', 4],
      ['waits.', 17],
    ]);
  });

  it('has the letters that Courier Prime lacks, and does not end on signs that nobody has', async () => {
    const [words] = await wordsOf(await makePdf({ title: 'x', lines: [line('action', 'Adéọlá, Ṣadé and Mỹ pay ₦500. Привет! Καλημέρα. 😀'), line('action', 'One \ue000 sign that nobody has \u{10ffff}.', 'bold', 'italic')], titlePage: null, setup }));
    for (const word of ['Adéọlá', 'Ṣadé', 'Mỹ', '₦500', 'Привет', 'Καλημέρα', 'sign']) expect(words!.replace(/\n/g, '')).toContain(word);
  });

  it('has a name across every page that is not in the way of the text', async () => {
    const lines = script.slice(0, 40);
    const plain = await makePdf({ title: 'x', lines, titlePage: null, setup });
    const marked = await makePdf({ title: 'x', lines, titlePage: null, setup }, { watermark: 'Dana Reed' });
    expect(await wordsOf(marked)).toEqual(await wordsOf(plain));
    const text = marked.toString('latin1');
    // One drawing for the whole file, used on every page.
    expect(text.match(/\/Subtype \/Form/g)).toHaveLength(1);
    expect(text.match(/\/Watermark \d+ 0 R/g)).toHaveLength((await readBack(marked)).document.numPages);
    expect(plain.toString('latin1')).not.toContain('/Watermark');
  });

  it('can be made of an empty script', async () => {
    expect((await readBack(await makePdf({ title: 'x', lines: [], titlePage: null, setup }))).document.numPages).toBe(1);
    // Only its title page, and no empty one behind it.
    expect(await wordsOf(await makePdf({ title: 'x', lines: [line('action', '')], titlePage: { ...EMPTY_TITLE_PAGE, title: 'Night Office' }, setup }))).toEqual(['Night Office']);
  });

  it('does not keep everybody waiting for signs and pieces that nobody writes', async () => {
    const signs = [`e${'\u0301'.repeat(200_000)}`, `👩${'\u200d👩'.repeat(200_000)}`];
    const pieces = Array.from({ length: 200_000 }, (_, i): TextRun => ({ text: 'ab ', marks: i % 2 ? ['bold'] : [] }));
    for (const runs of [[{ text: signs[0]! }], [{ text: signs[1]! }], pieces]) {
      const begin = performance.now();
      const { sheets: all } = sheets([{ element: 'action', runs }], getProfile(setup), { title: 'x' });
      all.forEach((sheet) => sheet.rows.forEach((row) => row.runs.forEach(({ text }) => piecesOf(text))));
      expect(performance.now() - begin).toBeLessThan(3000);
    }
    expect(piecesOf(signs[0]!)).toMatchObject([{ cells: 1 }]);
    // Families and flags with many parts stay what they are.
    for (const sign of ['👩🏽‍❤️‍💋‍👨🏿', '🏴󠁧󠁢󠁷󠁬󠁳󠁿']) expect(piecesOf(sign)[0]!.text).toBe(sign);
  });

  it('is refused for a script that is longer than any script', async () => {
    const page = line('action', 'x'.repeat(54 * 60));
    const lines = Array.from({ length: MOST_PAGES + 1 }, () => page);
    await expect(makePdf({ title: 'x', lines, titlePage: null, setup })).rejects.toMatchObject({ status: 422, code: 'too_long', message: expect.stringContaining('1,000 pages') as string });
  });
});

describe('the queue for PDFs', () => {
  const nobodyLeaves = new AbortController().signal;
  /** Everybody is somebody else. */
  let people = 0;
  const a = (kind: Customer['kind']): Customer => ({ kind, id: String(people++) });
  /** Work that goes on until it is told to end. */
  const held = () => {
    let end = () => {};
    const done = new Promise<void>((resolve) => (end = resolve));
    return { work: () => done, end };
  };

  it('makes one at a time, and members come before readers', async () => {
    const press = new Press();
    const order: string[] = [];
    const first = held();
    const all = [press.run(a('member'), nobodyLeaves, first.work)];
    for (const [who, name] of [['reader', 'r1'], ['member', 'm1'], ['reader', 'r2'], ['member', 'm2']] as const) all.push(press.run(a(who), nobodyLeaves, async () => void order.push(name)));
    first.end();
    await Promise.all(all);
    expect(order).toEqual(['m1', 'm2', 'r1', 'r2']);
  });

  it('forgets whoever has gone away, and goes on after a failure', async () => {
    const press = new Press();
    const first = held();
    const running = press.run(a('member'), nobodyLeaves, first.work);
    const leaver = new AbortController();
    let begun = false;
    const left = press.run(a('member'), leaver.signal, async () => void (begun = true));
    const broken = press.run(a('member'), nobodyLeaves, async () => Promise.reject(new Error('ink')));
    const last = press.run(a('member'), nobodyLeaves, async () => 'last');
    leaver.abort();
    await expect(left).rejects.toMatchObject({ code: 'gone_away' });
    first.end();
    await running;
    await expect(broken).rejects.toThrow('ink');
    expect([await last, begun]).toEqual(['last', false]);
  });

  it('has a place for members when many readers wait', async () => {
    const press = new Press(4, 2);
    const first = held();
    const all = [press.run(a('reader'), nobodyLeaves, first.work), press.run(a('reader'), nobodyLeaves, async () => {}), press.run(a('reader'), nobodyLeaves, async () => {})];
    expect(() => press.run(a('reader'), nobodyLeaves, async () => {})).toThrow(/busy/);
    all.push(press.run(a('member'), nobodyLeaves, async () => {}), press.run(a('member'), nobodyLeaves, async () => {}));
    expect(() => press.run(a('member'), nobodyLeaves, async () => {})).toThrow(/busy/);
    first.end();
    await Promise.all(all);
    await press.run(a('reader'), nobodyLeaves, async () => {});
  });

  it('gives one person three places, however many projects they are in', async () => {
    const press = new Press();
    const [mine, first] = [a('member'), held()];
    const all = [press.run(mine, nobodyLeaves, first.work), press.run(mine, nobodyLeaves, async () => {}), press.run({ ...mine }, nobodyLeaves, async () => {})];
    expect(() => press.run(mine, nobodyLeaves, async () => {})).toThrow('Your other PDFs are still being made.');
    all.push(press.run(a('member'), nobodyLeaves, async () => {}), press.run({ ...mine, kind: 'reader' }, nobodyLeaves, async () => {}));
    first.end();
    await Promise.all(all);
    await press.run(mine, nobodyLeaves, async () => {});
  });
});

describe('downloading a script', () => {
  let ctx: TestContext;
  let owner: TestUser;
  let project: ProjectDetail;
  const get = (query: string, user = owner) => ctx.app.inject({ url: `/api/projects/${project.id}/export?${query}`, headers: { cookie: user.cookie } });

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = await makeUser(ctx, 'owner@example.com', 'Olive');
    const made = await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: owner.cookie }, payload: { title: 'Night: Office', formatProfile: 'feature', lines: script.map((row, i) => ({ id: `l${i}`, ...row })), titlePage: { ...EMPTY_TITLE_PAGE, title: 'Nächte im Büro', draft: 'Second draft' } } });
    project = made.json().project as ProjectDetail;
  });
  afterAll(() => ctx.close());

  it('gives everybody in the project a PDF with as many pages as the list of projects says', async () => {
    const reader = await makeUser(ctx, 'reader@example.com', 'Rio', 'guest');
    await addMember(ctx, project.id, reader.id, 'reader');
    const res = await get('format=pdf', reader);
    expect([res.statusCode, res.headers['content-type'], res.headers['cache-control']]).toEqual([200, 'application/pdf', 'no-store']);
    // Without the title page it still has the title from there. What the project is called may be meant only for those who write.
    const name = `attachment; filename="N_chte im B_ro - Second draft.pdf"; filename*=UTF-8''N%C3%A4chte%20im%20B%C3%BCro%20-%20Second%20draft.pdf`;
    expect(res.headers['content-disposition']).toBe(name);
    const { document } = await readBack(res.rawPayload);
    expect([document.numPages, (await document.getMetadata()).info]).toEqual([project.pageCount, expect.objectContaining({ Title: 'Nächte im Büro' })]);
    const whole = await get('format=pdf&titlePage=1&watermark=Dana%20Reed', reader);
    expect((await readBack(whole.rawPayload)).document.numPages).toBe(project.pageCount + 1);
    expect(whole.headers['content-disposition']).toBe(name);
    expect((await get(`format=pdf&watermark=${encodeURIComponent('漢字')}`, reader)).json().error.message).toContain('Write it in Latin letters.');
  });

  it('gives nothing to somebody who is removed while they wait for their turn', async () => {
    const cara = await makeUser(ctx, 'cara@example.com', 'Cara');
    await addMember(ctx, project.id, cara.id, 'reader');
    const spy = vi.spyOn(Press.prototype, 'run');
    await get('format=pdf');
    const press = spy.mock.contexts[0] as Press;
    let end = () => {};
    const held = press.run({ kind: 'member', id: 'x' }, new AbortController().signal, () => new Promise<void>((resolve) => (end = resolve)));
    const waiting = get('format=pdf', cara);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    spy.mockRestore();
    await ctx.db.query('delete from project_members where user_id = $1', [cara.id]);
    end();
    await held;
    expect((await waiting).statusCode).toBe(404);
  });

  it('gives the other kinds of files under the same name', async () => {
    const sign = { fdx: '<FinalDraft DocumentType="Script"', fountain: 'Title: Nächte im Büro', txt: '     Nächte im Büro' };
    for (const kind of ['fdx', 'fountain', 'txt'] as const) {
      const res = await get(`format=${kind}&titlePage=1`);
      expect([res.statusCode, res.headers['cache-control'], res.headers['content-disposition']], kind).toEqual([200, 'no-store', expect.stringContaining(`N%C3%A4chte%20im%20B%C3%BCro%20-%20Second%20draft.${kind}`)]);
      expect(res.body, kind).toContain('The rain has stopped.');
      expect(res.body, kind).toContain(sign[kind]);
    }
  });

  it('gives a version to those who may see the history, and none of another project', async () => {
    const [writer, reader, stranger] = [await makeUser(ctx, 'writer@example.com'), await makeUser(ctx, 'reader2@example.com', 'Rae', 'guest'), await makeUser(ctx, 'stranger@example.com')];
    await addMember(ctx, project.id, writer.id, 'writer');
    await addMember(ctx, project.id, reader.id, 'reader');
    const versionOf = async (id: string) => {
      const { rows } = await ctx.db.query<{ id: string }>('select id from snapshots where project_id = $1', [id]);
      return rows[0]!.id;
    };
    await ctx.app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, headers: { cookie: owner.cookie }, payload: { name: 'First draft' } });
    const version = await versionOf(project.id);
    const res = await get(`format=pdf&version=${version}`, writer);
    expect([res.statusCode, res.headers['content-disposition']]).toEqual([200, expect.stringContaining('"N_chte im B_ro - First draft.pdf"')]);
    for (const kind of ['pdf', 'txt']) expect((await get(`format=${kind}&version=${version}`, reader)).statusCode, kind).toBe(403);
    expect((await get('format=pdf', stranger)).statusCode).toBe(404);

    const other = (await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: stranger.cookie }, payload: { title: 'Other', formatProfile: 'feature' } })).json().project as ProjectDetail;
    await ctx.app.inject({ method: 'POST', url: `/api/projects/${other.id}/snapshots`, headers: { cookie: stranger.cookie }, payload: { name: 'Theirs' } });
    for (const wrong of [await versionOf(other.id), 'abc', '']) expect((await get(`format=pdf&version=${wrong}`)).statusCode).toBe(404);
  });

  it('is named by the day that it is for whoever gets it', async () => {
    const plain = (await ctx.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: owner.cookie }, payload: { title: 'Plain', formatProfile: 'feature' } })).json().project as ProjectDetail;
    const { rows } = await ctx.db.query<{ id: string }>(`insert into snapshots (project_id, content, content_hash, kind, created_at) values ($1, '[]', 'x', 'auto', '2026-12-31T00:21:28Z') returning id`, [plain.id]);
    const nameOf = async (query: string) => {
      const res = await ctx.app.inject({ url: `/api/projects/${plain.id}/export?format=pdf&${query}`, headers: { cookie: owner.cookie } });
      return /filename="([^"]*)"/.exec(res.headers['content-disposition'] as string)![1];
    };
    expect(await nameOf('day=2026-12-30')).toBe('Plain - 2026-12-30.pdf');
    expect(await nameOf(`day=2026-12-30%2016.21&version=${rows[0]!.id}`)).toBe('Plain - 2026-12-30 16.21.pdf');
    expect(await nameOf(`version=${rows[0]!.id}`)).toBe('Plain - 2026-12-31.pdf');
    expect(await nameOf('day=..%2F..%2Fetc')).toBe(`Plain - ${new Date().toISOString().slice(0, 10)}.pdf`);
  });

  it('says what is wrong with what was asked for', async () => {
    expect((await get('format=doc')).statusCode).toBe(400);
    const long = await get(`format=pdf&watermark=${'x'.repeat(61)}`);
    expect([long.statusCode, long.json().error.message]).toEqual([400, 'Use at most 60 characters for the name across the pages.']);
    expect((await ctx.app.inject({ method: 'HEAD', url: `/api/projects/${project.id}/export?format=pdf`, headers: { cookie: owner.cookie } })).statusCode).toBe(404);
  });
});
