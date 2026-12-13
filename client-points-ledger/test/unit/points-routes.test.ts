import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { InvalidCursorError } from '../../src/ledger/errors.js';
import { createLogger } from '../../src/logging/logger.js';
import {
  buildTestApp,
  fakeClients,
  fakeLedger,
  makeClient,
  makeEntry,
  testTokens,
} from '../support/app.js';

const ada = makeClient('ada@example.com');
const bob = makeClient('bob@example.com');
const earn = makeEntry(ada.id, { amount: 300, balanceAfter: 300, reason: 'Welcome bonus' });
const reversal = makeEntry(ada.id, {
  entryType: 'reversal',
  amount: -300,
  balanceAfter: 0,
  reverseEntryId: earn.id,
  reason: null,
});
const bobsEntry = makeEntry(bob.id);
const ledger = fakeLedger({ [ada.id]: 0, [bob.id]: 100 }, [reversal, earn, bobsEntry]);

async function auth(clientId = ada.id) {
  return { authorization: `Bearer ${(await testTokens().issue(clientId)).accessToken}` };
}

async function get(url: string, clientId = ada.id, deps = {}) {
  const app = await buildTestApp({ clients: fakeClients(ada, bob), ledger, ...deps });
  return app.inject({ method: 'GET', url, headers: await auth(clientId) });
}

const ENTRY_KEYS = [
  'amount',
  'balanceAfter',
  'createdAt',
  'id',
  'reason',
  'reversedEntryId',
  'type',
];

describe('GET /me/points', () => {
  it('returns exactly { balance, updatedAt }', async () => {
    const res = await get('/me/points', bob.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ balance: 100, updatedAt: '2026-02-03T04:05:06.000Z' });
  });

  it('returns 404 NOT_FOUND for a deleted client', async () => {
    const res = await get('/me/points', crypto.randomUUID());
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Client not found' } });
  });

  it('requires a token', async () => {
    const app = await buildTestApp({ ledger });
    const res = await app.inject({ method: 'GET', url: '/me/points' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
  });
});

describe('GET /me/points/entries', () => {
  it('maps entries to the public shape and never includes idempotency keys', async () => {
    const res = await get('/me/points/entries');
    expect(res.statusCode).toBe(200);

    const body = res.json<{ entries: Record<string, unknown>[]; nextCursor: string | null }>();
    expect(body.nextCursor).toBeNull();
    expect(body.entries).toEqual([
      {
        id: reversal.id,
        type: 'reversal',
        amount: -300,
        balanceAfter: 0,
        reason: null,
        reversedEntryId: earn.id,
        createdAt: '2026-01-02T03:04:05.000Z',
      },
      {
        id: earn.id,
        type: 'earn',
        amount: 300,
        balanceAfter: 300,
        reason: 'Welcome bonus',
        reversedEntryId: null,
        createdAt: '2026-01-02T03:04:05.000Z',
      },
    ]);
    expect(res.body).not.toContain('secret-key');
    expect(res.body).not.toContain('idempotency');
  });

  it('passes limit and returns nextCursor', async () => {
    const res = await get('/me/points/entries?limit=1');
    expect(res.json()).toMatchObject({ entries: [{ id: reversal.id }], nextCursor: 'next' });
  });

  it.each([
    'limit=0',
    'limit=101',
    'limit=abc',
    'limit=1.5',
    `cursor=${'x'.repeat(257)}`,
    'cursor=',
  ])('returns 400 BAD_REQUEST for ?%s', async (query) => {
    const res = await get(`/me/points/entries?${query}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });

  it('returns 400 INVALID_CURSOR when the service rejects the cursor', async () => {
    const res = await get('/me/points/entries?cursor=tampered', ada.id, {
      ledger: { ...ledger, getHistory: () => Promise.reject(new InvalidCursorError()) },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: { code: 'INVALID_CURSOR', message: 'History cursor is not valid' },
    });
  });

  it('only returns the caller’s own entries', async () => {
    const res = await get('/me/points/entries', bob.id);
    expect(res.json<{ entries: { id: string }[] }>().entries.map((e) => e.id)).toEqual([
      bobsEntry.id,
    ]);
  });
});

describe('GET /me/points/entries/:entryId', () => {
  it('returns one entry with exactly the public fields', async () => {
    const res = await get(`/me/points/entries/${earn.id}`);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json<object>()).sort()).toEqual(ENTRY_KEYS);
    expect(res.json()).toMatchObject({ id: earn.id, type: 'earn', amount: 300 });
  });

  it.each([
    ["another client's entry", bobsEntry.id],
    ['an unknown entry', crypto.randomUUID()],
  ])('returns 404 NOT_FOUND for %s', async (_, id) => {
    const res = await get(`/me/points/entries/${id}`);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Ledger entry not found' } });
  });

  it('strips fields the service returns but the schema does not list', async () => {
    const leaky = { ...earn, clientId: ada.id, secretInternal: 'x' };
    const res = await get(`/me/points/entries/${earn.id}`, ada.id, {
      ledger: { ...ledger, getEntry: () => Promise.resolve(leaky) },
    });
    expect(Object.keys(res.json<object>()).sort()).toEqual(ENTRY_KEYS);
  });

  it('returns 500 rather than an imprecise number for unsafe integers', async () => {
    const huge = makeEntry(ada.id, { amount: 2 ** 53, balanceAfter: 2 ** 53 });
    const res = await get(`/me/points/entries/${huge.id}`, ada.id, {
      ledger: { ...ledger, getEntry: () => Promise.resolve(huge) },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });
});

describe('rate limiting', () => {
  it('allows 60 requests per minute per client across all /me/points routes', async () => {
    const app = await buildTestApp({ clients: fakeClients(ada, bob), ledger });
    const headers = await auth(ada.id);
    const urls = ['/me/points', '/me/points/entries', `/me/points/entries/${earn.id}`];

    for (let i = 0; i < 60; i++) {
      const res = await app.inject({ method: 'GET', url: urls[i % 3] ?? '/me/points', headers });
      expect(res.statusCode).toBe(200);
    }
    const blocked = await app.inject({ method: 'GET', url: '/me/points/entries', headers });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');
    expect(blocked.json()).toEqual({
      error: { code: 'RATE_LIMITED', message: 'Too many requests, try again later' },
    });

    // Another client has its own budget.
    const other = await app.inject({
      method: 'GET',
      url: '/me/points',
      headers: await auth(bob.id),
    });
    expect(other.statusCode).toBe(200);
  });
});

describe('logging', () => {
  it('never logs idempotency keys or reason text while serving entries', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = createLogger({ nodeEnv: 'test', logLevel: 'trace' }, stream);
    await get('/me/points/entries', ada.id, { logger });
    await get(`/me/points/entries/${earn.id}`, ada.id, { logger });

    const out = lines.join('');
    expect(out).toContain('request completed'); // logging did happen
    expect(out).not.toContain('secret-key');
    expect(out).not.toContain('Welcome bonus');
  });
});
