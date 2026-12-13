ALTER TABLE "delivery_note_drafts" ALTER COLUMN "order_confirmation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_notes" ALTER COLUMN "order_confirmation_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_note_drafts" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_note_drafts" ADD COLUMN "recipient" jsonb;--> statement-breakpoint
ALTER TABLE "delivery_note_drafts" ADD CONSTRAINT "delivery_note_drafts_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_note_drafts" ADD CONSTRAINT "delivery_note_drafts_recipient_frei" CHECK ("delivery_note_drafts"."order_confirmation_id" is null or ("delivery_note_drafts"."contact_id" is null and "delivery_note_drafts"."recipient" is null));--> statement-breakpoint
ALTER TABLE "delivery_note_drafts" ADD CONSTRAINT "delivery_note_drafts_recipient_einer" CHECK ("delivery_note_drafts"."contact_id" is null or "delivery_note_drafts"."recipient" is null);