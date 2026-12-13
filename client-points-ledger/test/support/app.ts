import { JwtTokenService } from '../../src/auth/token-service.js';
import type { Client } from '../../src/clients/client.js';
import { ClientNotFoundError } from '../../src/clients/errors.js';
import { EntryNotFoundError } from '../../src/ledger/errors.js';
import type { LedgerEntry } from '../../src/ledger/ledger.js';
import { buildApp, type AppDependencies } from '../../src/http/app.js';
import { createLogger } from '../../src/logging/logger.js';

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-chars!';
export const TEST_PASSWORD = 'Correct-Horse-9';

export const silentLogger = createLogger({ nodeEnv: 'test', logLevel: 'silent' });

export function testTokens(ttlSeconds = 900) {
  return new JwtTokenService({ secret: TEST_JWT_SECRET, ttlSeconds });
}

export function makeClient(email = 'ada@example.com'): Client {
  const now = new Date('2026-01-02T03:04:05.000Z');
  return { id: crypto.randomUUID(), email, createdAt: now, updatedAt: now };
}

/** In-memory stand-in for ClientService: every client's password is TEST_PASSWORD. */
export function fakeClients(...clients: Client[]): AppDependencies['clients'] {
  return {
    verifyCredentials: (email, password) =>
      Promise.resolve(
        password === TEST_PASSWORD
          ? (clients.find((c) => c.email === email.trim().toLowerCase()) ?? null)
          : null,
      ),
    getClientById: (id) => Promise.resolve(clients.find((c) => c.id === id) ?? null),
  };
}

export function makeEntry(clientId: string, overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: crypto.randomUUID(),
    clientId,
    entryType: 'earn',
    amount: 100,
    balanceAfter: 100,
    reverseEntryId: null,
    idempotencyKey: `secret-key-${crypto.randomUUID()}`,
    reason: 'Purchase',
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    ...overrides,
  };
}

/** In-memory stand-in for the read side of LedgerService. Unknown clients throw ClientNotFoundError. */
export function fakeLedger(
  balances: Record<string, number> = {},
  entries: LedgerEntry[] = [],
): AppDependencies['ledger'] {
  const known = (clientId: string) => {
    if (!(clientId in balances)) throw new ClientNotFoundError();
  };
  return {
    getBalanceDetails: (clientId) => {
      known(clientId);
      return Promise.resolve({
        balance: balances[clientId] ?? 0,
        updatedAt: new Date('2026-02-03T04:05:06.000Z'),
      });
    },
    getHistory: (clientId, { limit = 20 }) => {
      known(clientId);
      const own = entries.filter((e) => e.clientId === clientId);
      return Promise.resolve({
        entries: own.slice(0, limit),
        nextCursor: own.length > limit ? 'next' : null,
      });
    },
    getEntry: (clientId, entryId) => {
      const entry = entries.find((e) => e.clientId === clientId && e.id === entryId);
      return entry ? Promise.resolve(entry) : Promise.reject(new EntryNotFoundError());
    },
  };
}

export function buildTestApp(overrides: Partial<AppDependencies> = {}) {
  return buildApp({
    logger: silentLogger,
    healthCheck: { ping: () => Promise.resolve() },
    clients: fakeClients(),
    ledger: fakeLedger(),
    tokens: testTokens(),
    devRoutesEnabled: false,
    ...overrides,
  });
}
