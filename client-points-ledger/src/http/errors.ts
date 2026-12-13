import { STATUS_CODES } from 'node:http';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/** Sends the same error body shape Fastify uses: { statusCode, error, message }. */
export function sendError(reply: FastifyReply, statusCode: number, message?: string) {
  const error = STATUS_CODES[statusCode] ?? 'Error';
  return reply.code(statusCode).send({ statusCode, error, message: message ?? error });
}

/** 5xx responses never carry the underlying message (it may contain internal or personal data). */
export function errorHandler(err: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  const statusCode = err.statusCode ?? 500;
  if (statusCode >= 500) {
    request.log.error({ err }, 'request failed');
    return sendError(reply, 500);
  }
  return sendError(reply, statusCode, err.message);
}
