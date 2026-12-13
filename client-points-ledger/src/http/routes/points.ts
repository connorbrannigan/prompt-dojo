import type { FastifyPluginCallback } from 'fastify';
import { z } from 'zod';
import type { ClientBalance, HistoryPage, LedgerEntry } from '../../ledger/ledger.js';
import { HISTORY_MAX_LIMIT } from '../../ledger/rules.js';
import { errorResponses, sendError } from '../errors.js';
import { requireClient } from '../plugins/authenticate.js';
import { enforce } from '../rate-limit.js';

/** The read side of LedgerService that these routes need. */
export interface LedgerReader {
  getBalanceDetails(clientId: string): Promise<ClientBalance>;
  getHistory(
    clientId: string,
    page: { limit?: number; cursor?: string | null },
  ): Promise<HistoryPage>;
  getEntry(clientId: string, entryId: string): Promise<LedgerEntry>;
}

export type PointsRoutesOptions = { ledger: LedgerReader };

export const POINTS_RATE_LIMIT = { max: 60, timeWindow: 60_000 } as const;

const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(HISTORY_MAX_LIMIT).optional(),
  cursor: z.string().min(1).max(256).optional(),
});
// Same rules as JSON Schema, for the OpenAPI spec (Fastify also checks it before the handler runs).
const historyQuerySchema: Record<string, unknown> = z.toJSONSchema(historyQuery, {
  target: 'draft-7',
  io: 'input',
});
delete historyQuerySchema.$schema; // a top-level dialect marker does not belong inside a route schema

// Response schemas are allow-lists (additionalProperties: false): idempotency keys can never leak.
const entrySchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    type: { type: 'string', enum: ['earn', 'redeem', 'adjust', 'reversal'] },
    amount: { type: 'integer', description: 'Signed: positive adds points, negative removes them' },
    balanceAfter: { type: 'integer', minimum: 0 },
    reason: { type: ['string', 'null'] },
    reversedEntryId: { type: ['string', 'null'], format: 'uuid' },
    createdAt: { type: 'string', format: 'date-time' },
  },
  required: ['id', 'type', 'amount', 'balanceAfter', 'reason', 'reversedEntryId', 'createdAt'],
  additionalProperties: false,
} as const;

const balanceSchema = {
  type: 'object',
  properties: {
    balance: { type: 'integer', minimum: 0 },
    updatedAt: { type: 'string', format: 'date-time' },
  },
  required: ['balance', 'updatedAt'],
  additionalProperties: false,
} as const;

const historySchema = {
  type: 'object',
  properties: {
    entries: { type: 'array', items: entrySchema },
    nextCursor: {
      type: ['string', 'null'],
      description: 'Pass as ?cursor= for the next (older) page',
    },
  },
  required: ['entries', 'nextCursor'],
  additionalProperties: false,
} as const;

/** Points travel as JSON numbers, so anything beyond 2^53 would silently lose precision. */
function safeInteger(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error('points value is not a safe integer');
  return value;
}

function toEntryResponse(entry: LedgerEntry) {
  return {
    id: entry.id,
    type: entry.entryType,
    amount: safeInteger(entry.amount),
    balanceAfter: safeInteger(entry.balanceAfter),
    reason: entry.reason,
    reversedEntryId: entry.reverseEntryId,
    createdAt: entry.createdAt,
  };
}

const common = { tags: ['points'], security: [{ bearerAuth: [] }] };

/** Read-only. Must be registered inside the authenticated scope, with prefix /me/points. */
export const pointsRoutes: FastifyPluginCallback<PointsRoutesOptions> = (app, { ledger }, done) => {
  // One budget per client across every /me/points route; runs after the authenticate hook.
  const perClient = app.createRateLimit({
    ...POINTS_RATE_LIMIT,
    keyGenerator: (request) => `points:${requireClient(request).id}`,
  });
  app.addHook('onRequest', enforce(perClient, 'Too many requests, try again later'));

  app.get(
    '', // exactly /me/points, no trailing-slash variant
    {
      schema: {
        ...common,
        summary: 'Current points balance',
        response: { 200: balanceSchema, ...errorResponses(401, 404, 429) },
      },
    },
    async (request) => {
      const { balance, updatedAt } = await ledger.getBalanceDetails(requireClient(request).id);
      return { balance: safeInteger(balance), updatedAt };
    },
  );

  app.get(
    '/entries',
    {
      schema: {
        ...common,
        summary: 'Ledger entries, newest first',
        querystring: historyQuerySchema,
        response: { 200: historySchema, ...errorResponses(400, 401, 404, 429) },
      },
    },
    async (request, reply) => {
      const query = historyQuery.safeParse(request.query);
      if (!query.success) return sendError(reply, 400, 'BAD_REQUEST', 'Invalid query parameters');

      const page = await ledger.getHistory(requireClient(request).id, {
        ...(query.data.limit !== undefined && { limit: query.data.limit }),
        cursor: query.data.cursor ?? null,
      });
      return { entries: page.entries.map(toEntryResponse), nextCursor: page.nextCursor };
    },
  );

  app.get(
    '/entries/:entryId',
    {
      schema: {
        ...common,
        summary: 'One ledger entry',
        params: {
          type: 'object',
          properties: { entryId: { type: 'string' } },
          required: ['entryId'],
        },
        response: { 200: entrySchema, ...errorResponses(401, 404, 429) },
      },
    },
    async (request) => {
      const { entryId } = request.params as { entryId: string };
      // Malformed ids are rejected by the service as "not found", never as 400.
      return toEntryResponse(await ledger.getEntry(requireClient(request).id, entryId));
    },
  );
  done();
};
