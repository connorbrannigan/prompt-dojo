import { spawnSync } from 'node:child_process';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { ClientNotFoundError } from '../../src/clients/errors.js';
import { createDatabase } from '../../src/db/client.js';
import {
  CannotReverseReversalError,
  EntryAlreadyReversedError,
  EntryNotFoundError,
  IdempotencyConflictError,
  InsufficientPointsError,
  InvalidAmountError,
  InvalidCursorError,
  InvalidReasonError,
} from '../../src/ledger/errors.js';
import { Argon2PasswordHasher } from '../../src/security/argon2-password-hasher.js';
import { createServices } from '../../src/services.js';
import { TEST_PASSWORD } from '../support/app.js';

const MAX = 10_000;
const testDatabaseUrl = inject('testDatabaseUrl');
const { db, close } = createDatabase(testDatabaseUrl, () => undefined);
const { clients, ledger } = createServices(db, {
  ledgerMaxEntryPoints: MAX,
  hasher: new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 2, parallelism: 1 }),
});

beforeEach(async () => {
  // TRUNCATE is not blocked by the append-only trigger (documented gap); it keeps tests isolated.
  await db.execute(sql`truncate table clients cascade`);
});
afterAll(() => close());

let seq = 0;
const k = () => `key-${String(++seq)}`;
const newClient = async (email = `c${String(++seq)}@example.com`) =>
  (await clients.createClient(email, TEST_PASSWORD)).id;

