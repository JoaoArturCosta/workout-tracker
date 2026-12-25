# Log a workout

An athlete starts a workout from a template, records each set, rests between sets, and ends with a Completed, Partial or Discarded workout.

## Sub-features

- `log-start` starts a workout from a template.
- `log-complete` saves a set's weight and reps or seconds, and moves Current on.
- `log-rest` counts down rest after a non-final set and can be skipped.
- `log-undo` returns the last completed set to pending.
- `log-skip` skips the Current set.
- `log-finish` confirms on the last set and ends the workout.
- `log-prior` prefills values from the last workout of the same template.
- `log-open` opens a pending set on the first tick and completes it on the second.
- `log-end` ends early as Partial.
- `log-discard` discards the workout and hides it from history.
- `log-home` starts a template from Home, and asks first when a workout is Active.
- `log-replace` ends the Active workout when another starts, after asking.
- `log-rest-local` counts down rest without alert keys.

## How to get to it (user POV)

- `Sessions` in the nav, then `Start` on a template card.
- Home, `Start New Workout`, which opens the sessions list.
- Home, the play icon on a template, which starts it directly.
- `Resume` on the `Active workout` banner in the sessions list.

## Driving it with agent-browser

Preconditions:

- Baseline state, with no Active workout.

- **Start.** Choose `Start` on `Verify Push Day`. The header reads `0/3 sets` and `Active`.

  ```bash
  START='xpath=//h3[.="Verify Push Day"]/ancestor::div[contains(@class,"border")][1]//button'
  ab open $BASE/sessions; ab wait --text "Verify Push Day"
  ab click "$START"; ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  ```

- **Complete a set.** Enter 60 and 10, then tick the set. The row reads `60 kg · 10 reps`, the header `1/3 sets`.

  ```bash
  ab find label "Weight" fill 60; ab find label "Reps" fill 10
  ab find role checkbox click --name "Complete Bench Press set 1"
  ab wait --text "60 kg · 10 reps"; ab wait --text "1/3 sets"
  $V expect "select count(*) from session_sets where status = 'Completed'" 1
  ```

- **Rest survives a reload.** The `Rest period` card counts down from 1:00, and is still there after reloading. One `Scheduled` row is stored and the stub log has a publish with a delay near `60s`.

  ```bash
  ab reload; ab wait '[data-testid=rest-timer]'; ab screenshot "$EVIDENCE/log-rest.png"
  $V sql "select status, qstash_message_id is not null as published from rest_periods" | tee "$EVIDENCE/log-rest-db.txt"
  grep '"delay":"' "$QSTASH_LOG"
  ```

- **Skip rest.** Choose `Skip rest`. The card disappears and the row becomes `Cancelled`.

  ```bash
  ab find role button click --name "Skip rest"
  ab wait --fn "!document.querySelector('[data-testid=rest-timer]')"
  $V expect "select string_agg(status::text, ',') from rest_periods" Cancelled
  ```

- **Undo.** Choose `Undo last completion`. The header returns to `0/3 sets`.

  ```bash
  ab find role button click --name "Undo last completion"; ab wait --text "0/3 sets"
  $V expect "select count(*) from session_sets where status = 'Completed'" 0
  ```

- **Skip a set.** Open the Current set's options and choose `Skip set`. The row reads `Skipped` and set 2 becomes Current.

  ```bash
  ab find role button click --name "Bench Press set 1 options"
  ab wait '[role=menuitem]'; ab find role menuitem click --name "Skip set"; ab wait --text "Skipped"
  ab screenshot "$EVIDENCE/log-skip.png"; ab wait --fn "!document.querySelector('[role=menu]')"
  $V expect "select count(*) from session_sets where status = 'Skipped'" 1
  ```

- **Finish.** Complete the remaining sets. The last tick asks `Complete this workout?`. `Back to history` appears and the header reads `2/3 sets` and `Partial`, because one set was skipped.

  ```bash
  ab find label "Weight" fill 62.5; ab find label "Reps" fill 8
  ab find role checkbox click --name "Complete Bench Press set 2"; ab wait --text "Set 1 of 1"
  $V expect "select count(*) from session_sets where status = 'Completed'" 1
  ab find label "Seconds" fill 45; ab find role checkbox click --name "Complete Planks set 1"
  answer "Complete"; ab wait --text "Back to history"
  ab screenshot "$EVIDENCE/log-finish.png"; ab snapshot > "$EVIDENCE/log-finish.aria.txt"
  $V sql "select e.exercise_name, s.set_number, s.status, s.external_load_kg, s.actual_reps, s.actual_seconds from session_sets s join session_exercises e on e.id = s.session_exercise_id order by e.order_index, s.set_number" | tee "$EVIDENCE/log-finish-db.txt"
  ```

