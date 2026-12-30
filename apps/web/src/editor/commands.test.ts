// Every Enter/Tab transition from the table in BRIEF.md, run on ProseMirror state without a DOM.
// Text is kept as it was typed; capitals are only shown (see shownText in the shared package).
import { describe, expect, it, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { AllSelection, EditorState, Plugin, TextSelection, type PluginKey, type Command } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { baseExtensions } from './elements';
import { presenceKey } from './presence';
import { backspaceAtTop, backspaceInBrackets, enterCommand, sameElementCommand, selectedElement, readsLikeTransition, setElement, tabCommand, tabWayPlugin, typedBracket } from './commands';

const schema = getSchema(baseExtensions);
const P = FEATURE_PROFILE;

/** The table in BRIEF.md. Written out here, so that a slip in the format profile is noticed. */
const TABLE: [ElementType, enter: ElementType, enterWhenEmpty: ElementType, tab: ElementType, tabWhenEmpty: ElementType][] = [
  ['sceneHeading', 'action', 'action', 'action', 'action'],
  ['action', 'action', 'action', 'character', 'character'],
  ['character', 'dialogue', 'action', 'parenthetical', 'action'],
  ['parenthetical', 'dialogue', 'dialogue', 'dialogue', 'dialogue'],
  ['dialogue', 'action', 'action', 'parenthetical', 'parenthetical'],
  ['transition', 'sceneHeading', 'action', 'sceneHeading', 'sceneHeading'],
  ['shot', 'action', 'action', 'action', 'action'],
  ['centered', 'action', 'action', 'action', 'action'],
];

function docOf(blocks: [ElementType, string][]): PmNode {
  return schema.nodes.doc!.create(
    null,
    blocks.map(([element, text], i) => schema.nodes.line!.create({ element, id: `l${i}` }, text ? schema.text(text) : null)),
  );
}

/** State with the cursor in block `index` at `offset` (default: end of the block). */
function stateAt(blocks: [ElementType, string][], index = blocks.length - 1, offset?: number) {
  const doc = docOf(blocks);
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  const inner = pos + 1 + (offset ?? doc.child(index).content.size);
  return EditorState.create({ doc, selection: TextSelection.create(doc, inner), plugins: [tabWayPlugin()] });
}

function run(state: EditorState, command: Command) {
  let next = state;
  const ok = command(state, (tr) => {
    next = state.apply(tr);
  });
  return { ok, state: next, blocks: shape(next), cursorBlock: next.selection.$from.index(0), cursorOffset: next.selection.$from.parentOffset };
}

const shape = (s: EditorState): [string, string][] => {
  const out: [string, string][] = [];
  s.doc.forEach((n) => out.push([n.attrs.element as string, n.textContent]));
  return out;
};
const ids = (s: EditorState): (string | null)[] => {
  const out: (string | null)[] = [];
  s.doc.forEach((n) => out.push(n.attrs.id as string | null));
  return out;
};
const elementAt = (s: EditorState) => s.doc.firstChild!.attrs.element as string;

describe('Enter at the end of a filled block follows the table', () => {
  for (const [type, target] of TABLE) {
    it(`${type} → ${target}`, () => {
      const text = type === 'parenthetical' ? '(beat)' : type === 'transition' ? 'CUT TO:' : 'Some text';
      const r = run(stateAt([[type, text]]), enterCommand(P));
      expect(r.ok).toBe(true);
      expect(r.blocks).toEqual([[type, text], [target, '']]);
      expect(r.cursorBlock).toBe(1);
    });
  }
});

describe('Enter on an empty block converts it in place', () => {
  for (const [type, , target] of TABLE) {
    it(`${type} → ${target}`, () => {
      const r = run(stateAt([['action', 'Above.'], [type, '']]), enterCommand(P));
      expect(r.ok).toBe(true);
      if (target === type) {
        expect(r.blocks).toEqual([['action', 'Above.'], [type, ''], ['action', '']]);
        expect(r.cursorBlock).toBe(2);
      } else {
        expect(r.blocks).toEqual([['action', 'Above.'], [target, '']]);
        expect(r.cursorBlock).toBe(1);
      }
    });
  }
});

describe('Enter inside a block splits it and keeps the element', () => {
  it('splits dialogue mid-sentence', () => {
    const r = run(stateAt([['character', 'ANNA'], ['dialogue', 'Hello there']], 1, 5), enterCommand(P));
    expect(r.blocks).toEqual([['character', 'ANNA'], ['dialogue', 'Hello'], ['dialogue', ' there']]);
    expect(r.cursorBlock).toBe(2);
    expect(r.cursorOffset).toBe(0);
  });
  it('replaces a selection before splitting', () => {
    const base = stateAt([['action', 'Hello cruel world']], 0, 5);
    const withSel = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 6, 12)));
    const r = run(withSel, enterCommand(P));
    expect(r.blocks).toEqual([['action', 'Hello'], ['action', ' world']]);
  });
  it('replaces a selection over several lines, and one of everything', () => {
    const base = stateAt([['character', 'ANNA'], ['dialogue', 'Hello there'], ['action', 'She waits.']]);
    const from = 1 + 2;
    const some = base.apply(base.tr.setSelection(TextSelection.create(base.doc, from, base.doc.content.size - 1 - 6)));
    const r = run(some, enterCommand(P));
    expect(r.blocks).toEqual([['character', 'AN'], ['character', 'waits.']]);
    expect([r.cursorBlock, r.cursorOffset]).toEqual([1, 0]);
    const all = run(base.apply(base.tr.setSelection(new AllSelection(base.doc))), enterCommand(P));
    expect(all.ok).toBe(true);
    expect(all.blocks).toEqual([['action', ''], ['action', '']]);
  });
});

