import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// Runs the real entrypoint with a controlled environment (no .env file is loaded).
function startServer(env: Record<string, string>) {
  const result = spawnSync('node_modules/.bin/tsx', ['src/server.ts'], {
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://u:p@127.0.0.1:1/unused',
      ...env,
    },
    encoding: 'utf8',
    timeout: 20_000,
  });
  const lines = result.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { level: number; msg: string; err?: { message?: string } });
  return { status: result.status, lines, raw: result.stdout + result.stderr };
}

describe('server startup', () => {
  it('exits 1 and logs a clear fatal error when JWT_SECRET is missing', () => {
    const { status, lines } = startServer({});
    expect(status).toBe(1);
    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 60,
        msg: 'startup failed',
        err: expect.objectContaining({
          message: expect.stringContaining('JWT_SECRET: is required') as string,
        }) as object,
      }),
    );
  });

  it('exits 1 for a short JWT_SECRET without logging its value', () => {
    const { status, raw } = startServer({ JWT_SECRET: 'not-long-enough-secret' });
    expect(status).toBe(1);
    expect(raw).toContain('JWT_SECRET: must be at least 32 characters');
    expect(raw).not.toContain('not-long-enough-secret');
  });
});
