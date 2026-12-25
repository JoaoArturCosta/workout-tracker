-- Apply this while nobody trains. It gives up after 3 seconds of waiting for a lock, for
-- each lock, and then changes nothing. Until it gives up or ends, others cannot even read
-- the tables it has locked or waits for. It can also deadlock with a workout start, and
-- then either of them fails.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "exercises" DROP CONSTRAINT "exercises_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "session_exercises" DROP CONSTRAINT "session_exercises_exercise_id_exercises_id_fk";
--> statement-breakpoint
ALTER TABLE "template_exercises" DROP CONSTRAINT "template_exercises_exercise_id_exercises_id_fk";
--> statement-breakpoint
ALTER TABLE "workout_templates" ADD COLUMN "coach_relationship_id" uuid;--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_exercises" ADD CONSTRAINT "session_exercises_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_exercises" ADD CONSTRAINT "template_exercises_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Moved up by hand: the next key needs it, and drizzle-kit puts it last.
ALTER TABLE "coaching_relationships" ADD CONSTRAINT "uq_coaching_relationships_id_client" UNIQUE("id","client_id");--> statement-breakpoint
ALTER TABLE "workout_templates" ADD CONSTRAINT "workout_templates_coached_client_fk" FOREIGN KEY ("coach_relationship_id","user_id") REFERENCES "public"."coaching_relationships"("id","client_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_session_exercises_exercise_id" ON "session_exercises" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "idx_session_exercises_template_exercise_id" ON "session_exercises" USING btree ("template_exercise_id");--> statement-breakpoint
CREATE INDEX "idx_template_exercises_exercise_id" ON "template_exercises" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "idx_workout_templates_coach_relationship" ON "workout_templates" USING btree ("coach_relationship_id");
