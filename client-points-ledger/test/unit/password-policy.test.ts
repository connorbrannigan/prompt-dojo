import { describe, expect, it } from 'vitest';
import { PasswordPolicyError } from '../../src/clients/errors.js';
import { assertPasswordPolicy } from '../../src/clients/password-policy.js';

function violations(password: string): readonly string[] {
  try {
    assertPasswordPolicy(password);
    return [];
  } catch (err) {
    if (err instanceof PasswordPolicyError) return err.violations;
    throw err;
  }
}

describe('assertPasswordPolicy', () => {
  it.each([
    ['exactly 12 chars', 'Abcdefghij12'],
    ['exactly 128 chars', 'Aa1' + 'x'.repeat(125)],
    ['non-ASCII letters', 'Ünïcödé-pässwörd-1'],
  ])('accepts %s', (_, password) => {
    expect(violations(password)).toEqual([]);
  });

  it.each([
    ['11 chars', 'Abcdefghi12', ['at least 12 characters']],
    ['129 chars', 'Aa1' + 'x'.repeat(126), ['at most 128 characters']],
    ['no uppercase', 'abcdefghij12', ['an uppercase letter']],
    ['no lowercase', 'ABCDEFGHIJ12', ['a lowercase letter']],
    ['no number', 'Abcdefghijkl', ['a number']],
    [
      'empty',
      '',
      ['at least 12 characters', 'an uppercase letter', 'a lowercase letter', 'a number'],
    ],
  ])('rejects %s', (_, password, expected) => {
    expect(violations(password)).toEqual(expected);
  });

  it('counts code points, not UTF-16 units', () => {
    // 11 characters, but 13 UTF-16 code units: must still fail the minimum.
    expect(violations('Abcdefgh1😀😀')).toEqual(['at least 12 characters']);
  });

  it('does not trim', () => {
    expect(violations('  Abcdefgh1  ')).toEqual([]);
  });

  it('never includes the password in the error', () => {
    expect(() => {
      assertPasswordPolicy('zq9xv');
    }).not.toThrow(/zq9xv/);
  });
});
