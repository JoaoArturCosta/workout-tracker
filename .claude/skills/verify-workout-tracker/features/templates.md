# Workout templates

An athlete builds reusable workouts from ordered exercises, each in Reps or Duration mode, then edits, copies or archives them.

## Sub-features

- `tpl-create` creates a template with an exercise from the library.
- `tpl-failed-save` keeps the dialog open and stores nothing when a save fails.
- `tpl-edit` adds an exercise, reorders, and switches one to Duration.
- `tpl-duplicate` copies a template to the next day.
- `tpl-gone` refuses to archive a template that another device archived first.
- `tpl-archive` marks a template Archived and hides it from new workouts.
- `tpl-restore` brings an archived template back.

## How to get to it (user POV)

- `Templates` in the nav.
- Home, `Create Template` or `View All`.

## Driving it with agent-browser

Preconditions:

- Baseline state. No template is named `Verify Pull Day`.

- **Create.** Choose `Create template`, name it, add `Pull-ups`, and submit. The toast reads `Template created` and the card appears under Day 1.

  ```bash
  ab open $BASE/templates; ab wait --text "Verify Push Day"
  ab find role button click --name "Create template"; ab wait '#template-name'
  ab fill '#template-name' "Verify Pull Day"
  ab find role button click --name "Add exercise"
  ab find placeholder "Search exercises..." fill "Pull-ups"
  ab wait --fn "[...document.querySelectorAll('[role=dialog] h4')].map(e=>e.textContent).join()==='Pull-ups'"
  ab click 'xpath=//h4[.="Pull-ups"]'; ab wait --text "1. Pull-ups"
  ab wait --fn "document.querySelectorAll('[role=dialog]').length===1"
  ab find role button click --name "Create template" --exact; ab wait --text "Template created"
  ab wait --fn "document.querySelectorAll('[role=dialog]').length===0"
  ab wait --text "Verify Pull Day"
  ```

- **A save that fails.** Open `Edit`, add `Pull-ups` a second time, and save. The server refuses the same exercise and mode twice, the toast reads `Something went wrong. Please try again.`, and the dialog keeps both rows. The template still has one exercise. Phase 2 of `coach-mvp-plan.md` replaces this toast with one that names the problem.

  ```bash
  CARD='xpath=//*[@data-slot="card"][.//*[text()="Verify Pull Day"]]'
  ab click "$CARD//button[@aria-label=\"Edit\"]"; ab wait --text "1. Pull-ups"
  ab find role button click --name "Add exercise"
  ab find placeholder "Search exercises..." fill "Pull-ups"
  ab wait --fn "[...document.querySelectorAll('[role=dialog] h4')].map(e=>e.textContent).join()==='Pull-ups'"
  ab click 'xpath=//h4[.="Pull-ups"]'; ab wait --text "2. Pull-ups"
  ab wait --fn "document.querySelectorAll('[role=dialog]').length===1"
  ab find role button click --name "Save changes"; ab wait --text "Something went wrong. Please try again."
  ab wait --text "2. Pull-ups"; ab screenshot "$EVIDENCE/tpl-failed-save.png"
  $V expect "select count(*) from template_exercises te join workout_templates t on t.id = te.template_id where t.name = 'Verify Pull Day'" 1
  ab press Escape; ab wait --fn "document.querySelectorAll('[role=dialog]').length===0"
  ```

- **Edit.** Open `Edit`, add `Side Plank`, move it up, switch it to Duration with a 40 s target, and save. The toast reads `Template updated`. Stored order is Side Plank (Duration, 40), then Pull-ups (Reps).

  ```bash
  CARD='xpath=//*[@data-slot="card"][.//*[text()="Verify Pull Day"]]'
  ab click "$CARD//button[@aria-label=\"Edit\"]"; ab wait --text "1. Pull-ups"
  ab find role button click --name "Add exercise"
  ab find placeholder "Search exercises..." fill "Side Plank"
  ab wait --fn "[...document.querySelectorAll('[role=dialog] h4')].map(e=>e.textContent).join()==='Side Plank'"
  ab click 'xpath=//h4[.="Side Plank"]'; ab wait --text "2. Side Plank"
  ab wait --fn "document.querySelectorAll('[role=dialog]').length===1"
  ab click 'xpath=(//button[@aria-label="Move exercise up"])[2]'; ab wait --text "1. Side Plank"
  ab click 'xpath=(//label[.="Mode"]/following-sibling::div//button)[1]'
  ab find role option click --name "Duration"; ab wait 'input[name="exercises.0.targetSeconds"]'
  ab fill 'input[name="exercises.0.targetSeconds"]' 40; ab screenshot "$EVIDENCE/tpl-edit.png"
  ab find role button click --name "Save changes"; ab wait --text "Template updated"
  ab wait --fn "document.querySelectorAll('[role=dialog]').length===0"
  $V sql "select te.order_index, e.name, te.mode, te.target_seconds from template_exercises te join exercises e on e.id = te.exercise_id join workout_templates t on t.id = te.template_id where t.name = 'Verify Pull Day' order by 1" | tee "$EVIDENCE/tpl-edit-db.txt"
  ```

