import { ConfigError, loadConfig } from './config/config.js';
import { createDatabase } from './db/client.js';
import { createDatabaseHealthCheck } from './db/health-check.js';
import { buildApp } from './http/app.js';
import { createLogger } from './logging/logger.js';

// Composition root: the only place that wires config, logging, DB and HTTP together.
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  const database = createDatabase(config.databaseUrl, (err) => {
    logger.error({ err }, 'idle database connection error');
  });
  const app = await buildApp({ logger, healthCheck: createDatabaseHealthCheck(database.db) });

  const shutdown = async (signal: NodeJS.Signals) => {
    logger.info({ signal }, 'shutting down');
    try {
      await app.close();
      await database.close();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.once('SIGINT', (s) => void shutdown(s));
  process.once('SIGTERM', (s) => void shutdown(s));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  // The logger may not exist yet (bad config), so fall back to stderr. ConfigError never contains values.
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(1);
});
