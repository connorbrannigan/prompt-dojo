import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../support/app.js';

type Spec = {
  openapi: string;
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
  components: { securitySchemes: Record<string, unknown> };
};

describe('GET /dev/documentation', () => {
  it('is not available unless dev routes are enabled', async () => {
    const app = await buildTestApp();
    expect((await app.inject({ method: 'GET', url: '/dev/documentation' })).statusCode).toBe(404);
  });

  it('serves an OpenAPI 3 spec describing the points routes', async () => {
    const app = await buildTestApp({ devRoutesEnabled: true });
    const res = await app.inject({ method: 'GET', url: '/dev/documentation' });
    expect(res.statusCode).toBe(200);

    const spec = res.json<Spec>();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.components.securitySchemes).toHaveProperty('bearerAuth');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/me/points', '/me/points/entries', '/me/points/entries/{entryId}']),
    );
    expect(spec.paths['/dev/documentation']).toBeUndefined();

    const entries = JSON.stringify(spec.paths['/me/points/entries']);
    expect(entries).toContain('"limit"');
    expect(entries).toContain('"cursor"');
    expect(entries).toContain('"reversedEntryId"');
    expect(entries).not.toContain('idempotency');
    expect(Object.keys(spec.paths['/me/points/entries']?.get?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '401', '404', '429']),
    );
  });
});
