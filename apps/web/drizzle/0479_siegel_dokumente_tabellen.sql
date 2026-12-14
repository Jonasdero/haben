CREATE TABLE "seal_contents" (
	"sha256" text PRIMARY KEY GENERATED ALWAYS AS (encode(sha256(content), 'hex')) STORED NOT NULL,
	"content" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seal_documents" (
	"seal_id" bigint PRIMARY KEY NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seal_formats" (
	"table_name" text NOT NULL,
	"format" integer NOT NULL,
	"builder" text NOT NULL,
	"content_paths" jsonpath[] DEFAULT '{}' NOT NULL,
	"new_fields" jsonb DEFAULT '[]' NOT NULL,
	CONSTRAINT "seal_formats_table_name_format_pk" PRIMARY KEY("table_name","format"),
	CONSTRAINT "seal_formats_builder_prefix" CHECK (starts_with("seal_formats"."builder", 'haben_'))
);
--> statement-breakpoint
ALTER TABLE "seals" ALTER COLUMN "columns" DROP NOT NULL;--> statement-breakpoint
-- Siegel aus der Zeit vor den Dokumenten sind Format 0 (#2780); neue tragen ihr Format, das der Trigger setzt
ALTER TABLE "seals" ADD COLUMN "format" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "seals" ALTER COLUMN "format" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "seal_documents" ADD CONSTRAINT "seal_documents_seal_id_seals_id_fk" FOREIGN KEY ("seal_id") REFERENCES "public"."seals"("id") ON DELETE no action ON UPDATE no action;