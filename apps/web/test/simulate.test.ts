// Plays random writing sessions and checks that no word is lost, doubled, torn or in the wrong scene.
// The same sessions every time. To look for rare faults, let it run longer with others:
//   SIMULATE_MINUTES=10 SIMULATE_FROM=5000 pnpm --filter @writers-room/web test simulate
import { describe, expect, it } from 'vitest';
import { MIXES, plan, run, shrink } from './simulate';

const minutes = Number(process.env.SIMULATE_MINUTES ?? 0);
const from = Number(process.env.SIMULATE_FROM ?? 1);
const SESSIONS = 8;

describe('random sessions with several people', () => {
  const mixes = Object.entries(MIXES);
  it.each(mixes)(
    '%s',
    (_name, options) => {
      const until = Date.now() + (minutes * 60_000) / mixes.length;
      for (let seed = from; seed < from + SESSIONS || Date.now() < until; seed++) {
        const session = plan({ ...options, seed });
        if (!run(session).problems.length) continue;
        const small = shrink(session, 20_000);
        const { log, problems } = run(small);
        expect.fail(`seed ${seed}, ${small.ops.length} steps\n${log.join('\n')}\n\n${problems.join('\n')}`);
      }
      expect(true).toBe(true);
    },
    minutes * 60_000 + 60_000,
  );
});
