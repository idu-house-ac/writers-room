// Tab writes in a script. This is how somebody without a mouse gets out of it again, and through it.
import { Plugin } from '@tiptap/pm/state';

/** After Esc, Tab only leaves the script for so long. Later nobody remembers having pressed it. */
const LEAVE_MS = 10_000;

/** Knows whether the next Tab leaves the script. */
export class Leaving {
  private now = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  readonly get = (): boolean => this.now;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Esc was pressed in the script, and there was nothing else that it could have meant. */
  readonly next = (): void => {
    this.set(true);
    this.timer = setTimeout(() => this.set(false), LEAVE_MS);
  };

  private set(now: boolean): void {
    clearTimeout(this.timer);
    if (this.now === now) return;
    this.now = now;
    for (const listener of this.listeners) listener();
  }

  /** Whoever came with Tab is passing through, until they do something here. */
  plugin(): Plugin {
    let isTab = false;
    return new Plugin({
      props: {
        handleDOMEvents: {
          focus: () => (isTab && this.set(true), false),
          blur: () => (this.set(false), false),
          mousedown: () => (this.set(false), false),
          keydown: (_view, { key }) => (key !== 'Tab' && key !== 'Shift' && this.set(false), false),
        },
      },
      view: ({ dom: { ownerDocument } }) => {
        // The keyboard comes here before the page has done anything else after the key.
        const onKey = ({ key }: KeyboardEvent) => {
          if (key !== 'Tab') return;
          isTab = true;
          setTimeout(() => (isTab = false));
        };
        ownerDocument.addEventListener('keydown', onKey, true);
        return {
          destroy: () => {
            ownerDocument.removeEventListener('keydown', onKey, true);
            clearTimeout(this.timer);
          },
        };
      },
    });
  }
}
