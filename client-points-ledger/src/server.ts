import { JwtTokenService } from './auth/token-service.js';
import { ClientService } from './clients/client-service.js';
import { loadConfig } from './config/config.js';
import { createDatabase } from './db/client.js';
import { createDatabaseHealthCheck } from './db/health-check.js';
import { createRepositories, createTransactionRunner } from './db/repositories/index.js';
import { buildApp } from './http/app.js';
import { createLogger } from './logging/logger.js';
import { Argon2PasswordHasher } from './security/argon2-password-hasher.js';

// Composition root: the only place that wires config, logging, DB and HTTP together.
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  if (config.jwtTtlIsDefault) {
    logger.info({ jwtTtlSeconds: config.jwtTtlSeconds }, 'JWT_TTL_SECONDS not set; using default');
  }

  const database = createDatabase(config.databaseUrl, (err) => {
    logger.error({ err }, 'idle database connection error');
  });
  const clients = new ClientService({
    repositories: createRepositories(database.db),
    transaction: createTransactionRunner(database.db),
    hasher: new Argon2PasswordHasher(),
  });
  const app = await buildApp({
    logger,
    healthCheck: createDatabaseHealthCheck(database.db),
    clients,
    tokens: new JwtTokenService({ secret: config.jwtSecret, ttlSeconds: config.jwtTtlSeconds }),
    devRoutesEnabled: config.devRoutesEnabled,
  });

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
  // Config may be invalid, so log with a fixed JSON logger. ConfigError messages name keys, never values.
  createLogger({ nodeEnv: 'production', logLevel: 'info' }).fatal({ err }, 'startup failed');
  process.exit(1);
});
