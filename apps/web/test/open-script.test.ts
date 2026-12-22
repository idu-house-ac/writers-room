// @vitest-environment jsdom
// A script that is open in a page: what the page says about saving, and what becomes of words that
// were written without a connection. The server is the real Hocuspocus, with no network in between;
// what the server of Writers Room does on top of it is tested over there.
import 'fake-indexeddb/auto';
import { Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUser, LiveHello, LiveMessage, LiveRefusal, ProjectDetail, Role } from '@writers-room/shared';
import { Pen, ScriptDoc, newLineId, runsText, type ScriptLine } from '@writers-room/shared/script';
import { BrowserCopy, strayCopies } from '../src/editor/browserCopy';
import { OpenScript, changedByBoth, type Notice } from '../src/editor/collab';

const PROJECT = '11111111-2222-4333-8444-555555555555';
const until = async (what: () => unknown, ms = 4_000) => {
  for (const end = Date.now() + ms; !(await what()); await new Promise((r) => setTimeout(r, 5))) if (Date.now() > end) throw new Error(`Waited in vain for ${what}`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reads = (script: ScriptDoc) => script.lines.map((line) => runsText(line.runs));

/** Everything that the page asks the server for besides the script itself. */
let asked: { path: string; body: { lines?: ScriptLine[]; update?: string } }[];
/** Whether pages can reach the server. */
let cut: boolean;
let sockets: Set<Socket>;

/** Both ends of a connection. */
class Socket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 0;
  binaryType = '';
  private client: ReturnType<Hocuspocus['handleConnection']> | null = null;

  constructor() {
    super();
    setTimeout(() => {
      if (cut) return this.gone(1006);
      this.readyState = 1;
      sockets.add(this);
      const page = this;
      const end = {
        get readyState() {
          return page.readyState;
        },
        send: (data: Uint8Array) => void setTimeout(() => this.readyState === 1 && this.dispatchEvent(new MessageEvent('message', { data: new Uint8Array(data).buffer }))),
        close: (code?: number) => this.gone(code ?? 1000),
      };
      this.client = office.live.handleConnection(end as never, new Request('http://localhost/collab'), {});
      this.dispatchEvent(new Event('open'));
    });
  }

  send(data: Uint8Array): void {
    const copy = new Uint8Array(data);
    setTimeout(() => this.readyState === 1 && this.client?.handleMessage(copy));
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
      onStateless: async ({ payload }) => {
        const { mark } = JSON.parse(payload) as { mark: number };
        this.marks.push(mark);
        if (this.storing) this.say({ type: 'saved', upTo: mark });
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

const ann: CurrentUser = { id: 'ann', email: 'ann@example.com', name: 'Ann', avatarUrl: null, colour: '#123456' } as CurrentUser;
const opened: OpenScript[] = [];
async function openPage({ role = 'writer', edition = 'one' }: { role?: Role; edition?: string } = {}) {
  const page = await OpenScript.open({ id: PROJECT, edition, formatProfile: 'feature', myRole: role } as ProjectDetail, ann);
  opened.push(page);
  const notices: Notice[] = [];
  page.onNotice((notice) => notices.push(notice));
  const pen = new Pen(page.script);
  /** Writes at the end of the line with this number, or a new line below the last one. */
  const write = (text: string, line?: number) =>
    page.script.doc.transact(() => {
      const { lines } = page.script;
      if (line === undefined) pen.rewrite([...page.script.version(), { id: newLineId(), element: 'action', runs: [{ text }] }]);
      else pen.rewrite(page.script.version().map((l, i) => (i === line ? { ...l, runs: [{ text: runsText(lines[i]!.runs) + text }] } : l)));
    });
  return Object.assign(page, { notices, write, status: () => page.state.status });
}
/** The page is closed. */
const leave = async (page: OpenScript) => {
  opened.splice(opened.indexOf(page), 1);
  page.destroy();
  await pause(30);
};
const lose = async (page: OpenScript) => {
  cut = true;
  for (const socket of [...sockets]) socket.gone(1006);
  await until(() => page.state.status === 'offline');
};
/** So long that it is not a part of writing together any more. */
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  asked = [];
  cut = false;
  sockets = new Set();
  office = new Office();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('fetch', async (path: string, init: { body: string }) => {
    asked.push({ path, body: JSON.parse(init.body) as never });
    return new Response(JSON.stringify({ kept: true }), { status: 200 });
  });
});
afterEach(async () => {
  for (const page of [...opened]) await leave(page);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name!);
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

  it('cannot be written in before there is something to show', async () => {
    cut = true;
    const page = await openPage();
    await pause(30);
    expect(page.state).toMatchObject({ status: 'connecting', loaded: false, editable: false });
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
  it.each(['signed-out', 'update-required', 'other-edition', 'no-access'] as const)('stops the writing and still has the last words (%s)', async (reason) => {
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
    // Somebody who was removed does not keep a copy of the script.
    const names = async () => (await indexedDB.databases()).map(({ name }) => name).filter((name) => name!.startsWith('wr2:'));
    await until(async () => (await names()).length === (reason === 'no-access' ? 0 : 1));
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
    expect(office.hellos).toEqual([{ v: 2, edition: 'two' }]);
  });
});

describe('the copy in this browser', () => {
  const doc = (text: string) => {
    const out = new Y.Doc();
    out.transact(() => new Pen(new ScriptDoc(out)).rewrite([{ id: newLineId(), element: 'action', runs: [{ text }] }]));
    return out;
  };
  /** What a page leaves behind that had this script open. */
  const leftBehind = async (edition: string, text: string, pending: boolean) => {
    const copy = (await BrowserCopy.open(PROJECT, edition, doc(text), () => undefined))!;
    await copy.setPending(pending);
    await pause(20);
    await copy.close();
  };

  it('remembers whether it has words that the server may not have', async () => {
    await leftBehind('one', 'Rain.', true);
    const again = new Y.Doc();
    const copy = (await BrowserCopy.open(PROJECT, 'one', again, () => undefined))!;
    expect(copy.hadPending).toBe(true);
    expect(reads(new ScriptDoc(again))).toEqual(['Rain.']);
    await copy.setPending(false);
    await copy.close();
    expect((await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), () => undefined))!.hadPending).toBe(false);
  });

  it('is told by the page when there are such words, and when they are stored', async () => {
    const pending = async () => {
      const copy = (await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), () => undefined))!;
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

  it('finds words that belong to the script as it was before, and forgets the rest', async () => {
    await leftBehind('one', 'Not sent.', true);
    await leftBehind('two', 'All sent.', false);
    await leftBehind('three', 'Open now.', true);
    const strays = await strayCopies(PROJECT, 'three');
    expect(strays.map(({ old, update }) => {
      const found = new Y.Doc();
      Y.applyUpdate(found, update);
      return [old, reads(new ScriptDoc(found))];
    })).toEqual([[false, ['Not sent.']]]);
    strays[0]!.remove();
    await until(async () => (await indexedDB.databases()).filter(({ name }) => name!.startsWith('wr2:')).length === 1);
  });

  it('sends such words to History', async () => {
    await leftBehind('one', 'Not sent.', true);
    const page = await openPage({ edition: 'two' });
    await until(() => page.notices.length);
    expect(page.notices).toEqual([{ text: 'This browser had words that never reached the server. They are in History as a version of their own.', inHistory: true }]);
    expect(asked.map(({ path, body }) => [path, body.lines!.map((line) => runsText(line.runs))])).toEqual([[`/api/projects/${PROJECT}/snapshots/own`, ['Not sent.']]]);
    expect(reads(page.script)).toEqual([]);
    await until(async () => (await indexedDB.databases()).filter(({ name }) => name!.startsWith('wr2:')).length === 1);
  });

  it('does not show words that somebody may not add any more as if they were in the script', async () => {
    await leftBehind('one', 'Not sent.', true);
    const page = await openPage({ role: 'reader' });
    await until(() => page.status() === 'readonly');
    expect(reads(page.script)).toEqual([]);
    expect(page.notices[0]!.text).toContain('words of yours that never reached the server');
    await leave(page);
    expect((await BrowserCopy.open(PROJECT, 'one', new Y.Doc(), () => undefined))!.hadPending).toBe(true);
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
