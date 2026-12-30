// A script the way a person at the screen meets it, and the fixtures that open one for several people.
import { test as base, expect, type BrowserContext, type CDPSession, type Locator, type Page, type WebSocketRoute } from '@playwright/test';
import { BEN, OLIVE, PASSWORD, archive, changePerson, connect, cookiesOf, invite, join, keep, newAddress, newProject, type Project, type Role } from './people';

/** Lines are written down as "element: text". */
export const SCRIPT = [
  'sceneHeading: INT. LAUNDROMAT - NIGHT',
  'action: Twelve machines, one running. NADIA OKORO, 34, sits on a folding table.',
  'action: The door chimes. TOMAS, 60s, enters with a single sock.',
  'character: TOMAS',
  'parenthetical: (holding it up)',
  'dialogue: One of yours has the other half of my life in it.',
  'sceneHeading: EXT. LAUNDROMAT - CONTINUOUS',
  'action: Rain. Tomas drags a chair under the awning.',
  'character: TOMAS (V.O.)',
  'dialogue: Every business has a moment when it becomes a family.',
  "sceneHeading: INT. NADIA'S APARTMENT - DAY",
  'action: Unpacked boxes. A will on the kitchen counter under a mug.',
  'character: WILL',
  'dialogue: You will have to read it eventually.',
];

/** `script` with `added` behind the line that begins with `after`. */
export function withLines(script: string[], after: string, ...added: string[]): string[] {
  const at = script.findIndex((line) => line.startsWith(after));
  expect(at, after).toBeGreaterThanOrEqual(0);
  return [...script.slice(0, at + 1), ...added, ...script.slice(at + 1)];
}

export class ScriptPage {
  readonly paper: Locator;
  readonly lines: Locator;
  readonly status: Locator;
  readonly scenes: Locator;
  private readonly connections = new Set<WebSocketRoute>();
  private away = false;
  private input: CDPSession | undefined;

  constructor(readonly page: Page) {
    this.paper = page.locator('.paper');
    this.lines = this.paper.locator('[data-element]');
    this.status = page.locator('.save-status');
    this.scenes = page.locator('.scene-item');
  }

  async open(project: Project): Promise<void> {
    await this.page.goto(`/projects/${project.id}`);
    await expect(this.status).toHaveText(/^(Saved|Read only)$/);
  }

  /** Every line as "element: text", without the names at other people's carets. */
  read(): Promise<string[]> {
    return this.lines.evaluateAll((lines) =>
      lines.map((line) => {
        const copy = line.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.ProseMirror-widget').forEach((widget) => widget.remove());
        return `${(line as HTMLElement).dataset.element}: ${copy.textContent}`;
      }),
    );
  }

  /** Waits until these words are somewhere in the script. */
  async shows(words: string): Promise<void> {
    await expect.poll(async () => (await this.read()).some((line) => line.includes(words)), words).toBe(true);
  }

  /** Waits until the script reads exactly like this. */
  async reads(expected: string[]): Promise<void> {
    await expect.poll(() => this.read()).toEqual(expected);
  }

  /** The line that begins with these words. */
  async line(words: string): Promise<Locator> {
    let id: string | null = null;
    // Text and id in one look, because lines above can come and go between two.
    const find = async () => (id = await this.lines.evaluateAll((lines, words) => {
      const line = lines.find((line) => {
        const copy = line.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.ProseMirror-widget').forEach((widget) => widget.remove());
        return copy.textContent!.startsWith(words);
      });
      return line?.getAttribute('data-id') ?? null;
    }, words));
    await expect.poll(find, `a line that begins with "${words}"`).not.toBeNull();
    return this.paper.locator(`[data-id="${id}"]`);
  }

  /** Clicks behind the last letter of a line, or in front of the first one. */
  async click(words: string, where: 'end' | 'start' = 'end'): Promise<void> {
    const line = await this.line(words);
    const { width, height } = (await line.boundingBox())!;
    await line.click({ position: where === 'end' ? { x: width - 2, y: height - 4 } : { x: 1, y: 4 } });
    // No hand is quicker than this.
    await this.page.waitForTimeout(100);
  }

