// Undo and redo that only touch the writer's own changes. What somebody did is remembered with the
// permanent numbers of lines and characters, so it can be taken back wherever those are by then, and
// whatever colleagues have written around them.
import type { EditorState } from '@tiptap/pm/state';
import { Pen, inBoth, joinIds, countIds, notIn, type Deed } from '@writers-room/shared/script';
import type { SavedSelection, ScriptBinding } from './binding';

/** Origin of changes the writer makes outside the text itself: undo, redo, dragging a scene. */
export const OWN_ACTION = 'own-action';

/** Typing goes into one step until the writer pauses for this long. */
const STEP_MS = 500;
const MAX_STEPS = 500;

interface Step {
  deeds: Deed[];
  /** Where the caret was before it. */
  before: SavedSelection | null;
}

export class ScriptUndo {
  private readonly done: Step[] = [];
  private readonly undone: Step[] = [];
  private lastEdit = -Infinity;
  private single = false;

  constructor(private readonly binding: ScriptBinding) {
    binding.ownOrigins.add(OWN_ACTION);
    binding.onEdit = (deeds, before) => this.remember(deeds, before);
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** The next change starts a new step, also when it follows at once. */
  pause(): void {
    this.lastEdit = -Infinity;
    this.single = false;
  }

  /** The next change is a step of its own: Enter, Tab, another element. */
  alone(): void {
    this.pause();
    this.single = true;
  }

  /** Do something outside the text, such as moving a scene, as a step of its own. */
  run(work: (pen: Pen) => void, before: SavedSelection | null = null): void {
    const { binding } = this;
    const deeds: Deed[] = [];
    binding.batch(() => binding.script.doc.transact(() => work(new Pen(binding.script, deeds)), OWN_ACTION));
    this.pause();
    this.remember(deeds, before);
    this.pause();
  }

  undo(state: EditorState): boolean {
    return this.step(this.done, this.undone, state);
  }

  redo(state: EditorState): boolean {
    return this.step(this.undone, this.done, state);
  }

  private remember(deeds: Deed[], before: SavedSelection | null): void {
    if (!deeds.length) return;
    this.undone.length = 0;
    const now = this.binding.now();
    const last = this.done[this.done.length - 1];
    if (last && now - this.lastEdit < STEP_MS) for (const deed of deeds) addDeed(last.deeds, deed);
    else this.done.push({ deeds, before });
    if (this.done.length > MAX_STEPS) this.done.shift();
    this.lastEdit = this.single ? -Infinity : now;
    this.single = false;
  }

  private step(from: Step[], to: Step[], state: EditorState): boolean {
    const { binding } = this;
    this.pause();
    // A step can have nothing left to take back, because a colleague has removed what it was about.
    for (let step = from.pop(); step; step = from.pop()) {
      const { deeds, before } = step;
      const back: Deed[] = [];
      const here = binding.saveSelection(state);
      binding.batch(() => {
        binding.script.doc.transact(() => new Pen(binding.script, back).takeBack(deeds), OWN_ACTION);
        if (back.length) binding.want(before);
      });
      if (!back.length) continue;
      to.push({ deeds: back, before: here });
      return true;
    }
    return false;
  }
}

/** Add to a step what was done next, telling neighbouring letters as one deed. */
function addDeed(deeds: Deed[], next: Deed): void {
  const last = deeds[deeds.length - 1];
  if (last?.did === 'write') {
    if (next.did === 'write') {
      last.ids = joinIds(last.ids, next.ids);
      return;
    }
    // Taking back a letter that was typed a moment ago: as if it had never been there.
    if (next.did === 'erase' && countIds(inBoth(next.ids, last.ids)) === countIds(next.ids)) {
      last.ids = notIn(last.ids, next.ids);
      if (!last.ids.length) deeds.pop();
      return;
    }
  }
  deeds.push(next);
}
