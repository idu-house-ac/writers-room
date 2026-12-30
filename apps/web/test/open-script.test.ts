// @vitest-environment jsdom
// A script that is open in a page: what the page says about saving, and what becomes of words that
// were written without a connection. The server is the real Hocuspocus, with no network in between;
// what the server of Writers Room does on top of it is tested over there.
import 'fake-indexeddb/auto';
import { Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE, PAGE_RULES, type CurrentUser, type LiveHello, type LiveMessage, type LiveRefusal, type ProjectDetail, type Role, type TitlePage } from '@writers-room/shared';
import { Pen, ScriptDoc, newLineId, runsText, type ScriptLine } from '@writers-room/shared/script';
import { BrowserCopy, keptScripts, leaveBrowser, strayCopies, type Unsent } from '../src/editor/browserCopy';
import { OpenScript, changedByBoth, contentsOf, titleChangedByBoth, unsentWords, type Notice } from '../src/editor/collab';
import { clearCopies } from '../src/components/leftCopies';
import { LEAVING, afterTheLastPerson, readyToLeave } from '../src/lib/signOut';
import { random } from './simulate';

const PROJECT = '11111111-2222-4333-8444-555555555555';
const until = async (what: () => unknown, ms = 4_000) => {
  for (const end = performance.now() + ms; !(await what()); await new Promise((r) => setTimeout(r, 5))) if (performance.now() > end) throw new Error(`Waited in vain for ${what}`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reads = (script: ScriptDoc) => script.lines.map((line) => runsText(line.runs));

/** Everything that the page asks the server for besides the script itself. */
let asked: { path: string; body: { lines?: ScriptLine[]; titlePage?: TitlePage | null; update?: string } }[];
/** The edition that the server has, as far as it says so. */
let current: string | null;
/** Whether pages can reach the server. */
let cut: boolean;
/** Whether connections are made on which nothing gets through. */
let silent: boolean;
/** How many milliseconds a message takes. */
let distance: number;
let sockets: Set<Socket>;
/** When pages have tried to reach it. */
let tries: number[];

/** Both ends of a connection. */
class Socket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 0;
  binaryType = '';
  private client: ReturnType<Hocuspocus['handleConnection']> | null = null;

  constructor() {
    super();
    tries.push(Date.now());
    setTimeout(() => {
      if (cut) return this.gone(1006);
      this.readyState = 1;
      sockets.add(this);
      if (silent) return this.dispatchEvent(new Event('open'));
      const page = this;
      const end = {
        get readyState() {
          return page.readyState;
        },
        send: (data: Uint8Array) => void setTimeout(() => this.readyState === 1 && this.dispatchEvent(new MessageEvent('message', { data: new Uint8Array(data).buffer })), distance),
        close: (code?: number) => this.gone(code ?? 1000),
      };
      this.client = office.live.handleConnection(end as never, new Request('http://localhost/collab'), {});
      this.dispatchEvent(new Event('open'));
    });
  }

  send(data: Uint8Array): void {
    const copy = new Uint8Array(data);
    setTimeout(() => this.readyState === 1 && this.client?.handleMessage(copy), distance);
  }

  close(): void {
    this.gone(1000);
  }

  gone(code: number): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    sockets.delete(this);
    this.client?.handleClose({ code, reason: '' } as never);
    setTimeout(() => this.dispatchEvent(Object.assign(new Event('close'), { code, reason: '' })));
  }
}

/** The other side. */
class Office {
  readonly live: Hocuspocus;
  /** The numbers that pages have told, and whether they are answered at once. */
  readonly marks: number[] = [];
  storing = true;
  refusal: LiveRefusal | 'not now' | null = null;
  readonly hellos: LiveHello[] = [];

  constructor() {
    this.live = new Hocuspocus({
      quiet: true,
      onAuthenticate: async ({ token }) => {
        this.hellos.push(JSON.parse(token) as LiveHello);
        if (this.refusal) throw this.refusal === 'not now' ? new Error() : Object.assign(new Error(), { reason: this.refusal });
      },
      onStateless: async ({ payload, connection }) => {
        const { mark } = JSON.parse(payload) as { mark: number };
        this.marks.push(mark);
        if (this.storing) connection.sendStateless(JSON.stringify({ type: 'saved', upTo: mark } satisfies LiveMessage));
      },
      // The script stays here when nobody has it open.
      beforeUnloadDocument: async () => {
        throw new Error();
      },
    });
  }

  say(message: LiveMessage): void {
    this.live.documents.get(PROJECT)!.broadcastStateless(JSON.stringify(message));
  }

  /** Somebody else in the script. */
  async colleague(work: (pen: Pen, script: ScriptDoc) => void): Promise<ScriptDoc> {
    const direct = await this.live.openDirectConnection(PROJECT);
    const script = new ScriptDoc(direct.document as unknown as Y.Doc);
    await direct.transact(() => work(new Pen(script), script));
    return script;
  }

  async reads(): Promise<string[]> {
    return reads(await this.colleague(() => undefined));
  }
}
let office: Office;

const ann = { id: 'ann', email: 'ann@example.com', name: 'Ann', avatarUrl: null, colour: '#123456' } as CurrentUser;
const ben: CurrentUser = { ...ann, id: 'ben', email: 'ben@example.com', name: 'Ben' };
const opened: OpenScript[] = [];
async function openPage({ role = 'writer', edition = 'one', user = ann }: { role?: Role; edition?: string; user?: CurrentUser } = {}) {
  const page = await OpenScript.open({ id: PROJECT, title: 'Night Shift', edition, formatProfile: 'tv_single', myRole: role } as ProjectDetail, user);
  opened.push(page);
  const notices: Notice[] = [];
  const deaf = page.onNotice((notice) => notices.push(notice));
  const pen = new Pen(page.script);
  /** Writes at the end of the line with this number, or a new line below the last one. */
  const write = (text: string, line?: number) =>
    page.script.doc.transact(() => {
      const { lines } = page.script;
      if (line === undefined) pen.rewrite([...page.script.version(), { id: newLineId(), element: 'action', runs: [{ text }] }]);
      else pen.rewrite(page.script.version().map((l, i) => (i === line ? { ...l, runs: [{ text: runsText(lines[i]!.runs) + text }] } : l)));
    });
  return Object.assign(page, { notices, deaf, write, status: () => page.state.status });
}
/** The tab is closed. */
const leave = async (page: OpenScript) => {
  opened.splice(opened.indexOf(page), 1);
  page['close']();
  await pause(30);
};
/** The tab shows something else of Writers Room. */
const goElsewhere = async (page: Awaited<ReturnType<typeof openPage>>) => {
  opened.splice(opened.indexOf(page), 1);
  page.deaf();
  page.destroy();
  await pause(30);
};
const lose = async (page: OpenScript) => {
  cut = true;
  for (const socket of [...sockets]) socket.gone(1006);
  await until(() => page.state.status === 'offline');
};
/** How the pages of a browser know of each other. */
class Locks {
  private readonly names = new Set<string>();
  private readonly queues = new Map<string, Promise<void>>();
  /** Whoever wants the same one waits until it is free. */
  request(name: string, work: () => Promise<void>): Promise<void> {
    const mine = (this.queues.get(name) ?? Promise.resolve()).then(() => {
      this.names.add(name);
      return work().finally(() => this.names.delete(name));
    });
    this.queues.set(name, mine.catch(() => undefined));
    return mine;
  }
  query = async () => ({ held: [...this.names].map((name) => ({ name })) });
}
/** So long that it is not a part of writing together any more. */
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  asked = [];
  current = 'one';
  cut = false;
  silent = false;
  distance = 0;
  sockets = new Set();
  tries = [];
  office = new Office();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  vi.stubGlobal('WebSocket', Socket);
  Object.defineProperty(navigator, 'locks', { value: new Locks(), configurable: true });
  vi.stubGlobal('fetch', async (path: string, init: { body: string }) => {
    const edition = /editions\/(\w+)$/.exec(path)?.[1];
    if (edition && !current) throw new TypeError('Failed to fetch');
    if (edition) return new Response(JSON.stringify({ current: edition === current }), { status: 200 });
    asked.push({ path, body: JSON.parse(init.body) as never });
    return new Response(JSON.stringify({ kept: true }), { status: 200 });
  });
});
afterEach(async () => {
  for (const page of [...opened]) await leave(page);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
  localStorage.clear();
});

