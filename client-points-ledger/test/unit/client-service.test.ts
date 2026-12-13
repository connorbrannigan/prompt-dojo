import { describe, expect, it, vi } from 'vitest';
import type {
  Client,
  ClientRepositories,
  PasswordHasher,
  TransactionRunner,
} from '../../src/clients/client.js';
import { ClientService } from '../../src/clients/client-service.js';
import {
  ClientNotFoundError,
  EmailAlreadyExistsError,
  InvalidEmailError,
  PasswordPolicyError,
} from '../../src/clients/errors.js';

const PASSWORD = 'Correct-Horse-9';

function setup() {
  const clients = new Map<string, Client>();
  const hashes = new Map<string, string>();
  const balances = new Set<string>();
  const repositories: ClientRepositories = {
    clients: {
      create: (email) => {
        if ([...clients.values()].some((c) => c.email === email)) {
          return Promise.reject(new EmailAlreadyExistsError());
        }
        const now = new Date();
        const client = { id: crypto.randomUUID(), email, createdAt: now, updatedAt: now };
        clients.set(client.id, client);
        return Promise.resolve(client);
      },
      findById: (id) => Promise.resolve(clients.get(id) ?? null),
      findByEmail: (email) =>
        Promise.resolve([...clients.values()].find((c) => c.email === email) ?? null),
    },
    credentials: {
      setPasswordHash: (id, hash) => {
        hashes.set(id, hash);
        return Promise.resolve();
      },
      getPasswordHash: (id) => Promise.resolve(hashes.get(id) ?? null),
    },
    balances: {
      create: (id) => {
        balances.add(id);
        return Promise.resolve();
      },
    },
  };
  const hasher = {
    hash: vi.fn((p: string) => Promise.resolve(`hashed:${p}`)),
    verify: vi.fn((h: string, p: string) => Promise.resolve(h === `hashed:${p}`)),
  } satisfies PasswordHasher;
  const transactionCalls = vi.fn();
  const transaction: TransactionRunner = (work) => {
    transactionCalls();
    return work(repositories);
  };
  const service = new ClientService({ repositories, transaction, hasher });
  return { service, clients, hashes, balances, hasher, transaction: transactionCalls };
}

describe('ClientService.createClient', () => {
  it('stores the normalized email and only a hash of the password, in one transaction', async () => {
    const { service, hashes, balances, transaction } = setup();
    const client = await service.createClient('  Ada@Example.com ', PASSWORD);

    expect(client.email).toBe('ada@example.com');
    expect(hashes.get(client.id)).toBe(`hashed:${PASSWORD}`);
    expect(balances.has(client.id)).toBe(true);
    expect(transaction).toHaveBeenCalledOnce();
  });

  it('rejects malformed emails before hashing or writing', async () => {
    const { service, hasher, transaction } = setup();
    await expect(service.createClient('not-an-email', PASSWORD)).rejects.toThrow(InvalidEmailError);
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects weak passwords before hashing or writing', async () => {
    const { service, hasher, transaction } = setup();
    await expect(service.createClient('ada@example.com', 'weak')).rejects.toThrow(
      PasswordPolicyError,
    );
    expect(hasher.hash).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('surfaces duplicate emails as a domain error', async () => {
    const { service } = setup();
    await service.createClient('ada@example.com', PASSWORD);
    await expect(service.createClient('ADA@example.com', PASSWORD)).rejects.toThrow(
      EmailAlreadyExistsError,
    );
  });
});

describe('ClientService.verifyCredentials', () => {
  it('returns the client for a matching email (any case) and password', async () => {
    const { service } = setup();
    const created = await service.createClient('ada@example.com', PASSWORD);
    await expect(service.verifyCredentials(' ADA@example.com', PASSWORD)).resolves.toEqual(created);
  });

  it('returns null for a wrong password', async () => {
    const { service } = setup();
    await service.createClient('ada@example.com', PASSWORD);
    await expect(
      service.verifyCredentials('ada@example.com', 'Wrong-Password-1'),
    ).resolves.toBeNull();
  });

  it('returns null for an unknown email, still running a hash check', async () => {
    const { service, hasher } = setup();
    await expect(service.verifyCredentials('nobody@example.com', PASSWORD)).resolves.toBeNull();
    expect(hasher.verify).toHaveBeenCalledOnce();
  });

  it('returns null for a malformed email', async () => {
    const { service } = setup();
    await expect(service.verifyCredentials('not-an-email', PASSWORD)).resolves.toBeNull();
  });

  it('returns null when a client has no credentials row', async () => {
    const { service, hashes, hasher } = setup();
    const client = await service.createClient('ada@example.com', PASSWORD);
    hashes.delete(client.id);
    await expect(service.verifyCredentials('ada@example.com', PASSWORD)).resolves.toBeNull();
    expect(hasher.verify).toHaveBeenCalledOnce();
  });
});

describe('ClientService.changePassword', () => {
  it('replaces the hash so only the new password verifies', async () => {
    const { service } = setup();
    const client = await service.createClient('ada@example.com', PASSWORD);
    await service.changePassword(client.id, 'Brand-New-Pass-2');

    await expect(service.verifyCredentials('ada@example.com', PASSWORD)).resolves.toBeNull();
    await expect(service.verifyCredentials('ada@example.com', 'Brand-New-Pass-2')).resolves.toEqual(
      client,
    );
  });

  it('enforces the password policy', async () => {
    const { service } = setup();
    const client = await service.createClient('ada@example.com', PASSWORD);
    await expect(service.changePassword(client.id, 'weak')).rejects.toThrow(PasswordPolicyError);
  });

  it('throws ClientNotFoundError for an unknown client', async () => {
    const { service } = setup();
    await expect(service.changePassword(crypto.randomUUID(), PASSWORD)).rejects.toThrow(
      ClientNotFoundError,
    );
  });
});

describe('ClientService.getClientById', () => {
  it('returns the client or null', async () => {
    const { service } = setup();
    const client = await service.createClient('ada@example.com', PASSWORD);
    await expect(service.getClientById(client.id)).resolves.toEqual(client);
    await expect(service.getClientById(crypto.randomUUID())).resolves.toBeNull();
  });
});
