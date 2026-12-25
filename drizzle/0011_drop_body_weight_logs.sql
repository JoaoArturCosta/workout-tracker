-- This one comes after the deploy, and the ones before it come first:
--   1. From the commit of Phase 4a, whose last migration is 0010, migrate.
--   2. Deploy Phases 4a and 4b together.
--   3. From the commit of Phase 4b, check that only this one is left, then migrate:
--        npx tsx scripts/check-migrations.ts --before --only 0011_drop_body_weight_logs
-- Migrating from 4b before the deploy applies them all and drops the table while the
-- code that is live still uses it.
--
-- If the table holds a row, this fails and changes nothing: see scripts/move-body-weight-logs.sql.
-- The lock comes before the count, so a weight that is being saved is counted too. It
-- gives up after 3 seconds of waiting for a lock, for each lock. The drop also locks
-- "users" for a moment.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
LOCK TABLE "body_weight_logs" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM "body_weight_logs") THEN
		RAISE EXCEPTION 'body_weight_logs holds rows. Move them with scripts/move-body-weight-logs.sql first.';
	END IF;
END $$;--> statement-breakpoint
DROP TABLE "body_weight_logs";--> statement-breakpoint
DROP TYPE "public"."weight_unit";
