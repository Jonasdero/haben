ALTER TABLE "service_entries" ADD COLUMN "article_id" uuid;--> statement-breakpoint
ALTER TABLE "service_entries" ADD COLUMN "billed_rate_cents" bigint;--> statement-breakpoint
ALTER TABLE "service_entries" ADD COLUMN "billed_description" text;--> statement-breakpoint
ALTER TABLE "service_entries" ADD CONSTRAINT "service_entries_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_entries" ADD CONSTRAINT "service_entries_article_rate" CHECK ("service_entries"."article_id" is null or "service_entries"."hourly_rate_cents" is null);