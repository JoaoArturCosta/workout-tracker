# Coach MVP implementation plan

Written 2026-12-24. Product decisions settled and the move to Effect added the same day.

Design review, 2026-12-24: APPROVE WITH CHANGES. Reviewer: a fresh Opus 5.6 High session, standing in for Astra (Codex out of quota) and for Helium (Antigravity quota error, resets about 2026-12-28). Its changes are folded in below.

Rechecked against `main` at `191a15b` on 2026-12-24, after the app moved from Next.js to TanStack Start. The product design, the data model and the phase order did not change. The translation library, the routes, the service worker rules, the Effect toolchain and three items that `main` already ships did. The design review read the plan before this recheck.

Phase 1 was built on 2026-12-24 and corrected this plan where the code or a ruling said otherwise: no Playwright before Phase 6, no change of the Check-in day after acceptance, a copy button only beside a new link, transitions for cancelling an invite and replacing a link, a table of consents, and a time zone fixed at acceptance.

Phase 2 was built on 2026-12-24 and corrected it again: the key of a Coached template, what "library exercise" means, which exercise changes are refused, and what was already locked. Prior set values from another template and `template.exercises` were left out of the phase.

## Goal

One coach runs three to five real clients through a full weekly cycle without opening their spreadsheet. The client logs daily and trains with the app, the coach reviews the week and writes the adjustment, and the client sees it. The pilot is in Portugal and free.

Out of the MVP: billing, client payments, per-coach branding, spreadsheet import, Apple Health and wearables, chat, meal plans, exercise videos, native apps, AI drafting, progress photos, coach teams, check-in reminders, review flags, translated exercise names, data export in the UI.

## The four decisions that shape everything

1. **The athlete owns their data; the coach gets access through an Active Coaching relationship.** Workout templates, workouts and check-ins stay keyed to the athlete's `user_id`, exactly as today. Nothing in the workout engine, offline sync or Controlling device code changes, and a coach never sends workout commands.
2. **Every read or write of athlete data in coaching code takes a `Subject`.** A `Subject` says whose data it is and who is acting: `{ athleteId, actor }`, where the actor is the athlete or a coach with a relationship id. Only `src/server/coaching/access.ts` can build one, after checking the relationship. Three rules follow:
   - The existing routers (`template`, `session`, `progress`, `device`) stay self-scoped on `ctx.session.user.id` and never accept a client id.
   - Every query for an object by id also filters on `athleteId`. A coach's write to a template also filters on `coach_relationship_id`.
   - Coaching code calls an existing function that takes a bare user id only through one adapter that takes a `Subject`.
3. **Check-in rows are keyed by the local date the client sends, and weeks are derived.** A Coaching week is computed from the client's Check-in day by one pure function. Rows store the date, never a week number.
4. **Server code moves to Effect behind tRPC, new code first.** tRPC, the Zod inputs, Drizzle and the browser stay as they are. The coaching modules are written as Effect functions from Phase 1, not as services. An existing module is converted in its own PR just before the phase that needs it, and the workout and alert engine after the pilot starts.

## Data model

All new tables enable RLS with no policies, like the existing ones. Each phase's migration is additive and safe to deploy before its code. The two exceptions are named where they occur: the foreign-key change in Phase 2 and the table drop in Phase 4b.

### `users` (changed)

- `locale varchar(10) null`: the chosen language. Null means "follow the device".
- `time_zone varchar(64) null`: set from the browser. Null is treated as `Europe/Lisbon`.

### `coach_profiles` (new)

- `user_id uuid` PK, references `users(id)` on delete restrict
- `display_name varchar(80) not null`: shown to clients on the invite page
- `created_at timestamp not null default now()`

A user is a Coach if and only if this row exists. For the pilot the row is created by a script.

### `coaching_relationships` (new)

- `id uuid` PK
- `coach_id uuid not null` references `coach_profiles(user_id)` on delete restrict
- `client_id uuid null` references `users(id)` on delete cascade
- `status coaching_status not null default 'Invited'`: enum `Invited`, `Active`, `Ended`
- `client_label varchar(80) not null`: the coach's name for the client until they accept
- `invite_token_hash varchar(64) null unique`: SHA-256 of the token; the token itself is never stored
- `invite_expires_at timestamp null`: 14 days after the link was made
- `start_date date not null`: the first day of week 1, and the earliest date of client data the coach can read. The client sees it before consenting.
- `checkin_weekday smallint not null`: ISO weekday, 1 (Monday) to 7
- `consent_version varchar(20) null`, `consented_at timestamp null`
- `time_zone varchar(64) null`: the client's IANA zone when they accepted. It fixes the instant at which `start_date` begins, because `users.time_zone` follows the device.
- `created_at`, `accepted_at null`, `ended_at null`, `ended_by uuid null` references `users(id)` on delete set null

Constraints, in one state check:

- `Invited` requires the token's hash and its expiry, and no consent. A former client who is invited again keeps `client_id`, `time_zone` and `ended_at`.
- `Active` requires `client_id`, `time_zone`, the consent and `accepted_at`, and no token.
- `Ended` requires `client_id`, `time_zone` and `ended_at`, and no token.
- `coach_id <> client_id`, and `checkin_weekday between 1 and 7`.
- Unique partial index on `(client_id) where status = 'Active'`: a client has one coach at a time.
- Unique partial index on `(coach_id, client_id) where client_id is not null`: one row per pair.
- Index on `(coach_id, status)`.

Re-inviting a former client puts the same row back to `Invited` with a new token, which only that client's account can accept. Their profile, targets, reviews and Coached templates carry on.

