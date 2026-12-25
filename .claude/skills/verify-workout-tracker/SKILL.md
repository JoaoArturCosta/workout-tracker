---
name: verify-workout-tracker
description: Launch a disposable Workout Tracker (TanStack Start web app with its own Postgres, signed-in user and fixture template), drive it with agent-browser, and capture proof. Use when verifying, screenshotting or reproducing any behavior in this repo's UI - templates, live workout sessions, rest timer, offline sync, device control, progress, coaching invites, the client list, a coach's programme and training log, client profiles, Daily targets, check-ins, weekly reviews, body weight, sign-in, account deletion.
---

# Verify Workout Tracker

The user-facing surface is the web UI (`/`, `/templates`, `/sessions`, `/sessions/<id>`, `/progress`, `/coach`, `/coach/clients`, `/coach/clients/<id>`, `/coach/clients/<id>/weeks/<date>`, `/profile`, `/check-in`, `/feedback`, `/invite/<token>`, `/delete-account`, `/sign-in`). One script gives you a disposable instance: its own Postgres cluster, seeded users, a local QStash stand-in and `vite dev`. It never reads or writes the database in `.env.local`.

Load the `agent-browser` skill first, then read [features/README.md](features/README.md) and the file for the feature you are proving. Domain words (Current set, Partial, Controlling device) are defined in `CONTEXT.md`.

## Launch

From the repo root, with `node_modules` present (`npm ci` if not) and Postgres binaries on `PATH` (`initdb`, `pg_ctl`, `psql`):

```bash
.claude/skills/verify-workout-tracker/scripts/verify.sh up
```

It is ready when the last line is `READY http://localhost:3400`. That line comes after migrations, `npm run db:seed`, the fixture, route compilation, and a signed-in API read. First launch in a checkout takes about 30 s, later ones about 10 s. If launch fails it cleans up and keeps its logs in the evidence directory.

Then, **in every new shell**:

```bash
eval "$(.claude/skills/verify-workout-tracker/scripts/verify.sh env)"   # sets V, BASE, EVIDENCE, APP_LOG, QSTASH_LOG, ab() and answer()
$V login "$AB_SESSION"                                                  # once: signs the browser session in, opens /sessions
```

| Resource | Value | Isolation |
| --- | --- | --- |
| Slot | `VERIFY_SLOT=0..99`, default 0 | Parallel runs need different slots **and** different checkouts |
| App / Postgres / QStash stub | ports 3400 / 55400 / 56400 + slot | Launch refuses a busy port |
| State | `$TMPDIR/verify-workout-tracker-<slot>` | Removed by `down` |

`VERIFY_ALERTS=off $V up` launches without QStash and VAPID keys, like an ordinary dev setup. It refuses if a `.env` file sets them. It does not work with `VERIFY_APP=build`: production requires the keys.

`VERIFY_APP=build $V up` builds the app and serves the production build, the only one with a service worker. Use it to prove offline opening, updates and response headers. `vite dev` registers no worker.

`$V update` then builds the checkout again and serves it as a second version, with the same address and database.

Use one checkout per instance: a build replaces `.output`, which another instance could be serving.

**What is stood in for.** Google sign-in: `login` sets a session cookie signed with the run's own secret. QStash: publishes go to `scripts/qstash-stub.mjs`, which records them and never calls back. Everything else is the real app.

## Doctor

Read-only. Run it first whenever something looks off:

```bash
$V doctor
```

It checks that the app, stub and database are the ones this run started, that every migration is applied, and that a signed-in API call returns the fixture. It also prints the commit under test. Any `FAIL` line means stop driving; run `down` then `up`.

## Drive

`ab` is `agent-browser` bound to this slot's session. Prefer roles and names, then `data-testid`:

```bash
ab find role checkbox click --name "Complete Bench Press set 1"
ab find label "Weight" fill 60
ab get text '[data-testid=workout-header]'
```

- **Stop at the first failed step.** Run journeys in a `bash` script with `set -eo pipefail`. Later steps on the wrong page each burn a 25 s timeout.
- **Confirms are part of the page.** Ending, discarding, replacing, finishing and taking over ask in an `alertdialog`. Follow the click with `answer "<button>"`, or `answer "<button>" b` for another session's function. The answer to no is `Cancel`.
- **A closed select keeps its options in the page.** Wait for a visible one: `ab wait 500`, then `ab find role option click --name "Day 3" --exact`.
- **`wait` does not accept `xpath=`** (`click` and `get` do). Wait on text, CSS or `--fn`.
- **Toasts cover the top-right nav links for about 4 s.** Navigate with `ab open $BASE/...` right after a mutation.
- **Second device:** `$V login "$AB_SESSION-b"`, then `agent-browser --session "$AB_SESSION-b" ...`. Each session is a separate device id.
- **Another person:** `$V login "$AB_SESSION-coach" carla` signs in the coach. `ines` and `sam` are the others, and `vera` is the default. Give each person a session of their own.
- **A client with a history:** `$V seed coaching`, once on a baseline instance, makes Carla the coach of Ines, with templates and five weeks of workouts. `features/coaching-programme.md` expects it. `$V seed review` on top of it adds eight weeks of check-ins and reviews for `features/weekly-review.md`. `$V seed inbox` is for a baseline instance too, and gives Carla three clients for `features/review-inbox.md`.
- **Start from a fresh session after changing code.** A production build registers `/sw.js`, which caches scripts. `down` closes this session and those named after it with `-b`, `-coach`, `-client`, `-spare`, `-visitor` and `-in-app`.

- **Wait for the save, not only the screen.** `$V expect "<one-value query>" "<value>"` polls the database for up to 10 s and fails if the value never arrives. Use it after each mutation.
- **A menu or dialog that will not close** means headless Chrome stopped painting, so its exit animation cannot end. `ab screenshot` forces a frame and clears it.
- **Do not close the session mid-workout.** The next browser is a new device and sees the workout read-only.

## Evidence

Everything goes to `$EVIDENCE` (`.verify/evidence/<run>/`, git-ignored). Use absolute paths, which `$EVIDENCE` is.

```bash
ab screenshot "$EVIDENCE/<feature>-<step>.png"
ab snapshot > "$EVIDENCE/<feature>-<step>.aria.txt"
$V sql "select status, revision from workout_sessions order by start_time" | tee "$EVIDENCE/<feature>-db.txt"
```

A proof must:

- go through the UI a user touches; `sql` is for reading results, never for producing them;
- show the action and the state it caused, not only the last screen;
- confirm the stored rows. The workout page updates optimistically, so **the screen alone does not prove a save**;
- include `$QSTASH_LOG` when rest scheduling matters.

Not provable here: the real Google flow, push delivery, and alert presentation. Those need the physical-device checks in `docs/runbooks/rest-alerts.md`.

## Cleanup

```bash
$V down
```

Closes this slot's browser sessions, stops only the process groups this run started, and deletes the state directory. It copies the logs into `$EVIDENCE` first, and never deletes evidence.
