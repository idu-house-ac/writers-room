// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FEATURE_PROFILE } from '@writers-room/shared';
import { Pen, ScriptDoc } from '@writers-room/shared/script';
import { enterCommand, tabCommand } from '../commands';
import { baseExtensions } from '../elements';
import { EditorPlugins } from '../extensions';
import { ScriptBinding } from './binding';
import { ScriptUndo } from './undo';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function open(...lines: string[]) {
  document.body.replaceChildren();
  const script = new ScriptDoc(new Y.Doc());
  if (lines.length) script.doc.transact(() => new Pen(script).rewrite(lines.map((text, i) => ({ id: `l${i}`, element: 'action', runs: text ? [{ text }] : [] }))));
  const binding = new ScriptBinding(script);
  const undo = new ScriptUndo(binding);
  const presence = { clientID: 1, getStates: () => new Map(), setLocalStateField: () => undefined, on: () => undefined, off: () => undefined };
  const edit = () => {
    const editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [...baseExtensions, EditorPlugins.configure({ profile: FEATURE_PROFILE, mode: 'draft', binding, undo, presence })] });
    editors.push(editor);
    return editor;
  };
  return { script, binding, undo, edit };
}

const text = (editor: Editor) => editor.state.doc.textBetween(0, editor.state.doc.content.size, ' / ');
const read = (script: ScriptDoc) => script.lines.map((line) => line.runs.map((run) => run.text).join('')).join(' / ');

describe('an editor on a page', () => {
  it('shows the script as soon as it is there', async () => {
    const { edit } = open('one', 'two');
    const editor = edit();
    await Promise.resolve();
    expect(text(editor)).toBe('one / two');
  });

  it('does not keep the empty line it began with, whatever happens to it before the script is in it', async () => {
    const { edit } = open('one', 'two');
    const editor = edit();
    editor.setEditable(true);
    editor.view.focus();
    expect(editor.view.hasFocus()).toBe(true);
    await Promise.resolve();
    expect(editor.state.doc.childCount).toBe(2);
    expect(text(editor)).toBe('one / two');
  });

  it('keeps the empty line in which somebody is about to begin, below what a colleague has begun with', async () => {
    const { edit, script } = open();
    const editor = edit();
    await Promise.resolve();
    editor.view.focus();
    script.doc.transact(() => new Pen(script).rewrite([{ id: 'c', element: 'sceneHeading', runs: [{ text: 'Hers' }] }]));
    expect(text(editor)).toBe('Hers / ');
    editor.commands.insertContent('Mine');
    expect(read(script)).toBe('Hers / Mine');
  });

  it.each([
    ['Enter', 'action: Hers / action: '],
    ['Tab', 'action: Hers / character: '],
  ] as const)('leaves that line out of the script when %s is pressed in the line above it', async (key, expected) => {
    const { edit, script } = open();
    const editor = edit();
    await Promise.resolve();
    editor.view.focus();
    script.doc.transact(() => new Pen(script).rewrite([{ id: 'c', element: 'action', runs: [{ text: 'Hers' }] }]));
    expect(text(editor)).toBe('Hers / ');
    editor.commands.setTextSelection(5);
    editor.commands.command(({ state, dispatch }) => (key === 'Enter' ? enterCommand : tabCommand)(FEATURE_PROFILE)(state, dispatch));
    expect(script.lines.map((line) => `${line.element}: ${line.runs.map((run) => run.text).join('')}`).join(' / ')).toBe(expected);
    expect(editor.state.doc.childCount).toBe(2);
  });

  it('makes two lines of it when Enter is pressed in it', async () => {
    const { edit, script } = open();
    const editor = edit();
    await Promise.resolve();
    editor.view.focus();
    editor.commands.command(({ state, dispatch }) => enterCommand(FEATURE_PROFILE)(state, dispatch));
    expect(script.lines).toHaveLength(2);
    expect(editor.state.doc.childCount).toBe(2);
  });

  it('stays in step when its plugins are put together again, as React does', async () => {
    const { edit, script } = open('one', 'two');
    const editor = edit();
    editor.registerPlugin(new Plugin({}));
    await Promise.resolve();
    editor.registerPlugin(new Plugin({}));
    await Promise.resolve();
    expect(text(editor)).toBe('one / two');
    editor.commands.insertContentAt(4, '!');
    expect(read(script)).toBe('one! / two');
    script.doc.transact(() => new Pen(script).setElement('l1', 'dialogue'));
    expect(editor.state.doc.child(1).attrs.element).toBe('dialogue');
  });

  it.each([
    ['typing', (editor: Editor) => editor.commands.insertContentAt(4, '!')],
    ['taking out a letter', (editor: Editor) => editor.commands.deleteRange({ from: 2, to: 3 })],
    ['a line break', (editor: Editor) => editor.commands.command(({ tr }) => Boolean(tr.split(2)))],
    ['another element', (editor: Editor) => editor.commands.command(({ tr }) => Boolean(tr.setNodeAttribute(0, 'element', 'dialogue')))],
  ])('changes nothing in the script when it is taken off the page after %s', async (_what, change) => {
    const { edit, script } = open('one', 'two');
    const editor = edit();
    const key = new PluginKey('added');
    editor.registerPlugin(new Plugin({ key }));
    await Promise.resolve();
    change(editor);
    const before = JSON.stringify(script.version());
    expect(before).not.toBe(JSON.stringify(open('one', 'two').script.version()));
    // This is what the EditorContent of Tiptap does.
    editor.unregisterPlugin(key);
    editor.view.setProps({ nodeViews: {} });
    expect(JSON.stringify(script.version())).toBe(before);
    await Promise.resolve();
    expect(JSON.stringify(script.version())).toBe(before);
    editor.commands.insertContentAt(1, 'And ');
    expect(read(script)).toMatch(/^And (o|n)/);
    expect(text(editor)).toBe(read(script));
  });

  it('is not cut off when an earlier editor of the same script goes', async () => {
    const { edit, script } = open('one');
    const first = edit();
    const second = edit();
    first.destroy();
    await Promise.resolve();
    expect(text(second)).toBe('one');
    second.commands.insertContentAt(4, '!');
    expect(read(script)).toBe('one!');
    script.doc.transact(() => new Pen(script).setElement('l0', 'dialogue'));
    expect(second.state.doc.child(0).attrs.element).toBe('dialogue');
  });

  it('starts an empty script without writing anything in it', async () => {
    const { edit, script } = open();
    const editor = edit();
    await Promise.resolve();
    expect(editor.state.doc.childCount).toBe(1);
    expect(script.lines).toHaveLength(0);
    editor.commands.insertContentAt(1, 'A');
    expect(read(script)).toBe('A');
  });
});
