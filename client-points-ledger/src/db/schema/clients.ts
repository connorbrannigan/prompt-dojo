import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // shortcut: set by Drizzle on update, so raw SQL updates bypass it; add a trigger if that matters.
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const CLIENTS_EMAIL_UNIQUE = 'clients_email_lower_unique';

export const clients = pgTable(
  'clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    ...timestamps,
  },
  // Expression index rather than citext: no extension needed, and the intent is explicit in the migration.
  (t) => [uniqueIndex(CLIENTS_EMAIL_UNIQUE).on(sql`lower(${t.email})`)],
);

// Separate table so no query on clients can return a password hash.
export const clientCredentials = pgTable('client_credentials', {
  clientId: uuid('client_id')
    .primaryKey()
    .references(() => clients.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  ...timestamps,
});
