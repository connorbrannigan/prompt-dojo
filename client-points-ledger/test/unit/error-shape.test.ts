import { describe, expect, it } from 'vitest';
import { buildTestApp, fakeClients, makeClient, TEST_PASSWORD } from '../support/app.js';

const ada = makeClient('ada@example.com');

function expectErrorShape(body: unknown, code: string) {
  expect(body).toEqual({ error: { code, message: expect.any(String) as string } });
}

describe('every error uses { error: { code, message } }', () => {
  it.each([
    ['unknown route', { method: 'GET', url: '/nope' }, 404, 'NOT_FOUND'],
    [
      'malformed JSON',
      {
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: '{bad',
      },
      400,
      'BAD_REQUEST',
    ],
    [
      'unsupported content type',
      {
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/xml' },
        payload: 'x',
      },
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    ],
    [
      'oversized body',
      {
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'a@b.co', password: 'x'.repeat(5000) },
      },
      413,
      'PAYLOAD_TOO_LARGE',
    ],
    ['missing token', { method: 'GET', url: '/me' }, 401, 'UNAUTHORIZED'],
    [
      'bad token',
      { method: 'GET', url: '/me/points', headers: { authorization: 'Bearer x.y.z' } },
      401,
      'UNAUTHORIZED',
    ],
    [
      'wrong credentials',
      {
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ada@example.com', password: 'Nope-Nope-123' },
      },
      401,
      'INVALID_CREDENTIALS',
    ],
  ] as const)('%s', async (_, request, status, code) => {
    const app = await buildTestApp({ clients: fakeClients(ada) });
    const res = await app.inject(request);
    expect(res.statusCode).toBe(status);
    expectErrorShape(res.json(), code);
    expect(res.body).not.toMatch(/stack|statusCode|at \//);
  });

  it('dev routes: 404 when disabled, 400/404 shapes when enabled', async () => {
    const off = await buildTestApp();
    expectErrorShape(
      (await off.inject({ method: 'POST', url: '/dev/token', payload: {} })).json(),
      'NOT_FOUND',
    );

    const on = await buildTestApp({ clients: fakeClients(ada), devRoutesEnabled: true });
    expectErrorShape(
      (await on.inject({ method: 'POST', url: '/dev/token', payload: {} })).json(),
      'BAD_REQUEST',
    );
    expectErrorShape(
      (
        await on.inject({
          method: 'POST',
          url: '/dev/token',
          payload: { clientId: crypto.randomUUID() },
        })
      ).json(),
      'NOT_FOUND',
    );
  });

  it('login rate limit', async () => {
    const app = await buildTestApp({ clients: fakeClients(ada) });
    const attempt = () =>
      app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ada@example.com', password: TEST_PASSWORD },
      });
    for (let i = 0; i < 5; i++) await attempt();
    const res = await attempt();
    expect(res.statusCode).toBe(429);
    expectErrorShape(res.json(), 'RATE_LIMITED');
  });
});
