CREATE TABLE "client_point_balances" (
	"client_id" uuid PRIMARY KEY NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_point_balances_balance_check" CHECK ("client_point_balances"."balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "points_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"amount" bigint NOT NULL,
	"balance_after" bigint NOT NULL,
	"reverse_entry_id" uuid,
	"idempotency_key" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "points_ledger_entries_client_idempotency_unique" UNIQUE("client_id","idempotency_key"),
	CONSTRAINT "points_ledger_entries_client_id_id_unique" UNIQUE("client_id","id"),
	CONSTRAINT "points_ledger_entries_entry_type_check" CHECK ("points_ledger_entries"."entry_type" in ('earn', 'redeem', 'adjust', 'reversal')),
	CONSTRAINT "points_ledger_entries_amount_sign_check" CHECK (case "points_ledger_entries"."entry_type"
            when 'earn' then "points_ledger_entries"."amount" > 0
            when 'redeem' then "points_ledger_entries"."amount" < 0
            when 'adjust' then "points_ledger_entries"."amount" <> 0
            else true
          end),
	CONSTRAINT "points_ledger_entries_reversal_target_check" CHECK (("points_ledger_entries"."entry_type" = 'reversal') = ("points_ledger_entries"."reverse_entry_id" is not null)),
	CONSTRAINT "points_ledger_entries_balance_after_check" CHECK ("points_ledger_entries"."balance_after" >= 0),
	CONSTRAINT "points_ledger_entries_idempotency_key_check" CHECK (char_length("points_ledger_entries"."idempotency_key") between 1 and 128),
	CONSTRAINT "points_ledger_entries_reason_check" CHECK ("points_ledger_entries"."reason" is null or char_length("points_ledger_entries"."reason") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "client_point_balances" ADD CONSTRAINT "client_point_balances_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger_entries" ADD CONSTRAINT "points_ledger_entries_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger_entries" ADD CONSTRAINT "points_ledger_entries_reverse_entry_fk" FOREIGN KEY ("client_id","reverse_entry_id") REFERENCES "public"."points_ledger_entries"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "points_ledger_entries_reverse_entry_unique" ON "points_ledger_entries" USING btree ("reverse_entry_id") WHERE "points_ledger_entries"."reverse_entry_id" is not null;--> statement-breakpoint
CREATE INDEX "points_ledger_entries_history_idx" ON "points_ledger_entries" USING btree ("client_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
-- Hand-written below (drizzle-kit does not model triggers or data backfills).
-- Ledger entries are append-only: corrections are new entries, never edits.
-- Known gap: TRUNCATE bypasses row triggers and is not blocked.
CREATE FUNCTION "points_ledger_entries_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'points_ledger_entries is append-only: % is not allowed', TG_OP
		USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "points_ledger_entries_append_only"
	BEFORE UPDATE OR DELETE ON "points_ledger_entries"
	FOR EACH ROW EXECUTE FUNCTION "points_ledger_entries_append_only"();--> statement-breakpoint
-- Existing clients get a zero balance; new ones get theirs from ClientService.createClient.
INSERT INTO "client_point_balances" ("client_id") SELECT "id" FROM "clients" ON CONFLICT DO NOTHING;
