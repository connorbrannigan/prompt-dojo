import argon2 from 'argon2';
import type { PasswordHasher } from '../clients/client.js';

export type Argon2Cost = Readonly<{ memoryCost: number; timeCost: number; parallelism: number }>;

// argon2 library defaults (64 MiB, 3 passes, 4 lanes), above the OWASP minimum for argon2id.
const DEFAULT_COST: Argon2Cost = { memoryCost: 65_536, timeCost: 3, parallelism: 4 };

export class Argon2PasswordHasher implements PasswordHasher {
  constructor(private readonly cost: Argon2Cost = DEFAULT_COST) {}

  hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id, ...this.cost });
  }

  verify(passwordHash: string, password: string): Promise<boolean> {
    return argon2.verify(passwordHash, password);
  }
}
