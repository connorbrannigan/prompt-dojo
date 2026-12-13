import { describe, expect, it } from 'vitest';
import { Argon2PasswordHasher } from '../../src/security/argon2-password-hasher.js';

// Low cost keeps the test fast; production uses the defaults.
const hasher = new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 2, parallelism: 1 });

describe('Argon2PasswordHasher', () => {
  it('produces a salted argon2id hash that verifies only the right password', async () => {
    const a = await hasher.hash('Correct-Horse-9');
    const b = await hasher.hash('Correct-Horse-9');

    expect(a).toMatch(/^\$argon2id\$/);
    expect(a).not.toContain('Correct-Horse-9');
    expect(a).not.toBe(b);
    await expect(hasher.verify(a, 'Correct-Horse-9')).resolves.toBe(true);
    await expect(hasher.verify(a, 'correct-horse-9')).resolves.toBe(false);
  });

  it('uses the library default cost when none is given', async () => {
    await expect(new Argon2PasswordHasher().hash('x')).resolves.toMatch(/\$m=65536,t=3,p=4\$/);
  });
});
