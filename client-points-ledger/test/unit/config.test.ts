import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/config.js';

const valid = { NODE_ENV: 'test', DATABASE_URL: 'postgres://u:secret-pw@localhost:5433/db' };

describe('loadConfig', () => {
  it('parses valid env and applies defaults', () => {
    expect(loadConfig(valid)).toEqual({
      nodeEnv: 'test',
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      databaseUrl: valid.DATABASE_URL,
    });
  });

  it('coerces PORT and returns a frozen object', () => {
    const config = loadConfig({ ...valid, PORT: '8080' });
    expect(config.port).toBe(8080);
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    ['NODE_ENV missing', { DATABASE_URL: valid.DATABASE_URL }],
    ['NODE_ENV=dev', { ...valid, NODE_ENV: 'dev' }],
    ['DATABASE_URL missing', { NODE_ENV: 'test' }],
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