/** What Tab (or Shift+Tab, as -1) makes of a line, pressed again and again. */
function tabs(state: EditorState, ...steps: (1 | -1)[]) {
  let s = state;
  const seen = steps.map((step) => {
    s = run(s, tabCommand(P, step)).state;
    return elementAt(s);
  });
  return { seen, state: s };
}
const EIGHT: 1[] = [1, 1, 1, 1, 1, 1, 1, 1];

describe('Tab on an empty line goes where the table says, and then to all the others', () => {
  for (const [type, , , , target] of TABLE) {
    it(`${type} → ${target}`, () => {
      const r = run(stateAt([[type, type === 'parenthetical' ? '()' : '']], 0, type === 'parenthetical' ? 1 : 0), tabCommand(P));
      expect(r.ok).toBe(true);
      expect(r.blocks).toEqual([[target, target === 'parenthetical' ? '()' : '']]);
      expect(r.cursorOffset).toBe(target === 'parenthetical' ? 1 : 0);
    });
    it(`${type} is reached again after all eight`, () => {
      const { seen, state } = tabs(stateAt([[type, '']]), ...EIGHT);
      expect([...seen].sort()).toEqual(TABLE.map(([each]) => each).sort());
      expect(seen[7]).toBe(type);
      expect(state.doc.firstChild!.textContent).toBe(type === 'parenthetical' ? '()' : '');
    });
  }
  it('in this order after an action and after a speech', () => {
    expect(tabs(stateAt([['action', '']]), ...EIGHT, 1).seen).toEqual(['character', 'parenthetical', 'dialogue', 'transition', 'shot', 'centered', 'sceneHeading', 'action', 'character']);
    expect(tabs(stateAt([['dialogue', '']]), ...EIGHT).seen).toEqual(['parenthetical', 'transition', 'shot', 'centered', 'sceneHeading', 'action', 'character', 'dialogue']);
  });
  it('Shift+Tab goes back the way it came, and backwards when there is none', () => {
    expect(tabs(stateAt([['dialogue', '']]), 1, 1, -1, -1).seen).toEqual(['parenthetical', 'transition', 'parenthetical', 'dialogue']);
    expect(tabs(stateAt([['parenthetical', '()']], 0, 1), -1, -1, 1).seen).toEqual(['character', 'action', 'character']);
  });
  it('the way is forgotten when something else happens in between', () => {
    const { state } = tabs(stateAt([['action', '']]), 1, 1, 1);
    expect(elementAt(state)).toBe('dialogue');
    const typed = state.apply(state.tr.insertText('x'));
    const empty = typed.apply(typed.tr.delete(1, 2));
    expect(tabs(empty, 1).seen).toEqual(['parenthetical']);
  });
});

