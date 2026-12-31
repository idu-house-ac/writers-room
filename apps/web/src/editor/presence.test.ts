// @vitest-environment jsdom
// Colleagues' carets are shown behind the letter they are behind on that colleague's own screen.
import { describe, expect, it } from 'vitest';
import type { Plugin, PluginView } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { L, Room, type Person } from '../../test/room';
import { LOOK_MS } from './patience';
import { collaborators, hideColleagues, leaveColleague, goBeforeColleague, presenceKey, readPerson, remoteCaretsPlugin, type Presence } from './presence';

/** A shared list of who is here, as the server keeps it. */
class Lobby {
  readonly states = new Map<number, Record<string, unknown>>();
  readonly listeners = new Map<number, Set<() => void>>();
  join(clientID: number, user: unknown): Presence {
    this.states.set(clientID, { user });
    this.listeners.set(clientID, new Set());
    this.tell();
    return {
      clientID,
      getStates: () => this.states,
      setLocalStateField: (field, value) => {
        this.states.set(clientID, { ...this.states.get(clientID), [field]: JSON.parse(JSON.stringify(value)) });
        this.tell();
      },
      on: (_event, listener) => void this.listeners.get(clientID)!.add(listener),
      off: (_event, listener) => void this.listeners.get(clientID)!.delete(listener),
    };
  }
  tell(): void {
    for (const set of this.listeners.values()) for (const listener of set) listener();
  }
}

/** Adds the plugin to a person who is already there, and draws nothing: there is no page in this test. */
function watch(p: Person, presence: Presence): void {
  const plugin = remoteCaretsPlugin(p.binding, presence) as Plugin;
  p.view.state = p.view.state.reconfigure({ plugins: [...p.view.state.plugins, plugin] });
  (p.view as unknown as { views: PluginView[] }).views.push(plugin.spec.view!(p.view as unknown as EditorView));
}

function pair() {
  const room = new Room([L('1', 'one'), L('2', 'two words'), L('3', 'three')]);
  const [ann, ben] = [room.join('Ann', 5), room.join('Ben', 9)];
  const lobby = new Lobby();
  watch(ann, lobby.join(5, { id: 'a', name: 'Ann', color: '#ff0000' }));
  watch(ben, lobby.join(9, { id: 'b', name: 'Ben', color: '#00ff00' }));
  /** The line of a colleague's caret with | at the caret and [ at the other end of a selection. */
  const sees = (p: Person) => {
    const [other] = collaborators(p.state);
    if (!other || other.pos === null) return null;
    const $pos = p.state.doc.resolve(other.pos);
    const text = $pos.parent.textContent;
    const caret = `${text.slice(0, $pos.parentOffset)}|${text.slice($pos.parentOffset)}`;
    return other.anchor === other.pos ? caret : `${caret} from ${p.state.doc.textBetween(Math.min(other.anchor!, other.pos), Math.max(other.anchor!, other.pos), '/')}`;
  };
  return { room, ann, ben, lobby, sees };
}

