import { DrizzleQueryError } from 'drizzle-orm';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { serializeError } from '../../src/logging/error-serializer.js';

const EMAIL = 'ada@example.com';

function uniqueViolation() {
  const err = new pg.DatabaseError(
    `duplicate key value violates unique constraint, value ${EMAIL}`,
    0,
    'error',
  );
  Object.assign(err, {
    code: '23505',
    severity: 'ERROR',
    table: 'clients',
    constraint: 'clients_email_key',
    detail: `Key (email)=(${EMAIL}) already exists.`,
  });
  return err;
}

describe('serializeError', () => {
  it('drops params, message and stack from query errors but keeps the SQL and safe cause', () => {
    const err = new DrizzleQueryError(
      'insert into clients (email) values ($1)',
      [EMAIL],
      uniqueViolation(),
    );
    const out = serializeError(new Error('create client failed', { cause: err }));

    expect(JSON.stringify(out)).not.toContain(EMAIL);
    expect(out).toMatchObject({
      message: 'create client failed',
      cause: {
        type: 'DrizzleQueryError',
        query: 'insert into clients (email) values ($1)',
        cause: { code: '23505', table: 'clients', constraint: 'clients_email_key' },
      },
    });
  });

  it('keeps message, stack and code for ordinary errors', () => {
    const err = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5433'), {
      code: 'ECONNREFUSED',
    });
    expect(serializeError(err)).toMatchObject({
      type: 'Error',
      message: err.message,
      code: 'ECONNREFUSED',
      stack: expect.any(String) as string,
    });
  });
});
