ALTER TABLE "zm_filings" DROP CONSTRAINT "zm_filings_month";--> statement-breakpoint
ALTER TABLE "zm_submissions" DROP CONSTRAINT "zm_submissions_month";--> statement-breakpoint
ALTER TABLE "vat_frequencies" ADD COLUMN "zm_jaehrlich" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vat_frequencies" ADD CONSTRAINT "vat_frequencies_zm_jaehrlich" CHECK (not "vat_frequencies"."zm_jaehrlich" or "vat_frequencies"."frequency" = 'keine');--> statement-breakpoint
ALTER TABLE "zm_filings" ADD CONSTRAINT "zm_filings_month" CHECK ("zm_filings"."month" between 41 and 45);--> statement-breakpoint
ALTER TABLE "zm_submissions" ADD CONSTRAINT "zm_submissions_month" CHECK (("zm_submissions"."month" between 1 and 12) or ("zm_submissions"."month" between 41 and 45));