A new link replaces the token and its expiry, so the earlier link stops working. Cancelling a first invite deletes the row. Cancelling the invite of a former client puts the row back to `Ended`.

The start date can be edited while the relationship is `Invited`, also for a former client, who then consents to it again. The Check-in day can be edited only until the first acceptance. No script changes it afterwards, because every stored week depends on it.

### `coaching_consents` (new)

One row for each accepted period: `relationship_id` (on delete cascade), `consent_version`, `locale`, `coach_name` as shown, `start_date`, `checkin_weekday`, `time_zone`, `consented_at`, `ended_at null`, `ended_by null`. Accepting writes it and ending closes it, in the transaction of the relationship. At most one row per relationship is open.

### `workout_templates` (changed)

- `coach_relationship_id uuid null`, with an index. `(coach_relationship_id, user_id)` references `coaching_relationships(id, client_id)`, with no action on delete. A key on the id alone would not guarantee whose template it is, and `set null` would clear `user_id` too.

Set, and the relationship Active, means a Coached template: the coach edits it, and the client can run and duplicate it but not edit or archive it. `user_id` is still the client. Coached is computed, never stored (ADR 0015).

### `exercises`, `template_exercises`, `session_exercises` (changed in Phase 2)

- `template_exercises.exercise_id` and `session_exercises.exercise_id`: from on delete cascade to restrict.
- `exercises.user_id`: from on delete cascade to set null.

Today `exercise.delete` hard-deletes, and both child keys cascade. Once a coach's exercises sit in clients' templates, one call would delete those template rows and the clients' logged sets. After the change a deleted user's custom exercises have no owner, so "library exercise" must mean `is_custom is not true and user_id is null`. The owner alone does not say it, and `is_custom = false` misses rows where the column is null.

Tests that delete their users must now delete templates and workouts first, then exercises, because the keys no longer cascade.

This migration is not neutral for the deployed code: `exercise.delete` on an exercise in use starts failing where it used to cascade. That is the intended behaviour, and no screen calls it today.

### `client_profiles` (new, one per relationship)

- `relationship_id uuid` PK, references `coaching_relationships(id)` on delete cascade
- Written by the client only: `birth_year smallint`, `height_cm numeric(4,1)`, `goal text`, `target_weight_kg numeric(5,2)`, `target_date date`, `activity_level text`, `allergies text`, `disliked_foods text`, `food_restrictions text`, `medication text`
- `updated_at timestamp not null`

Every column except the key and `updated_at` is nullable.

### `coach_notes` (new, one per relationship)

- `relationship_id uuid` PK, references `coaching_relationships(id)` on delete cascade
- Written by the coach, and never returned to the client, as the consent text says: `plan_label varchar(80)`, `next_payment_date date`, `notes text`, all nullable
- `updated_at timestamp not null`

A table of its own, so that a query for the client cannot return a coach's field by mistake (ADR 0014).

### `daily_targets` (new)

- `id uuid` PK, `relationship_id uuid not null` references `coaching_relationships(id)` on delete cascade
- `effective_from date not null`
- `steps int`, `calories_kcal int`, `protein_g int`, `carbs_g int`, `fat_g int`, `sleep_hours numeric(3,1)`, `cardio_minutes_week int`, `workouts_week smallint`, `water_l numeric(3,1)`: all nullable
- `updated_at timestamp not null`: saving the same week again replaces its row
- Unique `(relationship_id, effective_from)`

Targets are dated because the coach's weekly adjustment is usually a target change. A week is judged against the row in force on its first day, so lowering calories while reviewing last week does not rewrite last week's compliance. New targets take effect on the first day of the current Coaching week or of the next, and no other day is accepted. Water is shown to the client as a target and has no compliance, because no water intake is logged.

### `daily_checkins` (new)

- `id uuid` PK, `user_id uuid not null` references `users(id)` on delete cascade
- `local_date date not null`
- `weight_kg numeric(5,2)`, `protein_g int`, `carbs_g int`, `fat_g int`, `calories_kcal int`, `sleep_hours numeric(3,1)`, `cardio_minutes int`, `steps int`: all nullable, because days are often partly filled
- `created_at`, `updated_at`
- Unique `(user_id, local_date)`, plus range checks on each value

The reference sheet's weigh-in time is left out. A solo user can use this table too.

### `weekly_checkins` (new)

- `id uuid` PK, `relationship_id uuid not null` references `coaching_relationships(id)` on delete cascade
- `week_start date not null`: first day of the Coaching week
- `adherence`, `hunger`, `sleep_quality`, `energy`, `stress`, `drive`: `smallint` 0 to 10, nullable
- `summary text`, `submitted_at timestamp null`, `created_at`, `updated_at`
- Unique `(relationship_id, week_start)`

It belongs to the relationship, not the user, because it is written to one coach. A later coach cannot read it.

### `weekly_reviews` (new)

- `id uuid` PK, `relationship_id uuid not null` references `coaching_relationships(id)` on delete cascade
- `week_start date not null`
- `feedback text not null default ''`: the coach's adjustment
- `reviewed_at timestamp null`, `reviewed_by uuid null` references `users(id)` on delete set null
- `created_at`, `updated_at`
- Unique `(relationship_id, week_start)`

No summary is stored. With dated targets and locked check-ins it can be recomputed on read.

### Dropped

- `body_weight_logs`: dropped in Phase 4b. It held no row, so there was no backfill.

## Design decisions

**Programme ownership.** Templates stay owned by the client. The coach can read all of the client's templates and workouts dated from `start_date`, and can edit only Coached templates. The normal way to adjust a programme is to edit the Coached template in place: the Workout plan is frozen at start (ADR 0002), so an edit never touches an Active workout or history, and Prior set values survive. A new split is made by archiving templates and creating new ones (ADR 0003). When a relationship ends, the templates stay with the client and become editable again.

