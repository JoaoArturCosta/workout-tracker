# Coached programme and training log

A coach writes workout templates for a client and reads what the client trained, week by week. The client starts those templates and cannot change them while the coaching lasts.

## Sub-features

- `prog-log` shows the training of a template: one row per exercise, one column per Coaching week.
- `prog-since` shows nothing from before the start date.
- `prog-create` creates a template for the client.
- `prog-badge` marks it `From your coach` for the client, who can start and copy it only.
- `prog-offline` records a set of a Coached template without a connection.
- `prog-frozen` leaves an Active workout as it was when the coach changes its template.
- `prog-stale` refuses a save from a page that has not seen the last change, and keeps what was typed.
- `prog-refused` keeps what the coach typed when the client has ended the coaching.
- `prog-returned` lets the former client edit the template, and the coach read nothing.
- `prog-again` keeps what the client typed when the template became Coached meanwhile.
- `prog-text` shows the two tabs and the badge in Portuguese.

## How to get to it (user POV)

- A coach: `Clients` in the nav, a client, then the `Programme` tab, which is open, or `Training`.
- A client: `Templates` in the nav.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- `$V seed coaching` ran once. Carla coaches Ines since the Monday five weeks ago. Ines has `Carla Leg Day` (Day 1, from Carla), `Ines Arm Day` (Day 3, her own) and seven workouts. Six are of `Carla Leg Day`, with two in week 3 and a Partial one in week 5. One of `Ines Arm Day` is from before the start.

