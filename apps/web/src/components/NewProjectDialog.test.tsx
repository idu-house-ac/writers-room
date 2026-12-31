// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_TITLE_PAGE } from '@writers-room/shared';
import { readFile, type BroughtScript } from '../files/readFile';
import { NewProjectDialog } from './NewProjectDialog';

vi.mock('../files/readFile', () => ({ readFile: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sent: Record<string, unknown>[] = [];
let answer: () => Response;
let root: Root;
const onClose = vi.fn();
const onCreated = vi.fn();
const line = (element: string, text: string) => ({ element, runs: [{ text }] }) as BroughtScript['lines'][number];
const script = (more: Partial<BroughtScript> = {}): BroughtScript => ({
  kind: 'fountain',
  title: 'Lighthouse',
  lines: [line('sceneHeading', 'INT. LIGHTHOUSE - NIGHT'), line('action', 'Rain.'), line('character', 'MARTHA'), line('dialogue', 'No.')],
  titlePage: null,
  headingSpace: null,
  unsure: [],
  left: [],
  ...more,
});
const file = (name: string) => new File(['x'], name);

beforeEach(() => {
  sent.length = 0;
  onClose.mockReset();
  onCreated.mockReset();
  vi.mocked(readFile).mockReset();
  answer = () => Response.json({ project: { id: 'p1', title: 'Lighthouse' } });
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => (sent.push(JSON.parse(init.body as string) as Record<string, unknown>), answer()));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const show = (dropped: File[] | null = null, start: 'empty' | 'file' = 'file') => act(async () => root.render(<NewProjectDialog start={start} dropped={dropped} over={false} onClose={onClose} onCreated={onCreated} />));
const words = () => document.querySelector('[role=dialog]')!.textContent!;
const button = (name: string) => [...document.querySelectorAll('button')].find((each) => each.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());

describe('a new project from a file', () => {
  it('sends the script with what the file says about itself', async () => {
    const titlePage = { ...EMPTY_TITLE_PAGE, title: 'LIGHTHOUSE', authors: 'Ann Other' };
    vi.mocked(readFile).mockResolvedValue(script({ headingSpace: 1, titlePage }));
    await show([file('a.fountain')]);
    expect(words()).toContain('1 page · 1 scene · 1 character');
    expect(words()).toContain('Everything in the file was taken over.');
    expect(sent).toEqual([]);
    await press('Create project');
    expect(sent).toEqual([{ title: 'Lighthouse', formatProfile: 'feature', headingSpace: 1, titlePage, from: 'file', lines: script().lines.map((each) => ({ ...each, id: expect.stringMatching(/^[a-z0-9]{12}$/) as unknown })) }]);
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), true);
  });

  it('has two empty lines above headings when the file does not say', async () => {
    vi.mocked(readFile).mockResolvedValue(script());
    await show([file('a.fountain')]);
    await press('Create project');
    expect(sent[0]).toMatchObject({ headingSpace: 2, titlePage: null });
  });

  it('keeps everything in the window when the server does not take it', async () => {
    vi.mocked(readFile).mockResolvedValue(script());
    answer = () => Response.json({ error: { code: 'team_only', message: 'New projects are started by the team.' } }, { status: 403 });
    await show([file('a.fountain')]);
    await press('Create project');
    expect(document.querySelector('[role=alert]')!.textContent).toBe('New projects are started by the team.');
    expect(onCreated).not.toHaveBeenCalled();
    answer = () => Response.json({ project: { id: 'p1' } });
    await press('Create project');
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('shows the last file that was chosen, whichever is read first', async () => {
    const answers = new Map<string, (script: BroughtScript) => void>();
    const stops = new Map<string, AbortSignal>();
    vi.mocked(readFile).mockImplementation((each, stop) => new Promise((resolve) => (answers.set(each.name, resolve), stops.set(each.name, stop))));
    await show([file('long.fdx')]);
    expect(document.querySelector('[role=status]')!.textContent).toBe('Reading long.fdx…');
    await show([file('short.fdx')]);
    expect(stops.get('long.fdx')!.aborted).toBe(true);
    await act(async () => answers.get('short.fdx')!(script({ title: 'Short' })));
    await act(async () => answers.get('long.fdx')!(script({ title: 'Long' })));
    expect(document.querySelector<HTMLInputElement>('input[required]')!.value).toBe('Short');
    expect(words()).toContain('short.fdx');
    expect(words()).not.toContain('long.fdx');
  });

  it('takes no other file while the project is being made', async () => {
    vi.mocked(readFile).mockResolvedValue(script());
    let go = (_: Response) => {};
    answer = () => new Promise<Response>((resolve) => (go = resolve)) as unknown as Response;
    await show([file('a.fountain')]);
    await press('Create project');
    await show([file('b.fountain')]);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(words()).toContain('a.fountain');
    await act(async () => go(Response.json({ project: { id: 'p1' } })));
    expect(onCreated).toHaveBeenCalledWith({ id: 'p1' }, true);
  });

  it('says what is not certain', async () => {
    vi.mocked(readFile).mockResolvedValue(script({ kind: 'txt', unsure: ['CAFÉ', 'Renée'] }));
    await show([file('a.txt')]);
    expect(words()).toContain('headings, names and speeches were found by how they look');
    expect(words()).toContain('Some accents may be wrong, because this file does not say how its letters are written. Look at these: CAFÉ, Renée');
    vi.mocked(readFile).mockResolvedValue(script({ kind: 'txt', lines: [line('action', 'Dear all,')] }));
    await show([file('b.txt')]);
    expect(words()).toContain('No scene headings were found.');
    expect(words()).not.toContain('found by how they look');
  });

  it('shows the words that were left out, but not thousands of them', async () => {
    const items = Array.from({ length: 450 }, (_, i) => ({ words: `Note ${i + 1}`, scene: 'INT. LIGHTHOUSE - NIGHT', line: 1 }));
    vi.mocked(readFile).mockResolvedValue(script({ left: [{ what: 'note', count: 450, text: '450 notes were left out.', items }] }));
    await show([file('a.fountain')]);
    expect(words()).not.toContain('Note 1');
    expect(button('Show').getAttribute('aria-expanded')).toBe('false');
    await press('Show');
    expect(words()).toContain('Note 200INT. LIGHTHOUSE - NIGHT, page 1');
    expect(words()).not.toContain('Note 201');
    expect(words()).toContain('and 250 more');
  });
});

it('an empty project is only a title and a format, and nobody is taken into it', async () => {
  await show(null, 'empty');
  const title = document.querySelector<HTMLInputElement>('#np-title')!;
  expect(document.activeElement).toBe(title);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'New');
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Create project');
  expect(sent).toEqual([{ title: 'New', formatProfile: 'feature' }]);
  expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), false);
});
