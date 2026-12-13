import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ClientNotFoundError } from '../clients/errors.js';
import { EntryNotFoundError, InvalidCursorError, InvalidPageSizeError } from '../ledger/errors.js';
import type { DomainError } from '../shared/domain-error.js';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'INVALID_CURSOR'
  | 'UNAUTHORIZED'
  | 'INVALID_CREDENTIALS'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INTERNAL_ERROR';

/** Every error response on every route: { error: { code, message } }. */
export const errorBodySchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: { code: { type: 'string' }, message: { type: 'string' } },
      required: ['code', 'message'],
      additionalProperties: false,
    },
  },
  required: ['error'],
  additionalProperties: false,
} as const;

/** Response-schema entries for the given error statuses, for route schemas and the OpenAPI spec. */
export function errorResponses(...statuses: number[]) {
  return Object.fromEntries(statuses.map((s) => [s, errorBodySchema]));
}

export function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: ErrorCode,
  message: string,
) {
  return reply.code(statusCode).send({ error: { code, message } });
}

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

// Domain errors that are expected over HTTP. Add a line to map a new one; unmapped ones become 500.
const DOMAIN_ERRORS: readonly [DomainErrorClass, number, ErrorCode][] = [
  [ClientNotFoundError, 404, 'NOT_FOUND'],
  [EntryNotFoundError, 404, 'NOT_FOUND'],
  [InvalidCursorError, 400, 'INVALID_CURSOR'],
  [InvalidPageSizeError, 400, 'BAD_REQUEST'],
];

// Fastify's own 4xx errors (bad JSON, body too large, ...) keep their status and get a code.
const STATUS_CODES: Readonly<Record<number, ErrorCode>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  404: 'NOT_FOUND',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

/** Domain error messages are written to be safe to show. 5xx never carry the underlying message. */
export function errorHandler(err: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  const mapped = DOMAIN_ERRORS.find(([Type]) => err instanceof Type);
  if (mapped) return sendError(reply, mapped[1], mapped[2], err.message);

  const statusCode = err.statusCode ?? 500;
  if (statusCode >= 500) {
    request.log.error({ err }, 'request failed');
    return sendError(reply, 500, 'INTERNAL_ERROR', 'Internal server error');
  }
  return sendError(reply, statusCode, STATUS_CODES[statusCode] ?? 'BAD_REQUEST', err.message);
}

export function notFoundHandler(_request: FastifyRequest, reply: FastifyReply) {
  return sendError(reply, 404, 'NOT_FOUND', 'Route not found');
}
