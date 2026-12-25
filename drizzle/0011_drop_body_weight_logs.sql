-- Deploy the code that no longer uses this table first. If the table holds a row, this
-- fails and changes nothing: see scripts/fallback.sql. The lock comes before the count,
-- so a weight that is being saved is counted too. It gives up after 3 seconds of waiting
-- for a lock, for each lock. The drop also locks "users" for a moment.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
LOCK TABLE "body_weight_logs" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM "body_weight_logs") THEN
		RAISE EXCEPTION 'body_weight_logs holds rows. Move them with scripts/fallback.sql first.';
	END IF;
END $$;--> statement-breakpoint
DROP TABLE "body_weight_logs";--> statement-breakpoint
DROP TYPE "public"."weight_unit";