describe('what a page says about saving', () => {
  it('says "Saved" only when the server has stored everything that was written in it', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.storing = false;
    page.write('Rain.');
    expect(page.status()).toBe('saving');
    expect(page.unsaved).toBe(true);
    await until(() => office.marks.at(-1)! > 0);
    const first = office.marks.at(-1)!;
    page.write(' Heavy rain.', 0);
    office.say({ type: 'saved', upTo: first });
    await until(() => office.marks.at(-1)! > first);
    expect(page.status()).toBe('saving');
    expect(page.unsent()).toBe('Rain. Heavy rain.');
    office.say({ type: 'saved', upTo: office.marks.at(-1)! });
    await until(() => page.status() === 'saved');
    expect([page.unsaved, page.unsent()]).toEqual([false, '']);
    expect(await office.reads()).toEqual(['Rain. Heavy rain.']);
  });

  it('does not count what others write', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.storing = false;
    await office.colleague((pen, script) => pen.rewrite([...script.version(), { id: newLineId(), element: 'action', runs: [{ text: 'From Ben.' }] }]));
    await until(() => page.script.lines.length === 1);
    expect(page.status()).toBe('saved');
  });

  it('says so when the server cannot store it, until it can', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.storing = false;
    page.write('Rain.');
    await until(() => office.marks.at(-1)! > 0);
    office.say({ type: 'store-failed' });
    await until(() => page.status() === 'not-saved');
    page.write(' More.', 0);
    expect(page.status()).toBe('not-saved');
    await until(() => office.marks.length > 2);
    office.say({ type: 'saved', upTo: office.marks.at(-1)! });
    await until(() => page.status() === 'saved');
  });

  it('follows a change of role', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.say({ type: 'role', role: 'reader' });
    await until(() => page.status() === 'readonly');
    expect(page.state.editable).toBe(false);
    office.say({ type: 'role', role: 'writer' });
    await until(() => page.status() === 'saved');
    expect(page.state.editable).toBe(true);
  });

  it.each([['with', true], ['without', false]])('asks before the tab is closed only when words would be lost with it (%s a copy in this browser)', async (_how, kept) => {
    const closing = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented ? 'asks' : 'closes';
    };
    if (!kept) vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
    try {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      expect(closing()).toBe('closes');
      office.storing = false;
      page.write('Rain.');
      expect(closing()).toBe(kept ? 'closes' : 'asks');
      await until(() => office.marks.at(-1)! > 0);
      // Over the script stands that they are sent as soon as somebody has signed in again.
      office.say({ type: 'ended', reason: 'signed-out' });
      await until(() => page.status() === 'ended');
      expect(closing()).toBe(kept ? 'closes' : 'asks');
      page.reconnect();
      office.storing = true;
      await until(() => page.status() === 'saved');
      expect(closing()).toBe('closes');
      // Over this one stands that they should copy them and then reload the page.
      office.storing = false;
      page.write(' More.', 0);
      page.end('other-person');
      expect(closing()).toBe('closes');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('cannot be written in before there is something to show', async () => {
    cut = true;
    const page = await openPage();
    await pause(30);
    expect(page.state).toMatchObject({ status: 'connecting', loaded: false, editable: false });
  });
});

describe('while a letter is being composed', () => {
  /** The script with "Rain." in it, in front of somebody who has pressed the key for an accent. */
  const inTheMiddle = async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    const keyboard = { composing: true };
    vi.spyOn(page.binding, 'composing', 'get').mockImplementation(() => keyboard.composing);
    return { page, keyboard };
  };
  const colleague = (text: string) => office.colleague((pen, script) => pen.rewrite([...script.version(), { id: newLineId(), element: 'action', runs: [{ text }] }]));

  it('what others write waits, and what is written here does not', async () => {
    const { page, keyboard } = await inTheMiddle();
    await colleague('One.');
    page.write(' In the caf´', 0);
    await colleague('Two.');
    await pause(150);
    expect(reads(page.script)).toEqual(['Rain. In the caf´']);
    expect(await office.reads()).toEqual(['Rain. In the caf´', 'One.', 'Two.']);
    keyboard.composing = false;
    await until(() => page.script.lines.length === 3);
    expect(reads(page.script)).toEqual(['Rain. In the caf´', 'One.', 'Two.']);
    await colleague('Three.');
    await until(() => page.script.lines.length === 4);
    await until(() => page.status() === 'saved');
  });

  it('the carets of others wait as well', async () => {
    const { page, keyboard } = await inTheMiddle();
    const other = await openPage();
    await until(() => other.status() === 'saved');
    const sees = () => [...page.provider.awareness!.getStates().values()].some((state) => state.caret === 'here');
    other.provider.awareness!.setLocalState({ caret: 'here' });
    await pause(100);
    expect(sees()).toBe(false);
    keyboard.composing = false;
    await until(sees);
  });

  it('nobody waits for longer than ten seconds', async () => {
    const { page, keyboard } = await inTheMiddle();
    await colleague('One.');
    await pause(100);
    later(9_000);
    await pause(100);
    expect(reads(page.script)).toEqual(['Rain.']);
    later(1_001);
    await until(() => page.script.lines.length === 2);
    // From then on the page is patient again only with the next letter.
    await colleague('Two.');
    await until(() => page.script.lines.length === 3);
    keyboard.composing = false;
    await pause(150);
    keyboard.composing = true;
    await colleague('Three.');
    await pause(100);
    expect(page.script.lines).toHaveLength(3);
  });

  it('what this person may do is told at once, and nothing that waited comes in after the end', async () => {
    const { page, keyboard } = await inTheMiddle();
    await colleague('One.');
    page.write(' In the caf´', 0);
    // "Saved" does not have to wait either.
    await until(() => page.status() === 'saved');
    office.say({ type: 'role', role: 'reader' });
    await until(() => page.role === 'reader');
    office.say({ type: 'ended', reason: 'no-access' });
    await until(() => page.state.refusal === 'no-access');
    keyboard.composing = false;
    await pause(150);
    expect(reads(page.script)).toEqual(['Rain. In the caf´']);
  });

  it('nothing is lost when the connection is, too', async () => {
    const { page, keyboard } = await inTheMiddle();
    await colleague('One.');
    // These words are on their way when the connection breaks, and never arrive.
    page.write(' In the café.', 0);
    await lose(page);
    cut = false;
    page.reconnect();
    // The server gets them now, together with what is written next.
    await until(() => sockets.size);
    page.write(' Nobody is there.', 0);
    await until(async () => (await office.reads())[0] === 'Rain. In the café. Nobody is there.');
    await pause(100);
    // What it has said itself is not in the page yet.
    expect([page.status(), reads(page.script)]).toEqual(['offline', ['Rain. In the café. Nobody is there.']]);
    // And what it has said on a connection that is gone by now does not count.
    await lose(page);
    keyboard.composing = false;
    await pause(150);
    expect(page.status()).toBe('offline');
    cut = false;
    page.reconnect();
    await until(() => page.status() === 'saved');
    const both = ['Rain. In the café. Nobody is there.', 'One.'];
    expect([reads(page.script), await office.reads()]).toEqual([both, both]);
  });
});

