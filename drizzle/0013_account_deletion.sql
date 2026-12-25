-- Apply this while nobody trains and with no long query open on the database. It waits up
-- to 3 seconds for a lock, but for each of the ten tables, so the waits can add up: 12
-- seconds were seen in a test. If it gives up it changed nothing, and it can run again.
-- Until it gives up or ends, nobody can write to the tables it has locked, and nobody can
-- even read those of the last two lists. The new code reads "users" for everyone who is
-- signed in. See docs/runbooks/account-deletion.md.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Added by hand: every lock at once, in the order in which a sync and a push take theirs.
-- So this waits for one that is running, and does not deadlock with it. "users" comes last,
-- because almost every save ends up holding it, through the key that names the person. A
-- start can hold it before "workout_sessions", but it holds its template before both.
LOCK TABLE "accounts", "sessions", "coaching_relationships", "coaching_consents" IN SHARE MODE;--> statement-breakpoint
LOCK TABLE "workout_templates" IN EXCLUSIVE MODE;--> statement-breakpoint
LOCK TABLE "workout_sessions" IN SHARE MODE;--> statement-breakpoint
LOCK TABLE "rest_periods", "readiness_attempts", "delivery_events" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TABLE "deleted_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"deleted_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deleted_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_rest_period_id_rest_periods_id_fk";
--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_readiness_attempt_id_readiness_attempts_id_fk";
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "removed_at" timestamp;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_rest_period_id_rest_periods_id_fk" FOREIGN KEY ("rest_period_id") REFERENCES "public"."rest_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_readiness_attempt_id_readiness_attempts_id_fk" FOREIGN KEY ("readiness_attempt_id") REFERENCES "public"."readiness_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Added by hand: events whose rest or readiness test is gone. Nothing names their owner.
DELETE FROM "delivery_events" WHERE "rest_period_id" IS NULL AND "readiness_attempt_id" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_accounts_user_id" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_coaching_consents_ended_by" ON "coaching_consents" USING btree ("ended_by");--> statement-breakpoint
CREATE INDEX "idx_coaching_relationships_client_id" ON "coaching_relationships" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "idx_coaching_relationships_ended_by" ON "coaching_relationships" USING btree ("ended_by");--> statement-breakpoint
CREATE INDEX "idx_delivery_events_subscription_id" ON "delivery_events" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "idx_readiness_attempts_subscription_id" ON "readiness_attempts" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "idx_rest_periods_completed_set_id" ON "rest_periods" USING btree ("completed_set_id");--> statement-breakpoint
CREATE INDEX "idx_rest_periods_current_set_id" ON "rest_periods" USING btree ("current_set_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_workout_sessions_template_id" ON "workout_sessions" USING btree ("template_id");--> statement-breakpoint
CREATE INDEX "idx_workout_sessions_controller_device_id" ON "workout_sessions" USING btree ("controller_device_id");