**Check-in fields.** Fixed typed columns matching the reference sheet. They give validation and cheap averages, and adding a column later is an additive migration. If pilot coaches need other metrics, the next step is a per-coach list of which fields to show, then a `custom_values jsonb` column.

**Coaching weeks.**

- A week starts on the Check-in day and lasts seven days. `weekStartOf(date, checkinWeekday)` is the latest date on or before `date` that falls on the Check-in day. `weekIndex` is the number of weeks between `weekStartOf(date)` and `weekStartOf(start_date)`, plus one.
- The client checks in on the Check-in day about the week that just ended. So from the last day of a week until that week is submitted or reviewed, the weekly form targets that week and shows its date range.
- The client sends `localDate` with every check-in write. The server accepts dates from `start_date` (or any past date for a solo user) up to one day after its own date in the user's time zone, which covers travel.
- A workout belongs to the date of its `start_time`, read as UTC and converted to the athlete's time zone. Existing analytics group by UTC date and are left alone.
- A week has ended when the client's local date reaches `week_start + 7`.

**Weekly review.**

- The Week summary is computed on read by a pure function: averages over the days that have a value, with the number of logged days shown beside each; weight change against the previous week's average; steps met when average steps reach the target; cardio met when the week's total minutes reach the target; and the number of Completed or Partial workouts against the target.
- Marking a week reviewed locks it: the client can no longer edit daily or weekly check-ins dated inside it. The server refuses to mark a week that has not ended.
- The coach's request carries the version of the data they saw (the latest `updated_at` among the week's check-ins). If the client changed something since, the server answers with a conflict and the coach reloads.
- The review write and every check-in write lock the relationship row, so a save cannot slip between the read and the lock.
- The coach can reopen a reviewed week, and can edit the feedback at any time.
- Workouts are not locked. A workout that syncs late changes the count shown for a reviewed week.

**Sign-in and invites.** Google only for the pilot. The invite page must detect an in-app browser (Instagram, and others where Google refuses sign-in) and tell the client to open the link in Safari or Chrome. The token is read through a mutation, because a tRPC query would put it in request URLs and logs. Whoever opens a new invite first can accept it, so the coach's list shows the accepting account's name and email.

**Translation.** `use-intl` in the browser, without locale routes. `use-intl` is the library under `next-intl`: a React provider, `useTranslations`, and ICU messages. It needs no build plugin and no server part. The pages render only in the browser, but the root layout in `src/routes/__root.tsx` also renders on the server, so everything translated sits inside `ClientOnly` there. The provider goes around both `ErrorBoundary` and `Providers`, because the error page has text too.

- Messages live in `src/messages/en.json` and `src/messages/pt-PT.json`. Both are imported by the app, so the service worker stores them with the scripts and the app opens offline in either language.
- The locale comes from this device's storage, then from the device's language. Storage is a copy of `users.locale`: the app writes the server's value there whenever it learns it, and removes the copy when the account has no language. So an offline start uses the last known language.
- The service worker shows one stored document for every page, so that document cannot carry the language. The first paint is that document: the bar with the brand and a spinner, without translated text. The first render in the browser is in the last known language, and a change made on another device follows when the server answers. The app sets `document.documentElement.lang` in the browser.
- Translation goes in first so every new screen is written with keys.
- Decimal fields become text inputs with `inputMode="decimal"` and one parser, because a `type="number"` field follows the browser's language, not the app's.
- Notification text is a separate problem. Devices run a frozen alert worker (`ALERT_WORKER` in `build/service-worker-plugin.ts`) that builds the text in English, and replacing that file makes every device set up alerts again. So notifications stay in English until Phase 6, which replaces the worker once.

Phase 0a verified `use-intl` against React 19.3 and Vite 8 with a production build opened offline (`.claude/skills/verify-workout-tracker/features/language.md`).

**Routes and data on the device.** Existing athlete routes stay. New client routes: `/check-in`, `/profile`, `/invite/$token`. New coach routes: `/coach`, `/coach/clients/$clientId` with tabs for review, check-ins, training, programme and profile, and `/coach/clients/$clientId/weeks/$weekStart`. A coach route is an `index.tsx` in its folder, because a `coach.tsx` would be a layout around every page below it. Each is a file under `src/routes/` that sets `ssr: false` and points at a component under `src/pages/`, like the existing ones. The nav in `src/routes/__root.tsx` shows the coach entry only to users with a Coach profile. Enforcement is in tRPC.

Two rules that `main` already follows must hold for the new screens:

- Athlete data loads only through tRPC, in the browser. The root route has no loader and no `beforeLoad`, because the service worker's document is made for another address.
- The service worker stores nothing from `/api`. Check-ins and reviews therefore never reach Cache Storage.

Signing out already reloads the app, so no data of the account stays in memory. A failed session check does not sign anyone out, so a lost connection cannot interrupt a workout.

## Moving the backend to Effect

**What moves.** Everything under `src/server/` except `src/server/auth/`, the bodies of the tRPC procedures, and the two alert route handlers under `src/routes/api/`: about 5,000 lines of server code with about 2,900 lines of tests (`find src/server src/routes/api -name '*.ts' | xargs wc -l`, at `191a15b`).

**What stays.**

