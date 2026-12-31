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
