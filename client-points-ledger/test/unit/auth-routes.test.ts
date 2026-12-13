import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logging/logger.js';
import {
  buildTestApp,
  fakeClients,
  makeClient,
  TEST_PASSWORD,
  testTokens,
} from '../support/app.js';

const ada = makeClient('ada@example.com');
const bob = makeClient('bob@example.com');
const clients = fakeClients(ada, bob);

const login = (email: string, password = TEST_PASSWORD, remoteAddress = '10.0.0.1') => ({
  method: 'POST' as const,
  url: '/auth/login',
  payload: { email, password },
  remoteAddress,
});

async function bearer(clientId: string) {
  return { authorization: `Bearer ${(await testTokens().issue(clientId)).accessToken}` };
}

describe('POST /auth/login', () => {
  it('returns an access token and its lifetime for valid credentials', async () => {
    const app = await buildTestApp({ clients });
    const res = await app.inject(login(' ADA@example.com '));

    expect(res.statusCode).toBe(200);
    const body = res.json<{ accessToken: string; expiresIn: number }>();
    expect(Object.keys(body).sort()).toEqual(['accessToken', 'expiresIn']);
    expect(body.expiresIn).toBe(900);
    await expect(testTokens().verify(body.accessToken)).resolves.toEqual({ clientId: ada.id });
  });

  it('returns the same generic 401 for a wrong password and an unknown email', async () => {
    const app = await buildTestApp({ clients });
    const wrongPassword = await app.inject(login('ada@example.com', 'Wrong-Password-1'));
    const unknownEmail = await app.inject(login('nobody@example.com'));

    for (const res of [wrongPassword, unknownEmail]) {
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer realm="client-points-ledger"');
      expect(res.json()).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
    }
  });

  it.each([
    ['empty body', {}],
    ['missing password', { email: 'ada@example.com' }],
    ['empty password', { email: 'ada@example.com', password: '' }],
    ['non-string email', { email: 42, password: TEST_PASSWORD }],
    ['oversized password', { email: 'ada@example.com', password: 'A1a'.repeat(400) }],
  ])('returns 400 for %s, without echoing input', async (_, payload) => {
    const app = await buildTestApp({ clients });
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Invalid request body',
    });
  });

  it('limits attempts per email to 5 per 15 minutes, across IPs and email case', async () => {
    const app = await buildTestApp({ clients });
    for (let i = 0; i < 5; i++) {
      const res = await app.inject(
        login('ada@example.com', 'Wrong-Password-1', `10.0.1.${String(i)}`),
      );
      expect(res.statusCode).toBe(401);
    }
    const blocked = await app.inject(login('ADA@example.com', TEST_PASSWORD, '10.0.1.99'));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');

    // Other emails are unaffected.
    expect(
      (await app.inject(login('bob@example.com', TEST_PASSWORD, '10.0.1.98'))).statusCode,
    ).toBe(200);
  });

  it('limits attempts per IP to 10 per minute, across emails', async () => {
    const app = await buildTestApp({ clients });
    for (let i = 0; i < 10; i++) {
      const res = await app.inject(
        login(`user${String(i)}@example.com`, TEST_PASSWORD, '10.0.2.1'),
      );
      expect(res.statusCode).toBe(401);
    }
    const blocked = await app.inject(login('ada@example.com', TEST_PASSWORD, '10.0.2.1'));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');

    // Other IPs are unaffected.
    expect((await app.inject(login('ada@example.com', TEST_PASSWORD, '10.0.2.2'))).statusCode).toBe(
      200,
    );
  });
});

