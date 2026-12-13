import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { clients } from './clients.js';

export const LEDGER_IDEMPOTENCY_UNIQUE = 'points_ledger_entries_client_idempotency_unique';
export const LEDGER_REVERSAL_UNIQUE = 'points_ledger_entries_reverse_entry_unique';

// Append-only (UPDATE/DELETE blocked by a trigger in the migration). amount is signed.
export const pointsLedgerEntries = pgTable(
  'points_ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    entryType: text('entry_type', { enum: ['earn', 'redeem', 'adjust', 'reversal'] }).notNull(),
    // mode 'number' is safe: the service keeps every amount and balance within Number.MAX_SAFE_INTEGER.
    amount: bigint('amount', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    reverseEntryId: uuid('reverse_entry_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    reason: text('reason'),
    // clock_timestamp(), not now(): the insert happens after the balance lock, so this orders a
    // client's entries the same way as balance_after even when transactions queue on the lock.
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    unique(LEDGER_IDEMPOTENCY_UNIQUE).on(t.clientId, t.idempotencyKey),
    // Target for the composite FK below: a reversal may only point at the same client's entry.
    unique('points_ledger_entries_client_id_id_unique').on(t.clientId, t.id),
    foreignKey({
      name: 'points_ledger_entries_reverse_entry_fk',
      columns: [t.clientId, t.reverseEntryId],
      foreignColumns: [t.clientId, t.id],
    }),
    uniqueIndex(LEDGER_REVERSAL_UNIQUE)
      .on(t.reverseEntryId)
      .where(sql`${t.reverseEntryId} is not null`),
    index('points_ledger_entries_history_idx').on(t.clientId, t.createdAt.desc(), t.id.desc()),
    check(
      'points_ledger_entries_entry_type_check',
      sql`${t.entryType} in ('earn', 'redeem', 'adjust', 'reversal')`,
    ),
    // Only a reversal may be 0 (when the balance was already 0 there is nothing left to remove).
    check(
      'points_ledger_entries_amount_sign_check',
      sql`case ${t.entryType}
            when 'earn' then ${t.amount} > 0
            when 'redeem' then ${t.amount} < 0
            when 'adjust' then ${t.amount} <> 0
            else true
          end`,
    ),
    check(
      'points_ledger_entries_reversal_target_check',
      sql`(${t.entryType} = 'reversal') = (${t.reverseEntryId} is not null)`,
    ),
    check('points_ledger_entries_balance_after_check', sql`${t.balanceAfter} >= 0`),
    check(
      'points_ledger_entries_idempotency_key_check',
      sql`char_length(${t.idempotencyKey}) between 1 and 128`,
    ),
    check(
      'points_ledger_entries_reason_check',
      sql`${t.reason} is null or char_length(${t.reason}) between 1 and 200`,
    ),
  ],
);

export const clientPointBalances = pgTable(
  'client_point_balances',
  {
    clientId: uuid('client_id')
      .primaryKey()
      .references(() => clients.id, { onDelete: 'cascade' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [check('client_point_balances_balance_check', sql`${t.balance} >= 0`)],
);