describe('Tab at the start of a filled line changes its element', () => {
  it('takes the line through the formats, keeping the text and the caret in front of it', () => {
    let s = stateAt([['action', 'Bob']], 0, 0);
    const seen: [string, string][] = [];
    for (let i = 0; i < 3; i++) {
      s = run(s, tabCommand(P)).state;
      seen.push([elementAt(s), s.doc.firstChild!.textContent]);
      expect(s.selection.$from.parentOffset).toBe(0);
    }
    expect(seen).toEqual([['character', 'Bob'], ['parenthetical', '(Bob)'], ['dialogue', 'Bob']]);
    expect(ids(s)).toEqual(['l0']);
    expect(tabs(stateAt([['dialogue', 'Bob']], 0, 0), ...EIGHT).seen).toHaveLength(8);
  });
  it('Shift+Tab cycles backwards, and does nothing further on in the line', () => {
    expect(run(stateAt([['character', 'BOB']], 0, 0), tabCommand(P, -1)).blocks).toEqual([['action', 'BOB']]);
    for (const offset of [2, 3]) expect(run(stateAt([['character', 'BOB']], 0, offset), tabCommand(P, -1))).toMatchObject({ ok: true, blocks: [['character', 'BOB']], cursorOffset: offset });
  });
  it('and so it does when the whole line is selected', () => {
    const base = stateAt([['action', 'Bob'], ['action', 'x']], 0);
    const r = run(base.apply(base.tr.setSelection(TextSelection.create(base.doc, 1, 4))), tabCommand(P));
    expect(r.blocks).toEqual([['character', 'Bob'], ['action', 'x']]);
    expect(r.state.selection.empty).toBe(false);
  });
});

describe('Tab with several lines selected', () => {
  const select = (blocks: [ElementType, string][], from: number, to: number) => {
    const base = stateAt(blocks);
    return base.apply(base.tr.setSelection(TextSelection.create(base.doc, from, to)));
  };
  it('changes all of them when they are the same, and they stay selected', () => {
    let s = select([['action', 'ab'], ['action', 'cd'], ['action', 'ef']], 2, 7);
    s = run(s, tabCommand(P)).state;
    expect(shape(s)).toEqual([['character', 'ab'], ['character', 'cd'], ['action', 'ef']]);
    s = run(s, tabCommand(P)).state;
    expect(shape(s)).toEqual([['parenthetical', '(ab)'], ['parenthetical', '(cd)'], ['action', 'ef']]);
    s = run(s, tabCommand(P, -1)).state;
    expect(shape(s)).toEqual([['character', 'ab'], ['character', 'cd'], ['action', 'ef']]);
    expect(selectedElement(s)).toBe('character');
  });
  it('does not count a line that is only selected up to its beginning', () => {
    expect(run(select([['action', 'ab'], ['dialogue', 'cd']], 1, 5), tabCommand(P)).blocks).toEqual([['character', 'ab'], ['dialogue', 'cd']]);
  });
  it('changes nothing when they differ, says so, and does not leave the script', () => {
    const say = vi.fn();
    const s = select([['character', 'ab'], ['dialogue', 'cd']], 1, 7);
    const r = run(s, tabCommand(P, 1, say));
    expect(r.ok).toBe(true);
    expect(r.state).toBe(s);
    expect(say).toHaveBeenCalledOnce();
    expect(selectedElement(s)).toBeNull();
  });
});

