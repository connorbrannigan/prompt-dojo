import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { ClientService } from '../../src/clients/client-service.js';
import { parseEmail } from '../../src/clients/email.js';
import { EmailAlreadyExistsError } from '../../src/clients/errors.js';
import { createDatabase } from '../../src/db/client.js';
import { createRepositories, createTransactionRunner } from '../../src/db/repositories/index.js';
import { Argon2PasswordHasher } from '../../src/security/argon2-password-hasher.js';

const PASSWORD = 'Correct-Horse-9';
const { db, close } = createDatabase(inject('testDatabaseUrl'), () => undefined);
const repositories = createRepositories(db);
const transaction = createTransactionRunner(db);
const service = new ClientService({
  repositories,
  transaction,
  hasher: new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 2, parallelism: 1 }),
});

beforeEach(async () => {
  await db.execute(sql`truncate table clients cascade`);
});
afterAll(() => close());

async function countRows(table: 'clients' | 'client_credentials'): Promise<number> {
  const { rows } = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
  );
  return rows[0]?.n ?? -1;
}

describe('ClientRepository', () => {
  it('finds clients by id and by email regardless of case', async () => {
    const created = await repositories.clients.create(parseEmail('ada@example.com'));
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    await expect(repositories.clients.findById(created.id)).resolves.toEqual(created);
    await expect(repositories.clients.findByEmail(parseEmail('ADA@Example.com'))).resolves.toEqual(
      created,
    );
    await expect(repositories.clients.findById(crypto.randomUUID())).resolves.toBeNull();
  });

  it('maps a duplicate email to EmailAlreadyExistsError', async () => {
    await repositories.clients.create(parseEmail('ada@example.com'));
    await expect(repositories.clients.create(parseEmail('ada@example.com'))).rejects.toThrow(
      EmailAlreadyExistsError,
    );
  });

  it('enforces case-insensitive uniqueness in the database itself', async () => {
    await repositories.clients.create(parseEmail('ada@example.com'));
    // Bypasses normalization on purpose: the lower(email) index must still reject it.
    await expect(
      db.execute(sql`insert into clients (email) values ('ADA@EXAMPLE.COM')`),
    ).rejects.toMatchObject({ cause: { code: '23505', constraint: 'clients_email_lower_unique' } });
  });

  it('never returns a password hash', async () => {
    const client = await service.createClient('ada@example.com', PASSWORD);
    const found = await repositories.clients.findById(client.id);
    expect(Object.keys(found ?? {}).sort()).toEqual(['createdAt', 'email', 'id', 'updatedAt']);
  });
});

describe('ClientService (integration)', () => {
  it('creates the client and its credentials, storing only an argon2id hash', async () => {
    const client = await service.createClient('  Ada@Example.com', PASSWORD);
    const hash = await repositories.credentials.getPasswordHash(client.id);

    expect(client.email).toBe('ada@example.com');
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).not.toContain(PASSWORD);
  });

  it('rejects a duplicate email in any case without leaving partial rows', async () => {
    await service.createClient('ada@example.com', PASSWORD);
    await expect(service.createClient('ADA@example.com', PASSWORD)).rejects.toThrow(
      EmailAlreadyExistsError,
    );
    expect(await countRows('clients')).toBe(1);
    expect(await countRows('client_credentials')).toBe(1);
  });

  it('rolls back the client insert if a later step in the transaction fails', async () => {
    await expect(
      transaction(async ({ clients }) => {
        await clients.create(parseEmail('ada@example.com'));
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await countRows('clients')).toBe(0);
  });

  it('verifies credentials and changes passwords end to end', async () => {
    const client = await service.createClient('ada@example.com', PASSWORD);
    await expect(service.verifyCredentials('ADA@example.com', PASSWORD)).resolves.toEqual(client);
    await expect(
      service.verifyCredentials('ada@example.com', 'Wrong-Password-1'),
    ).resolves.toBeNull();

    await service.changePassword(client.id, 'Brand-New-Pass-2');
    await expect(service.verifyCredentials('ada@example.com', PASSWORD)).resolves.toBeNull();
    await expect(
      service.verifyCredentials('ada@example.com', 'Brand-New-Pass-2'),
    ).resolves.toMatchObject({ id: client.id });
  });

  it('deletes credentials when the client is deleted', async () => {
    await service.createClient('ada@example.com', PASSWORD);
    await db.execute(sql`delete from clients`);
    expect(await countRows('client_credentials')).toBe(0);
  });
});