  /** Where these letters are on the screen. */
  async placeOf(text: string, line: string): Promise<{ left: number; right: number; y: number }> {
    const place = await (await this.line(line)).evaluate((dom, text) => {
      const pieces = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
      while (pieces.nextNode()) {
        const piece = pieces.currentNode as Text;
        const at = piece.data.indexOf(text);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(piece, at);
        range.setEnd(piece, at + text.length);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, y: (top + bottom) / 2 };
      }
      return null;
    }, text);
    if (!place) throw new Error(`"${text}" is not in one piece in the line "${line}".`);
    return place;
  }

  /** Double-clicks a word. */
  async select(word: string, line = word): Promise<void> {
    await (await this.line(line)).scrollIntoViewIfNeeded();
    const { left, right, y } = await this.placeOf(word, line);
    await this.page.mouse.dblclick((left + right) / 2, y);
    await this.page.waitForTimeout(100);
    // Some browsers give the capitals that are shown, others what was typed.
    expect((await this.page.evaluate(() => getSelection()!.toString().trim())).toLowerCase()).toBe(word.toLowerCase());
  }

  /** Chooses the element of the line that the caret is in. */
  async setElement(element: string): Promise<void> {
    await this.page.getByRole('button', { name: /^Element: / }).click();
    await this.page.getByRole('menuitemradio', { name: element }).click();
  }

  /** Types at the speed of a quick writer. */
  async type(text: string): Promise<void> {
    await this.page.keyboard.type(text, { delay: 35 });
  }

  /** Writes something as it is done with several keys: what the browser shows key by key, and what comes out in the end. */
  async compose(steps: string[], result: string): Promise<void> {
    this.input ??= await this.page.context().newCDPSession(this.page);
    for (const text of steps) {
      await this.input.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await this.page.waitForTimeout(90);
    }
    await this.input.send('Input.insertText', { text: result });
  }

  /** Pastes lines as if they had been copied from another script. */
  async paste(lines: string[]): Promise<void> {
    const html = lines.map((line, i) => {
      const [, element, text] = /^(\w+): (.*)$/.exec(line)!;
      return `<p data-element="${element}" data-id="copied${i}"${i ? '' : ' data-pm-slice="0 0 []"'}>${text}</p>`;
    });
    await this.paper.focus();
    await this.paper.evaluate((paper, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', text);
      paper.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, html.join(''));
  }

  /** Drags a scene in the list on the left in front of another one. */
  async moveScene(heading: string, before: string): Promise<void> {
    await this.scenes.filter({ hasText: heading }).dragTo(this.scenes.filter({ hasText: before }), { targetPosition: { x: 60, y: 3 } });
  }

  /** From here on `disconnect` can cut this page off. To be called before the script is opened. */
  async cutable(): Promise<void> {
    await this.page.routeWebSocket(/\/collab/, async (connection) => {
      if (this.away) return connection.close();
      this.connections.add(connection);
      connection.connectToServer();
    });
    await this.page.route('**/api/**', (route) => (this.away ? route.abort('internetdisconnected') : route.fallback()));
  }

  /** Nothing gets through to the server any more, and nothing comes from it. */
  async disconnect(): Promise<void> {
    this.away = true;
    for (const connection of this.connections) await connection.close();
    this.connections.clear();
  }

  reconnect(): void {
    this.away = false;
  }
}

/** Gives a member another role in the Share window, which is open on this page. */
export async function giveRole(page: Page, name: string, role: Role): Promise<void> {
  const roles = page.getByRole('dialog').getByLabel(`Role for ${name}`);
  await roles.selectOption(role);
  await page.getByRole('button', { name: role === 'owner' ? `Make ${name} an Owner` : /^Change to / }).click();
  await expect(page.getByRole('group', { name: 'Question' })).toHaveCount(0);
  await expect(roles).toHaveValue(role);
}

