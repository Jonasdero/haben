ALTER TABLE "allocations" ADD COLUMN "service_date" date;--> statement-breakpoint
ALTER TABLE "allocations" ADD COLUMN "tax_exemption" jsonb;--> statement-breakpoint
CREATE INDEX "allocations_service_date" ON "allocations" USING btree ("service_date") WHERE "allocations"."service_date" is not null and "allocations"."reverses_id" is null;--> statement-breakpoint
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_tax_exemption" CHECK (case when "allocations"."kind"::text = 'kategorie' and "allocations"."category" = 'steuerfrei' then
        "allocations"."tax_rate" is not distinct from 0 and "allocations"."service_date" is not null
        and jsonb_typeof("allocations"."tax_exemption"->'provision'->'number') is not distinct from 'string'
        and coalesce(jsonb_typeof("allocations"."tax_exemption"->'ancillary') in ('boolean', 'null'), false)
      else "allocations"."service_date" is null and "allocations"."tax_exemption" is null end);