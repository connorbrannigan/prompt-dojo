import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/config.js';

const SECRET = 'x'.repeat(32);
const valid = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:secret-pw@localhost:5433/db',
  JWT_SECRET: SECRET,
};

function configError(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return err.message;
    throw err;
  }
  throw new Error('expected ConfigError');
}

describe('loadConfig', () => {
  it('parses valid env and applies defaults', () => {
    expect(loadConfig(valid)).toEqual({
      nodeEnv: 'test',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      databaseUrl: valid.DATABASE_URL,
      jwtSecret: SECRET,
      jwtTtlSeconds: 900,
      jwtTtlIsDefault: true,
      devRoutesEnabled: false,
      ledgerMaxEntryPoints: 1_000_000,
    });
  });

  it('coerces PORT and returns a frozen object', () => {
    const config = loadConfig({ ...valid, PORT: '8080' });
    expect(config.port).toBe(8080);
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    ['NODE_ENV missing', { ...valid, NODE_ENV: undefined }],
    ['NODE_ENV=dev', { ...valid, NODE_ENV: 'dev' }],
    ['DATABASE_URL missing', { ...valid, DATABASE_URL: undefined }],
    ['DATABASE_URL not postgres', { ...valid, DATABASE_URL: 'mysql://u:secret-pw@h/db' }],
    ['PORT out of range', { ...valid, PORT: '70000' }],
  ])('rejects %s', (_, env) => {
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it('never echoes values in the error message', () => {
    const env = { ...valid, DATABASE_URL: 'mysql://u:secret-pw@h/db' };
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
    expect(() => loadConfig(env)).not.toThrow(/secret-pw/);
  });
});

describe('loadConfig: JWT_SECRET', () => {
  it.each([
    ['missing', undefined, /JWT_SECRET: is required/],
    ['blank (as in .env.example)', '', /JWT_SECRET: is required/],
    ['31 characters', 'y'.repeat(31), /JWT_SECRET: must be at least 32 characters/],
  ])('rejects a %s secret with a clear message', (_, JWT_SECRET, message) => {
    expect(configError({ ...valid, JWT_SECRET })).toMatch(message);
  });

  it('accepts exactly 32 characters', () => {
    expect(loadConfig({ ...valid, JWT_SECRET: 'z'.repeat(32) }).jwtSecret).toBe('z'.repeat(32));
  });

  it('never echoes the secret', () => {
    expect(configError({ ...valid, JWT_SECRET: 'short-but-secret' })).not.toContain(
      'short-but-secret',
    );
  });
});

describe('loadConfig: JWT_TTL_SECONDS', () => {
  it.each([undefined, ''])('defaults to 900 and flags the default when %j', (JWT_TTL_SECONDS) => {
    const config = loadConfig({ ...valid, JWT_TTL_SECONDS });
    expect(config).toMatchObject({ jwtTtlSeconds: 900, jwtTtlIsDefault: true });
  });

  it('uses the configured value', () => {
    expect(loadConfig({ ...valid, JWT_TTL_SECONDS: '300' })).toMatchObject({
      jwtTtlSeconds: 300,
      jwtTtlIsDefault: false,
    });
  });

  it.each(['abc', '59', '86401', '1.5'])('rejects %j', (JWT_TTL_SECONDS) => {
    expect(configError({ ...valid, JWT_TTL_SECONDS })).toMatch(/JWT_TTL_SECONDS/);
  });
});

describe('loadConfig: ENABLE_DEV_ROUTES', () => {
  it.each(['development', 'test'])('can be enabled when NODE_ENV=%s', (NODE_ENV) => {
    expect(loadConfig({ ...valid, NODE_ENV, ENABLE_DEV_ROUTES: 'true' }).devRoutesEnabled).toBe(
      true,
    );
  });

  it('is off unless explicitly enabled, in every environment', () => {
    expect(loadConfig({ ...valid, NODE_ENV: 'development' }).devRoutesEnabled).toBe(false);
    expect(loadConfig({ ...valid, ENABLE_DEV_ROUTES: 'false' }).devRoutesEnabled).toBe(false);
  });

  it('refuses to start production with dev routes enabled', () => {
    expect(configError({ ...valid, NODE_ENV: 'production', ENABLE_DEV_ROUTES: 'true' })).toMatch(
      /ENABLE_DEV_ROUTES: must not be true when NODE_ENV=production/,
    );
  });

  it('rejects values other than true/false', () => {
    expect(configError({ ...valid, ENABLE_DEV_ROUTES: 'yes' })).toMatch(/ENABLE_DEV_ROUTES/);
  });
});

describe('loadConfig: LEDGER_MAX_ENTRY_POINTS', () => {
  it.each([undefined, ''])('defaults to 1,000,000 when %j', (LEDGER_MAX_ENTRY_POINTS) => {
    expect(loadConfig({ ...valid, LEDGER_MAX_ENTRY_POINTS }).ledgerMaxEntryPoints).toBe(1_000_000);
  });

  it('uses the configured value', () => {
    expect(loadConfig({ ...valid, LEDGER_MAX_ENTRY_POINTS: '5000' }).ledgerMaxEntryPoints).toBe(
      5000,
    );
  });

  it.each(['0', '-1', '1.5', 'abc', String(Number.MAX_SAFE_INTEGER + 2)])(
    'rejects %j',
    (LEDGER_MAX_ENTRY_POINTS) => {
      expect(configError({ ...valid, LEDGER_MAX_ENTRY_POINTS })).toMatch(/LEDGER_MAX_ENTRY_POINTS/);
    },
  );
});