- tRPC as the transport. The React Query hooks and the offline outbox call it, and `src/lib/offline-workouts/sync.ts` reads `domainErrorCode` from its errors.
- Zod for inputs. `src/lib/schemas.ts` and `src/lib/workouts/contracts.ts` are shared with the forms and the offline code.
- `src/lib/workouts/` (state machine, current set, time). It is pure, runs in the browser for offline workouts, and must not pull Effect into the client bundle.
- Drizzle 0.44 on `pg`, the schema and the migrations. Drizzle's own Effect driver (`drizzle-orm/effect-postgres`) is installed from the 1.0 pre-release. Revisit it when Drizzle 1.0 is stable.
- Auth.js (`@auth/core`) and the session cookie code in `src/server/auth/`.

**Version and toolchain.** Effect 4, the long-term support line: 4.2.2 on npm on 2026-12-24. Its README asks for TypeScript 5.9 and Node 22.19 or newer. `package.json` already requires Node `^22.22.0`. The lockfile has TypeScript 5.8.3, so TypeScript moves in the foundation phase. The locked `typescript-eslint` 8.77.0 accepts TypeScript below 6.1 and stays.

**Shape.**

- One runtime in `src/server/effect/runtime.ts`. tRPC, sign-in and the alert handlers are all routes of one server build now (`src/routes/api/`). The `Db` service wraps the pool that `src/lib/db/index.ts` already creates, because Auth.js uses that pool too. I have not checked whether Vercel splits the routes into more than one function. Read the build output in E0a: each function would get its own runtime and pool.
- Phase E4 adds the alert layer, built lazily. `readAlertEnvironment` throws when keys are missing, which is a supported development setup, and that must not stop coaching calls. Until then the runtime provides `Db` only.
- `src/server/effect/trpc.ts`: one function that runs an Effect for a procedure and turns the outcome into a tRPC answer. Tagged domain errors keep today's `code` strings, so `domainErrorCode` reaches the browser unchanged. Defects and interruptions become a 500, because `sync.ts` blocks the offline queue for good on most 4xx answers.
- Database errors are mapped in one place: unwrap the driver error, turn a constraint violation into a typed error that carries the constraint's name, and replace every other message with a generic one, so SQL text and values never reach the browser.
- `Db` gives the pool-bound Drizzle client. `Db.transaction(effect)` opens a transaction and provides a separate `Tx` service to the inner Effect. Functions that must run inside a transaction or take a row lock require `Tx`. `Db` is never rebound, and `Db.run` inside a transaction is a defect, because it would miss the locks and the rollback. Code that deliberately writes outside the transaction (`pruneSubscription`) gets a named escape in Phase E4.
- Work that must happen after commit is sequenced after `Db.transaction` returns, never inside it.
- A transaction is uninterruptible once begun, and nesting one inside another is a defect. Drizzle 0.44 nests with savepoints, which would let a caught inner failure commit partial writes.
- Domain modules are plain functions that return Effects. `Context.Service` and `Layer` (the v4 names) are for something with a second implementation or an outside resource: `Db`, `Tx`, and the alert senders in Phase E4. Tests swap one of those instead of passing fake stores.
- A write requires `Tx`, and the outermost caller opens the transaction once. A check made before the transaction opens is only an early refusal. ADR 0012 has the rule and the lock order for Phase 2.
- Time comes from Effect's `Clock`, replacing the `now = new Date()` parameters.

**Rules while both styles exist.**

- New server modules are written in Effect.
- An existing module is converted in a PR of its own that changes no behaviour and no test assertion, just before the phase that needs it.
- Effect code may call an existing Promise function through `Effect.tryPromise`. Existing code runs an Effect only at a router or a route handler.
- `effect` is imported only under `src/server/`. `vite.config.ts` already fails the build when a file under `src/server/` reaches the browser. An ESLint rule covers a direct import of `effect` from anywhere else.

**What it buys.** Errors in the function types instead of per-router mappers. The `Subject` requirement checked by the compiler. Dependencies swapped by layer in tests. Timeouts and retry schedules for the alert senders.

**What it costs.** My estimate is about a week for the foundation and the first conversion, a slower first coaching phase while the patterns settle, and about three weeks for the engine. A coach or client sees none of it, which is why the engine waits until the pilot is running.

## Phases

Sizes: S is under a day, M is one to three days, L is about a week. Each phase is one PR, updates the project's verification skill with a feature file under `.claude/skills/verify-workout-tracker/features/`, and must leave the existing workout recipes passing.

Three facts about the deployment constrain every phase:

- A comment in `src/env.mjs` says Vercel previews share the live database. Never run a verification recipe against a preview: it would write test data into production. Recipes run against the disposable instance that `.claude/skills/verify-workout-tracker/scripts/verify.sh` starts, with `VERIFY_APP=build` when the service worker matters.
- Migrations are applied by hand with `npm run db:migrate`. Applying one to the live database is the owner's step, after the PR is reviewed and before it merges. A preview of that PR fails until then. The table drop of Phase 4b is the exception: it is applied after the deploy, in the order given there.
- Other threads change `main` while this plan runs. On 2026-12-24 one was still working on rest alerts (branch `fix/alert-resilience`). Rebase before each PR, and regenerate the migration after a rebase.

### Phase 0a: Translation foundation (M)

- Add `use-intl` and the two message files. Put the provider inside `Providers` in `src/components/providers.tsx`, and set `document.documentElement.lang` from the locale.
- Migration: `users.locale`, `users.time_zone`. A `preferences` router reads and stores both. The browser sends its time zone when it differs from the stored one.
- A language switch in the account menu, date and number formatting helpers, and the decimal parser.
- Move the strings of the shell, the nav, the account menu and the home page to keys, in English and European Portuguese.
- The test helpers in `src/test/` render with the English messages, so existing assertions on English text keep passing.

