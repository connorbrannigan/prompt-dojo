import type { FastifyPluginCallback } from 'fastify';

/** What the health route needs from the outside world. The DB layer satisfies it structurally. */
export interface HealthCheck {
  ping(): Promise<void>;
}

export type HealthRoutesOptions = { healthCheck: HealthCheck };

const healthBody = {
  type: 'object',
  properties: { status: { type: 'string' }, db: { type: 'string' } },
  required: ['status', 'db'],
} as const;

export const healthRoutes: FastifyPluginCallback<HealthRoutesOptions> = (
  app,
  { healthCheck },
  done,
) => {
  app.get(
    '/health',
    { schema: { response: { 200: healthBody, 503: healthBody } } },
    async (request, reply) => {
      try {
        await healthCheck.ping();
        return { status: 'ok', db: 'up' };
      } catch (err) {
        // Details go to the log only; the client gets a generic body.
        request.log.error({ err }, 'database health check failed');
        return reply.code(503).send({ status: 'error', db: 'down' });
      }
    },
  );
  done();
};
