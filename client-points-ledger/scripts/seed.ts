// Dev/test seed: sample clients plus a mix of ledger entries. Safe to re-run: clients are reused
// and every entry has a fixed idempotency key, so a second run replays instead of writing.
// Usage: npm run db:seed        (refuses to run when NODE_ENV=production)
import type { LedgerEntry } from '../src/ledger/ledger.js';
import type { LedgerService, ReversalResult } from '../src/ledger/ledger-service.js';

// Checked before anything connects to a database.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV=production');
  process.exit(1);
}

const { parseEmail } = await import('../src/clients/email.js');
const { EmailAlreadyExistsError } = await import('../src/clients/errors.js');
const { loadConfig } = await import('../src/config/config.js');
const { createDatabase } = await import('../src/db/client.js');
const { createRepositories } = await import('../src/db/repositories/index.js');
const { createServices } = await import('../src/services.js');

export const SEED_PASSWORD = 'Correct-Horse-9';

type Step = (
  ledger: LedgerService,
  clientId: string,
  done: LedgerEntry[],
) => Promise<LedgerEntry | ReversalResult>;
const key = (n: number) => `seed-${String(n)}`;
const entryAt = (done: LedgerEntry[], i: number) => {
  const entry = done[i];
  if (!entry) throw new Error(`seed step refers to missing entry ${String(i)}`);
  return entry.id;
};

// Each step's result (the entry it wrote) is available to later steps by index.
const PLAN: Record<string, Step[]> = {
  'ada@example.com': [
    (l, c) => l.earn(c, { amount: 500, idempotencyKey: key(1), reason: 'Sign-up bonus' }),
    (l, c) => l.earn(c, { amount: 250, idempotencyKey: key(2), reason: 'Purchase' }),
    (l, c) => l.redeem(c, { amount: 200, idempotencyKey: key(3), reason: 'Reward voucher' }),
    (l, c) =>
      l.adjust(c, { amount: 50, direction: 'credit', idempotencyKey: key(4), reason: 'Goodwill' }),
    (l, c, d) => l.reverse(c, { entryId: entryAt(d, 1), idempotencyKey: key(5), reason: 'Refund' }),
  ],
  'grace@example.com': [
    (l, c) => l.earn(c, { amount: 1000, idempotencyKey: key(1), reason: 'Annual bonus' }),
    (l, c) => l.redeem(c, { amount: 300, idempotencyKey: key(2) }),
    (l, c, d) =>
      l.reverse(c, { entryId: entryAt(d, 1), idempotencyKey: key(3), reason: 'Cancelled' }),
    (l, c) =>
      l.adjust(c, {
        amount: 100,
        direction: 'debit',
        idempotencyKey: key(4),
        reason: 'Correction',
      }),
  ],
  // Shows a clamped reversal: 100 earned, 80 spent, reversing the 100 can only remove 20.
  'alan@example.com': [
    (l, c) => l.earn(c, { amount: 100, idempotencyKey: key(1), reason: 'Purchase' }),
    (l, c) => l.redeem(c, { amount: 80, idempotencyKey: key(2), reason: 'Reward' }),
    (l, c, d) =>
      l.reverse(c, { entryId: entryAt(d, 0), idempotencyKey: key(3), reason: 'Chargeback' }),
  ],
  'katherine@example.com': [
    (l, c) => l.earn(c, { amount: 42, idempotencyKey: key(1), reason: 'Welcome' }),
  ],
};

const config = loadConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl, () => undefined);
try {
  const { clients, ledger } = createServices(db, config);
  const clientRepo = createRepositories(db).clients;

  for (const [email, steps] of Object.entries(PLAN)) {
    let clientId: string;
    try {
      clientId = (await clients.createClient(email, SEED_PASSWORD)).id;
    } catch (err) {
      if (!(err instanceof EmailAlreadyExistsError)) throw err;
      const existing = await clientRepo.findByEmail(parseEmail(email));
      if (!existing) throw err;
      clientId = existing.id;
    }

    const done: LedgerEntry[] = [];
    for (const step of steps) {
      const result = await step(ledger, clientId, done);
      done.push('entry' in result ? result.entry : result);
    }
    const report = await ledger.reconcile(clientId);
    console.log(
      JSON.stringify({
        email,
        clientId,
        entries: done.length,
        balance: report.balance,
        reconciled: report.ok,
      }),
    );
  }
  console.log(`Seeded ${String(Object.keys(PLAN).length)} clients (password: ${SEED_PASSWORD})`);
} finally {
  await close();
}