Acceptance:

- A user who picks Portuguese sees the shell and home page in Portuguese on every device they sign in on.
- With a production build (`VERIFY_APP=build`), the app opens offline in Portuguese after the user picked it online.
- Unit tests on the decimal parser accept "78,5" and "78.5" as 78.5 and reject "78,5,1".
- `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` pass.

### Phase 0b: Translate the screens a client uses (M)

The sessions list, the live workout and the template list. The load field on a set becomes a text input using the decimal parser. The template editor is translated in Phase 2 and Progress after the pilot.

Acceptance: no English string is visible on those screens in Portuguese; a set logged with "78,5" kg is stored as 78.5; the existing workout recipes pass.

### Phase E0a: Effect foundation (M)

- Add `effect` and upgrade TypeScript to 5.9 or newer.
- `src/server/effect/`: the runtime, `Db` and `Tx`, the tRPC bridge, database error mapping, shared tagged errors, and a test layer bound to `TEST_DATABASE_URL`.
- An ADR, and the ESLint rule that keeps `effect` under `src/server/`.
- Fix two faults in the current code, for every router. I read both in the published source of Drizzle 0.44.2 and have not reproduced them in the running app, so the first step is a failing test for each. Drizzle wraps driver errors in `DrizzleQueryError`: the Postgres `code` is only on its `cause`, and its message is the SQL text followed by the parameter values.
  - `isUniqueViolation` in `src/server/workouts/start-workout.ts` reads `code` from the wrapper, so it never matches and `ACTIVE_WORKOUT_EXISTS` is never returned. No test covers that path.
  - An unexpected database error reaches the browser with that message, and the global mutation handler in `src/components/providers.tsx` shows it in a toast. The tRPC error formatter must replace the message of any unexpected error with a generic one.

Acceptance:

- An integration test starts two workouts for one user at the same moment: one succeeds and the other gets `ACTIVE_WORKOUT_EXISTS`.
- A forced database failure in an existing procedure reaches the browser without SQL text or values.

- Integration tests for `Db.transaction` show that it commits on success; rolls back on a typed failure and returns that failure with its type; rolls back on a thrown defect; holds a `for update` lock until it ends; is not cut short when the calling fiber is interrupted; fails loudly when nested; and leaves the pool's client count unchanged after each case.
- A unit test shows that a unique violation becomes a typed error, and that an unknown database error reaches the caller with a generic message and status 500.
- `npm run build` succeeds, and the client bundle contains no `effect` code.

Stop rule: if E0a and E0b are not merged after eight working days, build Phase 1 in the current style and return to Effect after the pilot.

### Phase E0b: Convert the template router (M)

Move the operations of `src/server/api/routers/template.ts` into `src/server/templates/`: the reads as plain functions in `queries.ts`, the writes as functions that require `Tx` in `service.ts`, with one typed error that carries a `code`. The answers stay the same, except that the 404 of a missing template now carries that code. This is the proof of the foundation, because the router has transactions and Phase 2 needs it converted.

Acceptance: every template procedure returns the same responses as before; the typed error reaches the browser with its `domainErrorCode`; the template and workout recipes pass against a production build (`VERIFY_APP=build`), which shows that the runtime starts in a built server. On the Vercel preview, only a signed-out `template.getAll` is safe, because previews share the live database. It answers 401, which shows that the function loads there, not that the runtime starts. The owner sends it, since previews sit behind Vercel's sign-in.

E0a and E0b touch no screen, so they can run alongside 0a and 0b.

### Phase 1: Coaching relationship (L)

- Migration: `coach_profiles`, `coaching_relationships`, `coaching_consents`.
- `src/server/coaching/access.ts`: the only module that decides whether an actor may act on a client, and the only one that can build a `Subject`.
- `src/server/coaching/relationships.ts`: create, edit and cancel an invite, read it, accept with consent, end, re-invite.
- `src/server/api/trpc.ts`: `coachProcedure` and `coachClientProcedure`. The check in `coachClientProcedure` is only an early refusal, because the relationship can end before the write.
- Every coach write goes through one function in `access.ts`. It requires `Tx`, locks the relationship, builds the `Subject` and runs the write.
- Routers: `coach` and `coaching`.
- Screens: `/coach` client list with invite creation, `/coach/clients/$clientId` with a header and room for tabs, `/invite/$token`, a "your coach" card on the home page. Only the hash of a token is stored, so the copy button is there only right after a link is made. The list offers a new link instead.
- Sign-in: every caller posts to Google directly instead of opening the English page of Auth.js, and `/sign-in` shows a sign-in that failed.
- `scripts/make-coach.ts` to create a Coach profile by email. Emails are not unique, so it also needs the account id. `scripts/check-migrations.ts` finds a migration that Drizzle would skip.
- Two signed-in users for checks, a coach and a client, and a spare one. The verification skill seeds one user and `verify.sh login` signs that one in, so add a second seeded user and a way to sign in as either. The recipe `features/coaching.md` covers the whole flow in a browser. Playwright waits for Phase 6: every spec skips today, and nothing runs them.
- Remove the sign-in log line in `src/server/auth/config.ts` that prints the user's email.

Acceptance:

- A coach creates an invite with a start date and Check-in day, and gets a link that works once and expires after 14 days.
- A signed-out visitor to the link sees the coach's name, what will be shared and from which date, signs in with Google, ticks consent and accepts. The coach's list then shows the client as Active, with the account's name and email.
- Opened inside an in-app browser, the invite page tells the visitor to open it in Safari or Chrome.
- A client who already has an Active coach cannot accept a second invite, and a coach cannot accept their own.
- Either side can end the relationship, and the coach loses access on the next request. A re-invite accepted by the same client makes the same relationship Active again.
- The access test passes for every `coach.*` procedure against: signed out, solo user, the client themself, a coach with no relationship, a coach with an Invited one, a coach with an Ended one. Only the Active coach gets through.
- A solo user sees no change.

