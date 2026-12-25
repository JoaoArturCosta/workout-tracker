CREATE TABLE "client_profiles" (
	"relationship_id" uuid PRIMARY KEY NOT NULL,
	"birth_year" smallint,
	"height_cm" numeric(4, 1),
	"goal" text,
	"target_weight_kg" numeric(5, 2),
	"target_date" date,
	"activity_level" text,
	"allergies" text,
	"disliked_foods" text,
	"food_restrictions" text,
	"medication" text,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "client_profiles_range_check" CHECK ("birth_year" BETWEEN 1900 AND 2100 AND
        "height_cm" BETWEEN 100 AND 250 AND
        "target_weight_kg" BETWEEN 20 AND 400 AND
        "target_date" BETWEEN '2000-01-01' AND '2100-12-31')
);
--> statement-breakpoint
ALTER TABLE "client_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coach_notes" (
	"relationship_id" uuid PRIMARY KEY NOT NULL,
	"plan_label" varchar(80),
	"next_payment_date" date,
	"notes" text,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "coach_notes_range_check" CHECK ("next_payment_date" BETWEEN '2000-01-01' AND '2100-12-31')
);
--> statement-breakpoint
ALTER TABLE "coach_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "daily_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"relationship_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"steps" integer,
	"calories_kcal" integer,
	"protein_g" integer,
	"carbs_g" integer,
	"fat_g" integer,
	"sleep_hours" numeric(3, 1),
	"cardio_minutes_week" integer,
	"workouts_week" smallint,
	"water_l" numeric(3, 1),
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "daily_targets_range_check" CHECK ("effective_from" BETWEEN '2000-01-01' AND '2100-12-31' AND
        "steps" BETWEEN 0 AND 100000 AND
        "calories_kcal" BETWEEN 0 AND 20000 AND
        "protein_g" BETWEEN 0 AND 2000 AND
        "carbs_g" BETWEEN 0 AND 2000 AND
        "fat_g" BETWEEN 0 AND 2000 AND
        "sleep_hours" BETWEEN 0 AND 24 AND
        "cardio_minutes_week" BETWEEN 0 AND 10080 AND
        "workouts_week" BETWEEN 0 AND 21 AND
        "water_l" BETWEEN 0 AND 20)
);
--> statement-breakpoint
ALTER TABLE "daily_targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "client_profiles" ADD CONSTRAINT "client_profiles_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_notes" ADD CONSTRAINT "coach_notes_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_targets" ADD CONSTRAINT "daily_targets_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_daily_targets_week" ON "daily_targets" USING btree ("relationship_id","effective_from");