describe("a colleague's caret", () => {
  it('is where that colleague sees it, whatever is written above and beside it', () => {
    const { room, ann, ben, sees } = pair();
    ben.goTo(1, 3);
    room.settle();
    expect(sees(ann)).toBe('two| words');
    ann.goTo(0, 0);
    ann.type('zero ');
    ann.enter();
    expect(sees(ann)).toBe('two| words');
    ann.goTo(2, 3);
    ann.type(' or three');
    // Ann's letters go behind the letter Ben is behind.
    expect(sees(ann)).toBe('two| or three words');
    room.settle();
    expect(ben.picture).toBe('zero  / one / two| or three words / three');
    ben.type('!');
    room.settle();
    expect(sees(ann)).toBe('two!| or three words');
  });
  it('shows what is selected, also over several lines', () => {
    const { room, ann, ben, sees } = pair();
    ben.goTo(1, 4, 2, 2);
    room.settle();
    expect(sees(ann)).toBe('th|ree from words/th');
    ann.goTo(0, 3);
    ann.enter();
    expect(sees(ann)).toBe('th|ree from words/th');
  });
  it('goes with its line when that is dragged or cut', () => {
    const { room, ann, ben, sees } = pair();
    ben.goTo(1, 9);
    ann.undo.run((pen) => pen.move(['2'], null));
    room.settle();
    expect([sees(ann), ann.lines[0]!.id]).toEqual(['two words|', '2']);
    ben.clock += 10_000;
    const cut = ann.cut(0, 1);
    expect(sees(ann)).toBe('|one');
    ann.paste(1, cut);
    room.settle();
    expect(sees(ann)).toBe('two words|');
  });
  it('is drawn in front of the spaces at the end of a line, so that it does not begin a new row there', () => {
    const { room, ann, ben } = pair();
    /** Where the caret stands in the page, and by how many characters it is moved from there. */
    const drawn = () => presenceKey.getState(ann.state)!.decorations.find().map((d) => [ann.state.doc.resolve(d.from).parentOffset, collaborators(ann.state)[0]!.behind]);
    ben.goTo(1, 9);
    room.settle();
    expect(drawn()).toEqual([[9, 0]]);
    ben.type('  ');
    room.settle();
    expect(drawn()).toEqual([[9, 2]]);
    expect(collaborators(ann.state)[0]!.pos).toBe(ben.state.selection.head);
    ben.goTo(1, 10);
    room.settle();
    expect(drawn()).toEqual([[9, 1]]);
    // In the middle of a line a full row can end as well. But where a word begins, the caret belongs to that word.
    ben.goTo(1, 4);
    room.settle();
    expect(drawn()).toEqual([[4, 0]]);
    ben.type('  ');
    room.settle();
    expect(drawn()).toEqual([[6, 0]]);
    ben.goTo(1, 5);
    room.settle();
    expect(drawn()).toEqual([[3, 2]]);
    ben.goTo(1, 3);
    room.settle();
    expect(drawn()).toEqual([[3, 0]]);
    ben.goTo(1, 4, 1, 6);
    ben.backspace();
    room.settle();
    // As soon as they are at the end of the line, also when it is somebody else who takes away what was behind them.
    ann.goTo(1, 4, 1, 11);
    ann.backspace();
    room.settle();
    expect(drawn()).toEqual([[3, 1]]);
  });
  it('stays when the words in front of it are taken out, by its own person or by somebody else', () => {
    const { room, ann, ben } = pair();
    const drawn = () => presenceKey.getState(ann.state)!.decorations.find().map((d) => [d.from, d.to]);
    const start = ann.state.doc.child(0).nodeSize + 1;
    ben.goTo(1, 9);
    ann.goTo(1, 9);
    room.settle();
    expect(drawn()).toEqual([[start + 9, start + 9]]);
    ann.backspace();
    expect(drawn()).toEqual([[start + 8, start + 8]]);
    room.settle();
    expect(drawn()).toEqual([[start + 8, start + 8]]);
    ben.goTo(1, 2, 1, 7);
    room.settle();
    ben.backspace();
    room.settle();
    expect(drawn()).toEqual([[start + 2, start + 2]]);
    ben.goTo(1, 0, 1, 2);
    ben.backspace();
    room.settle();
    expect(ann.state.doc.child(1).textContent).toBe('d');
    expect(drawn()).toEqual([[start, start]]);
  });
  it('is not shown while a letter is being composed in place of the words beside it', async () => {
    const { room, ann, ben, sees } = pair();
    const drawn = () => presenceKey.getState(ann.state)!.decorations.find().map((d) => d.from);
    const near = (from: number, to: number) => {
      const { tr } = ann.state;
      const is = hideColleagues(tr, ann.state, from, to);
      ann.view.dispatch(tr);
      return is;
    };
    ben.goTo(1, 4);
    room.settle();
    const at = ann.state.doc.child(0).nodeSize + 5;
    expect(drawn()).toEqual([at]);
    expect(near(at - 4, at - 1)).toBe(false);
    expect(drawn()).toEqual([at]);
    const composing = Object.assign(ann.view, { composing: true });
    expect(near(at, at + 5)).toBe(true);
    expect(drawn()).toEqual([]);
    // Whatever he does meanwhile, or somebody else.
    ben.goTo(1, 9);
    room.settle();
    ann.type('!');
    await new Promise((done) => setTimeout(done, 4 * LOOK_MS));
    expect(drawn()).toEqual([]);
    composing.composing = false;
    await expect.poll(drawn).toEqual([ann.state.doc.child(0).nodeSize + 10]);
    expect(sees(ann)).toBe('two words|');
  });
  it('is not told before somebody has been in the text, and disappears with that person', () => {
    const { room, ann, ben, lobby, sees } = pair();
    ann.goTo(2, 5);
    ann.type('!');
    room.settle();
    // Ben's page has changed because of that, but he has not clicked anywhere yet.
    expect(sees(ann)).toBeNull();
    expect(collaborators(ann.state).map((p) => p.name)).toEqual(['Ben']);
    // Ann was there already when Ben opened the script.
    expect(collaborators(ben.state).map((p) => p.name)).toEqual(['Ann']);
    ben.goTo(0, 1);
    expect(sees(ann)).toBe('o|ne');
    lobby.states.delete(9);
    lobby.tell();
    expect(collaborators(ann.state)).toEqual([]);
  });
});

