import { goneAway } from './pdf/press';

/**
 * Finished answers that are asked for again and again, such as a script that somebody sends to many people. Each is good for as
 * long as its `mark` is the same. When there is no more room, those that nobody has asked for the longest go first.
 */
export class Shelf<T> {
  private readonly there = new Map<string, { mark: string; answer: T }>();
  private used = 0;

  constructor(
    private readonly sizeOf: (answer: T) => number,
    /** In bytes. */
    private readonly room = 16 * 1024 * 1024,
  ) {}

  find(name: string, mark: string): T | null {
    const found = this.there.get(name);
    if (found?.mark !== mark) return null;
    this.there.delete(name);
    this.there.set(name, found);
    return found.answer;
  }

  put(name: string, mark: string, answer: T): T {
    this.takeAway(name);
    this.there.set(name, { mark, answer });
    this.used += this.sizeOf(answer);
    for (const oldest of this.there.keys()) {
      if (this.used <= this.room) break;
      this.takeAway(oldest);
    }
    return answer;
  }

  private takeAway(name: string): void {
    const found = this.there.get(name);
    if (found) this.used -= this.sizeOf(found.answer);
    this.there.delete(name);
  }
}

interface Job<T> {
  /** Null until it takes what it is made of. */
  mark: string | null;
  waiting: number;
  nobody: AbortController;
  result: Promise<T>;
}

/** Work that many people want at the same moment. It is done once, and all of them wait for it. */
export class Together<T> {
  private readonly jobs = new Map<string, Job<T>>();

  /**
   * Waits for the work that is under way for `name`, or begins it. Whoever comes later joins in as long as it will turn out as
   * `mark` says: `work` says so with `takes`, as soon as it has what it is made of. When all have `gone`, it hears that.
   */
  run(name: string, mark: string, gone: AbortSignal | null, work: (takes: (mark: string) => void, gone: AbortSignal) => Promise<T>): Promise<T> {
    const there = this.jobs.get(name);
    const job = there && (there.mark === null || there.mark === mark) ? there : this.begin(name, work);
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        reject(goneAway());
        if (--job.waiting) return;
        // Nobody else can join what is being given up.
        if (job.mark === null) this.forget(name, job);
        job.nobody.abort();
      };
      job.waiting++;
      if (gone?.aborted) return leave();
      gone?.addEventListener('abort', leave, { once: true });
      void job.result.then(resolve, reject).finally(() => gone?.removeEventListener('abort', leave));
    });
  }

  private begin(name: string, work: Parameters<Together<T>['run']>[3]): Job<T> {
    const nobody = new AbortController();
    const job = { mark: null, waiting: 0, nobody } as Omit<Job<T>, 'result'> as Job<T>;
    job.result = work((mark) => void (job.mark = mark), nobody.signal);
    this.jobs.set(name, job);
    const over = () => this.forget(name, job);
    job.result.then(over, over);
    return job;
  }

  private forget(name: string, job: Job<T>): void {
    if (this.jobs.get(name) === job) this.jobs.delete(name);
  }
}
