// Read the ProseMirror document as plain script blocks (for pagination, the navigator and lists).
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { extractScenes, type ScriptBlock } from '@writers-room/shared';
import { LINE, elementOf } from './elements';

export interface DocBlocks {
  blocks: ScriptBlock[];
  /** Position before each block node, parallel to `blocks`. */
  positions: number[];
  /** Node of each block. */
  nodes: PmNode[];
}

const cache = new WeakMap<PmNode, DocBlocks>();

export function docBlocks(doc: PmNode): DocBlocks {
  let hit = cache.get(doc);
  if (hit) return hit;
  const blocks: ScriptBlock[] = [];
  const positions: number[] = [];
  const nodes: PmNode[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== LINE) return;
    blocks.push({ type: elementOf(node), text: node.textContent });
    positions.push(offset);
    nodes.push(node);
  });
  hit = { blocks, positions, nodes };
  cache.set(doc, hit);
  return hit;
}

export interface SceneRange {
  /** Permanent id of the heading line; null for a moment in a line that was only just put in. */
  id: string | null;
  number: number;
  heading: string;
  /** Document positions: [start of the heading, end of the scene's last line). */
  from: number;
  to: number;
  /** Rows of the heading and of the last line. */
  block: number;
  last: number;
}

/**
 * The scenes and their lines. A scene also ends in front of a heading that has no words yet: a colleague may be about to
 * begin another scene there, and must not be moved along.
 */
export function sceneRanges(doc: PmNode): SceneRange[] {
  const { blocks, positions, nodes } = docBlocks(doc);
  return extractScenes(blocks).map(({ number, heading, block }) => {
    const next = blocks.findIndex(({ type }, row) => row > block && type === 'sceneHeading');
    const last = (next < 0 ? blocks.length : next) - 1;
    return { id: lineId(nodes[block]!), number, heading, block, last, from: positions[block]!, to: positions[last]! + nodes[last]!.nodeSize };
  });
}

const lineId = (node: PmNode) => (node.attrs.id as string | null) ?? null;

export interface SceneMove {
  /** The lines that move. */
  lines: string[];
  /** The line that they come behind; null = the top of the script. */
  behind: string | null;
}

/**
 * What it takes to move a scene in front of or behind another one, or null when nothing changes.
 * Scenes are told by the id of their heading, because colleagues can change the list during a drag.
 */
export function sceneMove(doc: PmNode, scene: string, target: string, side: 'before' | 'after'): SceneMove | null {
  const { nodes } = docBlocks(doc);
  const scenes = sceneRanges(doc);
  const moving = scenes.find((s) => s.id === scene);
  const beside = scenes.find((s) => s.id === target);
  if (!moving || !beside || moving === beside) return null;
  const above = side === 'after' ? beside.last : beside.block - 1;
  if (above >= moving.block - 1 && above <= moving.last) return null;
  const lines = nodes.slice(moving.block, moving.last + 1).flatMap((node) => lineId(node) ?? []);
  return { lines, behind: above < 0 ? null : lineId(nodes[above]!) };
}

/** Replace a character name everywhere (cues and mentions), whole word, case-insensitive. */
export function renameCharacter(state: EditorState, oldName: string, newName: string): Transaction | null {
  const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![A-Z0-9])${escaped}(?![A-Z0-9])`, 'gi');
  const tr = state.tr;
  const edits: { from: number; to: number; text: string }[] = [];
  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    for (const m of node.text.matchAll(re)) {
      const upper = m[0] === m[0].toUpperCase();
      edits.push({ from: pos + m.index!, to: pos + m.index! + m[0].length, text: upper ? newName.toUpperCase() : newName });
    }
  });
  if (!edits.length) return null;
  for (const e of edits.reverse()) tr.insertText(e.text, e.from, e.to);
  return tr;
}
