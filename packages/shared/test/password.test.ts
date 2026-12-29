import { describe, expect, it } from 'vitest';
import { passwordProblem } from '../src';

describe('a new password', () => {
  it.each(['short', '1234567', 'ü'.repeat(7)])('is too short: %s', (password) => {
    expect(passwordProblem(password)).toMatch(/at least 8 characters/);
  });

  it.each(['password', 'Password1', 'P@ssw0rd', 'p4ssw0rd!23', '12345678', '123456789', '87654321', 'qwertyuiop', 'asdfghjkl', '11111111', 'abababab', 'iloveyou', 'change-me-please', 'WritersRoom1', '1q2w3e4r', 'abcdefgh', 'Password@123', 'P@ssw0rd@123', 'Welcome@123', 'password@', '$unshine1'])(
    'is one that everybody tries first: %s',
    (password) => {
      expect(passwordProblem(password)).toMatch(/first passwords/);
    },
  );

  it.each([
    ['ada.lovelace', { email: 'ada.lovelace@example.com' }],
    ['Lovelace1', { name: 'Ada Lovelace', email: 'lovelace@example.com' }],
    ['adalovelace99', { name: 'Ada Lovelace' }],
    ['ada@example.com', { email: 'ada@example.com' }],
  ])('is almost only the person: %s', (password, person) => {
    expect(passwordProblem(password, person)).toMatch(/your name or your address/);
  });

  it.each(['correct horse battery', 'tr0ub4dor&3', 'a password for tests', 'Zimt und Zucker', 'ミッドナイトの映画館', 'passwords are for the other people', 'kd93-fk2p', '🎬🍿🎥🎞🎟🎭🖋🌙'])('is fine: %s', (password) => {
    expect(passwordProblem(password, { email: 'al@example.com', name: 'Al' })).toBeNull();
  });

  it('may have the name in it, with enough around it', () => {
    expect(passwordProblem('ada rides a green bike', { name: 'Ada' })).toBeNull();
  });
});
