import type { FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import type { TokenService } from '../../auth/token-service.js';
import { sendError } from '../errors.js';
import type { ClientReader } from './clients.js';

export type DevRoutesOptions = { clients: ClientReader; tokens: TokenService };

const devTokenBody = z.object({ clientId: z.uuid() });

/** Issues tokens without a password. Only registered when dev routes are enabled (never in production). */
export const devRoutes: FastifyPluginCallback<DevRoutesOptions> = (
  app,
  { clients, tokens },
  done,
) => {
  app.post('/dev/token', async (request, reply) => {
    const body = devTokenBody.safeParse(request.body);
    if (!body.success) return sendError(reply, 400, 'BAD_REQUEST', 'Invalid request body');

    const client = await clients.getClientById(body.data.clientId);
    if (!client) return sendError(reply, 404, 'NOT_FOUND', 'Client not found');
    return tokens.issue(client.id);
  });
  done();
};
