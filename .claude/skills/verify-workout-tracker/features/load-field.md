# Load field

An athlete types the load of a set with a comma or a point, in either language of the app. A value that cannot be read is refused with a message and never stored.

## Sub-features

- `load-comma` stores `78,5` as 78.5 and shows it the way the language writes it.
- `load-point` stores `78.5` as 78.5, also in Portuguese.
- `load-press` replaces a load nobody typed, also when its field is pressed again. Reps, seconds and RPE do the same.
- `load-refused` explains `abc` and an empty load, and stores nothing.
- `load-open` keeps a completed row open while its edit is refused.
- `load-exact` sends a stored load with three decimals back unchanged when only the reps change.
- `load-offline` stores a load typed offline once, after reconnecting.
- `load-control` keeps typed reps, and takes the new load, when another device changes the set and gives control back.

## How to get to it (user POV)

- Start or resume a workout, choose a set, then `Weight`.

## Driving it with agent-browser

Preconditions:

- No Active workout, launched with `VERIFY_APP=build`, an account in English. `$V login "$AB_SESSION-b"` ran for the second device.
- Run every step below in English. Then do **Change to Portuguese** and run them all again, from **Type a comma** on.
- The steps name the controls in English. The commands take the names from the variables of the language.

- **Define the helpers.** `stored` reads the completed sets of the Active workout as `<load>x<reps>`, in order.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  stored() { $V expect "select coalesce(string_agg(s.external_load_kg::float || 'x' || s.actual_reps, ' ' order by s.set_number), 'none') from session_sets s join session_exercises e on e.id = s.session_exercise_id join workout_sessions w on w.id = e.session_id where s.status = 'Completed' and w.status = 'Active'" "$1"; }
  row() { echo "[data-testid=set-row-$1] [id\$=-$2]"; }
  # Chooses a set and waits until its load has the focus. Typing sooner races it.
  choose() { "${2:-ab}" click "[data-testid=set-row-$1] [role=button]"; "${2:-ab}" wait 200; "${2:-ab}" eval "document.activeElement === document.querySelector('$(row "$1" external-load)')" | grep -qx true; }
  # Checks what a field of a set holds, and prints it.
  holds() { local value; value=$(ab get value "$(row "$1" "$2")"); echo "set $1 $2: $value"; [ "$value" = "$3" ]; }
  # Types over whatever the field holds, like a person: click, then keys. After
  # typing in the field, start from another one: there a click places the caret.
  over() { ab click "$(row "$1" external-load)"; ab keyboard type "$2"; holds "$1" external-load "$2"; }
  empty() { ab click "$(row "$1" actual-value)"; ab click "$(row "$1" external-load)"; ab press Backspace; ab eval "document.activeElement.value === ''" | grep -qx true; }
  # One picture on a phone and one on a wide screen.
  shoot() { ab wait --fn "!/Workout started|Treino iniciado/.test(document.body.innerText)"; for width in 390 1280; do ab set viewport $width 1000; ab wait 300; ab screenshot "$EVIDENCE/$1-$LANGUAGE-$width.png"; done; }
  open_workout() { ab open $BASE/; ab wait "[aria-label=\"$START Verify Push Day\"]:not([disabled])"; ab click "[aria-label=\"$START Verify Push Day\"]"; ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'; }
  tick() { ab find role checkbox click --name "$(printf "$TICK" "$1")"; }
  options() { "${2:-ab}" find role button click --name "$OPTIONS"; "${2:-ab}" find role menuitem click --name "$1"; }
  LANGUAGE=en START=Start SHOWN=78.5 EXACT=61.235 REFUSED="Enter a weight from 0 to 1000 kg, with up to two decimals."
  TICK="Complete Bench Press set %s" LATER="1 change will sync later." FINISHED="Bench Press (complete)" OPTIONS="Workout options"
  CONTROL="Device control" LOST="Replace lost device" REPLACE=Replace TOOK="This device now controls the workout" GAVE="Controller handed off"
  ```

- **Type a comma.** Click `Weight` and type `78,5` over the prefilled `0`, then 8 reps, and tick the set. The row reads `78.5 kg · 8 reps` in English and `78,5 kg · 8 reps` in Portuguese. The database holds 78.5.

  ```bash
  open_workout
  over 1 "78,5"
  ab fill "$(row 1 actual-value)" 8
  tick 1; ab wait --text "$SHOWN kg · 8 reps"
  stored 78.5x8 | tee "$EVIDENCE/load-comma-$LANGUAGE-db.txt"
  choose 1
  holds 1 external-load "$SHOWN"; shoot load-comma
  ```

- **Press the focused load.** Set 1 is open and its load has the focus, holding `78.5` in English and `78,5` in Portuguese. Click it again and type `10`: it holds only `10`. Click once more and type `,5`: it holds `10,5`, because a click after typing places the caret. Leaving saves 10.5. Then click `Reps`, click the load twice and type `78,5`: it replaces the 10.5. Reps behave the same: click twice and type `9` over the 8.

  ```bash
  over 1 10
  ab click "$(row 1 external-load)"; ab keyboard type ",5"; holds 1 external-load "10,5"
  ab press Tab; stored 10.5x8 | tee "$EVIDENCE/load-press-$LANGUAGE-db.txt"
  ab click "$(row 1 actual-value)"; ab click "$(row 1 external-load)"
  over 1 "78,5"; ab press Tab; stored 78.5x8
  ab click "$(row 1 external-load)"; ab click "$(row 1 actual-value)"; ab click "$(row 1 actual-value)"
  ab keyboard type 9; holds 1 actual-value 9; ab press Tab; stored 78.5x9
  ab click "$(row 1 actual-value)"; ab keyboard type 8; ab press Tab; stored 78.5x8
  ```

- **Type letters.** On set 2, type `abc` and tick the set. Nothing is said while typing. Then the message shows under `Weight`, the set stays open, and nothing is stored. Clearing the field is refused too, and never stored as 0.

  ```bash
  choose 2
  ab fill "$(row 2 actual-value)" 7; over 2 abc
  ab eval "document.querySelectorAll('[aria-invalid=true]').length" | grep -qx 0
  tick 2; ab wait --text "$REFUSED"
  ab wait "$(row 2 external-load)[aria-invalid=true]"; shoot load-refused
  empty 2; tick 2
  ab wait 1000; ab wait "$(row 2 external-load)[aria-invalid=true]"
  stored 78.5x8 | tee "$EVIDENCE/load-refused-$LANGUAGE-db.txt"
  ```

- **Refuse an edit of a completed set.** Clear the load of set 1, then choose set 2. Set 1 stays open with the message and nothing is stored. Type `80,25` and leave, then `78.5`, with a point: each is saved, and the row closes when set 2 is chosen.

  ```bash
  choose 1
  empty 1; choose 2
  ab wait '[data-testid=set-row-2][data-selected=true]'; ab wait "$(row 1 external-load)[aria-invalid=true]"
  ab screenshot "$EVIDENCE/load-open-$LANGUAGE.png"; ab wait 1000; stored 78.5x8
  over 1 "80,25"; ab press Tab; stored 80.25x8
  over 1 "78.5"; ab press Tab; stored 78.5x8; ab wait --text "$SHOWN kg · 8 reps"
  choose 2
  ab wait --fn "!document.querySelector('[data-testid=set-row-1] [id$=-external-load]')"
  ```

- **Keep three decimals.** Nobody can type a third decimal, so put one in the database: the only write by SQL here. Reload, change only the reps, and the load is still 61.235.

  ```bash
  $V sql "update session_sets s set external_load_kg = 61.235 from session_exercises e, workout_sessions w where e.id = s.session_exercise_id and w.id = e.session_id and w.status = 'Active' and s.status = 'Completed'"
  ab reload; ab wait --text "$EXACT kg · 8 reps"
  choose 1
  holds 1 external-load "$EXACT"
  ab fill "$(row 1 actual-value)" 9; ab press Tab
  stored 61.235x9 | tee "$EVIDENCE/load-exact-$LANGUAGE-db.txt"
  ```

- **Type a comma offline.** Lose the network, complete set 2 with `62,5`, and reconnect. It is stored once and nothing is left to send.

  ```bash
  choose 2
  ab set offline on; ab wait --fn "!navigator.onLine"
  ab fill "$(row 2 actual-value)" 7; over 2 "62,5"
  tick 2; ab wait --text "$LATER"
  ab screenshot "$EVIDENCE/load-offline-$LANGUAGE.png"; stored 61.235x9
  ab set offline off; stored "61.235x9 62.5x7" | tee "$EVIDENCE/load-offline-$LANGUAGE-db.txt"
  ab wait --fn "!document.body.innerText.includes('$LATER')"
  ab eval --stdin <<'JS' | grep -qx 0
  new Promise((resolve) => {
    indexedDB.open("workout-tracker-offline").onsuccess = ({ target: { result: db } }) => {
      db.transaction("outbox").objectStore("outbox").count().onsuccess = ({ target }) => { db.close(); resolve(target.result); };
    };
  })
  JS
  ```

- **Lose and regain control mid-edit.** Both sets of Bench Press are done, so the page moved on: choose `Bench Press` again. Type 11 reps on set 1 and stay in the field. The second device takes over and saves 70 kg. The first is read-only once it is in front again. The second hands control back: the first still holds the 11, now beside 70, and saves both.

  ```bash
  ab click "[aria-label=\"$FINISHED\"]"; ab wait 300
  choose 1
  ab fill "$(row 1 actual-value)" 11; holds 1 actual-value 11
  ab eval "document.activeElement.id.endsWith('actual-value')" | grep -qx true; stored "61.235x9 62.5x7"
  b open "$(ab get url)"; b wait '[data-testid=workout-actions]'; b wait 1000
  options "$CONTROL" b
  b wait '[data-testid=controller-controls] button:not([disabled])'
  b find role button click --name "$LOST"; answer "$REPLACE" b
  b wait --text "$TOOK"; b press Escape; b wait '[role=checkbox]:not([disabled])'
  b click "[aria-label=\"$FINISHED\"]"; b wait 300
  choose 1 b
  b fill "$(row 1 external-load)" 70; b press Tab; stored "70x9 62.5x7"
  ab eval "document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))"   # the phone comes back to the front
  ab wait --fn "[...document.querySelectorAll('[role=checkbox]')].every(c=>c.disabled)"; ab wait --text "70 kg · 9 reps"
  ab screenshot "$EVIDENCE/load-control-lost-$LANGUAGE.png"
  options "$CONTROL" b
  b wait '[data-testid=controller-controls] li button'; b click '[data-testid=controller-controls] li button'
  b wait --text "$GAVE"; b press Escape
  ab wait '[role=checkbox]:not([disabled])'; ab wait "$(row 1 external-load)"
  holds 1 external-load 70; holds 1 actual-value 11
  ab screenshot "$EVIDENCE/load-control-back-$LANGUAGE.png"
  ab click "$(row 1 actual-value)"; ab press Tab; stored "70x11 62.5x7" | tee "$EVIDENCE/load-control-$LANGUAGE-db.txt"
  ab errors --json | grep -q '"errors":\[\]'; b errors --json | grep -q '"errors":\[\]'
  ```

- **Change to Portuguese.** Discard the workout, choose `Português`, and run the steps again with these values.

  ```bash
  options Discard; answer Discard; ab wait --text "Discarded"
  ab open $BASE/; ab wait --text "Your Templates"; ab find role button click --name "Account"; ab wait '[role=menuitemradio]'; ab wait 300
  ab find role menuitemradio click --name "Português"; ab wait --text "Os teus planos"; $V expect "select locale from users where email = 'vera@verify.invalid'" pt-PT
  LANGUAGE=pt START=Começar SHOWN=78,5 EXACT=61,235 REFUSED="Escreve um peso de 0 a 1000 kg, com duas casas decimais no máximo."
  TICK="Concluir a série %s de Bench Press" LATER="1 alteração vai sincronizar mais tarde." FINISHED="Bench Press (concluído)" OPTIONS="Opções do treino"
  CONTROL="Controlo do dispositivo" LOST="Substituir dispositivo perdido" REPLACE=Substituir TOOK="Este dispositivo controla agora o treino" GAVE="O controlo passou para o outro dispositivo"
  ```

## Gotchas

- `ab fill` sets the whole value at once, and does nothing with an empty one. Only a click and `ab keyboard type` prove that typing replaces a prefilled `0`.
- A refused row can be open beside the selected one, so `ab find label "Weight"` can find two fields. Use the row's test id.
- Choosing a set moves the focus to its load a moment later. `ab fill` right after the click can lose to it, and leave `911` for an 11 typed over a 9. Use `choose`.
- A first device does not hear that it lost control until it sends a change or comes back to the front.
- Choosing another exercise drops an edit that was refused. The row then shows the stored value.
- Not provable here: which decimal key the keyboard of a real phone shows.
