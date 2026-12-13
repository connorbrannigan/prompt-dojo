import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { TokenService } from '../auth/token-service.js';
import { errorHandler } from './errors.js';
import { authenticate } from './plugins/authenticate.js';
import { authRoutes, type CredentialVerifier } from './routes/auth.js';
import { clientRoutes, type ClientReader } from './routes/clients.js';
import { devRoutes } from './routes/dev.js';
import { healthRoutes, type HealthCheck } from './routes/health.js';

export type AppDependencies = {
  logger: FastifyBaseLogger;
  healthCheck: HealthCheck;
  clients: CredentialVerifier & ClientReader;
  tokens: TokenService;
  devRoutesEnabled: boolean;
};

/** Builds the HTTP app from injected dependencies; knows nothing about config, pg or env vars. */
export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const { logger, healthCheck, clients, tokens } = deps;
  const app = Fastify({ loggerInstance: logger });
  app.setErrorHandler(errorHandler);
  app.decorateRequest('client', null);
  await app.register(rateLimit, { global: false });

  await app.register(healthRoutes, { healthCheck });
  await app.register(authRoutes, { clients, tokens });

  // Protected scope: every route registered in here requires a valid token.
  await app.register(async (scope) => {
    scope.addHook('onRequest', authenticate(tokens));
    await scope.register(clientRoutes, { clients });
  });

  if (deps.devRoutesEnabled) {
    app.log.warn('dev routes enabled: POST /dev/token issues tokens without a password');
    await app.register(devRoutes, { clients, tokens });
  }
  return app;
}