describe('without a connection', () => {
  it('keeps what is written and sends it when the connection is back', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write(' In the dark.', 0);
    expect(page.state).toMatchObject({ status: 'offline', editable: true, kept: true });
    cut = false;
    page.reconnect();
    await until(() => page.status() === 'saved');
    expect(await office.reads()).toEqual(['Rain. In the dark.']);
    expect(page.notices).toEqual([]);
  });

  it('has the words again after the page was closed, and sends them then', async () => {
    const before = await openPage();
    before.write('Rain.');
    await until(() => before.status() === 'saved');
    await lose(before);
    before.write(' In the dark.', 0);
    await pause(50);
    await leave(before);
    const page = await openPage();
    expect(page.state).toMatchObject({ loaded: true, editable: true });
    expect(reads(page.script)).toEqual(['Rain. In the dark.']);
    cut = false;
    page.reconnect();
    await until(() => page.status() === 'saved');
    expect(await office.reads()).toEqual(['Rain. In the dark.']);
  });

  it.each(['and stayed in the page', 'and had closed the page in the meantime'])('tells somebody who comes back that a colleague changed the same line (%s)', async (how) => {
    let page = await openPage();
    page.write('Rain.');
    page.write('A door.');
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write(' In the dark.', 0);
    await office.colleague((pen, script) => pen.rewrite(script.version().map((line, i) => (i ? line : { ...line, runs: [{ text: 'Rain. All day.' }] }))));
    await pause(50);
    if (how.includes('closed')) {
      await leave(page);
      page = await openPage();
    }
    later(60_000);
    cut = false;
    page.reconnect();
    await until(() => page.notices.length);
    expect(page.notices).toEqual([
      { text: 'While you were offline, somebody else changed one line that you changed too. The script has the changes of both of you, so please read it again. Your own copy is in History.', inHistory: true },
    ]);
    expect(asked.map(({ path, body }) => [path, body.lines!.map((line) => runsText(line.runs))])).toEqual([[`/api/projects/${PROJECT}/snapshots/own`, ['Rain. In the dark.', 'A door.']]]);
    const [first] = reads(page.script);
    expect(first).toContain('In the dark.');
    expect(first).toContain('All day.');
  });

  it('says the same of the title page, and keeps what both have written in it', async () => {
    const page = await openPage();
    page.write('Rain.');
    page.script.setTitlePage({ title: 'Night Shift', contact: 'Agency.' });
    await until(() => page.status() === 'saved');
    await lose(page);
    page.script.setTitlePage({ contact: 'Agency. Tel. 555 1234' });
    await office.colleague((_pen, script) => script.setTitlePage({ title: 'Night Shift Two', contact: 'Long & Co. Agency.' }));
    later(60_000);
    cut = false;
    page.reconnect();
    await until(() => page.notices.length);
    expect(page.notices[0]!.text).toBe('While you were offline, somebody else changed the title page that you changed too. The script has the changes of both of you, so please read it again. Your own copy is in History.');
    expect(asked[0]!.body.titlePage).toEqual({ ...EMPTY_TITLE_PAGE, title: 'Night Shift', contact: 'Agency. Tel. 555 1234' });
    expect(page.script.titlePage()).toEqual({ ...EMPTY_TITLE_PAGE, title: 'Night Shift Two', contact: 'Long & Co. Agency. Tel. 555 1234' });
  });

  it('also compares the words that were on their way when the connection broke', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    // It takes a while until a page knows that nothing gets through any more.
    cut = true;
    for (const socket of sockets) socket.send = () => undefined;
    page.write(' In the dark.', 0);
    await pause(20);
    await lose(page);
    await office.colleague((pen, script) => pen.rewrite(script.version().map((line) => ({ ...line, runs: [{ text: 'Rain. All day.' }] }))));
    later(60_000);
    cut = false;
    page.reconnect();
    await until(() => page.notices.length);
    expect(page.notices[0]!.text).toContain('somebody else changed one line that you changed too');
    expect(asked[0]!.body.lines!.map((line) => runsText(line.runs))).toEqual(['Rain. In the dark.']);
  });

  it('connects again when the server lets go of the script without hanging up', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    office.live.closeConnections(PROJECT);
    await until(() => page.status() === 'offline');
    page.write(' More.', 0);
    await until(() => page.status() === 'saved');
    expect(await office.reads()).toEqual(['Rain. More.']);
  });

  it('says that it is offline when the server does not answer at the beginning', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() });
    cut = true;
    const page = await openPage();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(page.state).toMatchObject({ status: 'connecting', slow: false });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(page.state).toMatchObject({ status: 'offline', slow: true });
    cut = false;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(page.state).toMatchObject({ status: 'saved', slow: false });
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  });

  it('goes on trying every few seconds, however long the server is away', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    vi.useFakeTimers({ now: Date.now() });
    cut = true;
    tries = [Date.now()];
    for (const socket of [...sockets]) socket.gone(1006);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(page.status()).toBe('offline');
    expect(tries.length).toBeGreaterThan(200);
    expect(Math.max(...tries.slice(1).map((time, i) => time - tries[i]!))).toBeLessThan(6_000);
    cut = false;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(page.status()).toBe('saved');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  });

  it('is there again after a connection that died without a word', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    // Nothing gets through any more in either direction, and the browser does not notice.
    for (const socket of sockets) Object.assign(socket, { send: () => undefined, close: () => void (socket.readyState = 2), dispatchEvent: () => true });
    page.write(' In the dark.', 0);
    // The library does after half a minute, and tries to close the connection three times.
    const { websocketProvider: connection } = page.provider.configuration;
    connection.configuration.messageReconnectTimeout = 10;
    await pause(20);
    for (let i = 0; i < 3; i++) connection.checkConnection();
    connection.configuration.messageReconnectTimeout = 30_000;
    expect(page.status()).toBe('offline');
    await until(() => page.status() === 'saved');
    expect(await office.reads()).toEqual(['Rain. In the dark.']);
  });

  it('gives up a connection on which the server does not say anything', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    vi.useFakeTimers({ now: Date.now() });
    silent = true;
    for (const socket of [...sockets]) socket.gone(1006);
    await vi.advanceTimersByTimeAsync(3_000);
    page.write(' In the dark.', 0);
    expect([page.status(), tries.length]).toEqual(['offline', 2]);
    silent = false;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(page.status()).toBe('saved');
    expect(tries).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tries).toHaveLength(3);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    expect(await office.reads()).toEqual(['Rain. In the dark.']);
  });

  it('counts what is written until the server has answered as mine', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write(' In the dark.', 0);
    later(60_000);
    cut = false;
    // The server has let this page in, and the script comes next.
    page.provider.on('authenticated', () => page.write(' All night.', 0));
    page.reconnect();
    await until(() => page.status() === 'saved');
    await pause(50);
    expect(await office.reads()).toEqual(['Rain. In the dark. All night.']);
    expect(page.notices).toEqual([]);
  });

  it('says nothing about changes in other lines', async () => {
    const page = await openPage();
    page.write('Rain.');
    page.write('A door.');
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write(' In the dark.', 0);
    await office.colleague((pen, script) => pen.rewrite(script.version().map((line, i) => (i ? { ...line, runs: [{ text: 'A door opens.' }] } : line))));
    later(60_000);
    cut = false;
    page.reconnect();
    await until(() => page.status() === 'saved');
    await pause(50);
    expect(reads(page.script)).toEqual(['Rain. In the dark.', 'A door opens.']);
    expect([page.notices, asked]).toEqual([[], []]);
  });
});

