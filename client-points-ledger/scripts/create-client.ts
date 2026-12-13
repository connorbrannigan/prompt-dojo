// Dev helper: create a client until a sign-up route exists.
// Usage: npm run client:create -- <email> <password>
import { DomainError } from '../src/shared/domain-error.js';
import { loadConfig } from '../src/config/config.js';
import { createDatabase } from '../src/db/client.js';
import { createServices } from '../src/services.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run client:create -- <email> <password>');
  process.exit(2);
}

const config = loadConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl, () => undefined);
try {
  const client = await createServices(db, config).clients.createClient(email, password);
  console.log(JSON.stringify({ id: client.id, email: client.email }));
} catch (err) {
  console.error(err instanceof DomainError ? err.message : err);
  process.exitCode = 1;
} finally {
  await close();
}