describe('the caret of this person', () => {
  /** Who stands behind spaces is drawn in front of them. */
  const person = (behind = 0) => `<span class="remote-caret ProseMirror-widget" style="--behind: ${behind}"><span class="remote-caret-label">Ben</span></span>`;
  const ben = person();
  const shown = (html: string) => {
    document.body.innerHTML = `<div><p data-element="action">${html}</p></div>`;
    return { dom: document.body.querySelector('div')!, composing: false };
  };
  const place = (node: Node | null, offset: number) =>
    node instanceof Text ? `${node.data.slice(0, offset)}|${node.data.slice(offset)}` : `${node!.nodeName} ${offset}`;

  /** Where the caret goes that a browser has put into that of a colleague. */
  const left = (html: string) => {
    const view = shown(html);
    const caret = getSelection()!;
    const spots = [...view.dom.querySelectorAll('.remote-caret')].flatMap((each) => [[each, 0], [each.firstChild!, 0], [each.firstChild!.firstChild!, 2]] as const);
    const places = spots.map(([node, offset]) => {
      caret.collapse(node, offset);
      leaveColleague({ ...view, composing: true });
      expect([caret.focusNode, caret.focusOffset]).toEqual([node, offset]);
      leaveColleague(view);
      return place(caret.focusNode, caret.focusOffset);
    });
    return [...new Set(places)];
  };

  it('does not stay in that of a colleague, where nothing can be written', () => {
    expect(left(`One ${ben}two`)).toEqual(['P 2']);
    expect(left(`${ben}two`)).toEqual(['P 1']);
    expect(left(`${ben}<br>`)).toEqual(['P 1']);
    expect(left(`One${ben}`)).toEqual(['One|']);
    expect(left(`One${ben}<br>`)).toEqual(['One|']);
  });

  it('goes into the words also when they have a comment or a look, are chosen by a colleague, or two stand there', () => {
    expect(left(`One <span class="comment-mark">two</span>${ben}`)).toEqual(['two|']);
    expect(left(`One <strong><span class="remote-selection">two</span></strong>${ben}`)).toEqual(['two|']);
    expect(left(`One${ben}${ben}`)).toEqual(['One|']);
    expect(left(`One<strong>two${ben}</strong>`)).toEqual(['two|']);
  });

  it('goes behind the spaces that a colleague has just typed', () => {
    expect(left(`One.${person(2)}  `)).toEqual(['  |']);
    expect(left(`OUT:${person(2)}<span class="hangs">  </span>`)).toEqual(['  |']);
    expect(left(`One.${person(1)}${person(3)}<em> </em>  `)).toEqual(['  |']);
    expect(left(`One.${person(1)}  two`)).toEqual([' | two']);
  });

  it('is left alone everywhere else', () => {
    const view = shown(`One ${ben}two`);
    const text = document.querySelector('p')!.firstChild!;
    getSelection()!.collapse(text, 1);
    leaveColleague(view);
    expect(getSelection()).toMatchObject({ focusNode: text, focusOffset: 1 });
  });

  it('is in the words in front of a colleague before a key takes it elsewhere, or behind them at the beginning of a row', () => {
    /** Where the browser has the caret; with two places, the choice began at the first one. In `lower` are the words of the next row. */
    const before = (html: string, [anchor, focus = anchor]: (readonly [string, number])[], lower = '') => {
      const view = shown(html);
      // Nothing has a place in jsdom.
      Range.prototype.getBoundingClientRect = function () {
        const y = lower && lower.includes((this.startContainer as Text).data) ? 16 : 0;
        return { top: y, bottom: y + 16 } as DOMRect;
      };
      const [a, f] = [anchor!, focus!].map(([what, offset]) => [what ? document.querySelector(what)! : document.querySelector('p')!, offset] as const);
      const caret = getSelection()!;
      caret.setBaseAndExtent(...a!, ...f!);
      goBeforeColleague({ ...view, composing: true });
      expect(caret).toMatchObject({ focusNode: f![0], focusOffset: f![1] });
      goBeforeColleague(view);
      return [place(caret.anchorNode, caret.anchorOffset), place(caret.focusNode, caret.focusOffset)];
    };
    const line = `He is <strong>here${ben}</strong> now`;
    expect(before(line, [['strong', 2]])).toEqual(['here|', 'here|']);
    expect(before(line, [['strong', 2], ['p', 0]])).toEqual(['here|', 'P 0']);
    expect(before(line, [['p', 0], ['strong', 2]])).toEqual(['P 0', 'here|']);
    expect(before(`One <strong>two</strong>${ben}${ben} three`, [['p', 4]])).toEqual(['two|', 'two|']);
    // The end of the row above would be another place for Home and End.
    expect(before(line, [['strong', 2]], ' now')).toEqual(['| now', '| now']);
    expect(before(line, [['strong', 2], ['p', 0]], ' now')).toEqual(['| now', 'P 0']);
    expect(before(`One ${ben}${ben}<em>two</em>`, [['p', 3]], 'two')).toEqual(['|two', '|two']);
    expect(before(`One ${ben}<span class="page-break ProseMirror-widget">2.</span>two`, [['p', 2]], 'two')).toEqual(['One |', 'One |']);
    // Nobody in front of it, or nothing in front of them.
    expect(before(line, [['strong', 1]])).toEqual(['STRONG 1', 'STRONG 1']);
    expect(before(`${ben}two`, [['p', 1]])).toEqual(['P 1', 'P 1']);
  });
});

describe('what a browser tells about its user', () => {
  it('is only believed as far as it makes sense', () => {
    expect(readPerson(1, null)).toBeNull();
    expect(readPerson(1, { user: 'x' })).toBeNull();
    expect(readPerson(1, { user: { id: 7, name: 'x' } })).toBeNull();
    expect(readPerson(1, { user: { id: 'a', name: { toString: 'x' }, color: 'red;background:url(//x)' }, cursor: 3 })).toEqual({ clientId: 1, id: 'a', name: 'Someone', color: '#888888', cursor: null });
    const odd = readPerson(1, { user: { id: 'a', name: `  ${'n'.repeat(500)}`, color: '#ABCDEF' }, cursor: { anchor: { left: [1, -2], right: 'x' }, head: { left: [1, 2] } } })!;
    expect([odd.name.length, odd.color]).toEqual([80, '#ABCDEF']);
    expect(odd.cursor).toEqual({ anchor: { left: null, right: null }, head: { left: [1, 2], right: null } });
  });
});