### Phase 2: Coached programme and training log (L)

- Migration: `workout_templates.coach_relationship_id`, and the three foreign-key changes on exercises.
- `exercise.delete` refuses an exercise that any template or workout uses. `exercise.update` refuses one that a template or workout of another account uses, except that its owner can always rename it.
- `coach.programme.*`: list and get for all of a client's templates; create, update, archive and restore for Coached ones.
- `template.update`, `archive` and `restore` refuse a Coached template while the relationship is Active.
- `startWorkout` locks the template row, as `template.update` already did. An update deletes and reinserts the exercise rows, so a coach saving while the client starts a workout could fail the start.
- A tie-breaker keeps exercises with equal positions in one order. That alone did not make such a template startable, because a workout refuses two exercises with the same number, so `startWorkout` now numbers them itself.
- `coach.training.log`: logged sets per template, exercise and Coaching week, listing each workout of the week, and counting the same sets that analytics count today (completed sets in Completed and Partial workouts).
- Screens: Programme and Training tabs under `/coach/clients/$clientId`. `TemplateForm` in `src/components/templates/template-form.tsx` already takes its values and its save handler as props, and the create and edit wrappers hold the API calls. The coach gets wrappers of its own. The exercise list becomes a prop of `TemplateForm`, so the coach's editor offers `coach.programme.exercises` and the athlete's keeps `api.exercise.getAll`. The template forms are translated here.
- Not in this phase: Prior set values from another template, which need João's yes and a PR of their own, and `template.exercises`, which goes with library scoping in Phase 6.
- A fixture of its own in the verification skill (`verify.sh seed coaching`) with workouts in earlier weeks, since a workout's start time is always now.

Acceptance:

- The coach creates a template for a client; the client sees it marked as from their coach, can start it, and cannot edit or archive it.
- The coach changes a set count while the client has an Active workout from that template. The Active workout is unchanged and the next one uses the new count.
- With the fixture, the Training tab shows one row per exercise and one column per Coaching week, with each set's load and reps, and two workouts of the same template in one week both appear.
- A coach calling a programme procedure with one client's id and another client's template id is refused, for their own other client and for another coach's client.
- Deleting a custom exercise that a template uses is refused, and the template is unchanged.
- After the relationship ends, the client can edit the template and the coach cannot read it.

### Phase 3: Client profile and Daily targets (M)

- Migration: `client_profiles`, `coach_notes`, `daily_targets`.
- `src/lib/coaching/weeks.ts`: pure functions with table tests. The tests include the reference sheet's dates (start Monday 27 July 2026, Check-in day Monday), and 00:30 Lisbon time on a Check-in day.
- `coaching.profile.get` and `updateIntake` for the client; `coach.clients.profile`, `updateNotes` and `setTargets` for the coach. Each mutation accepts only its own columns.
- Screens: an intake form after accepting an invite and at `/profile`; a Profile tab for the coach; next payment date in the coach's client list.

Acceptance: the client fills the intake and the coach sees it; the coach sets targets and a next payment date and the client sees the targets; the client never receives `coach_notes`, `plan_label` or `next_payment_date`; neither side can write the other's fields through the API; new targets leave an earlier week's targets as they were.

### Phase 4a: Daily and weekly check-in (L)

- Migration: `daily_checkins`, `weekly_checkins`.
- `src/lib/checkins/summary.ts`: pure functions with table tests, on top of `src/lib/coaching/weeks.ts` from Phases 2 and 3. The tests include the reference sheet's dates (start Monday 27 July 2026, Check-in day Monday), the last day of a week and the Check-in day itself, and a workout started at 00:30 Lisbon time on a Check-in day.
- `checkin` router: upsert a day, read a week, upsert the weekly check-in. `coach.checkins.week` and `range` for the coach.
- Screen: `/check-in`, built for a phone, showing today, the other days of the current week, and each value against its target. A card on the home page shows whether today is logged.

Acceptance:

- A client logs today's values in under a minute and can fill in a missed day of the current or previous week.
- Saving only some fields works, and saving again updates the same row.
- A date more than one day ahead of the server's date is rejected.
- On the Check-in day, the weekly form is filed under the week that ended the day before.
- The week view shows the same averages and weight change as a spreadsheet given the same numbers.
- The coach sees a client's week from the start date on, and nothing earlier. Another coach sees nothing.

This phase works online only. A failed save keeps the typed values on screen.

### Phase 4b: Body weight moves to the daily check-in (M)

- `checkin.saveDay` also takes a day from someone without a coach, but only today. `checkin.latestWeight` answers the caller's own latest weight and its date.
- A client with a coach types their weight in the check-in, and Progress links to it. Someone without a coach types it on Progress. Kilograms only, one weight per day.
- `progress.logBodyWeight` and `getBodyWeightHistory` are deleted, and `body_weight_logs` is dropped by a migration that fails if the table holds a row. `scripts/move-body-weight-logs.sql` moves the rows by hand in that case.
- Phases 4a and 4b are released together, in this order:
  1. From the Phase 4a commit, migrate. That applies everything up to `0010`, which the new code needs.
  2. Deploy 4a and 4b.
  3. From the Phase 4b commit, run `scripts/check-migrations.ts --before --only 0011_drop_body_weight_logs`. It fails unless the drop is the only migration left. Then migrate.

