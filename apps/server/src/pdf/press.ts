// PDFs are made one at a time: this process also looks after everybody who is writing.
import { HttpError } from '../errors';

/** A member of the project, or somebody with a link for reading. */
type Who = 'member' | 'reader';

interface Order {
  who: Who;
  start: () => Promise<void>;
}

export class Press {
  private readonly waiting: Order[] = [];
  private busy = false;

  /** So many may wait, and so many of them may be readers. */
  constructor(
    private readonly most = 20,
    private readonly mostReaders = 5,
  ) {}

  /**
   * Does the work when its turn comes, members first. Whoever goes away in the meantime (`gone`) is not waited for any more, and
   * the work is not begun.
   */
  run<T>(who: Who, gone: AbortSignal, work: () => Promise<T>): Promise<T> {
    if (this.waiting.length >= this.most || (who === 'reader' && this.waiting.filter((order) => order.who === 'reader').length >= this.mostReaders)) {
      throw new HttpError(503, 'busy', 'Writers Room is busy with other PDFs. Try again in a minute.');
    }
    return new Promise<T>((resolve, reject) => {
      const order: Order = {
        who,
        start: () => {
          gone.removeEventListener('abort', leave);
          return work().then(resolve, reject);
        },
      };
      const leave = () => {
        const at = this.waiting.indexOf(order);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(new HttpError(499, 'gone_away', 'Nobody is waiting for this any more.'));
      };
      if (gone.aborted) return leave();
      gone.addEventListener('abort', leave, { once: true });
      const firstReader = who === 'member' ? this.waiting.findIndex((other) => other.who === 'reader') : -1;
      this.waiting.splice(firstReader < 0 ? this.waiting.length : firstReader, 0, order);
      void this.next();
    });
  }

  private async next(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let order = this.waiting.shift(); order; order = this.waiting.shift()) await order.start();
    this.busy = false;
  }
}
