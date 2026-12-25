CREATE TABLE "daily_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"weight_kg" numeric(5, 2),
	"calories_kcal" integer,
	"protein_g" integer,
	"carbs_g" integer,
	"fat_g" integer,
	"sleep_hours" numeric(3, 1),
	"steps" integer,
	"cardio_minutes" integer,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "daily_checkins_range_check" CHECK ("local_date" BETWEEN '2000-01-01' AND '2100-12-31' AND
        "weight_kg" BETWEEN 20 AND 400 AND
        "calories_kcal" BETWEEN 0 AND 20000 AND
        "protein_g" BETWEEN 0 AND 2000 AND
        "carbs_g" BETWEEN 0 AND 2000 AND
        "fat_g" BETWEEN 0 AND 2000 AND
        "sleep_hours" BETWEEN 0 AND 24 AND
        "steps" BETWEEN 0 AND 100000 AND
        "cardio_minutes" BETWEEN 0 AND 1440)
);
--> statement-breakpoint
ALTER TABLE "daily_checkins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "weekly_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"relationship_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"adherence" smallint,
	"hunger" smallint,
	"sleep_quality" smallint,
	"energy" smallint,
	"stress" smallint,
	"drive" smallint,
	"summary" text,
	"updated_at" timestamp NOT NULL,
	CONSTRAINT "weekly_checkins_range_check" CHECK ("week_start" BETWEEN '2000-01-01' AND '2100-12-31' AND
        "adherence" BETWEEN 0 AND 10 AND
        "hunger" BETWEEN 0 AND 10 AND
        "sleep_quality" BETWEEN 0 AND 10 AND
        "energy" BETWEEN 0 AND 10 AND
        "stress" BETWEEN 0 AND 10 AND
        "drive" BETWEEN 0 AND 10)
);
--> statement-breakpoint
ALTER TABLE "weekly_checkins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "daily_checkins" ADD CONSTRAINT "daily_checkins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_checkins" ADD CONSTRAINT "weekly_checkins_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_daily_checkins_day" ON "daily_checkins" USING btree ("user_id","local_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_weekly_checkins_week" ON "weekly_checkins" USING btree ("relationship_id","week_start");