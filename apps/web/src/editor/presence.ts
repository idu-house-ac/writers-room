// Who else is in this script and where: colleagues' carets and selections on the page.
//
// A caret is sent as the characters beside it, not as a number, so it is right on every screen
// whatever is being written elsewhere. Names and colours come from other people's browsers through
// the server; nothing in them is trusted to be well-formed.
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Point, SavedSelection, ScriptBinding } from './sync/binding';
import { positionOf } from './sync/lines';
import { hearCaret } from './steady';

export interface Collaborator {
  clientId: number;
  id: string;
  name: string;
  color: string;
  /** Position of the caret in the document, when known. */
  pos: number | null;
  /** The other end of the selection; the same as `pos` when there is only a caret. */
  anchor: number | null;
}

/** The part of a Yjs Awareness that is used here. */
export interface Presence {
  readonly clientID: number;
  getStates(): Map<number, Record<string, unknown>>;
  setLocalStateField(field: string, value: unknown): void;
  on(event: 'change', listener: () => void): void;
  off(event: 'change', listener: () => void): void;
}

type Person = Omit<Collaborator, 'pos' | 'anchor'> & { cursor: SavedSelection | null };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function charId(value: unknown): Point['left'] {
  return Array.isArray(value) && value.length === 2 && value.every((n) => Number.isSafeInteger(n) && n >= 0) ? (value as [number, number]) : null;
}

const pointOf = (value: unknown): Point => (isRecord(value) ? { left: charId(value.left), right: charId(value.right) } : { left: null, right: null });

/** Read what somebody's browser tells about them, or null when it makes no sense. */
export function readPerson(clientId: number, state: unknown): Person | null {
  if (!isRecord(state) || !isRecord(state.user) || typeof state.user.id !== 'string') return null;
  const { id, name, color } = state.user;
  const { cursor } = state;
  return {
    clientId,
    id,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'Someone',
    color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#888888',
    cursor: isRecord(cursor) ? { anchor: pointOf(cursor.anchor), head: pointOf(cursor.head) } : null,
  };
}

interface PresenceState {
  people: Collaborator[];
  decorations: DecorationSet;
}

export const presenceKey = new PluginKey<PresenceState>('presence');

/** Everybody else who is in this script now. */
export const collaborators = (state: EditorState): Collaborator[] => presenceKey.getState(state)?.people ?? [];

function caretDom({ name, color }: Collaborator): HTMLElement {
  const caret = document.createElement('span');
  caret.className = 'remote-caret';
  caret.style.setProperty('--c', color);
  const label = document.createElement('span');
  label.className = 'remote-caret-label';
  label.textContent = name;
  caret.append(label);
  return caret;
}

function draw(doc: PmNode, people: readonly Collaborator[]): DecorationSet {
  const decorations: Decoration[] = [];
  for (const person of people) {
    const { pos, anchor, clientId, name, color } = person;
    if (pos === null) continue;
    decorations.push(Decoration.widget(pos, () => caretDom(person), { side: -1, key: `caret-${clientId}-${color}-${name}`, ignoreSelection: true }));
    if (anchor !== null && anchor !== pos) decorations.push(Decoration.inline(Math.min(anchor, pos), Math.max(anchor, pos), { class: 'remote-selection', style: `--c: ${color}` }));
  }
  return DecorationSet.create(doc, decorations);
}

const sameAs = (a: readonly Collaborator[], b: readonly Collaborator[]) =>
  a.length === b.length && a.every((p, i) => (Object.keys(p) as (keyof Collaborator)[]).every((key) => p[key] === b[i]![key]));

/** Shows where colleagues are, and tells them where this person is. */
export function remoteCaretsPlugin(binding: ScriptBinding, presence: Presence): Plugin<PresenceState> {
  const located = ({ doc }: EditorState): Collaborator[] => {
    const position = (point: Point) => {
      const place = binding.locate(point, 'caret');
      return place && positionOf(doc, place);
    };
    const people: Collaborator[] = [];
    for (const [clientId, state] of presence.getStates()) {
      const person = clientId === presence.clientID ? null : readPerson(clientId, state);
      if (!person) continue;
      const { cursor, ...rest } = person;
      people.push({ ...rest, pos: cursor && position(cursor.head), anchor: cursor && position(cursor.anchor) });
    }
    return people.sort((a, b) => a.clientId - b.clientId);
  };

  return new Plugin<PresenceState>({
    key: presenceKey,
    state: {
      init(_config, state) {
        const people = located(state);
        return { people, decorations: draw(state.doc, people) };
      },
      apply(tr, previous) {
        const people = tr.getMeta(presenceKey) as Collaborator[] | undefined;
        if (people) return { people, decorations: draw(tr.doc, people) };
        if (!tr.docChanged || !previous.people.length) return previous;
        // Good enough for this moment; `update` below looks the places up in the script again.
        const map = (pos: number | null) => pos && tr.mapping.map(pos, -1);
        return { people: previous.people.map((p) => ({ ...p, pos: map(p.pos), anchor: map(p.anchor) })), decorations: previous.decorations.map(tr.mapping, tr.doc) };
      },
    },
    props: {
      decorations: (state) => presenceKey.getState(state)?.decorations,
    },
    view(view) {
      let sent = '';
      /** Colleagues see where somebody is once that person has been in the text, also while they look something up elsewhere. */
      let seen = false;
      const tell = ({ state }: EditorView) => {
        seen ||= view.hasFocus();
        if (!seen) return;
        const cursor = binding.saveSelection(state);
        const text = JSON.stringify(cursor);
        if (text === sent) return;
        sent = text;
        presence.setLocalStateField('cursor', cursor);
      };
      const show = () => {
        if (view.isDestroyed) return;
        const people = located(view.state);
        if (!sameAs(people, collaborators(view.state))) view.dispatch(view.state.tr.setMeta(presenceKey, people).setMeta('addToHistory', false));
      };
      const changed = () => {
        if (!view.isDestroyed) hearCaret(view);
        show();
      };
      presence.on('change', changed);
      return {
        update(_view, previous) {
          if (view.state.doc !== previous.doc) show();
          tell(view);
        },
        destroy: () => presence.off('change', changed),
      };
    },
  });
}