describe('when the server does not let a page in any more', () => {
  it.each(['signed-out', 'update-required', 'other-edition', 'not-in-backup', 'no-access'] as const)('stops the writing and still has the last words (%s)', async (reason) => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.storing = false;
    page.write('Rain.');
    await until(() => office.marks.at(-1)! > 0);
    office.say({ type: 'ended', reason });
    await until(() => page.status() === 'ended');
    expect(page.state).toMatchObject({ refusal: reason, editable: false });
    expect(page.unsent()).toBe('Rain.');
    await until(() => !sockets.size);
    // Even somebody who was removed can still copy them after a reload.
    await leave(page);
    const [copy] = await strayCopies(PROJECT, '');
    expect(unsentWords(copy!, 'ann')).toBe('Rain.');
  });

  it('shows the words of the title page that the server never got to somebody who has to go', async () => {
    const page = await openPage();
    page.write('Rain.');
    page.script.setTitlePage({ title: 'Night Shift', authors: 'Ann' });
    await until(() => page.status() === 'saved');
    office.storing = false;
    page.script.setTitlePage({ authors: 'Ann Example', contact: 'Tel. 555 1234 ' });
    await until(() => page.status() === 'saving');
    const words = 'Title page, Names: Ann Example\nTitle page, Contact: Tel. 555 1234';
    expect(page.unsent()).toBe(words);
    await pause(30);
    await leave(page);
    const [copy] = await strayCopies(PROJECT, '');
    expect(unsentWords(copy!, 'ann')).toBe(words);
  });

  it.each<LiveRefusal>(['no-access', 'account-closed'])('leaves no copy of the script with somebody who has to go, when all of it is saved (%s)', async (reason) => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    office.say({ type: 'ended', reason });
    await until(async () => !(await indexedDB.databases()).some(({ name }) => name!.startsWith('wr2:')));
    expect(page.state).toMatchObject({ status: 'ended', refusal: reason });
  });

  it('leaves the script with everybody who had it open when a backup was put back that does not have it', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    office.say({ type: 'ended', reason: 'not-in-backup' });
    await until(() => page.status() === 'ended');
    await pause(50);
    await leave(page);
    expect(await keptScripts()).toEqual([{ id: PROJECT, edition: 'one', project: { title: 'Night Shift', formatProfile: 'tv_single' }, readers: ['ann', 'ann@example.com'], unsent: [] }]);
    const [copy] = await strayCopies(PROJECT, '');
    expect(contentsOf(copy!).lines).toMatchObject([{ element: 'action', runs: [{ text: 'Rain.' }] }]);
  });

  it.each<LiveRefusal>(['signed-out', 'other-person', 'account-closed', 'update-required', 'other-edition', 'not-in-backup', 'no-access', 'not-converted'])('says why, and does not go on knocking (%s)', async (reason) => {
    office.refusal = reason;
    const page = await openPage();
    await until(() => page.status() === 'ended');
    expect(page.state).toMatchObject({ refusal: reason, loaded: false, editable: false });
    await pause(1500);
    expect([tries.length, sockets.size]).toEqual([1, 0]);
  });

  it('sends the last words when somebody has signed in again', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write('Rain.');
    office.refusal = 'signed-out';
    cut = false;
    page.reconnect();
    await until(() => page.status() === 'ended');
    expect(await office.reads()).toEqual([]);
    office.refusal = null;
    page.reconnect();
    await until(() => page.status() === 'saved');
    expect(await office.reads()).toEqual(['Rain.']);
  });

  it('says which kind of page it is and which edition it has', async () => {
    const page = await openPage({ edition: 'two' });
    await until(() => page.status() === 'saved');
    expect(office.hellos).toEqual([{ v: 2, rules: PAGE_RULES, edition: 'two', user: 'ann' }]);
  });
});

/** Of which projects this browser has words of somebody that the server may not have. */
const waiting = async (by: string) => (await keptScripts()).flatMap(({ id, unsent }) => (unsent.some((note) => note.by === by) ? id : []));

