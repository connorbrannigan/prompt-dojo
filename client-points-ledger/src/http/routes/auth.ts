import type { FastifyInstance, FastifyPluginCallback, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { TokenService } from '../../auth/token-service.js';
import type { Client } from '../../clients/client.js';
import { normalizeEmail } from '../../clients/email.js';
import { sendError } from '../errors.js';
import { unauthorized } from '../plugins/authenticate.js';

export interface CredentialVerifier {
  verifyCredentials(email: string, password: string): Promise<Client | null>;
}

export type AuthRoutesOptions = { clients: CredentialVerifier; tokens: TokenService };

const loginBody = z.object({
  email: z.string().max(254),
  // Upper bound stops oversized input reaching the (deliberately slow) password hash.
  password: z.string().min(1).max(1024),
});

export const LOGIN_LIMITS = {
  perIp: { max: 10, timeWindow: 60_000 },
  perEmail: { max: 5, timeWindow: 15 * 60_000 },
} as const;

function emailKey(request: FastifyRequest): string {
  const email: unknown = (request.body as { email?: unknown } | undefined)?.email;
  return `login-email:${typeof email === 'string' ? normalizeEmail(email) : ''}`;
}

/**
 * Turns a counter from @fastify/rate-limit's createRateLimit() into a hook that replies 429.
 * (The plugin's own app.rateLimit() hook runs once per request, so two of them cannot stack.)
 */
function enforce(limiter: ReturnType<FastifyInstance['createRateLimit']>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await limiter(request);
    if (!result.isAllowed && result.isExceeded) {
      reply.header('retry-after', result.ttlInSeconds);
      return sendError(reply, 429, 'Too many login attempts, try again later');
    }
  };
}

export const authRoutes: FastifyPluginCallback<AuthRoutesOptions> = (
  app,
  { clients, tokens },
  done,
) => {
  // shortcut: in-memory counters (per process, LRU-bounded); use the plugin's Redis store for >1 instance.
  const perIp = app.createRateLimit({
    ...LOGIN_LIMITS.perIp,
    keyGenerator: (r) => `login-ip:${r.ip}`,
  });
  const perEmail = app.createRateLimit({ ...LOGIN_LIMITS.perEmail, keyGenerator: emailKey });

  app.post(
    '/auth/login',
    {
      bodyLimit: 4096,
      onRequest: enforce(perIp), // before the body is read
      preHandler: enforce(perEmail), // needs the parsed body
    },
    async (request, reply) => {
      const body = loginBody.safeParse(request.body);
      if (!body.success) return sendError(reply, 400, 'Invalid request body');

      const client = await clients.verifyCredentials(body.data.email, body.data.password);
      if (!client) return unauthorized(reply, { message: 'Invalid email or password' });
      return tokens.issue(client.id);
    },
  );
  done();
};
