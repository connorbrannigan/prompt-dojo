import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Client } from '../../clients/client.js';
import { sendError } from '../errors.js';
import { requireClient } from '../plugins/authenticate.js';

export interface ClientReader {
  getClientById(id: string): Promise<Client | null>;
}

export type ClientRoutesOptions = { clients: ClientReader };

// The response schema is an allow-list: fields not listed here are dropped by the serializer.
const clientProfile = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    email: { type: 'string' },
    createdAt: { type: 'string', format: 'date-time' },
  },
  required: ['id', 'email', 'createdAt'],
  additionalProperties: false,
} as const;

/** Must be registered inside a scope protected by the authenticate hook. */
export const clientRoutes: FastifyPluginAsync<ClientRoutesOptions> = async (app, { clients }) => {
  async function sendProfile(reply: FastifyReply, clientId: string) {
    const client = await clients.getClientById(clientId);
    if (!client) return sendError(reply, 404, 'NOT_FOUND', 'Client not found');
    return { id: client.id, email: client.email, createdAt: client.createdAt };
  }

  const schema = { response: { 200: clientProfile } };

  app.get('/me', { schema }, (request, reply) => sendProfile(reply, requireClient(request).id));

  // Everything under /clients/:clientId is owner-only; future routes registered here inherit the guard.
  await app.register(
    (owned, _opts, registered) => {
      owned.addHook('onRequest', (request, reply, next) => {
        const { clientId } = request.params as { clientId: string };
        // Someone else's id and a malformed id both look like "not found": no existence leak.
        if (clientId.toLowerCase() !== requireClient(request).id) {
          void sendError(reply, 404, 'NOT_FOUND', 'Client not found');
          return;
        }
        next();
      });

      // Reads the id from the token, never from the URL.
      // '' (not '/') so the route is exactly /clients/:clientId, with no trailing-slash variant.
      owned.get('', { schema }, (request, reply) => sendProfile(reply, requireClient(request).id));
      registered();
    },
    { prefix: '/clients/:clientId' },
  );
};
