CREATE TABLE "weekly_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"relationship_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"draft" text,
	"feedback" text,
	"reviewed_at" timestamp,
	"reopened_at" timestamp,
	"reviewed_version" text,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "weekly_reviews_range_check" CHECK ("week_start" BETWEEN '2000-01-01' AND '2100-12-31'),
	CONSTRAINT "weekly_reviews_state_check" CHECK (("reviewed_at" IS NULL) = ("reviewed_version" IS NULL) AND
        ("reviewed_at" IS NOT NULL OR ("feedback" IS NULL AND "reopened_at" IS NULL)))
);
--> statement-breakpoint
ALTER TABLE "weekly_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "weekly_reviews" ADD CONSTRAINT "weekly_reviews_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_weekly_reviews_week" ON "weekly_reviews" USING btree ("relationship_id","week_start");