- **Prior values.** Start the same template again and select set 2. `Prior set values` shows `62.5 kg · 8 reps` and the weight field holds `62.5`. Set 1 shows `No prior completed set matches.` because it was skipped.

  ```bash
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  ab wait --url "**/sessions/*-*"; ab wait --text "No prior completed set matches."
  ab click '[data-testid=set-row-2] [role=button]'; ab wait --text "62.5 kg · 8 reps"
  ab get value '[data-testid=set-inline-editor] input'
  ```

- **Tick a closed set.** Type 9 reps on set 2, choose set 1, then tick set 2. The first tick only opens set 2, showing `62.5` and `9`, and stores nothing. The second stores what it shows.

  ```bash
  ab fill '[data-testid=set-row-2] [id$=-actual-value]' 9
  ab click '[data-testid=set-row-1] [role=button]'; ab wait '[data-testid=set-row-1] [data-testid=set-inline-editor]'
  ab find role checkbox click --name "Complete Bench Press set 2"; ab wait '[data-testid=set-row-2] [data-testid=set-inline-editor]'
  ab get value '[data-testid=set-row-2] [id$=-external-load]' | grep -qx 62.5; ab get value '[data-testid=set-row-2] [id$=-actual-value]' | grep -qx 9
  ab screenshot "$EVIDENCE/log-open.png"; ab wait 1000; ab wait --text "0/3 sets"
  $V expect "select count(*) from session_sets s join session_exercises e on e.id = s.session_exercise_id join workout_sessions w on w.id = e.session_id where w.status = 'Active' and s.status = 'Completed'" 0
  ab find role checkbox click --name "Complete Bench Press set 2"; ab wait --text "62.5 kg · 9 reps"
  $V expect "select s.external_load_kg::float || 'x' || s.actual_reps from session_sets s join session_exercises e on e.id = s.session_exercise_id join workout_sessions w on w.id = e.session_id where w.status = 'Active' and s.status = 'Completed'" 62.5x9 | tee "$EVIDENCE/log-open-db.txt"
  ```

- **End early.** Choose `Workout options`, then `Complete`, and confirm. The header reads `Partial`.

  ```bash
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Complete"
  answer "Complete"; ab wait --text "Back to history"
  ```

- **Discard.** Start again, choose `Workout options`, then `Discard`, and confirm. The badge reads `Discarded`. History lists two workouts, not three.

  ```bash
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Discard"
  answer "Discard"; ab wait --text "Discarded"
  ab open $BASE/sessions; ab wait --fn "[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('Partial')).length===2"
  ab screenshot "$EVIDENCE/log-history.png"
  $V sql "select status from workout_sessions order by start_time" | tee "$EVIDENCE/log-discard-db.txt"
  ```

- **Start from Home.** Choose the play icon beside `Verify Push Day`. With no Active workout it starts at once.

  ```bash
  ab open $BASE; ab wait '[aria-label="Start Verify Push Day"]:not([disabled])'
  ab click '[aria-label="Start Verify Push Day"]'
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  $V expect "select count(*) from workout_sessions where status = 'Active'" 1
  ```

- **Replace an Active workout.** The steps above stored four workouts. Choose the same icon again. It asks `Verify Push Day is still active. End it and start this workout?`. Cancel changes nothing. `End and start` starts a new workout and ends the unfinished one as `Partial`.

  ```bash
  ab open $BASE; ab wait '[aria-label="Start Verify Push Day"]:not([disabled])'
  ab click '[aria-label="Start Verify Push Day"]'; answer "Cancel"; ab wait 1000
  $V expect "select count(*) from workout_sessions" 4
  ab click '[aria-label="Start Verify Push Day"]'; answer "End and start"
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  $V expect "select count(*) from workout_sessions" 5
  $V expect "select status || ' ' || completed from workout_sessions order by start_time desc offset 1 limit 1" "Partial false"
  $V sql "select status, completed from workout_sessions order by start_time" | tee "$EVIDENCE/log-replace-db.txt"
  ```

- **Replace from the sessions list.** `Start` there asks the same question. Cancel changes nothing.

  ```bash
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  answer "Cancel"; ab wait 1000
  $V expect "select count(*) from workout_sessions" 5
  ```

- **Rest without alert keys.** Needs its own launch, on the dev server (a production build refuses to start without the keys): `$V down`, `VERIFY_ALERTS=off $V up`, then `env` and `$V login "$AB_SESSION"` again. Run Start and Complete a set. The rest card stays after a reload, one row is `Scheduled`, and nothing is published.

  ```bash
  ab reload; ab wait '[data-testid=rest-timer]'; ab screenshot "$EVIDENCE/log-rest-local.png"
  $V sql "select status, qstash_message_id is not null as published from rest_periods" | tee "$EVIDENCE/log-rest-local-db.txt"
  ```

## Gotchas

- The workout page renders read-only first. Wait for `[data-testid=set-inline-editor]` before typing.
- Reloading or opening a menu while a save is still syncing can close the menu or publish the rest twice. Use `$V expect` first, as above.
- `Workout history` renders before templates load. Wait for the template name, not that heading.
- Every template card has a button named just `Start`. Scope the click to the card.
- Home and the sessions list both ask before ending an Active workout, with the same text.
