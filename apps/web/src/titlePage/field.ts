// A field of the title page on the screen, and the shared text behind it. What is typed goes in letter by letter, and what
// colleagues write comes in letter by letter, also in the same field.
import * as Y from 'yjs';
import { TITLE_PAGE_FIELDS, TITLE_PAGE_LIMITS, titlePageLetters, titlePageRoom, type TitlePageField } from '@writers-room/shared';
import { diffText, type ScriptDoc } from '@writers-room/shared/script';
import { carry, choiceAfter, endOf, type Choice, type Letters } from './places';

/** Origin of what this person writes on the title page. Undo in the window is about nothing else. */
export const ORIGIN = 'title-page';

const undos = new WeakMap<ScriptDoc, Y.UndoManager>();

/** It lives as long as the script is open, so that a slip can still be taken back when the window is opened again. */
export function titleUndo(script: ScriptDoc): Y.UndoManager {
  let undo = undos.get(script);
  if (!undo) undos.set(script, (undo = new Y.UndoManager(script.titleTexts, { trackedOrigins: new Set([ORIGIN]) })));
  return undo;
}

/** `none`: there is no room for anything any more. `some`: a part of what was put in has found room. */
export type Full = 'none' | 'some';

/** Single letters are typed or erased. Everything else is a step of its own for Undo: pasting, cutting, a word that the computer has corrected. */
const TYPING = /^(insertText|insertCompositionText|insertLineBreak|deleteContent\w*)$/;

export class TitleField {
  private readonly text: Y.Text;
  private readonly undo: Y.UndoManager;
  /** What the field had when it was last the same as the shared text. */
  private shown = '';
  /** A word is being composed: accents, or signs that take several keys. Until it is finished, the field belongs to the browser. */
  private composing = false;
  /** What colleagues have changed since that word was begun. */
  private since: Letters[] = [];
  private readonly gone = new AbortController();

  constructor(
    readonly name: TitlePageField,
    private readonly el: HTMLInputElement | HTMLTextAreaElement,
    private readonly script: ScriptDoc,
    private readonly on: {
      /** This person may still write here. */
      mayWrite: () => boolean;
      /** Whether the field has just refused something; null as soon as something goes in. */
      full: (full: Full | null) => void;
      /** Undo was asked for in a menu of the browser. */
      history: (what: 'undo' | 'redo') => void;
    },
  ) {
    this.text = script.titleTexts[TITLE_PAGE_FIELDS.indexOf(name)]!;
    this.undo = titleUndo(script);
    this.text.observe(this.onChange);
    const { signal } = this.gone;
    const hear = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void) => (el as HTMLElement).addEventListener(type, listener, { signal });
    hear('compositionstart', () => (this.composing = true));
    hear('compositionend', () => {
      this.composing = false;
      this.take();
    });
    hear('beforeinput', (event) => {
      // The browser only knows what this field has had in it. Its own Undo would take out the words of colleagues.
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
      event.preventDefault();
      on.history(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    });
    hear('input', (event) => {
      const alone = !TYPING.test((event as InputEvent).inputType ?? '');
      if (alone) this.undo.stopCapturing();
      this.take();
      if (alone) this.undo.stopCapturing();
    });
    // What is written in another field is another step.
    hear('focus', () => this.undo.stopCapturing());
    const { length } = script.titleField(name);
    this.show([length, length]);
  }

  destroy(): void {
    // The window goes away under a word that is not finished yet.
    if (this.composing) {
      this.composing = false;
      this.take();
    }
    this.gone.abort();
    this.text.unobserve(this.onChange);
  }

  private readonly onChange = (event: Y.YTextEvent, { origin }: Y.Transaction): void => {
    // Afterwards Yjs does not say any more what it was.
    const change = event.delta as Letters;
    if (this.composing) return void this.since.push(change);
    // `take` shows it itself.
    if (origin === ORIGIN) return;
    const { el } = this;
    if (origin !== this.undo) return this.show(choiceAfter([el.selectionStart ?? 0, el.selectionEnd ?? 0], change));
    // Whoever takes something back sees where that was.
    const at = endOf(change);
    el.focus();
    this.show([at, at]);
  };

  private show([from, to]: Choice): void {
    const { el } = this;
    const now = this.script.titleField(this.name);
    this.shown = now;
    if (el.value !== now) {
      const { scrollTop, selectionDirection } = el;
      el.value = now;
      // Safari takes the keyboard to a field in which something is selected.
      if (document.activeElement === el) el.setSelectionRange(from, to, selectionDirection ?? undefined);
      el.scrollTop = scrollTop;
    }
    // It is as high as what is written in it.
    const { lines } = TITLE_PAGE_LIMITS[this.name];
    if (el instanceof HTMLTextAreaElement) el.rows = Math.min(lines, Math.max(lines > 5 ? 3 : 1, now.split('\n').length));
  }

  /** What this person has changed in the field goes into the shared text, as far as there is room for it. */
  private take(): void {
    if (this.composing) return;
    const { el, since, name, script } = this;
    this.since = [];
    const own = diffText(this.shown, el.value);
    const caret = el.selectionEnd ?? el.value.length;
    if (!own || !this.on.mayWrite()) return this.show(since.reduce<Choice>(choiceAfter, [caret, caret]));
    const now = script.titleField(name);
    const letters = titlePageLetters(own.inserted);
    const inserted = titlePageRoom(name, carry(now, { ...own, inserted: '' }, since).text, letters);
    const { text, placeOf } = carry(now, { ...own, inserted }, since);
    const behind = own.start + own.inserted.length;
    const at = placeOf(caret > behind ? caret - own.inserted.length + inserted.length : caret > own.start ? own.start + Math.min(inserted.length, titlePageLetters(el.value.slice(own.start, caret)).length) : caret);
    script.setTitlePage({ [name]: text }, ORIGIN);
    this.show([at, at]);
    const left = letters.slice(inserted.length);
    // Two people can have filled the same field at the same moment. Then its end does not go in either.
    const isCut = script.titleField(name).length < text.length;
    this.on.full(left && !inserted ? 'none' : left.trim() || isCut ? 'some' : null);
  }
}
