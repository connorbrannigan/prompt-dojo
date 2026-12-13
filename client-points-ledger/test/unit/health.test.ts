import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/http/app.js';
import { createLogger } from '../../src/logging/logger.js';
import type { HealthCheck } from '../../src/http/routes/health.js';

const logger = createLogger({ nodeEnv: 'test', logLevel: 'silent' });

async function getHealth(healthCheck: HealthCheck) {
  const app = await buildApp({ logger, healthCheck });
  try {
    return await app.inject({ method: 'GET', url: '/health' });
  } finally {
    await app.close();
  }
}

describe('GET /health', () => {
  it('returns 200 when the database responds', async () => {
    const res = await getHealth({ ping: () => Promise.resolve() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 without leaking error details when the database is down', async () => {
    const res = await getHealth({
      ping: () => Promise.reject(new Error('connect ECONNREFUSED secret-host:5433')),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'error', db: 'down' });
    expect(res.body).not.toContain('secret-host');
  });
});
