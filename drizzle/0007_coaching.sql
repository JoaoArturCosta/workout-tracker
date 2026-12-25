CREATE TYPE "public"."coaching_status" AS ENUM('Invited', 'Active', 'Ended');--> statement-breakpoint
CREATE TABLE "coach_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"display_name" varchar(80) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coach_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coaching_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"relationship_id" uuid NOT NULL,
	"consent_version" varchar(20) NOT NULL,
	"locale" varchar(10) NOT NULL,
	"coach_name" varchar(80) NOT NULL,
	"start_date" date NOT NULL,
	"checkin_weekday" smallint NOT NULL,
	"time_zone" varchar(64) NOT NULL,
	"consented_at" timestamp NOT NULL,
	"ended_at" timestamp,
	"ended_by" uuid,
	CONSTRAINT "coaching_consents_end_check" CHECK (CASE WHEN "ended_at" IS NULL THEN "ended_by" IS NULL
        ELSE "ended_at" >= "consented_at" END)
);
--> statement-breakpoint
ALTER TABLE "coaching_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coaching_relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_id" uuid NOT NULL,
	"client_id" uuid,
	"status" "coaching_status" DEFAULT 'Invited' NOT NULL,
	"client_label" varchar(80) NOT NULL,
	"invite_token_hash" varchar(64),
	"invite_expires_at" timestamp,
	"start_date" date NOT NULL,
	"checkin_weekday" smallint NOT NULL,
	"time_zone" varchar(64),
	"consent_version" varchar(20),
	"consented_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"accepted_at" timestamp,
	"ended_at" timestamp,
	"ended_by" uuid,
	CONSTRAINT "coaching_relationships_state_check" CHECK ((
        ("status" = 'Invited' AND "invite_token_hash" IS NOT NULL AND
          "invite_expires_at" IS NOT NULL AND
          ("client_id" IS NULL) = ("ended_at" IS NULL) AND
          ("client_id" IS NULL) = ("time_zone" IS NULL) AND
          "consent_version" IS NULL AND "consented_at" IS NULL AND
          "accepted_at" IS NULL AND "ended_by" IS NULL)
        OR
        ("status" = 'Active' AND "client_id" IS NOT NULL AND
          "time_zone" IS NOT NULL AND
          "consent_version" IS NOT NULL AND "consented_at" IS NOT NULL AND
          "accepted_at" IS NOT NULL AND "invite_token_hash" IS NULL AND
          "invite_expires_at" IS NULL AND "ended_at" IS NULL AND
          "ended_by" IS NULL)
        OR
        ("status" = 'Ended' AND "client_id" IS NOT NULL AND
          "time_zone" IS NOT NULL AND "ended_at" IS NOT NULL AND
          num_nulls("consent_version", "consented_at", "accepted_at") IN (0, 3) AND
          ("consented_at" IS NULL OR "consented_at" <= "ended_at") AND
          "invite_token_hash" IS NULL AND "invite_expires_at" IS NULL)
      )),
	CONSTRAINT "coaching_relationships_not_self_check" CHECK ("coach_id" <> "client_id"),
	CONSTRAINT "coaching_relationships_checkin_weekday_check" CHECK ("checkin_weekday" BETWEEN 1 AND 7)
);
--> statement-breakpoint
ALTER TABLE "coaching_relationships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "coach_profiles" ADD CONSTRAINT "coach_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_consents" ADD CONSTRAINT "coaching_consents_relationship_id_coaching_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."coaching_relationships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_consents" ADD CONSTRAINT "coaching_consents_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_relationships" ADD CONSTRAINT "coaching_relationships_coach_id_coach_profiles_user_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."coach_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_relationships" ADD CONSTRAINT "coaching_relationships_client_id_users_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_relationships" ADD CONSTRAINT "coaching_relationships_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_coaching_consents_open" ON "coaching_consents" USING btree ("relationship_id") WHERE "ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_coaching_consents_relationship" ON "coaching_consents" USING btree ("relationship_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_coaching_relationships_invite_token" ON "coaching_relationships" USING btree ("invite_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_coaching_relationships_active_client" ON "coaching_relationships" USING btree ("client_id") WHERE "status" = 'Active';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_coaching_relationships_pair" ON "coaching_relationships" USING btree ("coach_id","client_id") WHERE "client_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_coaching_relationships_coach_status" ON "coaching_relationships" USING btree ("coach_id","status");