describe('the copy in this browser', () => {
  const doc = (text: string) => {
    const out = new Y.Doc();
    out.transact(() => new Pen(new ScriptDoc(out)).rewrite([{ id: newLineId(), element: 'action', runs: [{ text }] }]));
    return out;
  };
  const nothing: Unsent = { by: 'ann', stored: [] };
  /** What a page leaves behind that had this script open. */
  const leftBehind = async (edition: string, text: string, pending: boolean) => {
    const copy = (await BrowserCopy.open(PROJECT, edition, doc(text), 'ann', () => undefined))!;
    await copy.setUnsent(pending ? nothing : null);
    await pause(20);
    await copy.close();
  };

  it('remembers whether it has words that the server may not have', async () => {
    await leftBehind('one', 'Rain.', true);
    const again = new Y.Doc();
    const copy = (await BrowserCopy.open(PROJECT, 'one', again, 'ann', () => undefined))!;
    expect(copy.hadPending).toBe(true);
    expect(reads(new ScriptDoc(again))).toEqual(['Rain.']);
    await copy.setUnsent(null);
    await copy.close();
    expect((await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), 'ann', () => undefined))!.hadPending).toBe(false);
  });

  it('is told by the page when there are such words, and when they are stored', async () => {
    const pending = async () => {
      const copy = (await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), 'ann', () => undefined))!;
      await copy.close();
      return copy.hadPending;
    };
    const page = await openPage();
    await until(() => page.status() === 'saved');
    expect(await pending()).toBe(false);
    office.storing = false;
    page.write('Rain.');
    await until(pending);
    await until(() => office.marks.at(-1)! > 0);
    office.say({ type: 'saved', upTo: office.marks.at(-1)! });
    await until(async () => !(await pending()));
  });

  it('knows which of its words may be missing on the server, and who wrote them', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    page.write('Rain.');
    page.write('A door.');
    await until(() => page.status() === 'saved');
    expect(await waiting('ann')).toEqual([]);
    await office.colleague((pen, script) => pen.rewrite([...script.version(), { id: newLineId(), element: 'sceneHeading', runs: [{ text: 'int. from ben' }] }]));
    await until(() => page.script.lines.length === 3);
    await lose(page);
    page.write(' In the dark.', 0);
    // Undo writes under a number of its own.
    page.script.doc.transact(() => page.script.as('returned', () => page.script.text.insert(page.script.text.length, 'side')));
    await pause(30);
    await leave(page);
    expect([await waiting('ann'), await waiting('ben')]).toEqual([[PROJECT], []]);
    const [copy, ...more] = await strayCopies(PROJECT, '');
    expect(more).toEqual([]);
    expect([unsentWords(copy!, 'ann'), unsentWords(copy!, 'ben')]).toEqual(['Rain. In the dark.\nINT. FROM BENSIDE', '']);
  });

  const copies = async () => (await indexedDB.databases()).filter(({ name }) => name!.startsWith('wr2:')).length;

  it('is found when it is one of the script as it was before', async () => {
    await leftBehind('one', 'Not sent.', true);
    await leftBehind('two', 'All sent.', false);
    await leftBehind('three', 'Open now.', true);
    const strays = await strayCopies(PROJECT, 'three');
    expect(strays.map(({ old, unsent, update }) => {
      const found = new Y.Doc();
      Y.applyUpdate(found, update);
      return [old, unsent.map(({ by }) => by), reads(new ScriptDoc(found))];
    })).toEqual([[false, ['ann'], ['Not sent.']], [false, [], ['All sent.']]]);
    for (const stray of strays) stray.remove();
    await until(async () => (await copies()) === 1);
  });

  it('does not come into being when somebody only looks for one', async () => {
    const [found, copy] = await Promise.all([strayCopies(PROJECT, 'one'), BrowserCopy.open(PROJECT, 'one', new Y.Doc(), 'ann', () => undefined)]);
    expect([found, copy!.broken]).toEqual([[], false]);
    await copy!.close();
    expect((await indexedDB.databases()).map(({ name }) => name).sort()).toEqual(['wr-check', `wr2:${PROJECT}:one`]);
  });

  const kept = () => asked.map(({ path, body }) => [path, body.lines!.map((line) => runsText(line.runs))]);
  const OWN = `/api/projects/${PROJECT}/snapshots/own`;

  it.each([
    ['before', true],
    ['after', false],
  ])('goes to History when a backup was put back that is from before it (%s all of it was saved)', async (_when, pending) => {
    await leftBehind('one', 'Newer than the backup.', pending);
    const page = await openPage({ edition: 'two' });
    await until(() => page.notices.length);
    expect(page.notices).toEqual([{ text: 'This script was put back from a backup. What this browser had of it is in History as a version of its own.', inHistory: true }]);
    expect(kept()).toEqual([[OWN, ['Newer than the backup.']]]);
    expect(reads(page.script)).toEqual([]);
    await until(async () => (await copies()) === 1);
  });

  it('goes away when the backup has all that is in it', async () => {
    const before = await openPage();
    await until(() => before.status() === 'saved');
    before.write('Rain.');
    await until(() => before.status() === 'saved');
    await leave(before);
    await office.colleague((pen, script) => pen.rewrite([...script.version(), { id: newLineId(), element: 'action', runs: [{ text: 'From Ben.' }] }]));
    const page = await openPage({ edition: 'two' });
    await until(() => page.status() === 'saved');
    await until(async () => (await copies()) === 1);
    expect([kept(), page.notices]).toEqual([[], []]);
  });

  it('goes to History when a backup is put back while the script is open', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    expect(await page.keepOwn()).toBe(false);
    page.write('Newer than the backup.');
    await until(() => page.status() === 'saved');
    expect(await page.keepOwn()).toBe(true);
    expect(kept()).toEqual([[OWN, ['Newer than the backup.']]]);
    await until(async () => (await copies()) === 0);
    const reader = await openPage({ role: 'reader' });
    await until(() => reader.status() === 'readonly');
    expect([await reader.keepOwn(), kept().length]).toEqual([false, 1]);
  });

  const hasPending = async () => {
    const copy = (await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), 'ann', () => undefined))!;
    await copy.close();
    return copy.hadPending;
  };

  it('does not show words that somebody may not add any more as if they were in the script', async () => {
    await leftBehind('one', 'Not sent.', true);
    const page = await openPage({ role: 'reader' });
    await until(() => page.status() === 'readonly');
    expect(reads(page.script)).toEqual([]);
    expect(page.notices).toEqual([{ text: expect.stringContaining('words of yours that never reached the server') as string, words: 'Not sent.', until: 'editing' }]);
    expect(page.withoutCopy).toBe(true);
    await leave(page);
    expect(await hasPending()).toBe(true);
  });

  it('says so, too, when it is something without words', async () => {
    const writer = await openPage();
    writer.write('Rain.');
    await until(() => writer.status() === 'saved');
    writer.provider.disconnect();
    writer.script.doc.transact(() => new Pen(writer.script).rewrite([]));
    await leave(writer);
    const page = await openPage({ role: 'reader' });
    await until(() => page.notices.length);
    expect(page.notices).toEqual([{ text: expect.stringContaining('This browser has changes of yours that never reached the server') as string, until: 'editing' }]);
    expect(reads(page.script)).toEqual(['Rain.']);
  });

  it('does not speak of such words when the server has them after all', async () => {
    const writer = await openPage();
    await until(() => writer.status() === 'saved');
    office.storing = false;
    writer.write('Rain.');
    await until(async () => (await office.reads()).length);
    await leave(writer);
    expect(await hasPending()).toBe(true);
    const page = await openPage({ role: 'reader' });
    await until(() => page.status() === 'readonly');
    await until(async () => !(await hasPending()));
    expect(page.notices).toEqual([]);
    expect(reads(page.script)).toEqual(['Rain.']);
    // It keeps no copy, so it is not the page to go on writing in.
    expect([page.state.kept, page.withoutCopy]).toEqual([false, true]);
  });

  it('goes on saying that it has them when somebody may not edit any more before the server has answered', async () => {
    await leftBehind('one', 'Not sent.', true);
    office.storing = false;
    const page = await openPage();
    await until(() => office.marks.length);
    office.say({ type: 'role', role: 'reader' });
    // A reader has nothing to store, so there is nothing to wait for.
    office.say({ type: 'saved', upTo: 0 });
    await until(() => page.status() === 'readonly');
    await pause(30);
    expect([page.unsaved, await hasPending()]).toEqual([true, true]);
    office.say({ type: 'ended', reason: 'no-access' });
    await until(() => page.status() === 'ended');
    await pause(30);
    expect(await copies()).toBe(1);
  });

  /** A tab without a connection that has written this. */
  const farAway = async (text: string) => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    page.provider.disconnect();
    await until(() => page.status() === 'offline');
    page.write(text);
    await until(hasPending);
    return page;
  };

  it('is not taken away from another tab that has words in it which the server does not have', async () => {
    const [far, near] = [await farAway('Written far away.'), await openPage({ role: 'reader' })];
    const other = await openPage();
    await until(() => other.status() === 'saved');
    far.write(' And more.', 0);
    await pause(30);
    await near.forget();
    await other.forget();
    expect([far.state.kept, await copies()]).toEqual([true, 1]);
    await leave(far);
    const again = await openPage();
    await until(() => again.status() === 'saved');
    expect(await office.reads()).toEqual(['Written far away. And more.']);
    await again.forget();
    await until(async () => (await copies()) === 0);
  });

  it.each([['is still open', false], ['was closed only then', true]])('goes on saying that a tab which %s has such words, when another one has sent all of its own', async (_how, closed) => {
    const far = await farAway('Written far away.');
    const page = await openPage();
    await until(() => page.status() === 'saved'); // while it connects it would take the next words along
    far.write(' And more.', 0);
    await pause(30);
    if (closed) await leave(far);
    page.write('Near by.');
    await until(() => page.status() === 'saved');
    await pause(30);
    expect(await waiting('ann')).toEqual([PROJECT]);
    if (!closed) await leave(far);
    // Whoever opens the script after that sends them.
    const again = await openPage();
    await until(async () => !(await hasPending()));
    expect([...(await office.reads())].sort()).toEqual(['Near by.', 'Written far away. And more.']);
    expect(again.status()).toBe('saved');
  });

  it('sends the words of a tab that was closed without a connection, when this one has a connection again', async () => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    const far = await farAway('Written far away.');
    page.provider.disconnect();
    await until(() => page.status() === 'offline');
    page.write('Near by.');
    await leave(far);
    page.reconnect();
    await until(async () => !(await hasPending()));
    expect(page.status()).toBe('saved');
    expect([...(await office.reads())].sort()).toEqual(['Near by.', 'Written far away.']);
    expect(reads(page.script).sort()).toEqual(['Near by.', 'Written far away.']);
  });

  it('sends them, too, when somebody closes that tab and comes back to this one', async () => {
    const far = await farAway('Written far away.');
    const page = await openPage();
    far.write(' And more.', 0);
    await until(() => page.status() === 'saved');
    window.dispatchEvent(new Event('focus'));
    await pause(1100);
    // That tab can still write more, so it goes on saying that it has something.
    expect([await hasPending(), reads(page.script)]).toEqual([true, ['Written far away.']]);
    office.storing = false;
    const { length } = office.marks;
    await leave(far);
    window.dispatchEvent(new Event('focus'));
    await until(() => office.marks.length > length);
    expect([page.status(), await hasPending()]).toEqual(['saving', true]);
    office.say({ type: 'saved', upTo: office.marks.at(-1)! });
    await until(async () => !(await hasPending()));
    expect([page.status(), await office.reads()]).toEqual(['saved', ['Written far away. And more.']]);
  });

  it('asks again when a tab was closed whose words the server had, but had not stored', async () => {
    const page = await openPage();
    page.write('Near by.');
    await until(() => page.status() === 'saved');
    office.storing = false;
    const far = await openPage();
    far.write('Far away.');
    await until(() => page.script.lines.length === 2);
    await until(hasPending);
    await leave(far);
    const before = Math.max(...office.marks);
    window.dispatchEvent(new Event('focus'));
    // An answer to what was asked before would not say anything about those words.
    await until(() => office.marks.at(-1)! > before);
    expect([page.status(), await hasPending()]).toEqual(['saving', true]);
    office.say({ type: 'saved', upTo: office.marks.at(-1)! });
    await until(async () => !(await hasPending()));
    expect(page.status()).toBe('saved');
  });

  describe('when several people use one browser', () => {
    const wait = 'Somebody else has used this browser and has written words in this script that never reached the server. They go in when that person signs in here and opens it.';

    it('what one has written goes in under their own name only, and the others know that it is there', async () => {
      await leftBehind('one', 'From Ann.', true);
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      await until(() => page.notices.length);
      expect(page.notices).toEqual([{ text: wait }]);
      page.write('From Ben.');
      await until(() => page.status() === 'saved');
      expect([await office.reads(), page.state.kept]).toEqual([['From Ben.'], false]);
      await leave(page);
      expect([await waiting('ann'), await waiting('ben')]).toEqual([[PROJECT], []]);
      const hers = await openPage();
      await until(() => hers.status() === 'saved');
      expect((await office.reads()).sort()).toEqual(['From Ann.', 'From Ben.']);
      await until(async () => !(await waiting('ann')).length);
    });

    it('nobody hears of it when the server has all of it', async () => {
      const hers = await openPage();
      await until(() => hers.status() === 'saved');
      office.storing = false;
      hers.write('From Ann.');
      await until(async () => (await office.reads()).length);
      await leave(hers);
      office.storing = true;
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      await until(async () => !(await waiting('ann')).length);
      expect(page.notices).toEqual([]);
    });

    it('a tab of one that is closed leaves nothing to the open tab of another', async () => {
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      await leftBehind('one', 'From Ann.', true);
      window.dispatchEvent(new Event('focus'));
      await pause(1_200);
      expect([await office.reads(), await waiting('ann')]).toEqual([[], [PROJECT]]);
    });

    it('what is there from before a backup was put back stays for whoever wrote it', async () => {
      await leftBehind('one', 'From Ann.', true);
      const page = await openPage({ user: ben, edition: 'two' });
      await until(() => page.status() === 'saved');
      await pause(50);
      expect([kept(), await waiting('ann')]).toEqual([[], [PROJECT]]);
      await leave(page);
      const hers = await openPage({ edition: 'two' });
      await until(() => hers.notices.length);
      expect(kept()).toEqual([[OWN, ['From Ann.']]]);
    });

    it('somebody hears only what was for them', async () => {
      const hers = await openPage();
      hers.deaf();
      hers.tell({ text: 'For Ann.' });
      await leave(hers);
      expect((await openPage({ user: ben })).notices).toEqual([]);
      expect((await openPage()).notices).toEqual([{ text: 'For Ann.' }]);
    });
  });

  describe('when somebody signs out', () => {
    it('goes, if the server has the script as well', async () => {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      page.write('Rain.');
      await until(() => page.status() === 'saved');
      await until(async () => !(await waiting('ann')).length);
      expect(await leaveBrowser('ann', { look: true })).toEqual({ unsent: [] });
      expect(await copies()).toBe(1);
      expect(await leaveBrowser('ann')).toEqual({ unsent: [] });
      expect([await copies(), page.state.kept]).toEqual([0, false]);
      // The page goes on without one, and does not make another.
      page.write(' Heavy rain.', 0);
      await until(() => page.status() === 'saved');
      expect([await office.reads(), await copies()]).toEqual([['Rain. Heavy rain.'], 0]);
    });

    it('stays when it has words that the server does not have, whoever wrote them', async () => {
      await leftBehind('one', 'From Ann.', true);
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      expect([await leaveBrowser('ann', { look: true }), await leaveBrowser('ben')]).toEqual([{ unsent: ['Untitled'] }, { unsent: [] }]);
      expect(await copies()).toBe(1);
    });

    it.each([
      ['has another script now, because a backup was put back', 'two'],
      ['cannot say so', null],
    ])('stays when the server %s', async (_why, has) => {
      await leftBehind('one', 'All sent.', false);
      current = has;
      await leaveBrowser('ann');
      expect(await copies()).toBe(1);
    });

    it('a page with words that nothing keeps objects', async () => {
      const objects = () => !window.dispatchEvent(new Event(LEAVING, { cancelable: true }));
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await leaveBrowser('ann');
      await until(() => !page.state.kept);
      expect(objects()).toBe(false);
      await lose(page);
      page.write('Rain.');
      expect(objects()).toBe(true);
      await leave(page);
      expect(objects()).toBe(false);
    });
  });

  describe('when somebody signs in again over an open script', () => {
    /** They have signed out in another tab. */
    const signOut = async (page: OpenScript) => {
      office.refusal = 'signed-out';
      office.say({ type: 'ended', reason: 'signed-out' });
      await until(() => page.state.status === 'ended');
      await leaveBrowser('ann');
    };
    const signIn = (page: OpenScript) => {
      office.refusal = null;
      page.reconnect();
    };
    /** Until the function that comes back is called. New copies wait for that. */
    const lastPersonIsStillHere = () => {
      let goOn!: () => void;
      const gone = new Promise<void>((resolve) => (goOn = resolve));
      void navigator.locks.request('wr-last-person', () => gone);
      return goOn;
    };

    it('there is a copy again, and what they write without a connection survives', async () => {
      const page = await openPage();
      page.write('Rain.');
      await until(() => page.status() === 'saved');
      await until(async () => !(await waiting('ann')).length);
      await signOut(page);
      expect([await copies(), page.state.kept]).toEqual([0, false]);
      signIn(page);
      await until(() => page.state.kept);
      expect([await copies(), await waiting('ann')]).toEqual([1, []]);
      await lose(page);
      page.write(' In the dark.', 0);
      await pause(50);
      await leave(page);
      expect(await waiting('ann')).toEqual([PROJECT]);
      const again = await openPage();
      expect(reads(again.script)).toEqual(['Rain. In the dark.']);
      cut = false;
      again.reconnect();
      await until(async () => !(await waiting('ann')).length);
      expect(await office.reads()).toEqual(['Rain. In the dark.']);
    });

    it('it says that it has words which are not stored yet, also when they are from before it', async () => {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await signOut(page);
      office.storing = false;
      const goOn = lastPersonIsStillHere();
      signIn(page);
      await until(() => sockets.size);
      page.write('Rain.');
      await pause(300);
      expect([page.state.kept, await copies()]).toEqual([false, 0]);
      goOn();
      await until(() => page.state.kept);
      await pause(100);
      expect(await waiting('ann')).toEqual([PROJECT]);
      await until(() => office.marks.at(-1)! > 0);
      office.say({ type: 'saved', upTo: office.marks.at(-1)! });
      await until(() => page.status() === 'saved');
      await until(async () => !(await waiting('ann')).length);
      // The lock says that a page still has words of its own. The one of the copy before must not stay behind either.
      const { held = [] } = await navigator.locks.query();
      expect(held.map(({ name }) => name).filter((name) => name!.startsWith('pending-'))).toEqual([]);
    });

    it('what another tab of theirs has left in the meantime is sent', async () => {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await signOut(page);
      await leftBehind('one', 'From another tab.', true);
      signIn(page);
      await until(async () => !(await waiting('ann')).length);
      expect([await office.reads(), page.state.kept, page.status()]).toEqual([['From another tab.'], true, 'saved']);
    });

    it('nobody waits for words of another tab that have come here by way of the server', async () => {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await signOut(page);
      office.refusal = null;
      const other = await openPage();
      await until(() => other.status() === 'saved');
      office.storing = false;
      other.write('From another tab.');
      await until(async () => (await office.reads()).length);
      await leave(other);
      expect(await waiting('ann')).toEqual([PROJECT]);
      office.storing = true;
      const goOn = lastPersonIsStillHere();
      signIn(page);
      await until(() => page.status() === 'saved');
      await pause(50);
      goOn();
      await until(async () => !(await waiting('ann')).length);
      expect([reads(page.script), page.state.kept]).toEqual([['From another tab.'], true]);
    });

    it('what somebody else has written there in the meantime waits for them', async () => {
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      await signOut(page);
      await leftBehind('one', 'From Ann.', true);
      signIn(page);
      await until(() => page.status() === 'saved');
      await pause(100);
      expect([await office.reads(), reads(page.script), await waiting('ann'), page.state.kept]).toEqual([[], [], [PROJECT], false]);
    });

    it('nothing of the script stays when they are removed just then', async () => {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await signOut(page);
      const goOn = lastPersonIsStillHere();
      signIn(page);
      await until(() => page['renewing'] !== null);
      page.end('no-access');
      goOn();
      await until(() => page['renewing'] === null);
      await until(async () => !(await copies()));
      expect(page.state.kept).toBe(false);
    });
  });

  describe('when several people use one computer', () => {
    it('signing out takes the copies away, but only once it has worked', async () => {
      await leftBehind('one', 'All sent.', false);
      const goOn = (await readyToLeave('ann', async () => false))!;
      expect(await copies()).toBe(1);
      // By now the server does not answer to them any more.
      current = null;
      await goOn();
      expect(await copies()).toBe(0);
    });

    it('whoever would rather stay, stays', async () => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      try {
        await leftBehind('one', 'Not sent.', true);
        expect(await readyToLeave('ann', async () => false)).toBeNull();
        await (await readyToLeave('ann', async () => true))!();
        expect(await waiting('ann')).toEqual([PROJECT]);
      } finally {
        Reflect.deleteProperty(navigator, 'onLine');
      }
    });

    it('the copies of somebody who has not signed out go when the next person signs in', async () => {
      await afterTheLastPerson('ann');
      await leftBehind('one', 'All sent.', false);
      await leftBehind('two', 'Not sent.', true);
      await afterTheLastPerson('ann');
      expect(await copies()).toBe(2);
      current = 'one';
      await afterTheLastPerson('ben');
      expect((await keptScripts()).map(({ edition }) => edition)).toEqual(['two']);
    });

    it.each(['this tab', 'another tab'])('the next person has a copy of the script that they open at once (%s tidies up)', async (who) => {
      const before = await openPage();
      await until(() => before.status() === 'saved');
      await leave(before);
      localStorage.setItem('wr-last-person', 'ann');
      const { fetch } = globalThis;
      vi.stubGlobal('fetch', (...asking: Parameters<typeof fetch>) => pause(100).then(() => fetch(...asking)));
      if (who === 'this tab') void afterTheLastPerson('ben');
      else void navigator.locks.request('wr-last-person', async () => void (await leaveBrowser('ann')));
      const page = await openPage({ user: ben });
      await until(() => page.status() === 'saved');
      await pause(300);
      expect([page.state.kept, await copies()]).toEqual([true, 1]);
    });

    it('but nobody waits for that for ever', async () => {
      void navigator.locks.request('wr-last-person', () => new Promise(() => undefined));
      const page = await openPage();
      await until(() => page.status() === 'saved');
    });

    it('whoever may not open a project leaves alone what somebody else has not sent yet', async () => {
      const hers = await openPage();
      await until(() => hers.status() === 'saved');
      await lose(hers);
      hers.write('From Ann.');
      await pause(30);
      await leave(hers);
      expect(await clearCopies(PROJECT, 'ben')).toBeNull();
      await pause(30);
      expect(await waiting('ann')).toEqual([PROJECT]);
      expect((await clearCopies(PROJECT, 'ann'))!.text).toBe('From Ann.');
    });
  });

  it('what an earlier version has noted without a name is told once', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    await lose(page);
    page.write(' In the dark.', 0);
    await pause(50);
    await leave(page);
    const copy = (await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), 'ann', () => undefined))!;
    await copy.note('away', await copy.readNote('away-ann'));
    await copy.note('away-ann', null);
    await copy.note('untold', JSON.stringify([{ text: 'Nobody has read this.' }]));
    await office.colleague((pen, script) => pen.rewrite(script.version().map((line) => ({ ...line, runs: [{ text: 'Rain. All day.' }] }))));
    later(60_000);
    const again = await openPage();
    expect(again.notices).toEqual([{ text: 'Nobody has read this.' }]);
    cut = false;
    again.reconnect();
    await until(() => again.notices.length > 1);
    expect(again.notices[1]!.text).toContain('somebody else changed one line that you changed too');
    await pause(30);
    expect([await copy.readNote('away'), await copy.readNote('away-ann'), await copy.readNote('untold'), await copy.readNote('untold-ann')]).toEqual([null, null, null, null]);
    await copy.close();
  });

  it('keeps what another tab has written when one is closed while it puts all changes together into one', async () => {
    const [mine, other] = [new Y.Doc(), new Y.Doc()];
    const open = async (to: Y.Doc) => (await BrowserCopy.open(PROJECT, 'one', to, 'ann', () => undefined))!;
    const [here, there] = [await open(mine), await open(other)];
    const { getAll } = IDBObjectStore.prototype;
    try {
      const begun = new Promise<void>((resolve) =>
        vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...range) {
          resolve();
          return getAll.apply(this, range);
        }),
      );
      for (let i = 0; i < 500; i++) other.getText('there').insert(0, '.');
      mine.getText('here').insert(0, 'Rain.');
      await begun;
    } finally {
      vi.restoreAllMocks();
    }
    const closed = there.close();
    other.destroy();
    await closed;
    await here.close();
    const again = new Y.Doc();
    await (await open(again)).close();
    expect([again.getText('here').toString(), again.getText('there').length]).toEqual(['Rain.', 500]);
  });

  it.each([
    ['is deleted, by another tab or by whoever clears the browser', true, () => void indexedDB.deleteDatabase(`wr2:${PROJECT}:one`)],
    ['cannot be reached any more', false, () => void vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new DOMException('gone', 'UnknownError'); })],
  ])('may disappear: everything goes on when it %s', async (_how, isTold, disappear) => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    expect(page.state.kept).toBe(true);
    try {
      disappear();
      if (isTold) await until(() => !page.state.kept);
      page.write(' More.', 0);
      page.write('A door.');
      await until(() => page.status() === 'saved');
      expect(await office.reads()).toEqual(['Rain. More.', 'A door.']);
      expect(page.state.kept).toBe(false);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    ['refuses', () => { throw new DOMException('no', 'SecurityError'); }],
    ['never answers', () => ({})],
  ])('is not needed: a page also opens in a browser whose storage %s', async (_what, open) => {
    vi.spyOn(indexedDB, 'open').mockImplementation(open as never);
    try {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      page.write('Rain.');
      await until(() => page.status() === 'saved');
      expect(page.state.kept).toBe(false);
      expect(await office.reads()).toEqual(['Rain.']);
    } finally {
      vi.restoreAllMocks();
    }
  });

});

