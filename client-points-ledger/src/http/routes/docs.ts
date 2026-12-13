import type { FastifyPluginCallback } from 'fastify';

/** GET /dev/documentation: the generated OpenAPI spec. Registered only with the dev routes. */
export const docsRoutes: FastifyPluginCallback = (app, _opts, done) => {
  app.get('/dev/documentation', { schema: { hide: true } }, () => app.swagger());
  done();
};
