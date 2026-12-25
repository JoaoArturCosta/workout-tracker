# Account deletion

A person deletes their account on one device. Their other devices find out on their next request, remove what they stored about that person, and keep what belongs to anyone else. A coach with clients, or former clients who still have an account, is refused.

## Sub-features

- `del-refused` tells a coach with clients that they cannot do it, and whom to ask.
- `del-page` says what goes and what stays, in both languages, and asks for a typed word.
- `del-here` deletes the account, cleans this device and opens the signed-out Home with one sentence.
- `del-elsewhere` cleans a second device that was offline, in both of its tabs, with a change still waiting.
- `del-others` keeps another person's workout in that same browser, with its unsent change, which syncs later.
- `del-coach-list` removes the client from the coach's list and from the weeks to review.

## How to get to it (user POV)

- The person icon at the end of the nav, then `Delete account`.
- On another device: open the app, or come back online with it open.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, English browsers, and `$V seed coaching`, so Carla is the coach of Ines.

- **One browser for each person.** `b` is a browser that Vera and Ines share. `held` counts what a browser stores for each of them, as `workouts/unsent changes`, and names the device.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 900; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  held() { "$1" eval "(async () => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open('workout-tracker-offline'); r.onsuccess = () => ok(r.result); r.onerror = no; });
    const all = (s) => new Promise((ok) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => ok(r.result); });
    const [workouts, changes, device] = [await all('snapshots'), await all('outbox'), await all('device')];
    db.close();
    const of = (id) => [workouts, changes].map((rows) => rows.filter((row) => JSON.stringify(row).includes(id)).length).join('/');
    return 'vera ' + of('11111111-1111-4111-8111-111111111111') + ', ines ' + of('44444444-4444-4444-8444-444444444444') + ', device ' + JSON.stringify(device).slice(0, 60);
  })()"; }
  start() { b wait --text "$1"; b click "xpath=//h3[.='$1']/ancestor::div[contains(@class,'border')][1]//button"; b wait --url "**/sessions/*-*"; b wait '[data-testid=set-inline-editor]'; }
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines
  ```

- **A coach is refused.** Carla opens the page from the menu. The button in the dialog stays off until the word is typed. Then one sentence says that this account has clients, or former clients who still have an account. Nothing is deleted.

  ```bash
  coach open $BASE/; coach wait '[aria-label=Account]'; coach find role button click --name "Account"
  coach wait '[role=menuitem]'; coach find role menuitem click --name "Delete account"
  coach wait --url "**/delete-account"; coach find role button click --name "Delete my account"
  coach wait '[role=dialog]'; coach is enabled '[role=dialog] button[type=submit]' | grep -q false
  coach find label "Type DELETE to confirm" fill "delete"; coach is enabled '[role=dialog] button[type=submit]' | grep -q true
  coach click '[role=dialog] button[type=submit]'; coach wait '[role=dialog] [role=alert]'; shoot coach del-refused
  $V expect "select count(*) || ' ' || (select count(*) from deleted_accounts) from users" "4 0"
  coach open $BASE/coach/clients; coach wait --text "Ines from the gym"
  ```

- **Fill the shared browser.** Vera completes a set there while no change can be sent. Ines signs in next and does the same, with a second tab. Each has one workout and one unsent change. The question before a deletion counts only the one of Ines. The second tab stays on the feedback page.

  ```bash
  $V login "$AB_SESSION-b" vera; b network route "**/api/trpc/session.command*" --abort
  start "Verify Push Day"; b find label "Weight" fill 60; b find label "Reps" fill 10
  b find role checkbox click --name "Complete Bench Press set 1"; b wait --text "1/3 sets"; b wait 500
  $V login "$AB_SESSION-b" ines
  start "Ines Arm Day"; b find label "Weight" fill 9; b find label "Reps" fill 12
  b find role checkbox click --name "Complete Hammer Curls set 1"; b wait --text "1/3 sets"; b wait 500
  held b | tee "$EVIDENCE/del-before.txt"; grep -q "vera 1/1, ines 1/1" "$EVIDENCE/del-before.txt"
  WORKOUT=$(b get url); b tab new $BASE/delete-account; b wait --text "Delete my account"; b find role button click --name "Delete my account"
  b wait --text "1 workout on this device has changes that were never sent."
  b open $BASE/feedback; b wait --text "You have no feedback from a coach yet."; b tab t1
  ```

- **Take it offline.** The workout opens without a connection.

  ```bash
  b set offline on; b reload; b wait --text "1/3 sets"; b wait --fn "!navigator.onLine"
  b screenshot "$EVIDENCE/del-offline.png"
  ```

- **Delete the account on the other device.** Ines reads the page and types the word. Home opens signed out, and says that the account was deleted. A reload keeps the person signed out.

  ```bash
  client open $BASE/; client wait '[aria-label=Account]'; client find role button click --name "Account"
  client wait '[role=menuitem]'; client find role menuitem click --name "Delete account"
  client wait --text "What stays"; shoot client del-page
  client find role button click --name "Delete my account"; client wait '[role=dialog]'
  client find label "Type DELETE to confirm" fill "DELETE"; client eval "document.querySelector('[role=dialog]').innerText.includes('never sent')" | grep -q false; shoot client del-confirm
  client click '[role=dialog] button[type=submit]'; client wait --text "Your account was deleted"; client wait --text "Get Started"
  shoot client del-here; held client | grep -q "ines 0/0"
  client reload; client wait --text "Get Started"; client eval "fetch('/api/auth/session').then(r=>r.text())" | grep -q null
  $V expect "select count(*) || ' ' || (select count(*) from deleted_accounts where user_id = '44444444-4444-4444-8444-444444444444') from users" "3 1"
  $V expect "select count(*) from coaching_relationships" 0
  ```

- **The second device comes back.** Within seconds both tabs show the signed-out Home, and the same sentence. The rows of Ines are gone, and only then her cookie. Vera's workout and its unsent change are still there, and the device has the same id.

  ```bash
  held b | grep -q "vera 1/1, ines 1/1"
  b network unroute "**/api/trpc/session.command*"; b set offline off
  b wait --text "Your account was deleted"; shoot b del-elsewhere
  held b | tee "$EVIDENCE/del-after.txt"; [ "$(cat "$EVIDENCE/del-after.txt")" = "$(sed 's#ines 1/1#ines 0/0#' "$EVIDENCE/del-before.txt")" ]
  b eval "fetch('/api/auth/session').then(r=>r.text())" | grep -q null
  b eval "Object.entries(localStorage).join().includes('44444444-4444-4444-8444-444444444444')" | grep -q false
  b tab t2; b wait --text "Get Started"; b screenshot "$EVIDENCE/del-elsewhere-tab.png"; b tab t1
  b open "$WORKOUT"; b wait 1500; [ "$(b get count '[data-testid=workout-header]')" = 0 ]
  ```

- **Vera signs in there again.** The unsent change arrives.

  ```bash
  $V expect "select count(*) from session_sets where status = 'Completed' and external_load_kg = 60" 0
  $V login "$AB_SESSION-b" vera; b open $BASE/
  $V expect "select count(*) from session_sets where status = 'Completed' and external_load_kg = 60" 1
  held b | grep -q "/0, ines 0/0"
  ```

- **The coach.** Ines is not in the list any more, and in no group of the weeks to review.

  ```bash
  coach open $BASE/coach/clients; coach wait --text "Invite your first client"; shoot coach del-coach-list
  coach eval "document.body.innerText.includes('Ines')" | grep -q false
  coach open $BASE/coach; coach wait --text "Invite your first client"; coach eval "document.body.innerText.includes('Ines')" | grep -q false
  for s in coach client b; do "$s" errors --json | grep -q '"errors":\[\]'; done
  ```

## Gotchas

- Deleting cannot be undone. Take the instance down and up before the next recipe.
- A device where Ines signed out before the deletion keeps the stored workouts, and the page says so.
- The device asks the server only when it is online. Until then it shows the stored workout.
- With `DELETED_ACCOUNT_WIPE=off` the devices show the signed-out Home: no sentence, and nothing is removed. They keep the cookie and clean up once it is on again.
