import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { ClientService } from '../../src/clients/client-service.js';
import { createDatabase } from '../../src/db/client.js';
import { createRepositories, createTransactionRunner } from '../../src/db/repositories/index.js';
import { Argon2PasswordHasher } from '../../src/security/argon2-password-hasher.js';
import { buildTestApp, TEST_PASSWORD } from '../support/app.js';

const { db, close } = createDatabase(inject('testDatabaseUrl'), () => undefined);
const clients = new ClientService({
  repositories: createRepositories(db),
  transaction: createTransactionRunner(db),
  hasher: new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 2, parallelism: 1 }),
});

beforeEach(async () => {
  await db.execute(sql`truncate table clients cascade`);
});
afterAll(() => close());

const app = await buildTestApp({ clients, devRoutesEnabled: true });
afterAll(() => app.close());

async function loginAs(email: string, password = TEST_PASSWORD) {
  return app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password },
    remoteAddress: `10.9.${String(Math.floor(Math.random() * 250))}.1`,
  });
}

describe('auth flow against the real database', () => {
  it('logs in, then reads only its own data', async () => {
    const ada = await clients.createClient('ada@example.com', TEST_PASSWORD);
    const bob = await clients.createClient('bob@example.com', TEST_PASSWORD);

    const login = await loginAs('ADA@example.com');
    expect(login.statusCode).toBe(200);
    const headers = {
      authorization: `Bearer ${login.json<{ accessToken: string }>().accessToken}`,
    };

    const me = await app.inject({ method: 'GET', url: '/me', headers });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({
      id: ada.id,
      email: 'ada@example.com',
      createdAt: ada.createdAt.toISOString(),
    });
    expect(me.body).not.toMatch(/argon2|password/i);

    expect(
      (await app.inject({ method: 'GET', url: `/clients/${ada.id}`, headers })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: `/clients/${bob.id}`, headers })).statusCode,
    ).toBe(404);
  });

  it('rejects a wrong password with a generic 401', async () => {
    await clients.createClient('ada@example.com', TEST_PASSWORD);
    const res = await loginAs('ada@example.com', 'Wrong-Password-1');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    });
  });

  it('returns 404 from /me once the client has been deleted', async () => {
    const ada = await clients.createClient('ada@example.com', TEST_PASSWORD);
    const { accessToken } = (await loginAs('ada@example.com')).json<{ accessToken: string }>();
    await db.execute(sql`delete from clients where id = ${ada.id}`);

    const res = await app.inject({
      method: 'GET',
      url: '/me',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('issues dev tokens only for clients that exist', async () => {
    const ada = await clients.createClient('ada@example.com', TEST_PASSWORD);
    const ok = await app.inject({
      method: 'POST',
      url: '/dev/token',
      payload: { clientId: ada.id },
    });
    expect(ok.statusCode).toBe(200);

    const missing = await app.inject({
      method: 'POST',
      url: '/dev/token',
      payload: { clientId: crypto.randomUUID() },
    });
    expect(missing.statusCode).toBe(404);
  });
});
