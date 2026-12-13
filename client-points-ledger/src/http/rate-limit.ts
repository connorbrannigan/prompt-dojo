import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sendError } from './errors.js';

type Limiter = ReturnType<FastifyInstance['createRateLimit']>;

/**
 * Turns a counter from @fastify/rate-limit's createRateLimit() into a hook that replies 429.
 * (The plugin's own app.rateLimit() hook runs once per request, so two of them cannot stack.)
 * shortcut: counters are in memory, per process; use the plugin's Redis store for >1 instance.
 */
export function enforce(limiter: Limiter, message: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const result = await limiter(request);
    if (!result.isAllowed && result.isExceeded) {
      reply.header('retry-after', result.ttlInSeconds);
      return sendError(reply, 429, 'RATE_LIMITED', message);
    }
  };
}