Acceptance: a weight typed in either place is the one that Home shows, with its date when it is not today's; the coach sees it from the start date on; someone without a coach can save today and nothing else of a check-in; the migration drops nothing while the table holds a row.

### Phase 5a: Weekly review (L)

- Migration: `weekly_reviews`.
- `src/server/reviews/`: build the review workspace (Week summary, the last eight weeks, training summary), save draft feedback, mark reviewed, reopen.
- `checkin` mutations refuse dates inside a reviewed week.
- Screen: `/coach/clients/$clientId/weeks/$weekStart`, showing this week against last week, the daily table, the weekly scores, each value against its target, the trend, the training log and the feedback box.

Acceptance:

- The review screen's numbers match the client's own week view.
- Marking a week that has not ended is refused.
- Marking reviewed blocks the client from editing that week, and reopening allows it again.
- If the client saves a day after the coach loaded the week, marking reviewed returns a conflict.
- Setting new targets while reviewing last week does not change last week's compliance.

### Phase 5b: Review inbox and client feedback (M)

- `/coach` becomes the Review inbox, grouped into ready for review, waiting for the client, and reviewed.
- The client gets a feedback card on the home page and a list of past reviews.

Acceptance: when a client's week ends, they appear under ready for review, or under waiting if the weekly check-in is missing; after the coach marks the week, the client sees the feedback.

### Phase 6: Pilot readiness (L)

- "Delete my account" for athletes. A session whose user row is gone is treated as signed out, the deleting device clears its local data, and a coach is refused with a clear message.
- Convert `routers/exercise.ts` to Effect, then scope the library. `exercise.getAll`, `search` and `getByMuscleGroup` return library exercises, the caller's own, and their Active coach's; a signed-out caller gets library exercises only. Template writes validate that each exercise is visible. The template editor takes names from the template itself, and the Progress picker includes exercises from the caller's own history, so names survive the end of a relationship. The coach's programme editor also lists that client's own exercises.
- Translate the two notifications. The server builds the title and the body in the user's language and sends them in a version 2 push payload. A new alert worker shows what it receives and still accepts version 1. Replace the frozen worker file once: the file under `public/` and the `ALERT_WORKER` name in `build/service-worker-plugin.ts`. Write the replacement steps into `docs/runbooks/rest-alerts.md`, which has none today. Every device then sets up alerts again from the account menu, which is cheapest before clients join.
- A privacy page in both languages, linked from the invite page and the Google consent screen.
- One Playwright spec for the whole weekly cycle with a coach and a client. Give Playwright a signed cookie, built with `encodeSessionToken` from `src/server/auth/session-cookie.ts`: every spec skips today unless `E2E_AUTH_READY` is set, and nothing sets it.
- The deployment checks under "Before any code".

Acceptance:

- Deleting a client's account removes their profile, check-ins, templates, workouts and relationship, and their other device is signed out on its next request.
- After that deletion, another user's templates and history that use one of the deleted user's custom exercises are unchanged.
- A client's exercise picker shows library exercises, their own and their coach's. It does not show another client's or another coach's.
- After a relationship ends, exercise names in the client's templates, history and Progress picker still show.
- Unit tests on the new worker show a version 2 notification with the server's text, and a version 1 notification as today.
- On a physical phone, an athlete who chose Portuguese sets up alerts again and receives a rest-finished alert in Portuguese. This check is the owner's: the verification skill cannot prove push delivery.
- The privacy page opens signed out in both languages.
- The full-cycle spec passes.

### After the pilot starts: the engine

| Phase | Modules | Lines | Size |
|---|---|---|---|
| E1 | The rest of `routers/progress.ts`, `workouts/progress-analytics.ts` | about 500 | M |
| E2 | `workouts/queries.ts`, `workouts/start-workout.ts`, the read and start procedures of `routers/session.ts` | about 700 | M |
| E3 | `workouts/command-service.ts`, `controller-service.ts`, `drizzle-stores.ts`, the hand-off procedures of `routers/device.ts` | about 1,300 | L |
| E4 | `alerts/*`, the push and readiness procedures of `routers/device.ts` | about 1,700 | L |
| E5 | `src/routes/api/rest-alerts/dispatch.ts`, `src/routes/api/push/ack.ts`, and removal of the old helpers | about 100 | S |

- E3 keeps the order of work inside a command: receipt lookup, lock, transition, the in-transaction hook, commit, then the after-commit publish. `command-service.integration.test.ts` and the offline recipe in the verification skill are the safety net.
- E4 preserves the delivery behaviour set by ADRs 0006 to 0008. Adding a retry or a timeout there is a separate decision.

## Order and parallel work

`(0a → 0b) ‖ (E0a → E0b) → 1 → 3 → 4a → 4b → 5a → 5b → 6 → pilot → E1 → E2 → E3 → E4 → E5`, with Phase 2 alongside 3 and 4a.

Phase 4a shows values against targets, so it follows Phase 3. Phases share `schema.ts` and the Drizzle migration journal, so a phase regenerates its migration after rebasing on main.

My estimate is about nine weeks of focused work for one developer to reach the pilot, and about three more for E1 to E5. Before the design review the estimate was seven; the difference is work the review showed was missing. Both figures are estimates from the phase sizes, not measurements, and exclude verification rounds.

## Before any code

