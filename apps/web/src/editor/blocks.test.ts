import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import type { ElementType } from '@writers-room/shared';
import { baseExtensions } from './elements';
import { renameCharacter, sceneMove, sceneRanges } from './blocks';

const schema = getSchema(baseExtensions);
const make = (blocks: [ElementType, string][]) =>
  EditorState.create({ doc: schema.nodes.doc!.create(null, blocks.map(([element, x], i) => schema.nodes.line!.create({ element, id: `l${i}` }, x ? schema.text(x) : null))) });
const shape = (s: EditorState) => {
  const out: string[] = [];
  s.doc.forEach((n) => out.push(n.textContent));
  return out;
};

const script: [ElementType, string][] = [
  ['sceneHeading', 'INT. A - DAY'],
  ['action', 'a1'],
  ['sceneHeading', 'INT. B - DAY'],
  ['action', 'b1'],
  ['action', 'b2'],
  ['sceneHeading', 'INT. C - DAY'],
  ['action', 'c1'],
];

describe('scenes', () => {
  it('finds scene ranges', () => {
    const r = sceneRanges(make(script).doc);
    expect(r.map((s) => [s.number, s.heading, s.block])).toEqual([[1, 'INT. A - DAY', 0], [2, 'INT. B - DAY', 2], [3, 'INT. C - DAY', 5]]);
  });
  it('tells which lines move, and behind which one', () => {
    const { doc } = make(script);
    const [a, b, c] = ['l0', 'l2', 'l5'];
    expect(sceneMove(doc, a!, c!, 'after')).toEqual({ lines: ['l0', 'l1'], behind: 'l6' });
    expect(sceneMove(doc, a!, c!, 'before')).toEqual({ lines: ['l0', 'l1'], behind: 'l4' });
    expect(sceneMove(doc, c!, a!, 'before')).toEqual({ lines: ['l5', 'l6'], behind: null });
    expect(sceneMove(doc, c!, b!, 'before')).toEqual({ lines: ['l5', 'l6'], behind: 'l1' });
    expect(sceneMove(doc, b!, a!, 'before')).toEqual({ lines: ['l2', 'l3', 'l4'], behind: null });
  });
  it('does nothing when the scene is there already, or gone', () => {
    const { doc } = make(script);
    expect(sceneMove(doc, 'l2', 'l0', 'after')).toBeNull();
    expect(sceneMove(doc, 'l2', 'l5', 'before')).toBeNull();
    expect(sceneMove(doc, 'l2', 'l2', 'after')).toBeNull();
    expect(sceneMove(doc, 'gone', 'l0', 'after')).toBeNull();
    expect(sceneMove(doc, 'l2', 'gone', 'after')).toBeNull();
  });
  it('ends a scene in front of a heading without words, which is no scene itself', () => {
    const { doc } = make([...script.slice(0, 2), ['sceneHeading', ''], ...script.slice(3)]);
    expect(sceneRanges(doc).map((s) => [s.number, s.heading, s.block, s.last])).toEqual([[1, 'INT. A - DAY', 0, 1], [2, 'INT. C - DAY', 5, 6]]);
    expect(sceneMove(doc, 'l0', 'l5', 'after')).toEqual({ lines: ['l0', 'l1'], behind: 'l6' });
    expect(sceneMove(doc, 'l0', 'l5', 'before')).toEqual({ lines: ['l0', 'l1'], behind: 'l4' });
  });
  it('leaves what stands in front of the first scene on top', () => {
    const { doc } = make([['action', 'FADE IN'], ...script]);
    expect(sceneMove(doc, 'l3', 'l1', 'before')).toEqual({ lines: ['l3', 'l4', 'l5'], behind: 'l0' });
  });
});

describe('renameCharacter', () => {
  it('renames cues and mentions as whole words, keeping case style', () => {
    const s = make([
      ['character', 'BOB'],
      ['dialogue', 'Hi Bob, Bobby and bob.'],
      ['character', 'BOB (V.O.)'],
      ['action', "BOB'S car. Bob's hat."],
    ]);
    const next = s.apply(renameCharacter(s, 'Bob', 'Raymond')!);
    expect(shape(next)).toEqual(['RAYMOND', 'Hi Raymond, Bobby and Raymond.', 'RAYMOND (V.O.)', "RAYMOND'S car. Raymond's hat."]);
    expect(renameCharacter(s, 'Zed', 'X')).toBeNull();
  });
});
