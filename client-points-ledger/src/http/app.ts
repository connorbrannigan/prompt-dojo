import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { healthRoutes, type HealthCheck } from './routes/health.js';

export type AppDependencies = {
  logger: FastifyBaseLogger;
  healthCheck: HealthCheck;
};

/** Builds the HTTP app from injected dependencies; knows nothing about config, pg or env vars. */
export async function buildApp({ logger, healthCheck }: AppDependencies): Promise<FastifyInstance> {
  const app = Fastify({ loggerInstance: logger });
  await app.register(healthRoutes, { healthCheck });
  return app;
}
