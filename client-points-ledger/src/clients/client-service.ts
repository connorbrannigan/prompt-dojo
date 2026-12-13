import type { Client, ClientRepositories, PasswordHasher, TransactionRunner } from './client.js';
import { parseEmail } from './email.js';
import { ClientNotFoundError, InvalidEmailError } from './errors.js';
import { assertPasswordPolicy } from './password-policy.js';

export type ClientServiceDependencies = Readonly<{
  repositories: ClientRepositories;
  transaction: TransactionRunner;
  hasher: PasswordHasher;
}>;

export class ClientService {
  readonly #repos: ClientRepositories;
  readonly #transaction: TransactionRunner;
  readonly #hasher: PasswordHasher;
  #dummyHash: Promise<string> | undefined;

  constructor({ repositories, transaction, hasher }: ClientServiceDependencies) {
    this.#repos = repositories;
    this.#transaction = transaction;
    this.#hasher = hasher;
  }

  /** Throws InvalidEmailError, PasswordPolicyError or EmailAlreadyExistsError. */
  async createClient(rawEmail: string, password: string): Promise<Client> {
    const email = parseEmail(rawEmail);
    assertPasswordPolicy(password);
    // Hash before opening the transaction so the slow KDF does not hold a DB connection.
    const passwordHash = await this.#hasher.hash(password);

    return this.#transaction(async ({ clients, credentials, balances }) => {
      const client = await clients.create(email);
      await credentials.setPasswordHash(client.id, passwordHash);
      await balances.create(client.id);
      return client;
    });
  }

  /** Returns the client if the email and password match, otherwise null. */
  async verifyCredentials(rawEmail: string, password: string): Promise<Client | null> {
    let email;
    try {
      email = parseEmail(rawEmail);
    } catch (err) {
      if (err instanceof InvalidEmailError) return null;
      throw err;
    }

    const client = await this.#repos.clients.findByEmail(email);
    const passwordHash = client && (await this.#repos.credentials.getPasswordHash(client.id));
    if (!client || !passwordHash) {
      // Spend the same time as a real check so response timing does not reveal which emails exist.
      await this.#hasher.verify(await this.#getDummyHash(), password);
      return null;
    }
    return (await this.#hasher.verify(passwordHash, password)) ? client : null;
  }

  getClientById(id: string): Promise<Client | null> {
    return this.#repos.clients.findById(id);
  }

  /** Sets a new password without checking the current one (that belongs to the auth layer). */
  async changePassword(clientId: string, newPassword: string): Promise<void> {
    assertPasswordPolicy(newPassword);
    if (!(await this.#repos.clients.findById(clientId))) throw new ClientNotFoundError();
    await this.#repos.credentials.setPasswordHash(clientId, await this.#hasher.hash(newPassword));
  }

  #getDummyHash(): Promise<string> {
    this.#dummyHash ??= this.#hasher.hash(crypto.randomUUID());
    return this.#dummyHash;
  }
}
