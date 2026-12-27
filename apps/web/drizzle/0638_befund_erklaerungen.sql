CREATE TABLE "integrity_explanations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"table_name" text NOT NULL,
	"row_id" text NOT NULL,
	"audit_seq" bigint,
	"finding" text NOT NULL,
	"state_hash" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integrity_explanations_kind" CHECK ("integrity_explanations"."kind" in ('kette', 'siegel', 'abgleich')),
	CONSTRAINT "integrity_explanations_state_hash" CHECK ("integrity_explanations"."state_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "integrity_explanations_reason" CHECK (char_length(btrim("integrity_explanations"."reason")) between 1 and 500)
);
--> statement-breakpoint
CREATE INDEX "integrity_explanations_row" ON "integrity_explanations" USING btree ("table_name","row_id");