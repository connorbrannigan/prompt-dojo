import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logging/logger.js';

function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return {
    logger: createLogger({ nodeEnv: 'test', logLevel: 'info' }, stream),
    output: () => lines.join(''),
  };
}

const pii = {
  firstname: 'Ada-first',
  lastName: 'Lovelace-last',
  email: 'ada@example.com',
  passhash: '$argon2id$v=19$hash',
  password: 'hunter2',
  authorization: 'Bearer abc.def',
  DATABASE_URL: 'postgres://u:dbpw@h/db',
  idempotencyKey: 'order-123-earn-key',
  reason: 'Refund for broken widget',
};
const secretValues = Object.values(pii);

describe('logger redaction', () => {
  it.each([
    ['top level', pii],
    ['one level deep', { client: pii }],
    ['two levels deep', { data: { client: pii } }],
  ])('redacts PII and secrets at %s', (_, obj) => {
    const { logger, output } = captureLogger();
    logger.info(obj, 'event');
    const out = output();
    for (const v of secretValues) expect(out).not.toContain(v);
    expect(out).toContain('[REDACTED]');
  });

  it('logs only method and path for requests (no headers, query string or body)', () => {
    const { logger, output } = captureLogger();
    const req = {
      method: 'POST',
      url: '/clients?email=ada@example.com',
      headers: { authorization: 'Bearer abc.def', cookie: 'sid=xyz' },
      body: { email: 'ada@example.com' },
    };
    logger.info({ req }, 'incoming request');
    const out = output();
    expect(JSON.parse(out)).toMatchObject({ req: { method: 'POST', path: '/clients' } });
    for (const v of ['ada@example.com', 'abc.def', 'sid=xyz']) expect(out).not.toContain(v);
  });
});
