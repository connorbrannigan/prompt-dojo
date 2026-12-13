import { describe, expect, it } from 'vitest';
import {
  InvalidAmountError,
  InvalidIdempotencyKeyError,
  InvalidPageSizeError,
  InvalidReasonError,
} from '../../src/ledger/errors.js';
import {
  assertAmount,
  assertIdempotencyKey,
  assertPageSize,
  checkReason,
  isUuid,
} from '../../src/ledger/rules.js';

describe('assertAmount', () => {
  it.each([1, 500, 1000])('accepts %d (max 1000)', (amount) => {
    expect(() => {
      assertAmount(amount, 1000);
    }).not.toThrow();
  });

  it.each([
    ['zero', 0],
    ['negative', -5],
    ['a decimal', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['above the per-entry max', 1001],
    ['beyond safe integers', Number.MAX_SAFE_INTEGER + 2],
  ])('rejects %s', (_, amount) => {
    expect(() => {
      assertAmount(amount, 1000);
    }).toThrow(InvalidAmountError);
  });
});

describe('assertIdempotencyKey', () => {
  it.each(['a', 'order-123:earn', 'x'.repeat(128)])('accepts %j', (key) => {
    expect(() => {
      assertIdempotencyKey(key);
    }).not.toThrow();
  });

  it.each(['', 'has space', 'tab\there', 'x'.repeat(129), 'ünicode'])('rejects %j', (key) => {
    expect(() => {
      assertIdempotencyKey(key);
    }).toThrow(InvalidIdempotencyKeyError);
  });
});

describe('checkReason', () => {
  it('returns null when absent and not required', () => {
    expect(checkReason(undefined, false)).toBeNull();
  });

  it('returns the reason unchanged when valid', () => {
    expect(checkReason('Order #123 refund', false)).toBe('Order #123 refund');
  });

  it.each([
    ['missing but required', undefined, true, /is required/],
    ['blank', '   ', false, /must not be blank/],
    ['too long', 'x'.repeat(201), false, /at most 200/],
  ])('rejects a reason that is %s', (_, reason, required, message) => {
    expect(() => checkReason(reason, required)).toThrow(InvalidReasonError);
    expect(() => checkReason(reason, required)).toThrow(message);
  });

  it('accepts exactly 200 characters', () => {
    expect(checkReason('x'.repeat(200), false)).toHaveLength(200);
  });

  describe('email addresses (PII) are rejected', () => {
    it.each([
      'ada@example.com',
      'Refund for ada@example.com',
      'contact: ADA.LOVELACE@EXAMPLE.CO.UK please',
      'a@b.io',
      'first.last+tag@sub.domain.org',
      '(ada@example.com)',
      'emailed bob@corp.internal, then called',
    ])('%j', (reason) => {
      expect(() => checkReason(reason, false)).toThrow('Reason must not contain an email address');
    });

    it('also for required reasons (adjustments)', () => {
      expect(() => checkReason('Goodwill for ada@example.com', true)).toThrow(InvalidReasonError);
    });

    it('never echoes the reason in the error', () => {
      expect(() => checkReason('pay ada@example.com', false)).not.toThrow(/ada@example/);
    });
  });

  describe('text that merely contains @ or dots is allowed', () => {
    it.each(['Promo @ store', '@handle mentioned in chat', 'Order 12.50 refund', 'user@localhost'])(
      '%j',
      (reason) => {
        expect(checkReason(reason, false)).toBe(reason);
      },
    );

    it('errs on the side of rejecting anything email-shaped, even if it is not an address', () => {
      expect(() => checkReason('Price: 3@2.for.1', false)).toThrow(InvalidReasonError);
    });
  });
});

describe('assertPageSize', () => {
  it.each([1, 20, 100])('accepts %d', (limit) => {
    expect(() => {
      assertPageSize(limit);
    }).not.toThrow();
  });

  it.each([0, -1, 101, 2.5])('rejects %d', (limit) => {
    expect(() => {
      assertPageSize(limit);
    }).toThrow(InvalidPageSizeError);
  });
});

describe('isUuid', () => {
  it('accepts UUIDs in either case and rejects anything else', () => {
    const id = crypto.randomUUID();
    expect(isUuid(id)).toBe(true);
    expect(isUuid(id.toUpperCase())).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid(`${id}x`)).toBe(false);
  });
});
