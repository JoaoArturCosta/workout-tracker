# Progress and history

An athlete reviews ended workouts, totals and per-exercise figures, and logs body weight. Reps and Duration results stay separate.

## Sub-features

- `prog-totals` counts ended workouts, Duration sets and seconds.
- `prog-history` lists ended workouts and opens one read-only.
- `prog-analytics` shows estimated 1RM and volume for a Reps exercise.
- `prog-weight` logs body weight and shows it on Home.
- `prog-failed-save` says that a save failed, without database details.

## How to get to it (user POV)

- `Progress` in the nav, or Home, `View Progress`.
- `Back to history` on an ended workout.
- `Workout history` in the sessions list, for `prog-history` only.

## Driving it with agent-browser

Preconditions:

- Exactly one ended workout with Bench Press 62.5 kg x 8 and Planks 45 s. Run `log-workout.md` through **Finish** on a fresh instance.

- **Totals.** Open Progress. It shows 1 ended workout, 1 Duration set and 45 seconds, and the history card reads `500 kg Reps volume` and `1 Duration sets · 45s`.

  ```bash
  ab open $BASE/progress; ab wait --text "500 kg Reps volume"; ab wait --text "1 Duration sets · 45s"
  ab screenshot "$EVIDENCE/prog-totals.png"; ab snapshot > "$EVIDENCE/prog-totals.aria.txt"
  ```

- **Analytics.** Choose `Bench Press`. `Load × reps volume` reads `500 kg` and an estimated 1RM appears.

  ```bash
  ab click 'xpath=//button[@role="combobox"][.="Choose an exercise"]'
  ab find role option click --name "Bench Press" --exact
  ab wait --text "Estimated 1RM"; ab wait --text "Load × reps volume"; ab screenshot "$EVIDENCE/prog-analytics.png"
  ```

- **Open history.** Choose the history card. The workout opens with `Back to history`, no `Workout options`, and disabled checkboxes.

  ```bash
  ab find role link click --name "View Verify Push Day session details"; ab wait --text "Back to history"
  ab wait --fn "!document.querySelector('[data-testid=workout-actions]') && [...document.querySelectorAll('[role=checkbox]')].every(c=>c.disabled)"
  ab screenshot "$EVIDENCE/prog-history.png"
  ```

- **Body weight.** Enter 80.5 and choose `Log`. The toast reads `Body weight logged`, and Home shows `80.50 kg`.

  ```bash
  ab open $BASE/progress; ab wait '#body-weight'; ab fill '#body-weight' 80.5
  ab find role button click --name "Log" --exact; ab wait --text "Body weight logged"
  ab open $BASE/; ab wait --text "80.50 kg"; ab screenshot "$EVIDENCE/prog-weight.png"
  $V sql "select weight, unit from body_weight_logs" | tee "$EVIDENCE/prog-weight-db.txt"
  ```

- **Failed save.** Hide the table, enter 81.25 and choose `Log`. The toast reads `Something went wrong. Please try again.` and the page shows no SQL. The app log names the failed query and holds no weight. Put the table back: the same weight is saved.

  ```bash
  ab open $BASE/progress; ab wait '#body-weight'
  $V sql "alter table body_weight_logs rename to body_weight_logs_hidden"
  ab fill '#body-weight' 81.25; ab find role button click --name "Log" --exact
  ab wait --text "Something went wrong. Please try again."; ab screenshot "$EVIDENCE/prog-failed-save.png"
  ab wait --fn "!/Failed query|insert into|params/.test(document.body.innerText)"
  $V sql "alter table body_weight_logs_hidden rename to body_weight_logs"
  grep -A6 "tRPC failed" "$APP_LOG" | tee "$EVIDENCE/prog-failed-save-log.txt" | grep "insert into"
  ! grep -q "81.25" "$APP_LOG"
  ab open $BASE/progress; ab wait '#body-weight'; ab fill '#body-weight' 81.25
  ab find role button click --name "Log" --exact; ab wait --text "Body weight logged"
  $V expect "select count(*) from body_weight_logs where weight = 81.25" 1
  ```

## Gotchas

- `prog-failed-save` is the one recipe that changes the database with `sql`: it causes the failure, not the result. If it stops halfway, rename the table back or run `down`.
- The `Weight` label exists here and on the workout page. Use `#body-weight` here.
- Pages cache results for minutes, but ending a workout or logging a weight refreshes them, also through a nav link. Changes made with `sql` need `ab open`.
- The `Timeframe` picker filters the history list and all four totals. It starts at `Month`; `All time` shows everything. `Ended workouts` reads `50+` when there are more than the 50 it lists.
