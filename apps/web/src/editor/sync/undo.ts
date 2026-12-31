// Undo and redo that only touch the writer's own changes. What somebody did is remembered with the
// permanent numbers of lines and characters, so it can be taken back wherever those are by then, and
// whatever colleagues have written around them. One key press takes back one thing.
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import { Pen, countIds, inBoth, joinIds, notIn, sameRuns, type Deed, type ScriptLine } from '@writers-room/shared/script';
import type { SavedChoice, ScriptBinding } from './binding';
import { nodeRuns } from './lines';

/** Origin of changes the writer makes outside the text itself: undo, redo, dragging a scene. */
export const OWN_ACTION = 'own-action';

/** Typing goes into one step until the writer pauses for this long, or has finished a sentence, */
const STEP_MS = 500;
/** or a word after so many letters. Whoever writes without a pause would otherwise lose half a page with one key press. */
const STEP_LETTERS = 30;
const MAX_STEPS = 500;

interface Step {
  deeds: Deed[];
  /** What was selected before it, or where the caret was. */
  before: SavedChoice | null;
  /** It came to nothing by itself, such as bold that was switched on and off again at once. Nobody would count that as something they did. */
  nothing: boolean;
}

export class ScriptUndo {
  private readonly done: Step[] = [];
  private readonly undone: Step[] = [];
  private lastEdit = -Infinity;
  private single = false;
  /** The last change belongs to a letter that is still being composed. */
  private inLetter = false;
  /** What the editor showed before the last step. */
  private was: PmNode | null = null;
  /**
   * Told when a key press shows nothing, because what it was about has been changed by somebody else, or by going back to a version.
   * `none`: there was nothing left to take back or to bring again.
   */
  onNothing: ((what: 'undo' | 'redo', none: boolean) => void) | null = null;
  /** Told what the editor showed before, when something has been taken back or done again. */
  onChange: ((was: PmNode) => void) | null = null;

