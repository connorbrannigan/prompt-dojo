import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';
import type { Config } from '../config/config.js';
import { serializeError } from './error-serializer.js';

// Keys that must never reach a log line, in any form (plain or hashed).
// Covered at the top level and up to two levels of nesting. Bodies are never logged (see serializers),
// so this is a backstop, not the primary control.
const SENSITIVE_KEYS = [
  // Client PII
  'firstname',
  'firstName',
  'first_name',
  'lastname',
  'lastName',
  'last_name',
  'email',
  'passhash',
  'passHash',
  'pass_hash',
  'passwordHash',
  'password_hash',
  // Secrets
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'jwtSecret',
  'JWT_SECRET',
  'apiKey',
  'authorization',
  'cookie',
  'set-cookie',
  'databaseUrl',
  'DATABASE_URL',
  'connectionString',
  // Ledger: idempotency keys and free-text reasons are never logged
  'idempotencyKey',
  'idempotency_key',
  'reason',
  // Database error/query fields that carry row values
  'params',
  'detail',
];

export const REDACT_PATHS = SENSITIVE_KEYS.flatMap((k) => {
  const key = `["${k}"]`;
  return [key, `*${key}`, `*.*${key}`];
});

type HttpRequestLike = { method?: string; url?: string; id?: unknown };

export function buildLoggerOptions(config: Pick<Config, 'nodeEnv' | 'logLevel'>): LoggerOptions {
  return {
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: {
      // Allow-list: method and path only. No headers, query string (may carry PII), IP or body.
      req: (req: HttpRequestLike) => ({ method: req.method, path: req.url?.split('?')[0] }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: serializeError,
    },
    ...(config.nodeEnv === 'development' && { transport: { target: 'pino-pretty' } }),
  };
}

export function createLogger(
  config: Pick<Config, 'nodeEnv' | 'logLevel'>,
  destination?: DestinationStream,
): Logger {
  const options = buildLoggerOptions(config);
  return destination ? pino(options, destination) : pino(options);
}