describe('Tab at the end of a scene heading asks for what is missing', () => {
  it.each([
    ['INT', 'INT. '],
    ['INT.', 'INT. '],
    ['i/e', 'i/e '],
    ['INT. KITCHEN', 'INT. KITCHEN - '],
    ['INT. KITCHEN ', 'INT. KITCHEN - '],
    ['INT. WELL-KNOWN BAR', 'INT. WELL-KNOWN BAR - '],
    ['INT. HOUSE - KITCHEN', 'INT. HOUSE - KITCHEN - '],
  ])('"%s" → "%s"', (before, after) => {
    const r = run(stateAt([['sceneHeading', before]]), tabCommand(P));
    expect(r.blocks).toEqual([['sceneHeading', after]]);
    expect(r.cursorOffset).toBe(after.length);
  });
  it.each([
    ['INT. KITCHEN - DAY', 'INT. KITCHEN - DAY'],
    ['INT. HOUSE - KITCHEN - THREE DAYS LATER', 'INT. HOUSE - KITCHEN - THREE DAYS LATER'],
    ['INT. HOUSE - KITCHEN - ', 'INT. HOUSE - KITCHEN'],
    ['MONTAGE', 'MONTAGE'],
    ['INT. ', 'INT. '],
    ['INT. KITCHEN - ', 'INT. KITCHEN'],
  ])('"%s" is finished, so it goes on', (before, after) => {
    expect(run(stateAt([['sceneHeading', before]]), tabCommand(P)).blocks).toEqual([['sceneHeading', after], ['action', '']]);
  });
  it('Enter always goes on, and leaves no dash behind', () => {
    expect(run(stateAt([['sceneHeading', 'INT. KITCHEN - ']]), enterCommand(P)).blocks).toEqual([['sceneHeading', 'INT. KITCHEN'], ['action', '']]);
    expect(run(stateAt([['sceneHeading', 'INT. KITCHEN']]), enterCommand(P)).blocks).toEqual([['sceneHeading', 'INT. KITCHEN'], ['action', '']]);
  });
});

describe('Tab after a filled block adds the next element', () => {
  for (const [type, , , target] of TABLE) {
    it(`${type} → ${target}`, () => {
      const text = type === 'parenthetical' ? '(beat)' : 'Text';
      const r = run(stateAt([[type, text]]), tabCommand(P));
      expect(r.blocks).toEqual([[type, text], [target, target === 'parenthetical' ? '()' : '']]);
      expect(r.cursorBlock).toBe(1);
      if (target === 'parenthetical') expect(r.cursorOffset).toBe(1);
    });
  }
});

describe('element switching', () => {
  it('Mod+N sets the element of the current block, which stays the same line with the same text', () => {
    const r = run(stateAt([['action', 'above'], ['action', 'bob']]), setElement('character'));
    expect(r.blocks).toEqual([['action', 'above'], ['character', 'bob']]);
    expect(ids(r.state)).toEqual(['l0', 'l1']);
    expect(r.cursorOffset).toBe(3);
  });
  it('sets the element of every selected line', () => {
    const base = stateAt([['action', 'a'], ['dialogue', 'b'], ['transition', 'c'], ['action', 'd']]);
    const some = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 1, 8)));
    expect(run(some, setElement('shot')).blocks).toEqual([['shot', 'a'], ['shot', 'b'], ['shot', 'c'], ['action', 'd']]);
    // Only up to its beginning is not selected.
    const less = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 1, 7)));
    expect(run(less, setElement('shot')).blocks).toEqual([['shot', 'a'], ['shot', 'b'], ['transition', 'c'], ['action', 'd']]);
    const all = base.apply(base.tr.setSelection(new AllSelection(base.doc)));
    expect(run(all, setElement('action')).blocks.map(([element]) => element)).toEqual(['action', 'action', 'action', 'action']);
  });
});

