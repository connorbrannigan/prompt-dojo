import { describe, expect, it } from 'vitest';
import { parseEmail } from '../../src/clients/email.js';
import { InvalidEmailError } from '../../src/clients/errors.js';

describe('parseEmail', () => {
  it('trims and lowercases', () => {
    expect(parseEmail('  Ada.Lovelace@Example.COM \n')).toBe('ada.lovelace@example.com');
  });

  it.each(['', '   ', 'ada', 'ada@', '@example.com', 'ada@example', 'ada lovelace@example.com'])(
    'rejects %j',
    (raw) => {
      expect(() => parseEmail(raw)).toThrow(InvalidEmailError);
    },
  );

  it('does not echo the input in the error', () => {
    expect(() => parseEmail('secret-person@')).not.toThrow(/secret-person/);
  });
});
