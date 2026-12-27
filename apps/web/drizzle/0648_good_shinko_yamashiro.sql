CREATE TABLE "cash_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"counted_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_by" text NOT NULL,
	"pieces" jsonb NOT NULL,
	"counted" bigint NOT NULL,
	"expected" bigint NOT NULL,
	"last_cash_number" integer,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "cash_counts_counted" CHECK ("cash_counts"."counted" >= 0)
);
