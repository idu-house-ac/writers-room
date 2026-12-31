// PDFs are made one at a time: this process also looks after everybody who is writing.
import { HttpError } from '../errors';

/** A member of a project, or everybody who has the same link for reading. */
export interface Customer {
  kind: 'member' | 'reader';
  id: string;
}

interface Order {
  who: Customer;
  start: () => Promise<void>;
}

export class Press {
  private readonly waiting: Order[] = [];
  /** The one that is being made. */
  private now: Order | null = null;

  /** So many may wait, so many of them may be for readers, and so many are for one person, with the one that is being made. */
  constructor(
    private readonly most = 20,
    private readonly mostReaders = 5,
    private readonly mostOwn = 3,
  ) {}

  /**
   * Does the work when its turn comes, members first. Whoever goes away in the meantime (`gone`) is not waited for any more, and
   * the work is not begun.
   */
  run<T>(who: Customer, gone: AbortSignal, work: () => Promise<T>): Promise<T> {
    const isTheirs = (order: Order | null) => order?.who.kind === who.kind && order.who.id === who.id;
    if ([this.now, ...this.waiting].filter(isTheirs).length >= this.mostOwn) {
      throw new HttpError(503, 'busy', 'Your other PDFs are still being made. Try again when you have them.');
    }
    if (this.waiting.length >= this.most || (who.kind === 'reader' && this.waiting.filter((order) => order.who.kind === 'reader').length >= this.mostReaders)) {
      throw new HttpError(503, 'busy', 'Writers Room is busy with other PDFs. Try again in a minute.');
    }
    return new Promise<T>((resolve, reject) => {
      const order: Order = {
        who,
        start: async () => {
          gone.removeEventListener('abort', leave);
          try {
            resolve(await work());
          } catch (error) {
            reject(error as Error);
          }
        },
      };
      const leave = () => {
        const at = this.waiting.indexOf(order);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(goneAway());
      };
      if (gone.aborted) return leave();
      gone.addEventListener('abort', leave, { once: true });
      const firstReader = who.kind === 'member' ? this.waiting.findIndex((other) => other.who.kind === 'reader') : -1;
      this.waiting.splice(firstReader < 0 ? this.waiting.length : firstReader, 0, order);
      void this.next();
    });
  }

  private async next(): Promise<void> {
    if (this.now) return;
    while ((this.now = this.waiting.shift() ?? null)) await this.now.start();
  }
}

export const goneAway = () => new HttpError(499, 'gone_away', 'Nobody is waiting for this any more.');