describe('a parenthetical has one pair of brackets', () => {
  it.each([
    ['beat', '(beat)'],
    ['(beat)', '(beat)'],
    ['(beat', '(beat)'],
    ['beat)', '(beat)'],
    ['(softly) and (then)', '((softly) and (then))'],
    ['', '()'],
  ])('"%s" becomes "%s"', (before, after) => {
    const r = run(stateAt([['dialogue', before]]), setElement('parenthetical'));
    expect(r.blocks).toEqual([['parenthetical', after]]);
    expect(r.cursorOffset).toBe(before.endsWith(')') && !before.includes('and') ? after.length : after.length - 1);
    // Back again it is what it was, also when the brackets were typed.
    expect(run(r.state, setElement('dialogue')).blocks).toEqual([['dialogue', /^\(beat$|^beat\)$/.test(before) ? 'beat' : before]]);
  });
  it('which goes away when it becomes something else later', () => {
    expect(run(stateAt([['parenthetical', '(beat)']]), setElement('dialogue')).blocks).toEqual([['dialogue', 'beat']]);
  });
  it('and brackets that were typed are there again after Tab has been all the way round', () => {
    const text = '(They all look at each other.)';
    const { state } = tabs(stateAt([['action', text]], 0, 0), 1, 1, 1);
    expect(shape(state)).toEqual([['dialogue', text]]);
    expect(shape(tabs(state, -1, -1, -1).state)).toEqual([['action', text]]);
  });
  it('and nothing else is taken away', () => {
    expect(run(stateAt([['parenthetical', '(softly) and (then)']]), setElement('dialogue')).blocks).toEqual([['dialogue', '(softly) and (then)']]);
    expect(run(stateAt([['action', '(beat)']]), setElement('dialogue')).blocks).toEqual([['dialogue', '(beat)']]);
  });
  const typed = (s: EditorState, text: string) => {
    const tr = typedBracket(s, text);
    return tr && [s.apply(tr).doc.firstChild!.textContent, tr.selection.from - 1];
  };
  it('typing ")" before the one that is there skips over it, and a second "(" is not put in', () => {
    expect(typed(stateAt([['parenthetical', '(beat)']], 0, 5), ')')).toEqual(['(beat)', 6]);
    expect(typed(stateAt([['parenthetical', '(beat)']], 0, 2), ')')).toBeNull();
    expect(typed(stateAt([['parenthetical', '()']], 0, 1), '(')).toEqual(['()', 1]);
    expect(typed(stateAt([['parenthetical', '(a)']], 0, 1), '(')).toBeNull();
    expect(typed(stateAt([['dialogue', '()']], 0, 1), '(')).toBeNull();
  });
  it('Backspace between new brackets makes an empty speech of it, so that nobody types into the cue above', () => {
    const r = run(stateAt([['character', 'ANNA'], ['parenthetical', '()'], ['action', 'x']], 1, 1), backspaceInBrackets());
    expect(r.blocks).toEqual([['character', 'ANNA'], ['dialogue', ''], ['action', 'x']]);
    expect([r.cursorBlock, r.cursorOffset]).toEqual([1, 0]);
    expect(run(stateAt([['parenthetical', '(a)']], 0, 2), backspaceInBrackets()).ok).toBe(false);
  });
  it('Enter between new brackets makes a speech of it', () => {
    expect(run(stateAt([['character', 'ANNA'], ['parenthetical', '()']], 1, 1), enterCommand(P)).blocks).toEqual([['character', 'ANNA'], ['dialogue', '']]);
  });
  it('Enter goes on in the speech that stands below already', () => {
    const lines: [ElementType, string][] = [['parenthetical', '(beat)'], ['dialogue', 'Hello.']];
    for (const offset of [5, 6]) {
      const r = run(stateAt(lines, 0, offset), enterCommand(P));
      expect(r.blocks).toEqual(lines);
      expect([r.cursorBlock, r.cursorOffset]).toEqual([1, 0]);
    }
    const blank = run(stateAt([['character', 'ANNA'], ['parenthetical', '()'], ['dialogue', 'Hello.']], 1, 1), enterCommand(P));
    expect(blank.blocks).toEqual([['character', 'ANNA'], ['dialogue', 'Hello.']]);
    expect([blank.cursorBlock, blank.cursorOffset]).toEqual([1, 0]);
  });
});

