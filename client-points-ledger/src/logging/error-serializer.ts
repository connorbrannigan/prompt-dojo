// Allow-list error serializer. pino's default copies every enumerable field and folds cause messages
// into message/stack, which would leak bound query params (Drizzle) and row values (pg `detail`).
// Duck-typed so the logging layer stays independent of the DB libraries.

type SerializedError = Record<string, unknown>;

const MAX_CAUSE_DEPTH = 5;

// Postgres server errors (pg DatabaseError). Message, detail, where and stack can embed row values.
const PG_SAFE_FIELDS = ['code', 'severity', 'schema', 'table', 'column', 'constraint', 'routine'];

function pick(source: object, keys: string[]): SerializedError {
  const src = source as Record<string, unknown>;
  return Object.fromEntries(keys.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));
}

export function serializeError(err: unknown, depth = 0): SerializedError | undefined {
  if (!(err instanceof Error)) return err === undefined ? undefined : { type: typeof err };
  const type = err.constructor.name;
  const cause = depth < MAX_CAUSE_DEPTH ? serializeError(err.cause, depth + 1) : undefined;

  // Query wrapper (e.g. DrizzleQueryError): SQL text is parameterized and safe; params, message and stack are not.
  if ('params' in err && 'query' in err) return { type, query: err.query, cause };

  if ('severity' in err && 'code' in err) return { type, ...pick(err, PG_SAFE_FIELDS) };

  return {
    type,
    message: err.message,
    stack: err.stack,
    ...pick(err, ['code']),
    ...(cause && { cause }),
  };
}