1. Ask the coach behind the reference sheet whether they will pilot it, and for two more coaches' sheets. Compare their check-in columns with the fixed fields, and their programme tabs with what a template can hold: a template has no per-exercise note, and allows one entry per exercise and mode, so "1×5 heavy, then 3×8 back-off" of the same lift cannot be written.
2. Show the coach a mock of the review screen before Phase 5a is built.
3. Check the Google OAuth consent screen is published. In testing mode only listed test users can sign in.
4. Check the database and the server functions run in an EU region. Decide whether previews keep sharing the live database once clients' health data is in it.
5. Walk the invite flow on an iPhone from an Instagram link and a WhatsApp link, including installing the PWA and signing in again inside it, since the installed app does not share Safari's sign-in.

## Risks, by cost of being wrong

1. **A coach reads or changes data they should not.** This is health data. Mitigation: one access module, the `Subject` rules, and tests that vary both the relationship state and the owner of each object id. Detect early by writing those tests first in Phase 1.
2. **A transaction commits or rolls back when it should not.** Detect with the E0a integration tests, before any service depends on `Db.transaction`.
3. **Building for weeks before a coach commits.** Nine weeks is a long time without a user. Detect early with steps 1 and 2 above.
4. **Clients cannot get in.** In-app browsers, the separate sign-in inside an installed PWA on iPhone, and an unpublished OAuth app can each stop a pilot on day one. Detect with step 5 as soon as Phase 1 is deployed.
5. **The week and date rules are wrong.** Fixing them later means migrating real data. Detect with the table tests, and by keying rows on dates.
6. **A template cannot express the coach's programme.** That sends the coach back to the spreadsheet. Detect with step 1, before Phase 2.
7. **Effect delays the pilot.** Detect with the E0 stop rule.
8. **Migrating the workout engine breaks offline sync or device control.** That is why E2 to E4 wait for the pilot and change no test assertion.
9. **The check-in fields do not fit other coaches.** The fix is additive. Detect with step 1.
10. **Translation breaks offline opening.** Detect in the first hour of Phase 0a with a production build.
11. **The exercise picker resists reuse for the coach.** `exercise-selection-dialog.tsx` is 716 lines. Fallback is a separate coach picker, about two more days.
12. **Another thread's change to `main` collides with a phase.** Detect by rebasing before each PR and running the existing recipes again.

## Decisions

Settled by the owner on 2026-12-24:

1. **Exercise library.** An athlete sees library exercises, their own and their coach's. It ships in Phase 6, before a second coach joins. This replaces the decision of 2026-12-23 that custom exercises are visible to everyone.
2. **Sign-in.** Google only for the pilot.
3. **Coached templates.** The client cannot edit them while coached, and keeps them when the relationship ends.
4. **Check-in fields.** The reference sheet's fields, without the weigh-in time.
5. **Reviewed weeks.** Marking a week reviewed locks the client's entries for it.
6. **Coach accounts.** Created by script during the pilot.

The owner has not ruled on the decisions below. They are the planner's defaults, and the build follows them. The owner can change any of them before the phase that builds it.

Chosen by the planner for the move to Effect:

1. Effect 4.
2. tRPC stays as the transport.
3. Zod stays for inputs.
4. Drizzle stays on 0.44 behind `Db` and `Tx`.
5. New code first, and the workout and alert engine after the pilot starts. Migrating the engine first would move the pilot back by about three weeks.

Raised by the design review, with the planner's default:

1. **Prior set values across templates.** Today they come only from the same template, so the first workout of a new split shows no loads, even for the same lift. Default: when the template has no earlier result, fall back to the latest one for the same exercise, mode and set number. This changes a definition in `CONTEXT.md`, and it would ship in Phase 2.
2. **Per-exercise notes and repeated exercises in a template.** Default: add neither unless the other coaches' sheets use them. The reference sheet uses neither.
3. **Changing the start date or Check-in day after acceptance.** Decided in Phase 1: the start date changes only with a new invite, and the Check-in day never changes.

Raised by the recheck against `main`, with the planner's default:

1. **Translation library.** `use-intl`, in the browser only.
2. **Translated notifications.** Replace the frozen alert worker once, in Phase 6. Every device that has alerts must set them up again. The alternative is to leave notifications in English.

Already on `main`, so no longer in this plan: the alert setup is in the account menu, and signing out reloads the app.

## Terms to add to `CONTEXT.md`

Added in Phase 1: Coach, Client, Coaching relationship, Invite, Consent, Start date, Check-in day. Added in Phase 2: Coached template. Still to add: Client profile, Daily targets, Daily check-in, Weekly check-in, Coaching week, Weekly review, Week summary, Review inbox.

## ADRs this plan implies

- Coaching code reaches athlete data only with a `Subject` built by one relationship check, and athlete routers never take a client id. Written: ADR 0013.
- The athlete owns templates and check-ins; a coach edits Coached templates through the relationship. Written for templates: ADR 0015.
- Coaching weeks derive from the Check-in day, check-in rows are keyed by the local date the client sends, and Daily targets are dated.
- A Weekly review locks its week; the Week summary is computed, not stored.
- Translation uses `use-intl` in the browser, without locale routes, and the server writes notification text.
- Server code runs in Effect behind tRPC; Zod inputs, Drizzle and the pure workout logic stay.
- The exercise library is scoped to library exercises, the athlete's own and their coach's, and an exercise in use cannot be deleted.

## If it had to ship in half the time

- Postpone Effect: skip E0a and E0b and write the coaching code in the current style.
- Skip Phase 0b and translate only the new screens and the live workout.
- Leave notifications in English and keep the frozen alert worker.
- Skip the client intake form; the coach fills the profile.
- Skip the training log grid; the coach reads the client's workout history instead.
- Skip Phase 4b and accept two places to log weight during the pilot.
- Skip Phase 5b; the coach opens each client from the list.
- Leave account deletion and library scoping to a script and a later release, since the pilot has one coach.
