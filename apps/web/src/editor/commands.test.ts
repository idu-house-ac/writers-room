// Every Enter/Tab transition from the table in BRIEF.md, run on ProseMirror state without a DOM.
// Text is kept as it was typed; capitals are only shown (see shownText in the shared package).
import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { AllSelection, EditorState, TextSelection, type Command } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { ELEMENT_TYPES, FEATURE_PROFILE, type ElementType } from '@writers-room/shared';
import { baseExtensions } from './elements';
import { backspaceAtTop, enterCommand, setElement, tabCommand, shiftTabCommand, skipClosingParen, cycleElement, EMPTY_ENTER_TARGET } from './commands';
import { smartTypeTarget } from './smartType';

const schema = getSchema(baseExtensions);
const P = FEATURE_PROFILE;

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
  return EditorState.create({ doc, selection: TextSelection.create(doc, inner) });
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
  for (const type of ELEMENT_TYPES) {
    it(`${type} → ${P.elements[type].enterTo}`, () => {
      const text = type === 'parenthetical' ? '(beat)' : type === 'transition' ? 'CUT TO:' : 'Some text';
      const r = run(stateAt([[type, text]]), enterCommand(P));
      expect(r.ok).toBe(true);
      expect(r.blocks).toEqual([[type, text], [P.elements[type].enterTo, '']]);
      expect(r.cursorBlock).toBe(1);
    });
  }
});

describe('Enter on an empty block converts it in place', () => {
  for (const type of ELEMENT_TYPES) {
    const target = EMPTY_ENTER_TARGET[type];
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

describe('Tab on an empty line cycles through every element', () => {
  for (const type of ELEMENT_TYPES) {
    it(`${type} → ${cycleElement(type, 1)}`, () => {
      const r = run(stateAt([[type, '']]), tabCommand(P));
      expect(r.ok).toBe(true);
      const target = cycleElement(type, 1);
      expect(r.blocks).toEqual([[target, target === 'parenthetical' ? '()' : '']]);
      expect(r.cursorOffset).toBe(target === 'parenthetical' ? 1 : 0);
    });
  }
  it('visits all eight elements and comes back round', () => {
    let s = stateAt([['action', '']]);
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      s = run(s, tabCommand(P)).state;
      seen.push(elementAt(s));
    }
    expect(seen).toEqual(['character', 'parenthetical', 'dialogue', 'transition', 'shot', 'centered', 'sceneHeading', 'action']);
    expect(s.doc.firstChild!.textContent).toBe('');
  });
  it('Shift+Tab cycles backwards and a blank parenthetical counts as empty', () => {
    let s = stateAt([['parenthetical', '()']], 0, 1);
    s = run(s, shiftTabCommand()).state;
    expect(elementAt(s)).toBe('character');
    expect(s.doc.firstChild!.textContent).toBe('');
    s = run(s, shiftTabCommand()).state;
    expect(elementAt(s)).toBe('action');
  });
});

describe('Tab at the start of a filled line changes its element', () => {
  it('cycles the line through the formats, keeping the text', () => {
    let s = stateAt([['action', 'Bob']], 0, 0);
    const seen: [string, string][] = [];
    for (let i = 0; i < 3; i++) {
      s = run(s, tabCommand(P)).state;
      seen.push([elementAt(s), s.doc.firstChild!.textContent]);
    }
    expect(seen).toEqual([['character', 'Bob'], ['parenthetical', 'Bob'], ['dialogue', 'Bob']]);
    expect(s.doc.childCount).toBe(1);
    expect(s.selection.$from.parentOffset).toBe(0);
  });
  it('Shift+Tab at the start cycles backwards', () => {
    const r = run(stateAt([['character', 'BOB']], 0, 0), shiftTabCommand());
    expect(r.blocks).toEqual([['action', 'BOB']]);
  });
});

describe('Tab after a filled block adds the next element', () => {
  for (const type of ELEMENT_TYPES) {
    const target = type === 'character' ? 'parenthetical' : P.elements[type].tabTo;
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
    const some = base.apply(base.tr.setSelection(TextSelection.create(base.doc, 1, 7)));
    expect(run(some, setElement('shot')).blocks).toEqual([['shot', 'a'], ['shot', 'b'], ['shot', 'c'], ['action', 'd']]);
    const all = base.apply(base.tr.setSelection(new AllSelection(base.doc)));
    expect(run(all, setElement('action')).blocks.map(([element]) => element)).toEqual(['action', 'action', 'action', 'action']);
  });
  it('typing ")" before an auto-closed bracket skips over it', () => {
    const r = run(stateAt([['parenthetical', '(beat)']], 0, 5), skipClosingParen());
    expect(r.ok).toBe(true);
    expect(r.cursorOffset).toBe(6);
    expect(run(stateAt([['parenthetical', '(beat)']], 0, 2), skipClosingParen()).ok).toBe(false);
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

describe('smart typing targets', () => {
  it('detects scene heading prefixes at the start of an action line', () => {
    for (const t of ['INT. ', 'EXT. ', 'int. ', 'INT./EXT. ', 'I/E ', 'EST. ']) expect(smartTypeTarget('action', t), t).toBe('sceneHeading');
    expect(smartTypeTarget('action', 'INTERIOR ')).toBeNull();
    expect(smartTypeTarget('dialogue', 'INT. ')).toBeNull();
  });
  it('detects transitions and parentheticals', () => {
    expect(smartTypeTarget('action', 'CUT TO:')).toBe('transition');
    expect(smartTypeTarget('action', 'SMASH CUT TO:')).toBe('transition');
    expect(smartTypeTarget('action', 'He walked to:')).toBeNull();
    expect(smartTypeTarget('dialogue', '(')).toBe('parenthetical');
    expect(smartTypeTarget('action', '(')).toBeNull();
  });
});

describe('typing a scene with Enter, Tab and text only', () => {
  it('produces the right elements for a short sequence', () => {
    let s = stateAt([['action', '']]);
    const type = (text: string) => (s = s.apply(s.tr.insertText(text)));
    const key = (cmd: Command) => (s = run(s, cmd).state);
    // INT. ... would be converted by the input rule in the live editor; here we set it directly.
    s = run(s, setElement('sceneHeading')).state;
    type('INT. KITCHEN - DAY');
    key(enterCommand(P)); // → action
    type('Anna pours coffee.');
    key(tabCommand(P)); // → character
    type('Anna');
    key(enterCommand(P)); // → dialogue
    type('Morning.');
    key(tabCommand(P)); // → parenthetical with ()
    type('yawning');
    key(enterCommand(P)); // → dialogue
    type('Long night.');
    key(enterCommand(P)); // → action
    key(tabCommand(P)); // empty action → character
    type('Bob');
    key(enterCommand(P));
    type('Tell me about it.');
    key(enterCommand(P)); // → action
    type('CUT TO:');
    expect(shape(s)).toEqual([
      ['sceneHeading', 'INT. KITCHEN - DAY'],
      ['action', 'Anna pours coffee.'],
      ['character', 'Anna'],
      ['dialogue', 'Morning.'],
      ['parenthetical', '(yawning)'],
      ['dialogue', 'Long night.'],
      ['character', 'Bob'],
      ['dialogue', 'Tell me about it.'],
      ['action', 'CUT TO:'],
    ]);
  });
});