describe('a script that is left before everything in it is saved', () => {
  it.each(['with', 'without'])('is still sent, and then let go (%s a copy in this browser)', async (how) => {
    if (how === 'without') vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
    try {
      const page = await openPage();
      await until(() => page.status() === 'saved');
      await lose(page);
      page.write('Rain.');
      await goElsewhere(page);
      expect(await office.reads()).toEqual([]);
      cut = false;
      await until(async () => (await office.reads()).length);
      expect(await office.reads()).toEqual(['Rain.']);
      await until(() => !sockets.size);
      const { length } = tries;
      await pause(1500);
      expect(tries).toHaveLength(length);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each<[string, (page: OpenScript) => void]>([
    ['there is nothing to send', () => undefined],
    ['this person may not write any more', (page) => {
      page.script.doc.transact(() => new Pen(page.script).rewrite([{ id: newLineId(), element: 'action', runs: [{ text: 'Rain.' }] }]));
      office.say({ type: 'role', role: 'reader' });
    }],
    ['this person is not a member any more', (page) => {
      page.script.doc.transact(() => new Pen(page.script).rewrite([{ id: newLineId(), element: 'action', runs: [{ text: 'Rain.' }] }]));
      office.say({ type: 'ended', reason: 'no-access' });
    }],
  ])('is let go at once when %s', async (_why, happens) => {
    const page = await openPage();
    await until(() => page.status() === 'saved');
    office.storing = false;
    happens(page);
    await pause(30);
    await goElsewhere(page);
    expect([sockets.size, page.script.doc.isDestroyed]).toEqual([0, true]);
  });

  it('has the next page tell what nobody was there to hear', async () => {
    const page = await openPage();
    page.write('Rain.');
    await until(() => page.status() === 'saved');
    await lose(page);
    later(60_000);
    page.write(' Heavy rain.', 0);
    await office.colleague((pen, script) => pen.rewrite(script.version().map((line) => ({ ...line, runs: [{ text: 'Snow. Rain.' }] }))));
    await goElsewhere(page);
    cut = false;
    await until(async () => asked.length && !sockets.size);
    expect(page.notices).toEqual([]);
    const next = await openPage();
    expect(next.notices).toEqual([{ text: expect.stringContaining('somebody else changed one line that you changed too') as string, inHistory: true }]);
    await until(() => next.status() === 'saved');
    await leave(next);
    expect((await openPage()).notices).toEqual([]);
  });
});

describe('two tabs and a colleague at random', () => {
  // Everybody writes, letters are being composed now and then, and the connection breaks and returns.
  it.each([1, 2, 3, 4])('every word is there once, and "Saved" is always true (%i)', async (seed) => {
    const dice = random(seed);
    const chance = (often: number) => dice() < often;
    const some = (n: number) => Math.floor(dice() * n);
    distance = 12;
    const tabs = await Promise.all([openPage(), openPage()]);
    await until(() => tabs.every((tab) => tab.status() === 'saved'));
    const composing = tabs.map(() => 0);
    tabs.forEach((tab, i) => vi.spyOn(tab.binding, 'composing', 'get').mockImplementation(() => performance.now() < composing[i]!));
    const words: string[][] = [[], [], []];
    const missing = (theirs: string[]) => {
      const text = reads(new ScriptDoc(office.live.documents.get(PROJECT)! as unknown as Y.Doc)).join(' ');
      return theirs.filter((word) => text.split(word).length !== 2);
    };
    let away = 0;
    for (let i = 0; i < 200; i++) {
      const now = performance.now();
      if (away && now > away) {
        away = 0;
        cut = false;
        for (const tab of tabs) tab.reconnect();
      } else if (!away && chance(0.02)) {
        away = now + 200 * dice();
        cut = true;
        for (const socket of [...sockets]) socket.gone(1006);
      }
      for (const n of tabs.keys()) if (now > composing[n]! && chance(0.1)) composing[n] = now + 250 * dice();

      const who = some(3);
      const word = `${'xyz'[who]}${i}.`;
      words[who]!.push(word);
      if (who < 2) {
        const { length } = tabs[who]!.script.lines;
        tabs[who]!.write(word, !length || chance(0.2) ? undefined : some(length));
      } else {
        await office.colleague((pen, script) => {
          const lines = script.version();
          const at = chance(0.3) ? lines.length : some(lines.length);
          pen.rewrite([...lines.slice(0, at), { ...(lines[at] ?? { id: newLineId(), element: 'action' }), runs: [{ text: word + runsText(lines[at]?.runs ?? []) }] }, ...lines.slice(at + 1)]);
        });
      }
      tabs.forEach((tab, n) => tab.status() === 'saved' && expect(missing(words[n]!)).toEqual([]));
      await pause(12 * dice());
    }
    composing.fill(0);
    cut = false;
    for (const tab of tabs) tab.reconnect();
    await until(() => tabs.every((tab) => tab.status() === 'saved'), 20_000);
    expect(missing(words.flat())).toEqual([]);
    const all = await office.reads();
    await until(() => tabs.every((tab) => JSON.stringify(reads(tab.script)) === JSON.stringify(all)), 20_000);
  }, 60_000);
});

describe('titleChangedByBoth', () => {
  const page = (contact: string): TitlePage => ({ ...EMPTY_TITLE_PAGE, contact });
  it.each<[string, TitlePage | null, TitlePage | null, TitlePage | null, boolean]>([
    ['nobody has written one', null, null, null, false],
    ['only I have', null, page('A'), page('A'), false],
    ['only others have', page('A'), page('A'), page('B'), false],
    ['both have', page('A'), page('AB'), page('CAB'), true],
    ['both have written the first one', null, page('A'), page('AB'), true],
  ])('when %s', (_when, base, mine, merged, both) => {
    expect(titleChangedByBoth(base, mine, merged)).toBe(both);
  });
});

describe('changedByBoth', () => {
  const line = (id: string, text: string, element = 'action') => ({ id, element, runs: [{ text }] }) as ScriptLine;
  const base = [line('a', 'one'), line('b', 'two'), line('c', 'three')];

  it.each<[string, ScriptLine[], ScriptLine[], number]>([
    ['nobody has changed anything', base, base, 0],
    ['only I have', [line('a', 'ONE'), ...base.slice(1)], [line('a', 'ONE'), ...base.slice(1)], 0],
    ['others have changed other lines', [line('a', 'ONE'), ...base.slice(1)], [line('a', 'ONE'), line('b', 'TWO'), line('c', 'three')], 0],
    ['both have written in a line', [line('a', 'one!'), ...base.slice(1)], [line('a', 'one!?'), ...base.slice(1)], 1],
    ['they have made something else of it', [line('a', 'one!'), ...base.slice(1)], [line('a', 'one!', 'dialogue'), ...base.slice(1)], 1],
    ['they have taken out what I wrote in', [line('a', 'one!'), ...base.slice(1)], base.slice(1), 1],
    ['they have written in what I took out', base.slice(1), [line('a', 'one?'), ...base.slice(1)], 1],
    ['a new line of mine is there', [...base, line('d', 'four')], [...base, line('d', 'four')], 0],
  ])('when %s', (_when, mine, merged, count) => {
    expect(changedByBoth(base, mine, merged)).toBe(count);
  });
});