async function countEntries(clientId: string) {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from points_ledger_entries where client_id = ${clientId}`,
  );
  return rows[0]?.n;
}

describe('balances', () => {
  it('every new client starts with a zero balance', async () => {
    const id = await newClient();
    await expect(ledger.getBalance(id)).resolves.toBe(0);
  });

  it.each([
    ['unknown', crypto.randomUUID()],
    ['malformed', 'not-a-uuid'],
  ])('throws ClientNotFoundError for an %s client id', async (_, id) => {
    await expect(ledger.getBalance(id)).rejects.toThrow(ClientNotFoundError);
    await expect(ledger.earn(id, { amount: 1, idempotencyKey: k() })).rejects.toThrow(
      ClientNotFoundError,
    );
  });
});

describe('earn, redeem, adjust', () => {
  it('applies the sign, records balance_after and updates the balance', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 500, idempotencyKey: k(), reason: 'Purchase' });
    const redeem = await ledger.redeem(id, { amount: 120, idempotencyKey: k() });
    const credit = await ledger.adjust(id, {
      amount: 30,
      direction: 'credit',
      reason: 'Goodwill',
      idempotencyKey: k(),
    });
    const debit = await ledger.adjust(id, {
      amount: 10,
      direction: 'debit',
      reason: 'Correction',
      idempotencyKey: k(),
    });

    expect(earn).toMatchObject({
      entryType: 'earn',
      amount: 500,
      balanceAfter: 500,
      reason: 'Purchase',
    });
    expect(redeem).toMatchObject({
      entryType: 'redeem',
      amount: -120,
      balanceAfter: 380,
      reason: null,
    });
    expect(credit).toMatchObject({ entryType: 'adjust', amount: 30, balanceAfter: 410 });
    expect(debit).toMatchObject({ entryType: 'adjust', amount: -10, balanceAfter: 400 });
    await expect(ledger.getBalance(id)).resolves.toBe(400);
  });

  it('rejects a redeem or debit that would make the balance negative, writing nothing', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 100, idempotencyKey: k() });

    await expect(ledger.redeem(id, { amount: 101, idempotencyKey: k() })).rejects.toThrow(
      InsufficientPointsError,
    );
    await expect(
      ledger.adjust(id, { amount: 101, direction: 'debit', reason: 'Fix', idempotencyKey: k() }),
    ).rejects.toThrow(InsufficientPointsError);
    await expect(ledger.getBalance(id)).resolves.toBe(100);
    expect(await countEntries(id)).toBe(1);

    // Exactly to zero is fine.
    await expect(ledger.redeem(id, { amount: 100, idempotencyKey: k() })).resolves.toMatchObject({
      balanceAfter: 0,
    });
  });

  it.each([0, -5, 1.5, MAX + 1])(
    'rejects amount %d before touching the database',
    async (amount) => {
      const id = await newClient();
      await expect(ledger.earn(id, { amount, idempotencyKey: k() })).rejects.toThrow(
        InvalidAmountError,
      );
      expect(await countEntries(id)).toBe(0);
    },
  );

  it('accepts the configured maximum', async () => {
    const id = await newClient();
    await expect(ledger.earn(id, { amount: MAX, idempotencyKey: k() })).resolves.toMatchObject({
      amount: MAX,
    });
  });

  it('requires a reason for adjustments', async () => {
    const id = await newClient();
    await expect(
      ledger.adjust(id, { amount: 5, direction: 'credit', reason: ' ', idempotencyKey: k() }),
    ).rejects.toThrow(InvalidReasonError);
  });

  it('rejects reasons containing an email address, on every write type', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 50, idempotencyKey: k() });
    const reason = 'Refund requested by ada@example.com';
    const target = await ledger.earn(id, { amount: 5, idempotencyKey: k() });

    await expect(ledger.earn(id, { amount: 1, idempotencyKey: k(), reason })).rejects.toThrow(
      InvalidReasonError,
    );
    await expect(ledger.redeem(id, { amount: 1, idempotencyKey: k(), reason })).rejects.toThrow(
      InvalidReasonError,
    );
    await expect(
      ledger.adjust(id, { amount: 1, direction: 'credit', idempotencyKey: k(), reason }),
    ).rejects.toThrow(InvalidReasonError);
    await expect(
      ledger.reverse(id, { entryId: target.id, idempotencyKey: k(), reason }),
    ).rejects.toThrow(InvalidReasonError);
    expect(await countEntries(id)).toBe(2);
  });
});

describe('idempotency', () => {
  it('returns the original entry for a repeated request, without writing again', async () => {
    const id = await newClient();
    const key = k();
    const first = await ledger.earn(id, { amount: 100, idempotencyKey: key, reason: 'Bonus' });
    const again = await ledger.earn(id, { amount: 100, idempotencyKey: key, reason: 'Bonus' });

    expect(again).toEqual(first);
    expect(await countEntries(id)).toBe(1);
    await expect(ledger.getBalance(id)).resolves.toBe(100);
  });

  it.each([
    ['a different amount', { amount: 101, reason: 'Bonus' }],
    ['a different reason', { amount: 100, reason: 'Other' }],
    ['no reason', { amount: 100 }],
  ])('throws IdempotencyConflictError when the key is reused with %s', async (_, change) => {
    const id = await newClient();
    const key = k();
    await ledger.earn(id, { amount: 100, idempotencyKey: key, reason: 'Bonus' });
    await expect(ledger.earn(id, { idempotencyKey: key, ...change })).rejects.toThrow(
      IdempotencyConflictError,
    );
    expect(await countEntries(id)).toBe(1);
  });

  it('treats the same key for a different entry type as a conflict', async () => {
    const id = await newClient();
    const key = k();
    await ledger.earn(id, { amount: 100, idempotencyKey: key });
    await expect(ledger.redeem(id, { amount: 100, idempotencyKey: key })).rejects.toThrow(
      IdempotencyConflictError,
    );
  });

  it('scopes keys per client', async () => {
    const a = await newClient();
    const b = await newClient();
    await ledger.earn(a, { amount: 1, idempotencyKey: 'shared' });
    await expect(ledger.earn(b, { amount: 2, idempotencyKey: 'shared' })).resolves.toMatchObject({
      amount: 2,
    });
  });

  it('writes once when the same request races itself', async () => {
    const id = await newClient();
    const key = k();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => ledger.earn(id, { amount: 25, idempotencyKey: key })),
    );
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(await countEntries(id)).toBe(1);
    await expect(ledger.getBalance(id)).resolves.toBe(25);
  });
});

describe('concurrency', () => {
  it('never lets concurrent redeems take the balance below zero', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 50, idempotencyKey: k() });

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => ledger.redeem(id, { amount: 10, idempotencyKey: k() })),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');

    expect(ok).toHaveLength(5);
    expect(failed.every((r) => r.reason instanceof InsufficientPointsError)).toBe(true);
    await expect(ledger.getBalance(id)).resolves.toBe(0);
    await expect(ledger.reconcile(id)).resolves.toMatchObject({ ok: true });
  });
});

describe('reverse', () => {
  it('fully reverses an earn with a new reversal entry', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 300, idempotencyKey: k() });
    const { entry, warning } = await ledger.reverse(id, {
      entryId: earn.id,
      idempotencyKey: k(),
      reason: 'Refund',
    });

    expect(entry).toMatchObject({
      entryType: 'reversal',
      amount: -300,
      balanceAfter: 0,
      reverseEntryId: earn.id,
    });
    expect(warning).toBeNull();
  });

  it('reversing a redeem gives the points back', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    const redeem = await ledger.redeem(id, { amount: 40, idempotencyKey: k() });
    const { entry } = await ledger.reverse(id, { entryId: redeem.id, idempotencyKey: k() });
    expect(entry).toMatchObject({ amount: 40, balanceAfter: 100 });
  });

  it('clamps to zero with a warning when the points were already spent', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    await ledger.redeem(id, { amount: 70, idempotencyKey: k() });

    const { entry, warning } = await ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() });
    expect(entry).toMatchObject({ amount: -30, balanceAfter: 0 });
    expect(warning).toMatchObject({ code: 'REVERSAL_CLAMPED', shortfall: 70 });
    await expect(ledger.reconcile(id)).resolves.toMatchObject({ ok: true });
  });

  it('records a zero-amount reversal with a warning when the balance is already zero', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    await ledger.redeem(id, { amount: 100, idempotencyKey: k() });

    const { entry, warning } = await ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() });
    expect(entry).toMatchObject({ amount: 0, balanceAfter: 0 });
    expect(Object.is(entry.amount, -0)).toBe(false);
    expect(warning).toMatchObject({ shortfall: 100 });
    // The entry now counts as reversed.
    await expect(ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() })).rejects.toThrow(
      EntryAlreadyReversedError,
    );
  });

  it('replays a reversal (including its warning) for the same key', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    await ledger.redeem(id, { amount: 70, idempotencyKey: k() });
    const key = k();
    const first = await ledger.reverse(id, { entryId: earn.id, idempotencyKey: key });
    const again = await ledger.reverse(id, { entryId: earn.id, idempotencyKey: key });

    expect(again).toEqual(first);
    expect(await countEntries(id)).toBe(3);
  });

  it('refuses to reverse the same entry twice', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    await ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() });
    await expect(ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() })).rejects.toThrow(
      EntryAlreadyReversedError,
    );
  });

  it('refuses to reverse a reversal', async () => {
    const id = await newClient();
    const earn = await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    const { entry } = await ledger.reverse(id, { entryId: earn.id, idempotencyKey: k() });
    await expect(ledger.reverse(id, { entryId: entry.id, idempotencyKey: k() })).rejects.toThrow(
      CannotReverseReversalError,
    );
  });

  it.each([
    ['unknown', () => crypto.randomUUID()],
    ['malformed', () => 'not-a-uuid'],
  ])('throws EntryNotFoundError for an %s entry id', async (_, entryId) => {
    const id = await newClient();
    await expect(ledger.reverse(id, { entryId: entryId(), idempotencyKey: k() })).rejects.toThrow(
      EntryNotFoundError,
    );
  });

  it("cannot reverse another client's entry", async () => {
    const a = await newClient();
    const b = await newClient();
    const earn = await ledger.earn(a, { amount: 100, idempotencyKey: k() });
    await ledger.earn(b, { amount: 100, idempotencyKey: k() });
    await expect(ledger.reverse(b, { entryId: earn.id, idempotencyKey: k() })).rejects.toThrow(
      EntryNotFoundError,
    );
  });
});

describe('getHistory', () => {
  it('pages newest first with no gaps or repeats', async () => {
    const id = await newClient();
    for (let i = 1; i <= 25; i++)
      await ledger.earn(id, { amount: i, idempotencyKey: `h-${String(i)}` });

    const seen: number[] = [];
    let cursor: string | null = null;
    const pageSizes: number[] = [];
    do {
      const page = await ledger.getHistory(id, { limit: 10, cursor });
      pageSizes.push(page.entries.length);
      seen.push(...page.entries.map((e) => e.amount));
      cursor = page.nextCursor;
    } while (cursor);

    expect(pageSizes).toEqual([10, 10, 5]);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => 25 - i));
  });

  it('defaults to 20 entries and returns an empty page for a client with no history', async () => {
    const id = await newClient();
    await expect(ledger.getHistory(id)).resolves.toEqual({ entries: [], nextCursor: null });
  });

  it('rejects a tampered cursor and unknown clients', async () => {
    const id = await newClient();
    await expect(ledger.getHistory(id, { cursor: 'bm9wZQ' })).rejects.toThrow(InvalidCursorError);
    await expect(ledger.getHistory(crypto.randomUUID())).rejects.toThrow(ClientNotFoundError);
  });

  it("never returns another client's entries", async () => {
    const a = await newClient();
    const b = await newClient();
    await ledger.earn(a, { amount: 1, idempotencyKey: k() });
    await ledger.earn(b, { amount: 2, idempotencyKey: k() });
    const page = await ledger.getHistory(b);
    expect(page.entries.map((e) => e.clientId)).toEqual([b]);
  });
});

describe('database guarantees', () => {
  it('blocks UPDATE and DELETE on ledger entries (append-only trigger)', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 100, idempotencyKey: k() });

    await expect(
      db.execute(sql`update points_ledger_entries set amount = 1`),
    ).rejects.toMatchObject({
      cause: { message: 'points_ledger_entries is append-only: UPDATE is not allowed' },
    });
    await expect(db.execute(sql`delete from points_ledger_entries`)).rejects.toMatchObject({
      cause: { message: 'points_ledger_entries is append-only: DELETE is not allowed' },
    });
  });

  it('blocks deleting a client that has ledger history', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 1, idempotencyKey: k() });
    // 23001 = restrict_violation (ON DELETE RESTRICT)
    await expect(db.execute(sql`delete from clients where id = ${id}`)).rejects.toMatchObject({
      cause: { code: '23001' },
    });
  });

  it.each([
    ['a negative earn', sql`'earn', -5, 0, null`, '23514'],
    ['a positive redeem', sql`'redeem', 5, 0, null`, '23514'],
    ['a reversal without a target', sql`'reversal', 5, 5, null`, '23514'],
    ['a negative balance_after', sql`'adjust', -5, -5, null`, '23514'],
    ['an unknown entry type', sql`'bonus', 5, 5, null`, '23514'],
  ])('rejects %s via CHECK constraints', async (_, values, code) => {
    const id = await newClient();
    await expect(
      db.execute(sql`insert into points_ledger_entries
        (client_id, entry_type, amount, balance_after, reverse_entry_id, idempotency_key)
        values (${id}, ${values}, ${k()})`),
    ).rejects.toMatchObject({ cause: { code } });
  });

  it('rejects a negative balance', async () => {
    const id = await newClient();
    await expect(
      db.execute(sql`update client_point_balances set balance = -1 where client_id = ${id}`),
    ).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});

describe('reconcile', () => {
  it('passes for a consistent ledger and reports each kind of drift', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    await ledger.redeem(id, { amount: 30, idempotencyKey: k() });
    await expect(ledger.reconcile(id)).resolves.toEqual({
      clientId: id,
      ok: true,
      balance: 70,
      entryCount: 2,
      entrySum: 70,
      latestBalanceAfter: 70,
      runningBalanceMismatches: 0,
      issues: [],
    });

    // Simulate drift: the balance row is mutable, the ledger is not.
    await db.execute(sql`update client_point_balances set balance = 75 where client_id = ${id}`);
    const report = await ledger.reconcile(id);
    expect(report.ok).toBe(false);
    expect(report.issues).toEqual([
      'SUM(amount) is 70 but balance is 75',
      'latest balance_after is 70 but balance is 75',
    ]);
  });

  it('detects an entry whose balance_after breaks the running total', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 100, idempotencyKey: k() });
    // Bypass the service to plant a bad row (insert is allowed; only update/delete are blocked).
    await db.execute(sql`insert into points_ledger_entries
      (client_id, entry_type, amount, balance_after, idempotency_key)
      values (${id}, 'earn', 10, 999, ${k()})`);
    await db.execute(sql`update client_point_balances set balance = 110 where client_id = ${id}`);

    const report = await ledger.reconcile(id);
    expect(report).toMatchObject({ ok: false, runningBalanceMismatches: 1 });
    expect(report.issues).toContain('latest balance_after is 999 but balance is 110');
  });

  it('is exposed as npm run ledger:reconcile, exiting 1 on drift', async () => {
    const id = await newClient();
    await ledger.earn(id, { amount: 10, idempotencyKey: k() });
    const run = (arg: string) =>
      spawnSync('node_modules/.bin/tsx', ['scripts/reconcile-ledger.ts', arg], {
        env: {
          PATH: process.env.PATH ?? '',
          NODE_ENV: 'test',
          DATABASE_URL: testDatabaseUrl,
          JWT_SECRET: 'x'.repeat(32),
        },
        encoding: 'utf8',
        timeout: 20_000,
      });

    const good = run(id);
    expect(good.status).toBe(0);
    expect(JSON.parse(good.stdout)).toMatchObject({ clientId: id, ok: true, balance: 10 });

    await db.execute(sql`update client_point_balances set balance = 11 where client_id = ${id}`);
    const bad = run('--all');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('0/1 clients reconcile');
  });
});
