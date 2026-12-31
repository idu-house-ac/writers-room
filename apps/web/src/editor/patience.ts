import { HocuspocusProvider, MessageType, type HocuspocusProviderConfiguration } from '@hocuspocus/provider';

/** Longer than this nobody has to wait for what others write. */
export const PATIENCE_MS = 10_000;
/** How often to look whether the letter is done. After that the editor still takes a moment to put it in. */
export const LOOK_MS = 25;

/** The server asks what this page has that it does not have itself. */
const QUESTION = 0;

/**
 * What draws in the text can wait: the words of others and their carets. So does the receipt for what was
 * written here, because the provider concludes from it that it has everything that the server had to say.
 * The rest does not have to wait, for example that somebody may not write any more.
 */
const canWait = ({ data }: MessageEvent): boolean => {
  const bytes = new Uint8Array(data as ArrayBuffer);
  // First comes the name of the script, an id, after a byte that says how long it is; then the kind of message.
  const at = 1 + bytes[0]!;
  const kind = bytes[at];
  return (kind === MessageType.Sync && bytes[at + 1] !== QUESTION) || kind === MessageType.Awareness || kind === MessageType.SyncStatus;
};

/**
 * A connection that waits with what others do while somebody here is composing a letter: an accent that takes
 * two keys, a word on a Japanese keyboard, on many phones any word at all. The browser does that in the
 * text itself. If the line changes while it is at it, the letter stays half done ("caf´é") or
 * comes twice.
 *
 * What is written here goes out all the same. To this page it is as if messages took a little longer.
 */
export class PatientProvider extends HocuspocusProvider {
  private waiting: MessageEvent[] = [];
  private watch: ReturnType<typeof setInterval> | null = null;

  constructor(
    configuration: HocuspocusProviderConfiguration,
    private readonly isComposing: () => boolean,
  ) {
    super(configuration);
  }

  override onMessage(event: MessageEvent): void {
    if (!this.watch && this.isComposing()) this.startWatch();
    if (this.watch && canWait(event)) this.waiting.push(event);
    else super.onMessage(event);
  }

  private startWatch(): void {
    const since = Date.now();
    let quiet = 0;
    this.watch = setInterval(() => {
      quiet = this.isComposing() ? 0 : quiet + 1;
      if (quiet < 2 && Date.now() - since < PATIENCE_MS) return;
      while (this.waiting.length) super.onMessage(this.waiting.shift()!);
      if (quiet > 1) this.endWatch();
    }, LOOK_MS);
  }

  private endWatch(): void {
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
  }

  /** The next connection begins with everything that is missing here, so what the old one still had to say does not count. */
  override onClose(): void {
    this.waiting = [];
    super.onClose();
  }

  override destroy(): void {
    this.endWatch();
    this.waiting = [];
    super.destroy();
  }
}
