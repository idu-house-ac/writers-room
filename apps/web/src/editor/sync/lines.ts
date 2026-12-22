// Small helpers to read and build the editor's lines.
import type { Node as PmNode, Schema } from '@tiptap/pm/model';
import { Mapping, type StepMap } from '@tiptap/pm/transform';
import { MARKS, pushRun, sliceIds, sliceRuns, type IdRun, type MarkName, type Piece, type TextPlace, type TextRun } from '@writers-room/shared/script';

export interface EditorLine {
  id: string | null;
  node: PmNode;
  /** Position before the line. */
  pos: number;
  index: number;
}

export function lineAt(doc: PmNode, index: number, pos: number): EditorLine {
  const node = doc.child(index);
  return { id: (node.attrs.id as string | null) ?? null, node, pos, index };
}

export function allLines(doc: PmNode): EditorLine[] {
  const out: EditorLine[] = [];
  doc.forEach((node, pos, index) => out.push({ id: (node.attrs.id as string | null) ?? null, node, pos, index }));
  return out;
}

export function findLine(doc: PmNode, id: string | null): EditorLine | null {
  let pos = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index);
    if (node.attrs.id === id) return { id, node, pos, index };
    pos += node.nodeSize;
  }
  return null;
}

/** A place in the script as a position in the editor. */
export function positionOf(doc: PmNode, place: TextPlace, line = findLine(doc, place.line)): number | null {
  return line ? line.pos + 1 + Math.min(place.offset, line.node.content.size) : null;
}

export interface Window {
  before: EditorLine[];
  after: EditorLine[];
}

/** The lines that differ between two versions of a document, leaving out the same ones above and below. */
export function changedWindow(before: PmNode, after: PmNode): Window {
  const max = Math.min(before.childCount, after.childCount);
  let start = 0;
  let pos = 0;
  while (start < max && before.child(start) === after.child(start)) pos += before.child(start++).nodeSize;
  let end = 0;
  while (end < max - start && before.child(before.childCount - 1 - end) === after.child(after.childCount - 1 - end)) end++;
  const collect = (doc: PmNode) => {
    const out: EditorLine[] = [];
    let at = pos;
    for (let i = start; i < doc.childCount - end; i++) {
      out.push(lineAt(doc, i, at));
      at += doc.child(i).nodeSize;
    }
    return out;
  };
  return { before: collect(before), after: collect(after) };
}

export function nodeRuns(node: PmNode): TextRun[] {
  const runs: TextRun[] = [];
  node.forEach((child) => {
    if (child.isText) pushRun(runs, child.text ?? '', child.marks.map((m) => m.type.name).filter((name): name is MarkName => (MARKS as readonly string[]).includes(name)));
  });
  return runs;
}

export function textNodes(schema: Schema, runs: readonly TextRun[]): PmNode[] {
  return runs.filter((run) => run.text).map((run) => schema.text(run.text, (run.marks ?? []).map((m) => schema.marks[m]!.create())));
}

/** Characters of a line that an edit left alone: where they stood in the document, and where they stand now. */
interface Rest {
  line: EditorLine;
  was: number;
  now: number;
  length: number;
}

/** What one step leaves of such a stretch, and where. */
function afterStep(rest: Rest, map: StepMap): Rest[] {
  const out: Rest[] = [];
  const stop = rest.now + rest.length;
  let at = rest.now;
  let shift = 0;
  const keep = (to: number) => {
    if (to > at) out.push({ line: rest.line, was: rest.was + at - rest.now, now: at + shift, length: to - at });
  };
  map.forEach((oldStart, oldEnd, newStart, newEnd) => {
    if (oldStart >= stop) return;
    keep(oldStart);
    at = Math.max(at, Math.min(oldEnd, stop));
    shift += newEnd - newStart - (oldEnd - oldStart);
  });
  keep(stop);
  return out;
}

/** The text of every line after an edit, told as characters that were there before and new ones. */
export function trackText(
  { before, after }: Window,
  maps: readonly StepMap[],
  idsOf: (line: EditorLine) => readonly IdRun[],
): Map<EditorLine, Piece[]> {
  let rests: Rest[] = before.filter((l) => l.id && l.node.content.size).map((line) => ({ line, was: line.pos + 1, now: line.pos + 1, length: line.node.content.size }));
  for (const map of maps) rests = rests.flatMap((rest) => afterStep(rest, map));
  const mapping = new Mapping([...maps]);
  const left = new Set(rests.map((rest) => rest.line));
  const had = new Map(before.map((line) => [line.id, line]));
  const out = new Map<EditorLine, Piece[]>();
  let next = 0;
  for (const line of after) {
    const runs = nodeRuns(line.node);
    const { size } = line.node.content;
    const start = line.pos + 1;
    while (rests[next] && rests[next]!.now < start) next++;
    // A line that was taken out and put in again as a whole, by moving it, is still the same text.
    const same = had.get(line.id);
    const whole = same && !left.has(same) && !(rests[next] && rests[next]!.now < start + size) && same.node.content.eq(line.node.content);
    if (whole && mapping.mapResult(same.pos, 1).deletedAfter) {
      out.set(line, size ? [{ ids: idsOf(same), runs }] : []);
      continue;
    }
    const pieces: Piece[] = [];
    let at = 0;
    const fresh = (to: number) => {
      if (to > at) pieces.push({ runs: sliceRuns(runs, at, to) });
      at = to;
    };
    for (; rests[next] && rests[next]!.now < start + size; next++) {
      const { line: from, was, now, length } = rests[next]!;
      fresh(now - start);
      const offset = was - from.pos - 1;
      pieces.push({ ids: sliceIds(idsOf(from), offset, offset + length), runs: sliceRuns(runs, at, at + length) });
      at += length;
    }
    fresh(size);
    out.set(line, pieces);
  }
  return out;
}
