ALTER TABLE "letterhead_profiles" ADD COLUMN "mail_signature" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_settings" ADD COLUMN "signature" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_settings" ADD COLUMN "signature_logo" boolean DEFAULT false NOT NULL;