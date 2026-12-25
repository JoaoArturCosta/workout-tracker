# Keep what a coach writes for themself in its own table

A coach's private notes, plan name and next payment date live in `coach_notes`. What the client writes about themself lives in `client_profiles`, and the Daily targets, which both read, in `daily_targets`. All three belong to one Coaching relationship. We rejected one `client_profiles` table with columns for both writers: "never sent to the client" would then be a rule for every query to remember, and here it follows from the table a query reads. `getOwnProfile` in `src/server/coaching/profiles.ts` is the client's read, and it must never touch `coach_notes`, not even to answer whether there is a note.

## Who owns what

- **The relationship owns the intake, not the client's account.** A new coach starts with an empty profile, because the client agreed to share those answers with one coach. When the same coach invites the client again, the profile, the notes and the targets come back.
- **After the relationship ends** the rows stay and nobody can read them in the app. They are deleted with the client's account.
- **A client's save goes through `writeAsClient`,** which locks every relationship of that person before it writes, so a save cannot land after the coaching ended. It hands on a null membership for someone without an Active coach. It takes `ctx.self`, a sealed id that only `protectedProcedure` makes, from the session. A procedure that passes an id from its input does not compile.

## Daily targets have a date

- A row holds all targets from the first day of one Coaching week, until a later row. A week is judged by the row in force on its first day, so a change today does not rewrite an earlier week.
- Only this week and the next can be set. The server works out both days from the relationship's time zone and Check-in day, and refuses any other with `TARGETS_WEEK_PASSED`. The browser does no week arithmetic.
- **So the Check-in day cannot change after the first acceptance.** With another day, the stored rows would no longer start where a week starts. A feature that changes it must move `daily_targets` in the same transaction.
- The last save wins. The notes and the intake are saved field by field: the page sends only what was typed, so one left open on another device does not undo a newer text. Targets are saved whole, because a row is all that holds for its week.

## Health data stays out of the logs and off the device

- `src/lib/coaching/limits.ts` builds the input schemas and the SQL checks of the numbers and dates, so Postgres does not refuse what the input accepted. This matters because a failed check prints the whole row in the Postgres log.
- No health field is an enum: a failed output schema would print the value. No column that holds health text is `not null`.
- The browser keeps these answers in memory only while the page is open, and never stores a draft.

## What this does not catch

- A failed check or `not null` still prints the row in the Postgres log. A mistake in the code or SQL typed by hand can cause one.
- With statement logging on, a normal save can put the client's text in the Postgres log too. `log_statement`, `log_min_duration_statement` and `log_parameter_max_length` decide that, not this repository. Read them on the live database before a coaching migration.
- `writeAsClient` does not hold back a first invite, because its row names no client until it is accepted. That is harmless for the intake, which needs an Active coach.
- Changing hidden data proves the answers of queries, of `invite.read` and of a client's own saves. Mutations on these tables must answer `{ ok: true }`, and the harness lists them in `WRITES`. Every other coaching mutation is in `NOT_IN_WRITES` with a reason, and nobody looks in its answer for a value derived from hidden data.
- The harness counts a new router as coaching. Adding it to `ATHLETE_ROUTERS` takes it out of the strict rules.
- A client who accepts the same coach again in another time zone can reopen a week that had passed, for the hours between the two zones.
- A test run that crosses midnight where a Coaching week starts can fail. Run it again.