describe('authentication (protected routes)', () => {
  it('returns 401 with a Bearer challenge when the token is missing', async () => {
    const app = await buildTestApp({ clients });
    for (const headers of [
      {},
      { authorization: 'Basic dXNlcjpwYXNz' },
      { authorization: 'Bearer' },
    ]) {
      const res = await app.inject({ method: 'GET', url: '/me', headers });
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer realm="client-points-ledger"');
    }
  });

  it('returns 401 invalid_token for a bad or expired token', async () => {
    const app = await buildTestApp({ clients });
    const res = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: 'Bearer not.a.token' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe(
      'Bearer realm="client-points-ledger", error="invalid_token"',
    );
  });

  it('accepts the scheme case-insensitively', async () => {
    const app = await buildTestApp({ clients });
    const { authorization } = await bearer(ada.id);
    const res = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: authorization.replace('Bearer', 'bearer') },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe('GET /me', () => {
  it('returns only id, email and createdAt for the token holder', async () => {
    const leaky = { ...ada, passwordHash: '$argon2id$should-never-appear' };
    const app = await buildTestApp({
      clients: { ...clients, getClientById: () => Promise.resolve(leaky) },
    });
    const res = await app.inject({ method: 'GET', url: '/me', headers: await bearer(ada.id) });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: ada.id,
      email: ada.email,
      createdAt: '2026-01-02T03:04:05.000Z',
    });
  });

  it('returns 404 when the client no longer exists', async () => {
    const app = await buildTestApp({ clients });
    const res = await app.inject({
      method: 'GET',
      url: '/me',
      headers: await bearer(crypto.randomUUID()),
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /clients/:clientId', () => {
  it('returns the profile when :clientId is the token holder (any case)', async () => {
    const app = await buildTestApp({ clients });
    const headers = await bearer(ada.id);
    for (const id of [ada.id, ada.id.toUpperCase()]) {
      const res = await app.inject({ method: 'GET', url: `/clients/${id}`, headers });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: ada.id });
    }
  });

  it.each([
    ['another client', bob.id],
    ['a client that does not exist', crypto.randomUUID()],
    ['a malformed id', 'not-a-uuid'],
  ])('returns 404 for %s', async (_, id) => {
    const app = await buildTestApp({ clients });
    const res = await app.inject({
      method: 'GET',
      url: `/clients/${id}`,
      headers: await bearer(ada.id),
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(bob.email);
  });

  it('still requires a token', async () => {
    const app = await buildTestApp({ clients });
    const res = await app.inject({ method: 'GET', url: `/clients/${ada.id}` });
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /dev/token', () => {
  const devToken = (payload: Record<string, unknown>) => ({
    method: 'POST' as const,
    url: '/dev/token',
    payload,
  });

  it('is not registered (404) unless dev routes are enabled', async () => {
    const app = await buildTestApp({ clients });
    expect((await app.inject(devToken({ clientId: ada.id }))).statusCode).toBe(404);
  });

  it('issues a working token for an existing client when enabled', async () => {
    const app = await buildTestApp({ clients, devRoutesEnabled: true });
    const res = await app.inject(devToken({ clientId: ada.id }));
    expect(res.statusCode).toBe(200);

    const { accessToken } = res.json<{ accessToken: string }>();
    const me = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(me.json()).toMatchObject({ id: ada.id });
  });

  it('returns 404 for an unknown client and 400 for a malformed body', async () => {
    const app = await buildTestApp({ clients, devRoutesEnabled: true });
    expect((await app.inject(devToken({ clientId: crypto.randomUUID() }))).statusCode).toBe(404);
    expect((await app.inject(devToken({ clientId: 'nope' }))).statusCode).toBe(400);
  });

  it('logs a warning at startup when enabled', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = createLogger({ nodeEnv: 'test', logLevel: 'info' }, stream);
    await buildTestApp({ clients, logger, devRoutesEnabled: true });
    expect(lines.map((l) => JSON.parse(l) as { level: number; msg: string })).toContainEqual(
      expect.objectContaining({
        level: 40,
        msg: expect.stringContaining('dev routes enabled') as string,
      }),
    );
  });
});

describe('error handling', () => {
  it('returns a generic 500 without the underlying message', async () => {
    const app = await buildTestApp({
      clients: {
        ...clients,
        getClientById: () => Promise.reject(new Error('relation "secret_table" does not exist')),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/me', headers: await bearer(ada.id) });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal Server Error',
    });
  });
});