  constructor(private readonly binding: ScriptBinding) {
    binding.ownOrigins.add(OWN_ACTION);
    binding.onEdit = (deeds, before, was, now) => this.remember(deeds, before, was, now);
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** What this person did last, to tell whether something else has been done since. */
  get last(): object | undefined {
    return this.done[this.done.length - 1];
  }

  /** The next change starts a new step, also when it follows at once. */
  pause(): void {
    this.lastEdit = -Infinity;
    this.single = false;
    this.inLetter = false;
  }

  /** An accent, or a word on a Japanese keyboard, is done now. It is one step, however long that took. */
  letterIsDone(): void {
    if (this.inLetter) this.lastEdit = this.binding.now();
    this.inLetter = false;
  }

  /** The next change is a step of its own: Enter, Tab, another element. */
  alone(): void {
    this.pause();
    this.single = true;
  }

  /** Do something outside the text, such as moving a scene, as a step of its own. */
  run(work: (pen: Pen) => void, before: SavedChoice | null = null): void {
    const { binding } = this;
    const { script } = binding;
    const deeds: Deed[] = [];
    const was = script.read();
    binding.batch(() => script.doc.transact(() => work(new Pen(script, deeds)), OWN_ACTION));
    if (deeds.length) this.add({ deeds, before, nothing: readTheSame(was, script.lines) });
    this.pause();
  }

  /**
   * Take back what was done last, and do something else there. That is one deed: one press of Undo brings back what was there
   * before it. `work` finds the caret, or what was selected, where it was the first time.
   */
  instead(state: EditorState, work: () => void): void {
    const last = this.done[this.done.length - 1];
    if (!last) return;
    const { binding } = this;
    const { script } = binding;
    const before = binding.saveChoice(state);
    const was = script.read();
    const deeds: Deed[] = [];
    binding.batch(() => {
      script.doc.transact(() => new Pen(script, deeds).takeBack(last.deeds), OWN_ACTION);
      binding.notCut(deeds);
      binding.want(last.before);
    });
    const step: Step = { deeds, before, nothing: false };
    this.add(step);
    this.pause();
    work();
    this.pause();
    for (const next of this.done.splice(this.done.indexOf(step) + 1)) for (const deed of next.deeds) deeds.push(deed);
    step.nothing = readTheSame(was, script.lines);
  }

  undo(state: EditorState): void {
    this.step('undo', state);
  }

  redo(state: EditorState): void {
    this.step('redo', state);
  }

  private remember(deeds: Deed[], before: SavedChoice | null, was: PmNode, shown: PmNode): void {
    if (!deeds.length) return;
    const now = this.binding.now();
    const last = this.done[this.done.length - 1];
    if (last && this.was && (this.inLetter || now - this.lastEdit < STEP_MS) && !endsHere(last.deeds, deeds, was, shown)) {
      for (const deed of deeds) addDeed(last.deeds, deed);
      last.nothing = !last.deeds.length || readsTheSame(this.was, shown);
      this.undone.length = 0;
    } else {
      this.add({ deeds, before, nothing: readsTheSame(was, shown) });
      this.was = was;
    }
    this.lastEdit = this.single ? -Infinity : now;
    this.inLetter = !this.single && this.binding.composing;
    this.single = false;
  }

  private add(step: Step): void {
    this.undone.length = 0;
    this.done.push(step);
    if (this.done.length > MAX_STEPS) this.done.shift();
  }

  private step(what: 'undo' | 'redo', state: EditorState): void {
    const { binding } = this;
    const { script } = binding;
    const [from, to] = what === 'undo' ? [this.done, this.undone] : [this.undone, this.done];
    this.pause();
    const before = binding.saveChoice(state);
    const deeds: Deed[] = [];
    let nothing = true;
    let changed = false;
    binding.batch(() => {
      // A step that came to nothing is not worth a key press, so the next one is taken along. One that somebody has
      // changed since is: going on from there would take back something that nobody has asked for.
      for (let step: Step | undefined; nothing && (step = from.pop()); ) {
        const { deeds: done, before: wanted } = step;
        const was = script.read();
        const back: Deed[] = [];
        script.doc.transact(() => new Pen(script, back).takeBack(done), OWN_ACTION);
        binding.notCut(back);
        // What one press of Undo takes back, one press of Redo brings again.
        deeds.push(...back);
        nothing = step.nothing;
        changed = !readTheSame(was, script.lines);
        if (changed) binding.want(wanted);
      }
    });
    if (deeds.length) to.push({ deeds, before, nothing });
    if (changed) this.onChange?.(state.doc);
    else this.onNothing?.(what, nothing);
  }
}

/** Whether a step is long enough, and what has just been typed is the space behind a word. It belongs to what comes next. */
function endsHere(step: readonly Deed[], next: readonly Deed[], was: PmNode, shown: PmNode): boolean {
  if (!next.every((deed) => deed.did === 'write')) return false;
  const at = shown.content.findDiffStart(was.content);
  if (at === null) return false;
  const { parent, parentOffset } = shown.resolve(at);
  const words = parent.textContent.slice(Math.max(0, parentOffset - 4), parentOffset + 1);
  if (!/\S\s$/.test(words)) return false;
  const letters = step.reduce((sum, deed) => sum + (deed.did === 'write' ? countIds(deed.ids) : 0), 0);
  return letters > STEP_LETTERS || /[.!?…]["'”’)]*\s$/.test(words);
}

const readTheSame = (a: readonly ScriptLine[], b: readonly ScriptLine[]) =>
  a.length === b.length && a.every(({ element, runs }, i) => element === b[i]!.element && sameRuns(runs, b[i]!.runs));

/** The same for two states of the editor. */
function readsTheSame(a: PmNode, b: PmNode): boolean {
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    const [one, other] = [a.child(i), b.child(i)];
    if (one !== other && (one.attrs.element !== other.attrs.element || !sameRuns(nodeRuns(one), nodeRuns(other)))) return false;
  }
  return true;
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
