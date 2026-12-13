import { JwtTokenService } from '../../src/auth/token-service.js';
import type { Client } from '../../src/clients/client.js';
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

export function buildTestApp(overrides: Partial<AppDependencies> = {}) {
  return buildApp({
    logger: silentLogger,
    healthCheck: { ping: () => Promise.resolve() },
    clients: fakeClients(),
    tokens: testTokens(),
    devRoutesEnabled: false,
    ...overrides,
  });
}
