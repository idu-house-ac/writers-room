import { afterEach, describe, expect, it, vi } from 'vitest';
import { Attempts, inWords, placeOf } from '../src/auth/attempts';

afterEach(() => void vi.useRealTimers());

describe('tries in vain', () => {
  it('count for a while, each from the moment it began', () => {
    vi.useFakeTimers({ now: 0 });
    const tries = new Attempts(3, 60_000);
    for (const at of [0, 10_000, 20_000]) {
      vi.setSystemTime(at);
      expect(tries.wait('a')).toBe(0);
      tries.begin('a');
    }
    expect([tries.wait('a'), tries.wait('b')]).toEqual([40, 0]);
    vi.setSystemTime(60_001);
    expect(tries.wait('a')).toBe(0);
    tries.begin('a');
    expect(tries.wait('a')).toBe(10);
    tries.takeBack('a');
    expect(tries.wait('a')).toBe(0);
    tries.begin('a');
    tries.forget('a');
    expect(tries.wait('a')).toBe(0);
  });
});

it('one connection to the internet is one place', () => {
  expect(['203.0.113.9', '::ffff:203.0.113.9'].map(placeOf)).toEqual(['203.0.113.9', '203.0.113.9']);
  expect(['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::1', '2001:0db8:0001:0002::ffff'].map(placeOf)).toEqual(Array(3).fill('2001:db8:1:2'));
  expect(['2001:db8::1', '2001:db8:0:0:1::', '::1'].map(placeOf)).toEqual(['2001:db8:0:0', '2001:db8:0:0', '0:0:0:0']);
});

it('says how long in words', () => {
  expect([1, 45, 60, 61, 900].map(inWords)).toEqual(['one second', '45 seconds', 'one minute', '2 minutes', '15 minutes']);
});