/** Removes a member in the Share window, which is open on this page. Returns what the window asked before. */
export async function remove(page: Page, name: string): Promise<string> {
  const member = page.getByRole('dialog').locator('.member', { hasText: name });
  await member.getByRole('button', { name: `Remove ${name}` }).click();
  const question = member.getByRole('group', { name: 'Question' });
  const asked = await question.innerText();
  await question.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(member).toHaveCount(0);
  return asked;
}

interface Fixtures {
  /** Another browser of somebody. Without a name nobody is signed in in it. */
  arrive: (person?: string) => Promise<ScriptPage>;
  /** A project of Olive's in which Ben is a writer, open in front of both. Olive has put the lines there. */
  room: (options?: { script?: string[]; prepare?: (page: ScriptPage, person: string) => Promise<void> }) => Promise<{ project: Project; olive: ScriptPage; ben: ScriptPage }>;
  /** Somebody new joins the project as a writer, with an account of their own. */
  newcomer: (name: string, project: Project) => Promise<ScriptPage>;
  /** Somebody new who is on the team, with a project of their own open. Olive's invitations soon go out without emails: there is a limit for each day. */
  colleague: (name: string) => Promise<{ project: Project; page: ScriptPage }>;
}

export const test = base.extend<Fixtures>({
  arrive: async ({ browser }, use) => {
    const errors: string[] = [];
    const contexts: BrowserContext[] = [];
    await use(async (person) => {
      const context = await browser.newContext();
      contexts.push(context);
      if (person) await context.addCookies(cookiesOf(person));
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(`${person ?? 'somebody new'}: ${error.stack ?? error.message}`));
      return new ScriptPage(page);
    });
    await Promise.all(contexts.map((context) => context.close()));
    expect(errors, 'errors on the pages').toEqual([]);
  },

  room: async ({ playwright, arrive }, use, { title }) => {
    const [owner, writer] = await Promise.all([connect(playwright, OLIVE), connect(playwright, BEN)]);
    const { user } = (await (await writer.get('/api/auth/me')).json()) as { user: { id: string; email: string } };
    const projects: Project[] = [];
    await use(async ({ script = SCRIPT, prepare } = {}) => {
      const project = await newProject(owner, title.slice(0, 30));
      projects.push(project);
      await join(writer, await invite(owner, project.id, user.email, 'writer'), { as: user.id });
      const open = async (person: string) => {
        const page = await arrive(person);
        await prepare?.(page, person);
        await page.open(project);
        return page;
      };
      const olive = await open(OLIVE);
      if (script.length) await olive.paste(script);
      await expect(olive.status).toHaveText('Saved');
      const ben = await open(BEN);
      if (script.length) await Promise.all([olive.reads(script), ben.reads(script)]);
      return { project, olive, ben };
    });
    for (const { id } of projects) await archive(owner, id);
    await Promise.all([owner.dispose(), writer.dispose()]);
  },

  newcomer: async ({ playwright, arrive }, use) => {
    await use(async (name, project) => {
      const [owner, person] = await Promise.all([connect(playwright, OLIVE), connect(playwright)]);
      await join(person, await invite(owner, project.id, newAddress(name), 'writer'), { name, password: PASSWORD });
      await keep(person, name);
      await Promise.all([owner.dispose(), person.dispose()]);
      const page = await arrive(name);
      await page.open(project);
      return page;
    });
  },

  colleague: async ({ playwright, arrive }, use, { title }) => {
    await use(async (name) => {
      const [owner, person] = await Promise.all([connect(playwright, OLIVE), connect(playwright)]);
      const first = await newProject(owner, `An account for ${name}`);
      const { user } = await join(person, await invite(owner, first.id, newAddress(name), 'writer'), { name, password: PASSWORD });
      await archive(owner, first.id);
      await changePerson(owner, user.id, { standing: 'team' });
      await keep(person, name);
      const project = await newProject(person, title.slice(0, 30));
      await Promise.all([owner.dispose(), person.dispose()]);
      const page = await arrive(name);
      await page.open(project);
      await page.paste(SCRIPT);
      await expect(page.status).toHaveText('Saved');
      return { project, page };
    });
  },
});

export { expect };
