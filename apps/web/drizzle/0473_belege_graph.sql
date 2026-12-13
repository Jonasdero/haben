ALTER TABLE "inbox_settings" ALTER COLUMN "host" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ALTER COLUMN "port" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ALTER COLUMN "secure" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ALTER COLUMN "ciphertext" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD COLUMN "transport" text DEFAULT 'imap' NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_settings" ADD CONSTRAINT "inbox_settings_transport" CHECK (("inbox_settings"."transport" = 'imap' and "inbox_settings"."host" is not null and "inbox_settings"."port" is not null and "inbox_settings"."secure" is not null and "inbox_settings"."ciphertext" is not null)
        or ("inbox_settings"."transport" = 'graph' and "inbox_settings"."host" is null and "inbox_settings"."port" is null and "inbox_settings"."secure" is null and "inbox_settings"."ciphertext" is null));