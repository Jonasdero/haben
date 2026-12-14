ALTER TABLE "payslips" DROP CONSTRAINT "payslips_final_has_pdf";--> statement-breakpoint
ALTER TABLE "delivery_notes" ALTER COLUMN "pdf" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dunnings" ALTER COLUMN "pdf" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_confirmations" ALTER COLUMN "pdf" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD COLUMN "pdf_sha256" text;--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD COLUMN "pdf_sha256" text;--> statement-breakpoint
ALTER TABLE "delivery_notes" ADD CONSTRAINT "delivery_notes_has_pdf" CHECK ("delivery_notes"."pdf" is not null or "delivery_notes"."pdf_sha256" is not null);--> statement-breakpoint
ALTER TABLE "order_confirmations" ADD CONSTRAINT "order_confirmations_has_pdf" CHECK ("order_confirmations"."pdf" is not null or "order_confirmations"."pdf_sha256" is not null);--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_final_has_pdf" CHECK ("payslips"."locked_at" is null or "payslips"."sha256" is not null);