- **Duplicate.** Choose `Duplicate`, then the `Day 2` tab. `Verify Pull Day (Copy)` is there.

  ```bash
  ab wait --text "40 sec"; ab click "$CARD//button[@aria-label=\"Duplicate\"]"; ab wait --text "Template duplicated"
  ab find role tab click --name "Day 2"; ab wait --text "Verify Pull Day (Copy)"
  ```

- **Archived elsewhere.** A second device archives the copy. The first still shows it as active, so choose `Archive` there. A toast appears, and the stored time of archiving does not change. The second device then restores the copy.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  COPY='xpath=//*[@data-slot="card"][.//*[text()="Verify Pull Day (Copy)"]]'
  $V login "$AB_SESSION-b"; b open $BASE/templates; b wait --text "Verify Pull Day"
  b find role tab click --name "Day 2"; b wait --text "Verify Pull Day (Copy)"
  ab wait --fn "!document.querySelector('.toast')"
  b click "$COPY//button[@aria-label=\"Archive\"]"; b wait '[aria-label="Restore"]'
  AT="$($V sql "select archived_at from workout_templates where archived_at is not null")"
  ab click "$COPY//button[@aria-label=\"Archive\"]"; ab wait '.toast'; ab screenshot "$EVIDENCE/tpl-gone.png"
  [[ "$($V sql "select archived_at from workout_templates where archived_at is not null")" == "$AT" ]]
  $V expect "select count(*) from workout_templates where archived_at is not null" 1
  b click '[aria-label="Restore"]'; b wait --fn "!document.querySelector('[aria-label=Restore]')"
  $V expect "select count(*) from workout_templates where archived_at is not null" 0
  ab open $BASE/templates; ab wait --text "Verify Pull Day"
  ab find role tab click --name "Day 2"; ab wait --text "Verify Pull Day (Copy)"
  ```

- **Archive.** Choose `Archive` on the copy. Its card stays on Day 2 with an `Archived` badge and only a `Restore` button. The sessions list no longer offers it.

  ```bash
  COPY='xpath=//*[@data-slot="card"][.//*[text()="Verify Pull Day (Copy)"]]'
  ab click "$COPY//button[@aria-label=\"Archive\"]"; ab wait '[aria-label="Restore"]'
  ab screenshot "$EVIDENCE/tpl-archive.png"
  $V sql "select name, archived_at is not null as archived from workout_templates order by 1" | tee "$EVIDENCE/tpl-archive-db.txt"
  ab open $BASE/sessions; ab wait --text "Verify Pull Day"
  ab wait --fn "!document.body.innerText.includes('Verify Pull Day (Copy)')"
  ```

- **Restore.** Back on Day 2, choose `Restore`. The badge goes, `Archive` returns, and the sessions list offers the template again.

  ```bash
  ab open $BASE/templates; ab wait --text "Verify Pull Day"; ab find role tab click --name "Day 2"
  ab wait '[aria-label="Restore"]'; ab click '[aria-label="Restore"]'; ab wait --text "Template restored"
  ab wait --fn "!document.querySelector('[aria-label=Restore]')"
  $V expect "select count(*) from workout_templates where archived_at is not null" 0
  ab open $BASE/sessions; ab wait --text "Verify Pull Day (Copy)"; ab screenshot "$EVIDENCE/tpl-restore.png"
  ```

## Gotchas

- The exercise picker opens over the template dialog. Wait until one dialog remains before clicking behind it.
- Picker search is debounced. Wait for the filtered result, not for its name, which may already be on screen.
- Number fields in the exercise card have no accessible names. Use `input[name="exercises.<index>.<field>"]`: `sets`, `repsMin`, `repsMax`, `targetSeconds`, `restTimeSeconds`, `rpeTarget`.
- In a short viewport the dialog clips its buttons and clicks fail as "covered". `login` sets 1280x1000.
- The seed lists `Romanian Deadlift` twice, under back and legs.
