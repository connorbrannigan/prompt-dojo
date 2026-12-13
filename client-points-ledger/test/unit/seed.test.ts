import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('db:seed', () => {
  it('refuses to run in production, before connecting to any database', () => {
    const result = spawnSync('node_modules/.bin/tsx', ['scripts/seed.ts'], {
      // No DATABASE_URL at all: the refusal must happen before config or DB access.
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Refusing to seed: NODE_ENV=production');
    expect(result.stdout).not.toContain('Seeded');
  });
});