- **One browser for each person.** Ines has a second device too, and Carla a second window, for later steps.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  spare() { agent-browser --session "$AB_SESSION-spare" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 1000; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines; $V login "$AB_SESSION-b" ines; $V login "$AB_SESSION-spare" carla
  CLIENT=$BASE/coach/clients/44444444-4444-4444-8444-444444444444
  ```

- **Read the training.** The `Training` tab opens on `Carla Leg Day`: three exercises and six weeks, newest first. The two workouts of week 3 share a cell, each under its date. On a phone only the table moves sideways.

  ```bash
  coach open $CLIENT; coach wait --text "Carla Leg Day"; coach find role tab click --name "Training"; coach wait table
  coach eval "[...document.querySelectorAll('tbody th')].map(e => e.textContent).join()" | grep -qF "Squats,Bulgarian Split Squats,Planks"
  coach eval "[...document.querySelectorAll('thead th')].map(e => e.textContent.slice(0, 6)).join()" | grep -qF "Exerci,Week 6,Week 5,Week 4,Week 3,Week 2,Week 1"
  coach eval "[...document.querySelector('tbody tr').cells].map(c => [...c.querySelectorAll('p')].map(p => p.textContent).filter(t => t.includes('×')).join('|')).join(';')" | grep -qF ";;47.5 × 8|47.5 × 6;45 × 8|45 × 7|45 × 7;45 × 7|45 × 6|45 × 6|42.5 × 8|42.5 × 8|42.5 × 8;42.5 × 8|42.5 × 7|42.5 × 7;40 × 8|40 × 8|40 × 7"
  coach wait --text "0 × 50 sec"; [ "$(coach get count 'thead [data-slot=badge]')" = 1 ]; shoot coach prog-training
  ```

- **Nothing from before the start.** `Ines Arm Day` has one stored workout, from four days before the start date. The tab says that there is none, and offers no earlier weeks.

  ```bash
  $V expect "select count(*) from workout_sessions where template_name = 'Ines Arm Day'" 1
  coach find role combobox click --name "Template"; coach wait 500; coach find role option click --name "Ines Arm Day" --exact
  coach wait --text "No workout from this template in these weeks."
  coach eval "!/Hammer|Earlier weeks/.test(document.body.innerText)" | grep -q true; coach screenshot "$EVIDENCE/prog-since.png"
  ```

- **Create a template.** In `Programme`, her own template has no buttons. `Create template` starts on Day 2, the first free day. The stored row names the relationship.

  ```bash
  coach find role tab click --name "Programme"; coach wait --text "Client's own"
  [ "$(coach get count '[aria-label$="Ines Arm Day"]')" = 0 ]; [ "$(coach get count '[aria-label$="Carla Leg Day"]')" = 2 ]; shoot coach prog-programme
  coach find role button click --name "Create template"; coach wait '#template-name'; coach get text '#template-day' | grep -q "Day 2"
  coach fill '#template-name' "Carla Push Day"; coach find role button click --name "Add exercise"
  coach find placeholder "Search exercises..." fill "Overhead Press"
  coach wait --fn "[...document.querySelectorAll('[role=dialog] h4')].map(e=>e.textContent).join()==='Overhead Press'"
  coach click 'xpath=//h4[.="Overhead Press"]'; coach wait --text "1. Overhead Press"; coach wait --fn "document.querySelectorAll('[role=dialog]').length===1"
  coach find role button click --name "Create template" --exact; coach wait --text "Template created"; coach wait '[aria-label="Edit Carla Push Day"]'
  $V expect "select day_number || ' ' || (coach_relationship_id is not null) from workout_templates where name = 'Carla Push Day'" "2 true"
  ```

- **See it as the client, and start it.** The card has `From your coach`, and only `Start` and `Duplicate`.

  ```bash
  client open $BASE/templates; client wait --text "Carla Leg Day"; client find role tab click --name "Day 2"; client wait --text "Carla Push Day"; client wait --text "From your coach"
  client eval "[...document.querySelectorAll('main [data-slot=card] button')].map(e => e.getAttribute('aria-label')).join()" | grep -qF '"Start Carla Push Day,Duplicate"'
  shoot client prog-badge
  client click '[aria-label="Start Carla Push Day"]'; client wait --url "**/sessions/*-*"; client wait '[data-testid=set-inline-editor]'; client wait --text "0/3 sets"
  ```

- **Record a set offline.** It syncs like any other.

  ```bash
  client set offline on; client wait --fn "!navigator.onLine"
  client find label "Weight" fill 30; client find label "Reps" fill 10; client find role checkbox click --name "Complete Overhead Press set 1"
  client wait --text "You are offline. 1 change will sync later."; client screenshot "$EVIDENCE/prog-offline.png"
  $V expect "select revision from workout_sessions where status = 'Active'" 0
  client set offline off; $V expect "select revision from workout_sessions where status = 'Active'" 1
  ```

- **Change the template during the workout.** The coach asks for 4 sets. The Active workout keeps 3, also after a reload. The next one has 4.

  ```bash
  coach click '[aria-label="Edit Carla Push Day"]'; coach wait 'input[name="exercises.0.sets"]'; coach fill 'input[name="exercises.0.sets"]' 4
  coach find role button click --name "Save changes"; coach wait --text "Template updated"
  $V expect "select t.sets || ' ' || e.set_count from session_exercises e join workout_sessions w on w.id = e.session_id and w.status = 'Active' join template_exercises t on t.template_id = w.template_id" "4 3"
  client reload; client wait --text "1/3 sets"; client screenshot "$EVIDENCE/prog-frozen.png"
  client find role button click --name "Workout options"; client find role menuitem click --name "Complete"; answer "Complete" client; client wait --text "Back to history"
  client open $BASE/templates; client wait --text "Carla Leg Day"; client find role tab click --name "Day 2"; client wait '[aria-label="Start Carla Push Day"]:not([disabled])'
  client click '[aria-label="Start Carla Push Day"]'; client wait --url "**/sessions/*-*"; client wait --text "0/4 sets"; client screenshot "$EVIDENCE/prog-next.png"
  client find role button click --name "Workout options"; client find role menuitem click --name "Discard"; answer "Discard" client; client wait --text "Discarded"
  ```

- **Save from an old page.** Carla has the template open in two windows. The second window saves 2 sets. The first one's save is refused, and its dialog keeps the 5 that was typed. Opened again, it shows the 2, and it can save.

  ```bash
  coach click '[aria-label="Edit Carla Push Day"]'; coach wait 'input[name="exercises.0.sets"]'; coach fill 'input[name="exercises.0.sets"]' 5
  spare open $CLIENT; spare wait '[aria-label="Edit Carla Push Day"]'; spare click '[aria-label="Edit Carla Push Day"]'; spare wait 'input[name="exercises.0.sets"]'; spare fill 'input[name="exercises.0.sets"]' 2
  spare find role button click --name "Save changes"; spare wait --text "Template updated"
  coach find role button click --name "Save changes"; coach wait --text "This template has changed since you opened it, so your change was not saved."
  coach get value 'input[name="exercises.0.sets"]' | grep -qx 5; coach screenshot "$EVIDENCE/prog-stale.png"
  $V expect "select e.sets from template_exercises e join workout_templates t on t.id = e.template_id where t.name = 'Carla Push Day'" 2
  coach press Escape; coach wait --fn "document.querySelectorAll('[role=dialog]').length===0"
  coach click '[aria-label="Edit Carla Push Day"]'; coach wait 'input[name="exercises.0.sets"]'; coach get value 'input[name="exercises.0.sets"]' | grep -qx 2
  coach fill 'input[name="exercises.0.sets"]' 4; coach find role button click --name "Save changes"; coach wait --fn "document.querySelectorAll('[role=dialog]').length===0"
  $V expect "select e.sets from template_exercises e join workout_templates t on t.id = e.template_id where t.name = 'Carla Push Day'" 4
  ```

- **End it while the coach edits.** Ines ends the coaching. The coach's save is refused with one sentence, and the dialog keeps the 5 that was typed. When it closes, nothing of Ines is left.

  ```bash
  coach click '[aria-label="Edit Carla Leg Day"]'; coach wait 'input[name="exercises.0.sets"]'; coach fill 'input[name="exercises.0.sets"]' 5
  client open $BASE/; client wait --text "Your coach"; client find role button click --name "End coaching"; answer "End coaching" client
  $V expect "select status from coaching_relationships" Ended
  coach find role button click --name "Save changes"; coach wait --text "This person is not your client, or the coaching has ended."
  coach get value 'input[name="exercises.0.sets"]' | grep -qx 5; coach screenshot "$EVIDENCE/prog-refused.png"
  $V expect "select sets from template_exercises where template_id = '77777777-7777-4777-8777-777777777777' and order_index = 0" 3
  coach press Escape; coach wait --fn "!/Ines|Carla Leg Day/.test(document.body.innerText)"; coach wait --text "This person is not your client, or the coaching has ended."
  ```

- **Edit it as the former client.** The badge is gone and `Edit` is there. The coach still reads nothing.

  ```bash
  client open $BASE/templates; client wait '[aria-label="Edit"]'; client eval "!document.body.innerText.includes('From your coach')" | grep -q true
  client click '[aria-label="Edit"]'; client wait 'input[name="exercises.0.sets"]'; client fill 'input[name="exercises.0.sets"]' 2
  client find role button click --name "Save changes"; client wait --text "Template updated"
  $V expect "select sets from template_exercises where template_id = '77777777-7777-4777-8777-777777777777' and order_index = 0" 2
  coach open $CLIENT; coach wait --text "This person is not your client, or the coaching has ended."; coach screenshot "$EVIDENCE/prog-ended.png"
  ```

- **It becomes Coached while the client edits.** Ines has the dialog open, and accepts a new invite on her second device. That page tells her that the templates become the coach's again. Her save is refused, and the dialog keeps what she typed. After it closes the card has its badge back.

  ```bash
  client wait --fn "document.querySelectorAll('[role=dialog]').length===0"; client click '[aria-label="Edit"]'; client wait 'input[name="exercises.0.sets"]'; client fill 'input[name="exercises.0.sets"]' 6
  coach open $BASE/coach/clients; coach wait --text "Invite again"; coach find role button click --name "Invite again"; coach wait '[role=dialog]'; coach wait 300; coach find role button click --name "Create link"; coach wait 'input[readonly]'; LINK=$(coach get value 'input[readonly]')
  b open "$LINK"; b wait --text "The templates they wrote for you become theirs to edit again."; b screenshot "$EVIDENCE/prog-invite-again.png"
  b find role checkbox click --name "I agree to share this"; b wait 300; b find role button click --name "Accept invite"; b wait --text "Your coach"
  client find role button click --name "Save changes"; client wait --text "Your coach wrote this template, so only they can change it. You can start it or make your own copy."
  client get value 'input[name="exercises.0.sets"]' | grep -qx 6; client screenshot "$EVIDENCE/prog-again.png"
  $V expect "select sets from template_exercises where template_id = '77777777-7777-4777-8777-777777777777' and order_index = 0" 2
  client press Escape; client wait --fn "document.querySelectorAll('[role=dialog]').length===0"; client wait --text "From your coach"; [ "$(client get count '[aria-label="Edit"]')" = 0 ]
  ```

- **Read it in Portuguese.** Only names stay as they are. No session had an error.

  ```bash
  coach open $CLIENT; coach wait --text "Carla Push Day"; coach find role button click --name "Account"; coach wait '[role=menuitemradio]'; coach wait 300; coach find role menuitemradio click --name "Português"; coach wait --text "Criado por ti"
  coach press Escape; coach wait 500; shoot coach prog-programme-pt
  coach find role tab click --name "Treinos"; coach wait --text "30 × 10"; coach wait --text "Semana 6"; shoot coach prog-training-pt
  clean coach client b spare
  ```

## Gotchas

- `seed coaching` puts all dates relative to today, in UTC. Week 6 is the current one and has no workout.
- `Invite again` proposes the earlier start date, so the training log keeps its weeks after the second acceptance.
- The card of a client's own template has unnamed `Edit` and `Archive` buttons on `/templates`. The coach's cards name theirs, such as `Edit Carla Leg Day`.
- `Earlier weeks` needs more than eight weeks, so this fixture does not show it. `training-tab.test.tsx` covers it.
