# Offline and device control

A workout keeps accepting changes offline and syncs them later. Only the device that controls a workout can change it; another device can view it and take over.

## Sub-features

- `off-queue` accepts a set while offline.
- `off-sync` sends the queued change on reconnect.
- `dev-readonly` shows the workout read-only on a second device.
- `dev-takeover` moves control to a device that has started a workout before.
- `dev-after-takeover` changes the workout from the new controller.
- `dev-takeover-new` moves control to a device that has never started one.

## How to get to it (user POV)

- Lose the network during a workout.
- Open the same workout on another device, then `Workout options`, `Device control`, `Replace lost device`.

## Driving it with agent-browser

Preconditions:

- No Active workout. `$V login "$AB_SESSION-b"` ran for the second device.

- **Complete a set offline.** The row updates and the header reads `1/3 sets`, while the stored revision stays `0`.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  START='xpath=//h3[.="Verify Push Day"]/ancestor::div[contains(@class,"border")][1]//button'
  ab open $BASE/sessions; ab wait --text "Verify Push Day"; ab click "$START"
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'
  ab set offline on; ab wait --fn "!navigator.onLine"
  ab find label "Weight" fill 60; ab find label "Reps" fill 10
  ab find role checkbox click --name "Complete Bench Press set 1"; ab wait --text "60 kg · 10 reps"
  ab screenshot "$EVIDENCE/off-queue.png"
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

- **Take over from a new device. Known failure.** Choose `Replace lost device` and confirm. The app reports `The target device is not registered` and control does not move. Expected when fixed: `This device now controls the workout`.

  ```bash
  b find role button click --name "Workout options"; b find role menuitem click --name "Device control"
  b find role button click --name "Replace lost device"; b dialog accept
  b wait --text "The target device is not registered"; b screenshot "$EVIDENCE/dev-takeover-new.png"
  ```

- **Take over from a known device.** The second device starts its own workout, which completes the first. The first device then takes that one over. The toast reads `This device now controls the workout`, checkboxes enable, and the stored epoch is `2`.

  ```bash
  b open $BASE/sessions; b wait --text "Starting another workout will complete this one"; b click "$START"
  b wait --url "**/sessions/*-*"; b wait '[data-testid=set-inline-editor]'
  ab open "$(b get url)"; ab wait '[data-testid=workout-actions]'
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Device control"
  ab find role button click --name "Replace lost device"; ab dialog accept
  ab wait --text "This device now controls the workout"; ab press Escape
  ab wait '[role=checkbox]:not([disabled])'; ab screenshot "$EVIDENCE/dev-takeover.png"
  $V expect "select controller_epoch from workout_sessions where status = 'Active'" 2 | tee "$EVIDENCE/dev-takeover-db.txt"
  ```

- **Change it after takeover. Known failure.** End the workout from the new controller. The screen says `Partial`, but the server rejects the command and the row stays `Active`. Reloading does not recover it. Expected when fixed: `Back to history` appears and the row is `Partial`.

  ```bash
  ab find role button click --name "Workout options"; ab find role menuitem click --name "Complete"; ab dialog accept
  ab wait --text "Partial"; ab wait 2000; ab screenshot "$EVIDENCE/dev-after-takeover.png"
  $V sql "select status, controller_epoch from workout_sessions order by start_time desc limit 1" | tee "$EVIDENCE/dev-after-takeover-db.txt"
  grep "The Controlling device changed" "$APP_LOG" | tail -1
  ```

## Gotchas

- The screen updates before the server answers. Only the stored revision proves a sync.
- A device is a browser profile. Closing an agent-browser session makes the next one a new device.
- The app shows no offline badge on the workout page. Confirm with `navigator.onLine`.
- The last step leaves a stuck Active workout. Run `$V down` and `up` before another recipe.
