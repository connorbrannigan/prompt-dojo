import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createDatabase } from '../../src/db/client.js';
import { Argon2PasswordHasher } from '../../src/security/argon2-password-hasher.js';
import { createServices } from '../../src/services.js';
import { buildTestApp, TEST_PASSWORD, testTokens } from '../support/app.js';

const { db, close } = createDatabase(inject('testDatabaseUrl'), () => undefined);
const { clients, ledger } = createServices(db, {
  ledgerMaxEntryPoints: 10_000,
  hasher: new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 2, parallelism: 1 }),
});
const app = await buildTestApp({ clients, ledger });

beforeEach(async () => {
  await db.execute(sql`truncate table clients cascade`);
});
afterAll(async () => {
  await app.close();
  await close();
});

async function asClient(email: string) {
  const client = await clients.createClient(email, TEST_PASSWORD);
  const { accessToken } = await testTokens().issue(client.id);
  const get = (url: string) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${accessToken}` } });
  return { id: client.id, get };
}

describe('points routes against the real ledger', () => {
  it('reads balance, paginated history and single entries for the token holder only', async () => {
    const ada = await asClient('ada@example.com');
    const bob = await asClient('bob@example.com');

    const earn = await ledger.earn(ada.id, { amount: 500, idempotencyKey: 'k1', reason: 'Bonus' });
    await ledger.redeem(ada.id, { amount: 200, idempotencyKey: 'k2' });
    const { entry: reversal } = await ledger.reverse(ada.id, {
      entryId: earn.id,
      idempotencyKey: 'k3',
    });
    const bobsEarn = await ledger.earn(bob.id, { amount: 7, idempotencyKey: 'k1' });

    const balance = await ada.get('/me/points');
    expect(balance.statusCode).toBe(200);
    expect(balance.json()).toEqual({ balance: 0, updatedAt: expect.any(String) as string });

    // Page through history two at a time.
    const first = (await ada.get('/me/points/entries?limit=2')).json<{
      entries: { id: string; type: string; amount: number }[];
      nextCursor: string | null;
    }>();
    expect(first.entries.map((e) => e.type)).toEqual(['reversal', 'redeem']);
    expect(first.entries[0]).toMatchObject({ amount: -300, reversedEntryId: earn.id });
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = (
      await ada.get(
        `/me/points/entries?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      )
    ).json<{ entries: { id: string }[]; nextCursor: string | null }>();
    expect(second.entries.map((e) => e.id)).toEqual([earn.id]);
    expect(second.nextCursor).toBeNull();

    const one = await ada.get(`/me/points/entries/${reversal.id}`);
    expect(one.statusCode).toBe(200);
    expect(one.body).not.toContain('k3'); // idempotency key

    // Bob's entry, a malformed id and a tampered cursor.
    expect((await ada.get(`/me/points/entries/${bobsEarn.id}`)).statusCode).toBe(404);
    expect((await ada.get('/me/points/entries/not-a-uuid')).statusCode).toBe(404);
    const tampered = await ada.get('/me/points/entries?cursor=bm9wZQ');
    expect(tampered.statusCode).toBe(400);
    expect(tampered.json()).toMatchObject({ error: { code: 'INVALID_CURSOR' } });
  });

  it('returns 404 when the token holder no longer exists', async () => {
    const ghost = await asClient('ghost@example.com');
    await db.execute(sql`delete from clients where id = ${ghost.id}`);
    const res = await ghost.get('/me/points');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Client not found' } });
  });
});
