CREATE TABLE "document_hospitality" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "document_hospitality_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document_id" uuid NOT NULL,
	"occasion" text NOT NULL,
	"participants" text[] NOT NULL,
	"place" text NOT NULL,
	"day" date,
	"gross" bigint NOT NULL,
	"tip" bigint NOT NULL,
	"currency" text NOT NULL,
	"confirmed" boolean NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_hospitality_laenge" CHECK (char_length("document_hospitality"."occasion") <= 500 and char_length("document_hospitality"."place") <= 200 and cardinality("document_hospitality"."participants") <= 100),
	CONSTRAINT "document_hospitality_bestaetigt" CHECK (not "document_hospitality"."confirmed" or ("document_hospitality"."occasion" <> '' and "document_hospitality"."place" <> '' and "document_hospitality"."day" is not null and cardinality("document_hospitality"."participants") >= 2))
);
--> statement-breakpoint
CREATE INDEX "document_hospitality_document" ON "document_hospitality" USING btree ("document_id","seq");