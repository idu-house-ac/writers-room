import type { FastifyRequest } from 'fastify';
import type { Config } from '../config';
import { HttpError } from '../errors';
import { Attempts, inWords, placeOf } from './attempts';
import { hashPassword, randomToken, verifyPassword } from './password';
import { isKnown } from './session';

const WINDOW_MS = 15 * 60_000;
/** So many wrong passwords for one address, from wherever they come. */
const PER_ADDRESS = 10;
/** So many from one place, for whichever addresses. A whole office can be one place. */
const PER_PLACE = 50;

/** What counts for a browser that somebody has been signed in with. */
const here = (userId: string) => `known ${userId}`;

/**
 * Every password that somebody types to show who they are is checked here, so that nobody can guess for long.
 * What counts is the address that was typed, whether or not there is an account with it, and the answer is
 * always the same: it does not say which addresses have one. A browser that somebody has been signed in with
 * counts by itself. So a stranger who guesses cannot lock them out of it.
 */
export class Door {
  private readonly addresses = new Attempts(PER_ADDRESS, WINDOW_MS);
  private readonly places = new Attempts(PER_PLACE, WINDOW_MS);
  /** To take as long for an address that has no account. */
  private readonly nobodys = hashPassword(randomToken());

  constructor(private readonly config: Config) {}

  async check(request: FastifyRequest, email: string, password: string, user: { id: string; password_hash: string } | null): Promise<boolean> {
    const known = user !== null && isKnown(request, this.config, user.id);
    const address = known ? here(user.id) : email;
    const place = known ? null : placeOf(request.ip);
    const wait = Math.max(this.addresses.wait(address), place === null ? 0 : this.places.wait(place));
    if (wait) throw new HttpError(429, 'too_many_tries', `Too many wrong passwords. Wait ${inWords(wait)} and try again, or choose a new password with “Forgot your password?”.`);
    this.addresses.begin(address);
    if (place !== null) this.places.begin(place);
    const right = await verifyPassword(password, user?.password_hash ?? (await this.nobodys));
    if (!right || !user) return false;
    this.addresses.forget(address);
    if (place !== null) this.places.takeBack(place);
    return true;
  }

  /** Somebody has a new password. */
  forget({ id, email }: { id: string; email: string }): void {
    for (const address of [here(id), email]) this.addresses.forget(address);
  }
}
