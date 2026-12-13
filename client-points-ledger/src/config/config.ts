import { z } from 'zod';

export const JWT_SECRET_MIN_LENGTH = 32;
export const DEFAULT_JWT_TTL_SECONDS = 900;
export const DEFAULT_LEDGER_MAX_ENTRY_POINTS = 1_000_000;

// .env lines like `JWT_SECRET=` arrive as '', which should count as "not set".
const blankAsMissing = (v: unknown) => (v === '' ? undefined : v);

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    JWT_SECRET: z.preprocess(
      blankAsMissing,
      z
        .string({ error: 'is required (see README: generating JWT_SECRET)' })
        .min(JWT_SECRET_MIN_LENGTH, `must be at least ${String(JWT_SECRET_MIN_LENGTH)} characters`),
    ),
    JWT_TTL_SECONDS: z.preprocess(
      blankAsMissing,
      z.coerce.number().int().min(60).max(86_400).optional(),
    ),
    ENABLE_DEV_ROUTES: z.enum(['true', 'false']).default('false'),
    LEDGER_MAX_ENTRY_POINTS: z.preprocess(
      blankAsMissing,
      z.coerce
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .default(DEFAULT_LEDGER_MAX_ENTRY_POINTS),
    ),
  })
  .refine((e) => !(e.ENABLE_DEV_ROUTES === 'true' && e.NODE_ENV === 'production'), {
    path: ['ENABLE_DEV_ROUTES'],
    error: 'must not be true when NODE_ENV=production',
  });

type Env = z.infer<typeof configSchema>;

export type Config = Readonly<{
  nodeEnv: Env['NODE_ENV'];
  host: string;
  port: number;
  logLevel: Env['LOG_LEVEL'];
  databaseUrl: string;
  jwtSecret: string;
  jwtTtlSeconds: number;
  /** True when JWT_TTL_SECONDS was blank and the default applies; the server logs this. */
  jwtTtlIsDefault: boolean;
  /** Dev-only routes: requires ENABLE_DEV_ROUTES=true and NODE_ENV development or test. */
  devRoutesEnabled: boolean;
  /** Largest number of points a single ledger entry may move. */
  ledgerMaxEntryPoints: number;
}>;

export class ConfigError extends Error {}

/** Validates raw env vars. Error messages name the bad keys but never echo their values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n  ${problems.join('\n  ')}`);
  }
  const e = result.data;
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    databaseUrl: e.DATABASE_URL,
    jwtSecret: e.JWT_SECRET,
    jwtTtlSeconds: e.JWT_TTL_SECONDS ?? DEFAULT_JWT_TTL_SECONDS,
    jwtTtlIsDefault: e.JWT_TTL_SECONDS === undefined,
    devRoutesEnabled: e.ENABLE_DEV_ROUTES === 'true',
    ledgerMaxEntryPoints: e.LEDGER_MAX_ENTRY_POINTS,
  });
}
