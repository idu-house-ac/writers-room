// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE } from '@writers-room/shared';
import type { OpenScript } from '../editor/collab';
import { fileDay } from '../lib/time';
import { DownloadDialog } from './DownloadDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = { id: 'p1', title: 'Night Office', formatProfile: 'feature', headingSpace: 2 } as const;
const asked: string[] = [];
let answer: (path: string) => Response | Promise<Response>;
let root: Root;
const onClose = vi.fn();

beforeEach(() => {
  asked.length = 0;
  onClose.mockReset();
  vi.stubGlobal('fetch', async (path: string) => (asked.push(path), answer(path)));
  vi.stubGlobal('print', vi.fn());
  URL.createObjectURL = () => 'blob:here';
  URL.revokeObjectURL = () => undefined;
  // jsdom does not know where a link leads.
  HTMLAnchorElement.prototype.click = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const show = (version: { id: string; name: string; createdAt: string } | null) => act(async () => root.render(<DownloadDialog project={project} script={null} version={version} onClose={onClose} />));
const labels = () => [...document.querySelectorAll('button')].map((each) => each.textContent!.trim());
async function press(name: string) {
  const what = [...document.querySelectorAll<HTMLElement>('button, label')].find((each) => each.textContent!.trim().startsWith(name))!;
  await act(async () => (what.querySelector('input') ?? what).click());
}

describe('the window to download a version', () => {
  const version = { id: 'v7', name: 'First draft', createdAt: new Date(2026, 11, 3, 16, 21).toISOString() };

  it('asks the server for that version, and says where the file is', async () => {
    answer = () => new Response('%PDF', { headers: { 'content-disposition': `attachment; filename="a.pdf"; filename*=UTF-8''Night%20Office%20-%20First%20draft.pdf` } });
    await show(version);
    expect(document.querySelector('h2')!.textContent).toBe('Download Night Office, First draft');
    await press('Scene numbers');
    await press('Download');
    expect(asked).toEqual(['/api/projects/p1/export?format=pdf&day=2026-12-03+16.21&titlePage=1&sceneNumbers=1&version=v7']);
    expect(onClose).toHaveBeenCalledWith('The PDF is in your downloads: Night Office - First draft.pdf');
  });

  it('asks for the other kinds without what is only for a PDF', async () => {
    answer = () => new Response('INT.');
    await show(version);
    await press('Scene numbers');
    await press('With the title page');
    await press('Fountain');
    await press('Download');
    expect(asked).toEqual(['/api/projects/p1/export?format=fountain&day=2026-12-03+16.21&titlePage=1&version=v7']);
  });

  it('prints that version, not the script', async () => {
    answer = () => Response.json({ snapshot: { id: 'v7', lines: [{ id: 'l1', element: 'action', runs: [{ text: 'The older rain.' }] }], titlePage: { ...EMPTY_TITLE_PAGE, title: 'Rain' } } });
    await show(version);
    await press('Print');
    expect(asked).toEqual(['/api/projects/p1/snapshots/v7']);
    expect(window.print).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('beforeprint'));
    expect([...document.querySelectorAll('.print-sheets .sheet')].map((sheet) => sheet.textContent)).toEqual(['Rain', 'The older rain.']);
    window.dispatchEvent(new Event('afterprint'));
  });
});

describe('the window to download from the list of projects', () => {
  it('has nothing to print, and says in words what went wrong', async () => {
    answer = () => Response.json({ error: { code: 'not_found', message: 'Project not found.' } }, { status: 404 });
    await show(null);
    expect(labels()).not.toContain('Print');
    await press('Download');
    expect(document.querySelector('[role=alert]')!.textContent).toBe('You are not in this project any more.');
    expect(onClose).not.toHaveBeenCalled();
    answer = () => Response.json({ error: { code: 'internal', message: 'Something went wrong.' } }, { status: 500 });
    await press('Download');
    expect(document.querySelector('[role=alert]')!.textContent).toBe('The PDF could not be made. Your script is not affected. Try again.');
  });

  it('stops when it is closed, and saves nothing afterwards', async () => {
    let arrive = (_: Response) => {};
    answer = () => new Promise<Response>((resolve) => (arrive = resolve));
    await show(null);
    await press('Download');
    expect(labels()).toContain('Making the PDF…');
    act(() => root.render(null));
    await act(async () => arrive(new Response('%PDF')));
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('the window to download the script that is open', () => {
  /** A script whose last words the server does not have yet, until `now` says something else. */
  function openScript() {
    const listeners = new Set<() => void>();
    const [saving, script] = [{ status: 'saving' }, { read: () => [{ id: 'a', element: 'action', runs: [{ text: 'Rain.' }] }], titlePage: () => null }];
    const open = { unsaved: true, state: saving, script, getState: () => open.state, subscribe: (hear: () => void) => (listeners.add(hear), () => void listeners.delete(hear)) };
    const now = (status: string, unsaved = open.unsaved) =>
      act(async () => {
        Object.assign(open, { state: { status }, unsaved });
        listeners.forEach((hear) => hear());
      });
    return { open: open as unknown as OpenScript, now };
  }
  const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  it('goes on waiting over a short loss of the connection, and keeps the keyboard', async () => {
    answer = () => new Response('%PDF');
    const { open, now } = openScript();
    await act(async () => root.render(<DownloadDialog project={project} script={open} version={null} onClose={onClose} />));
    await press('Download');
    await later(4_000);
    const wait = [...document.querySelectorAll('button')].find((each) => each.textContent === 'Wait')!;
    wait.focus();
    await press('Wait');
    expect(labels()).not.toContain('Wait');
    expect(document.activeElement!.textContent).toBe('Storing your last words…');
    await now('offline');
    expect(document.querySelector('.notice')!.textContent).toBe('You are offline. The PDF is made as soon as you are connected again. The other kinds work, and so does Print.');
    await now('saving');
    expect([labels().includes('Storing your last words…'), asked]).toEqual([true, []]);
    await now('saved', false);
    expect(asked).toEqual([`/api/projects/p1/export?format=pdf&day=${fileDay()}&titlePage=0`]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('gives another kind of file to somebody who does not want to wait any more', async () => {
    const { open, now } = openScript();
    await act(async () => root.render(<DownloadDialog project={project} script={open} version={null} onClose={onClose} />));
    await press('Download');
    await now('offline');
    await press('Plain text');
    await press('Download');
    expect(onClose).toHaveBeenCalledWith(`The file is in your downloads: Night Office - ${fileDay()}.txt`);
    expect(asked).toEqual([]);
  });
});
