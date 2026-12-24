# Offline and device control

A workout keeps accepting changes offline and syncs them later. Only the device that controls a workout can change it; another device can view it and take over.

## Sub-features

- `off-queue` accepts a set while offline.
- `off-sync` sends the queued change on reconnect.
- `dev-readonly` shows the workout read-only on a second device.
- `dev-takeover` moves control to a device that has never started a workout.
- `dev-conflict` stops the old device's queued change and offers the server version.
- `dev-after-takeover` changes the workout from the new controller.
- `dev-handoff` hands control to a second device, which can edit without a reload.
- `dev-ended-conflict` keeps the queued change reachable when the workout was taken over and ended meanwhile.

## How to get to it (user POV)

- Lose the network during a workout.
- Open the same workout on another device, then `Workout options`, `Device control`, `Replace lost device`.

## Driving it with agent-browser

Preconditions:

- No Active workout. `$V login "$AB_SESSION-b"` ran for the second device.

- **Complete a set offline.** The row updates, the header reads `1/3 sets` and the page says `You are offline. 1 change will sync later.`, while the stored revision stays `0`.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  START='xpath=//h3[.="Verify Push Day"]/ancestor::div[contains(@class,"border")][1]//button'
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  ab set offline on; ab wait --fn "!navigator.onLine"
  ab find label "Weight" fill 60; ab find label "Reps" fill 10
  ab find role checkbox click --name "Complete Bench Press set 1"; ab wait --text "60 kg · 10 reps"
  ab wait --text "You are offline. 1 change will sync later."; ab screenshot "$EVIDENCE/off-queue.png"
  $V sql "select revision from workout_sessions where status = 'Active'" | tee "$EVIDENCE/off-queue-db.txt"
  ```

- **Reconnect.** Within a few seconds the stored revision is `1`.

  ```bash
  ab set offline off
  $V expect "select revision from workout_sessions where status = 'Active'" 1 | tee "$EVIDENCE/off-sync-db.txt"
  ```

- **Open on a second device.** The same sets show, every checkbox is disabled, and `Workout options` holds only `Device control`.

  ```bash
  b open "$(ab get url)"; b wait '[data-testid=workout-actions]'
  b wait --fn "[...document.querySelectorAll('[role=checkbox]')].every(c=>c.disabled)"
  b screenshot "$EVIDENCE/dev-readonly.png"
  ```

- **Take over from a new device.** First the old device goes offline and queues set 2. Then choose `Replace lost device` on the second device and confirm. The toast reads `This device now controls the workout`, checkboxes enable, and the stored epoch is `2`.

  ```bash
  ab set offline on; ab wait --fn "!navigator.onLine"
  ab find label "Weight" fill 99; ab find label "Reps" fill 9
  ab find role checkbox click --name "Complete Bench Press set 2"; ab wait --text "2/3 sets"
  b find role button click --name "Workout options"; b find role menuitem click --name "Device control"
  b wait '[data-testid=controller-controls] button:not([disabled])'
  b find role button click --name "Replace lost device"; answer "Replace" b
  b wait --text "This device now controls the workout"; b press Escape
  b wait '[role=checkbox]:not([disabled])'; b screenshot "$EVIDENCE/dev-takeover.png"
  $V expect "select controller_epoch from workout_sessions where status = 'Active'" 2 | tee "$EVIDENCE/dev-takeover-db.txt"
  ```

- **Change it from the new controller.** Complete set 2 there. The stored result is `70`.

  ```bash
  b wait '[data-testid=set-inline-editor]'
  b find label "Weight" fill 70; b find label "Reps" fill 7
  b find role checkbox click --name "Complete Bench Press set 2"; b wait --text "2/3 sets"
  $V expect "select external_load_kg::float from session_sets where status = 'Completed' order by completed_at desc limit 1" 70
  ```

- **The old device returns.** Reconnect it. A `Sync conflict` card appears, the badge reads `Sync-conflicted`, and the stored `70` is unchanged. A reload keeps the card and does not send the change again. After `Use server version` and its confirm, `Bench Press` shows `70 kg · 7 reps` read-only, and `Export recovery copy` stays available.

  ```bash
  ab set offline off; ab wait '[data-testid=sync-conflict-dialog]'; ab wait --text "Sync-conflicted"
  ab screenshot "$EVIDENCE/dev-conflict.png"
  ab network requests --clear
  ab reload; ab wait '[data-testid=sync-conflict-dialog]'; ab wait 2000
  ab network requests --filter session. | grep -q getById   # requests are being recorded
  ab network requests --filter session.command | grep -q "No requests captured"
  $V expect "select count(*) from session_sets where external_load_kg = 99" 0
  ab find role button click --name "Use server version"; answer "Use server version"
  ab wait --fn "!document.querySelector('[data-testid=sync-conflict-dialog]')"
  ab find role button click --name "Bench Press"; ab wait --text "70 kg · 7 reps"
  ab wait --fn "[...document.querySelectorAll('[role=checkbox]')].every(c=>c.disabled)"
  ab wait --text "Export recovery copy"; ab screenshot "$EVIDENCE/dev-conflict-resolved.png"
  ```

- **End it from the new controller.** `Back to history` appears and the row is `Partial`.

  ```bash
  b find role button click --name "Workout options"; b find role menuitem click --name "Complete"; answer "Complete" b
  b wait --text "Back to history"; b screenshot "$EVIDENCE/dev-after-takeover.png"
  $V expect "select status || ' ' || controller_epoch from workout_sessions order by start_time desc limit 1" "Partial 2" | tee "$EVIDENCE/dev-after-takeover-db.txt"
  ```

- **Hand off.** Start a new workout on the first device and open it on the second. The first device picks the second one from the list in `Device control`. That dialog fits a screen of 360 px, also in Portuguese with the longest device name. The first becomes read-only. The second can edit within a few seconds, without a reload.

  ```bash
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  b open "$(ab get url)"; b wait '[data-testid=workout-actions]'; b wait 2000
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Device control"
  ab wait '[data-testid=controller-controls] li button'; ab screenshot "$EVIDENCE/dev-handoff-list.png"
  # Portuguese and this name need the most room. SQL sets both, and puts the language back.
  $V sql "update users set locale = 'pt-PT' where email = 'vera@verify.invalid'; update workout_devices set label = 'Android tablet · Firefox'"
  ab set viewport 360 740; ab reload; ab wait '[aria-label="Opções do treino"]'; ab wait 1000
  ab find role button click --name "Opções do treino"; ab find role menuitem click --name "Controlo do dispositivo"
  ab wait --text "Android tablet · Firefox"; ab wait 300; ab screenshot "$EVIDENCE/dev-handoff-list-360.png"
  ab eval "(() => { const dialog = document.querySelector('[role=dialog]'); const inside = e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }; return document.documentElement.scrollWidth <= innerWidth && dialog.scrollWidth <= dialog.clientWidth && [dialog, ...dialog.querySelectorAll('button')].every(inside); })()" | grep -q true
  $V sql "update users set locale = 'en' where email = 'vera@verify.invalid'"
  ab set viewport 1280 1000; ab reload; ab wait '[aria-label="Workout options"]'; ab wait 1000
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Device control"; ab wait '[data-testid=controller-controls] li button'
  ab click '[data-testid=controller-controls] li button'; ab wait --text "Controller handed off"; ab press Escape
  ab wait --fn "[...document.querySelectorAll('[role=checkbox]')].every(c=>c.disabled)"
  b wait '[role=checkbox]:not([disabled])'; b screenshot "$EVIDENCE/dev-handoff.png"
  $V expect "select controller_epoch from workout_sessions where status = 'Active'" 2 | tee "$EVIDENCE/dev-handoff-db.txt"
  ```

- **Taken over and ended while offline.** The second device goes offline and queues set 1. The first takes control back and ends the workout. When the second reconnects, the card still appears. Home links to the workout until the conflict is resolved.

  ```bash
  b set offline on; b wait --fn "!navigator.onLine"
  b find label "Weight" fill 99; b find label "Reps" fill 9
  b find role checkbox click --name "Complete Bench Press set 1"; b wait --text "1/3 sets"
  ab reload; ab wait '[data-testid=workout-actions]'
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Device control"
  ab wait '[data-testid=controller-controls] button:not([disabled])'
  ab find role button click --name "Replace lost device"; answer "Replace"
  ab wait --text "This device now controls the workout"; ab press Escape
  ab screenshot "$EVIDENCE/dev-ended-takeover.png"; ab wait --fn "!document.querySelector('[role=dialog]')"
  ab wait '[role=checkbox]:not([disabled])'
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Complete"; answer "Complete"
  ab wait --text "Back to history"
  b set offline off; b wait '[data-testid=sync-conflict-dialog]'; b screenshot "$EVIDENCE/dev-ended-conflict.png"
  WORKOUT=$(b get url); b open $BASE; b wait '[data-testid=unsynced-workouts]'
  b screenshot "$EVIDENCE/dev-ended-conflict-home.png"
  b open "$WORKOUT"; b wait '[data-testid=sync-conflict-dialog]'
  b find role button click --name "Use server version"; answer "Use server version" b; b wait --text "Back to history"
  $V expect "select count(*) from session_sets where external_load_kg = 99" 0 | tee "$EVIDENCE/dev-ended-conflict-db.txt"
  ```

## Gotchas

- On the production build, every load after the first uses the service worker's document. `ab errors --json` must stay empty there on known and unknown addresses. Load each page several times: the first loads can hide a hydration error.
- The screen updates before the server answers. Only the stored revision proves a sync.
- A device is a browser profile. Closing an agent-browser session makes the next one a new device.
- The workout page mentions being offline only while a change is waiting. Confirm with `navigator.onLine`.
