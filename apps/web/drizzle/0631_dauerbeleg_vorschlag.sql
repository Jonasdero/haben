CREATE TABLE "recurring_document_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"counterparty" text NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurring_document_dismissals_counterparty_unique" UNIQUE("counterparty")
);
