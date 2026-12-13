import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify';
import type { TokenService } from '../../auth/token-service.js';
import { sendError } from '../errors.js';

export type AuthenticatedClient = Readonly<{ id: string }>;

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the authenticate hook; null outside protected scopes. */
    client: AuthenticatedClient | null;
  }
}

const REALM = 'Bearer realm="client-points-ledger"';
const BEARER = /^Bearer ([A-Za-z0-9\-_.]+)$/i;

export function unauthorized(
  reply: FastifyReply,
  {
    invalidToken = false,
    credentials = false,
  }: { invalidToken?: boolean; credentials?: boolean } = {},
) {
  // RFC 6750: no error code when credentials are missing; invalid_token when they were rejected.
  reply.header('www-authenticate', invalidToken ? `${REALM}, error="invalid_token"` : REALM);
  return credentials
    ? sendError(reply, 401, 'INVALID_CREDENTIALS', 'Invalid email or password')
    : sendError(reply, 401, 'UNAUTHORIZED', 'Authentication required');
}

/** onRequest hook: resolves request.client from a Bearer token or replies 401. */
export function authenticate(tokens: TokenService): onRequestAsyncHookHandler {
  return async (request, reply) => {
    const match = BEARER.exec(request.headers.authorization ?? '');
    if (!match?.[1]) return unauthorized(reply);

    const claims = await tokens.verify(match[1]);
    if (!claims) return unauthorized(reply, { invalidToken: true });

    request.client = { id: claims.clientId };
  };
}

/** For handlers inside a protected scope; a null here is a wiring bug, so it fails loudly (500). */
export function requireClient(request: FastifyRequest): AuthenticatedClient {
  if (!request.client) throw new Error('route is not behind the authenticate hook');
  return request.client;
}