describe('Enter in front of a line puts an empty one above it', () => {
  it.each<[ElementType, string, ElementType]>([
    ['sceneHeading', 'INT. A', 'action'],
    ['character', 'ANNA', 'action'],
    ['transition', 'CUT TO:', 'action'],
    ['shot', 'CLOSE ON', 'action'],
    ['action', 'She waits.', 'action'],
    ['dialogue', 'Hello.', 'dialogue'],
    ['parenthetical', '(beat)', 'dialogue'],
    ['centered', 'THE END', 'centered'],
  ])('%s', (type, text, above) => {
    const r = run(stateAt([['action', 'x'], [type, text]], 1, 0), enterCommand(P));
    expect(r.blocks).toEqual([['action', 'x'], [above, ''], [type, text]]);
    expect([r.cursorBlock, r.cursorOffset]).toEqual([2, 0]);
  });
});

it('Enter leaves the dash of a heading when a colleague is in it, who may be about to write the time of day', () => {
  const people = [{ pos: 5 }];
  const presence = new Plugin<unknown>({ key: presenceKey as PluginKey<unknown>, state: { init: () => ({ people }), apply: (_tr, value) => value } });
  const { doc, selection } = stateAt([['sceneHeading', 'INT. BAR - ']]);
  const at = (plugins: Plugin[]) => run(EditorState.create({ doc, selection, plugins }), enterCommand(P)).blocks[0];
  expect(at([])).toEqual(['sceneHeading', 'INT. BAR']);
  expect(at([presence])).toEqual(['sceneHeading', 'INT. BAR - ']);
});

describe('a line that is nothing but a transition', () => {
  it.each(['FADE OUT.', 'Fade out', 'fade to black.', 'CUT TO BLACK:', 'SMASH CUT TO BLACK', 'Smash to black.', 'cut to:', 'Smash cut to:', 'Dissolve to:', 'Slow fade to:', 'Crossfade to:', 'Cut back to:'])('"%s"', (text) => {
    expect(readsLikeTransition(stateAt([['action', text]]))).toBe('l0');
    expect(readsLikeTransition(stateAt([['dialogue', text]]))).toBeNull();
  });
  it.each(['FADE IN:', 'They fade out.', 'Fade out the lights', 'He walked to:', 'Cut to: the kitchen.', 'Anna will cut to:'])('but not "%s"', (text) => {
    expect(readsLikeTransition(stateAt([['action', text]]))).toBeNull();
  });
});

describe('Shift+Enter', () => {
  it.each(['dialogue', 'action', 'character', 'sceneHeading'] as const)('writes on in another line of the same element: %s', (type) => {
    const r = run(stateAt([[type, 'First'], ['action', 'x']], 0), sameElementCommand(P));
    expect(r.blocks).toEqual([[type, 'First'], [type, ''], ['action', 'x']]);
    expect(r.cursorBlock).toBe(1);
  });
  it('is the same as Enter in the middle of a line', () => {
    expect(run(stateAt([['dialogue', 'Hello there']], 0, 5), sameElementCommand(P)).blocks).toEqual([['dialogue', 'Hello'], ['dialogue', ' there']]);
  });
});

describe('Backspace at the very top', () => {
  it('turns an empty line there into action and leaves everything else to the editor', () => {
    const r = run(stateAt([['sceneHeading', ''], ['action', 'x']], 0), backspaceAtTop());
    expect(r.blocks).toEqual([['action', ''], ['action', 'x']]);
    expect(ids(r.state)).toEqual(['l0', 'l1']);
    // Nothing to do, but the key must not reach a command that would replace the line.
    expect(run(stateAt([['sceneHeading', 'INT. A']], 0, 0), backspaceAtTop())).toMatchObject({ ok: true, blocks: [['sceneHeading', 'INT. A']] });
    expect(run(stateAt([['sceneHeading', 'INT. A']], 0, 1), backspaceAtTop()).ok).toBe(false);
    expect(run(stateAt([['action', 'x'], ['character', '']]), backspaceAtTop()).ok).toBe(false);
  });
});
