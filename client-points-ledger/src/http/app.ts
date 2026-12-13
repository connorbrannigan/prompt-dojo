import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { TokenService } from '../auth/token-service.js';
import { errorHandler, notFoundHandler } from './errors.js';
import { authenticate } from './plugins/authenticate.js';
import { authRoutes, type CredentialVerifier } from './routes/auth.js';
import { clientRoutes, type ClientReader } from './routes/clients.js';
import { devRoutes } from './routes/dev.js';
import { docsRoutes } from './routes/docs.js';
import { healthRoutes, type HealthCheck } from './routes/health.js';
import { pointsRoutes, type LedgerReader } from './routes/points.js';

export type AppDependencies = {
  logger: FastifyBaseLogger;
  healthCheck: HealthCheck;
  clients: CredentialVerifier & ClientReader;
  ledger: LedgerReader;
  tokens: TokenService;
  devRoutesEnabled: boolean;
};

/** Builds the HTTP app from injected dependencies; knows nothing about config, pg or env vars. */
export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const { logger, healthCheck, clients, ledger, tokens, devRoutesEnabled } = deps;
  const app = Fastify({ loggerInstance: logger });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  app.decorateRequest('client', null);
  await app.register(rateLimit, { global: false });

  if (devRoutesEnabled) {
    // Must be registered before the routes it documents.
    await app.register(swagger, {
      openapi: {
        info: { title: 'client-points-ledger', version: '0.1.0' },
        components: {
          securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
        },
      },
    });
  }

  await app.register(healthRoutes, { healthCheck });
  await app.register(authRoutes, { clients, tokens });

  // Protected scope: every route registered in here requires a valid token.
  await app.register(async (scope) => {
    scope.addHook('onRequest', authenticate(tokens));
    await scope.register(clientRoutes, { clients });
    await scope.register(pointsRoutes, { ledger, prefix: '/me/points' });
  });

  if (devRoutesEnabled) {
    app.log.warn(
      'dev routes enabled: POST /dev/token issues tokens without a password; GET /dev/documentation serves the OpenAPI spec',
    );
    await app.register(devRoutes, { clients, tokens });
    await app.register(docsRoutes);
  }
  return app;
}
