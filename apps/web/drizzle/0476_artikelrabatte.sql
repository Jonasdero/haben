CREATE TABLE "article_discounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"discount_percent" integer,
	"discount_amount" bigint,
	CONSTRAINT "article_discounts_pair" UNIQUE("article_id","contact_id"),
	CONSTRAINT "article_discounts_one" CHECK (num_nonnulls("article_discounts"."discount_percent", "article_discounts"."discount_amount") = 1),
	CONSTRAINT "article_discounts_percent" CHECK ("article_discounts"."discount_percent" between 1 and 10000),
	CONSTRAINT "article_discounts_amount" CHECK ("article_discounts"."discount_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "article_discounts" ADD CONSTRAINT "article_discounts_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_discounts" ADD CONSTRAINT "article_discounts_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_discounts_contact_idx" ON "article_discounts" USING btree ("contact_id");