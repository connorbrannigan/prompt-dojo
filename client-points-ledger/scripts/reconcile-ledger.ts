// Checks ledger integrity: SUM(amount) = balance, latest balance_after = balance, running totals.
// Usage: npm run ledger:reconcile -- <clientId>   |   npm run ledger:reconcile -- --all
// Prints one JSON report per client; exits 1 if any client does not reconcile.
import { loadConfig } from '../src/config/config.js';
import { createDatabase } from '../src/db/client.js';
import { createBalanceRepository } from '../src/db/repositories/balance-repository.js';
import { createServices } from '../src/services.js';
import { DomainError } from '../src/shared/domain-error.js';

const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run ledger:reconcile -- <clientId> | --all');
  process.exit(2);
}

const config = loadConfig(process.env);
const { db, close } = createDatabase(config.databaseUrl, () => undefined);
try {
  const { ledger } = createServices(db, config);
  const clientIds =
    target === '--all' ? await createBalanceRepository(db).allClientIds() : [target];

  let failures = 0;
  for (const clientId of clientIds) {
    const report = await ledger.reconcile(clientId);
    if (!report.ok) failures++;
    console.log(JSON.stringify(report));
  }
  console.error(
    `${String(clientIds.length - failures)}/${String(clientIds.length)} clients reconcile`,
  );
  process.exitCode = failures > 0 ? 1 : 0;
} catch (err) {
  console.error(err instanceof DomainError ? err.message : err);
  process.exitCode = 1;
} finally {
  await close();
}
