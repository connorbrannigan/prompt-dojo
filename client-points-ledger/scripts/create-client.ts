// Dev helper: create a client until a sign-up route exists.
// Usage: npm run client:create -- <email> <password>
import { ClientService } from '../src/clients/client-service.js';
import { DomainError } from '../src/clients/errors.js';
import { loadConfig } from '../src/config/config.js';
import { createDatabase } from '../src/db/client.js';
import { createRepositories, createTransactionRunner } from '../src/db/repositories/index.js';
import { Argon2PasswordHasher } from '../src/security/argon2-password-hasher.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run client:create -- <email> <password>');
  process.exit(2);
}

const { db, close } = createDatabase(loadConfig(process.env).databaseUrl, () => undefined);
try {
  const service = new ClientService({
    repositories: createRepositories(db),
    transaction: createTransactionRunner(db),
    hasher: new Argon2PasswordHasher(),
  });
  const client = await service.createClient(email, password);
  console.log(JSON.stringify({ id: client.id, email: client.email }));
} catch (err) {
  console.error(err instanceof DomainError ? err.message : err);
  process.exitCode = 1;
} finally {
  await close();
}
