CREATE TABLE "liquidity_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"text" text NOT NULL,
	"direction" text NOT NULL,
	"amount" bigint NOT NULL,
	"first_date" date NOT NULL,
	"recurrence" text,
	"end_date" date,
	"certainty" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "liquidity_plan_items_text" CHECK (length(btrim("liquidity_plan_items"."text")) > 0),
	CONSTRAINT "liquidity_plan_items_direction" CHECK ("liquidity_plan_items"."direction" in ('ein', 'aus')),
	CONSTRAINT "liquidity_plan_items_amount" CHECK ("liquidity_plan_items"."amount" > 0),
	CONSTRAINT "liquidity_plan_items_recurrence" CHECK ("liquidity_plan_items"."recurrence" in ('P1M', 'P3M', 'P1Y')),
	CONSTRAINT "liquidity_plan_items_end" CHECK ("liquidity_plan_items"."end_date" is null or ("liquidity_plan_items"."recurrence" is not null and "liquidity_plan_items"."end_date" >= "liquidity_plan_items"."first_date")),
	CONSTRAINT "liquidity_plan_items_certainty" CHECK ("liquidity_plan_items"."certainty" in ('fest', 'erwartet', 'geschaetzt'))
);
