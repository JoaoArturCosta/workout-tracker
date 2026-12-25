# Daily and weekly check-in

A client logs weight, food, sleep, steps and cardio for a day, and answers six scores and a note once a week. The page shows the week beside the Daily targets. The coach reads the same week from the start date on, and changes nothing.

## Sub-features

- `checkin-home` says on Home whether today is logged, and links to the page.
- `checkin-day` logs today on a phone-sized screen in under a minute.
- `checkin-partial` saves only some fields. A later save adds to the same day.
- `checkin-missed` fills a day of last week. No older day is offered, and the server refuses a closed day and one two days ahead.
- `checkin-unsaved` keeps what was typed when the server is down, in the memory of the page only.
- `checkin-weekly` sends the weekly answers, filed under the week that ended the day before the Check-in day.
- `checkin-correction` sends only what was changed, and is refused once from an older page, which then shows what is stored under what was typed.
- `checkin-next-coach` sends nothing to a new coach that was typed for the one before, and keeps it to be copied.
- `checkin-coach` shows the coach the same numbers. Another person gets nothing.
- `checkin-before-start` keeps a day from before the start date between the client and the app.
- `checkin-sheet` compares a week with a spreadsheet.
- `checkin-release` keeps what was typed while a new version of the app takes over.
- `checkin-offline` opens `/check-in` without a connection.
- `checkin-ended` still saves today when the coaching has just ended, says that the check-in is closed, and keeps only what was not sent.

## How to get to it (user POV)

- A client: `Open check-in` on the `Your check-in` card of Home, which only a person with a coach has.
- A coach: `Clients` in the nav, the name of a client, then the `Check-ins` tab, and a week of the list. What the coach does there is in [Weekly review](./weekly-review.md).

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- Nobody has a coach.

- **A client who started four days ago.** Today is the Check-in day of Ines, so the week that ended yesterday has three days from before the start. Carla sets the targets.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  visitor() { agent-browser --session "$AB_SESSION-visitor" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 1280 390; do "$s" set viewport $w 844; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  button() { "$1" click "xpath=//button[starts-with(normalize-space(), '$2')]"; }
  save() { "$1" click "xpath=//*[@data-slot='card'][.//*[@role='heading'][text()='$2']]//button[@type='submit']"; } # person card
  keys() { local s="$1" k; "$s" focus 'input[type=date]'; for k in $(echo "$2" | grep -o .); do "$s" press "$k" > /dev/null; done; } # person digits
  profile() { coach wait '[role=tab]'; coach find role tab click --name "Profile"; } # after each load of a client's page
  language() { "$1" find role button click --name "$2"; "$1" wait '[role=menuitemradio]'; "$1" wait 300; "$1" find role menuitemradio click --name "$3"; "$1" wait 500; "$1" press Escape; "$1" wait 500; }
  on() { node -p "const d = new Date(); d.setDate(d.getDate() + ($1)); '$2' ? new Intl.DateTimeFormat('$2', { weekday: 'long', month: 'long', day: 'numeric' }).format(d) : new Intl.DateTimeFormat('sv').format(d)"; } # days from today, and a language for words
  pick() { local y m d k; IFS=- read -r y m d <<< "$2"; for k in "$m$d$y" "$d$m$y"; do "$1" eval "document.activeElement.blur()" > /dev/null; keys "$1" "$k"; if [ "$("$1" get value 'input[type=date]')" = "$2" ]; then return; fi; done; return 1; } # person yyyy-mm-dd
  choose() { client click "button[aria-pressed][aria-label^='$(on "$1" "${2:-en}")']"; } # days from today
  row() { echo "select concat_ws(' ', coalesce(weight_kg::text, '-'), coalesce(calories_kcal::text, '-'), coalesce(protein_g::text, '-'), coalesce(carbs_g::text, '-'), coalesce(fat_g::text, '-'), coalesce(sleep_hours::text, '-'), coalesce(steps::text, '-'), coalesce(cardio_minutes::text, '-')) from daily_checkins where local_date = '$(on "$1")'"; } # days from today
  hush() { "$1" eval "document.querySelectorAll('.toast button').forEach((button) => button.click())"; "$1" wait --fn "!document.querySelector('.toast')"; } # closes the toasts
  call() { "$1" eval "fetch('/api/trpc/$2', $3).then((answer) => answer.text())"; } # person procedure options
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines
  coach open $BASE/coach/clients; coach wait --text "Invite your first client"; coach find role button click --name "Invite client"; coach wait '[role=dialog]'; coach wait 300
  coach find label "Name" fill "Ines from the gym"; pick coach "$(on -4)"; coach find role combobox click --name "Check-in day"; coach wait 500; coach find role option click --name "$(on 0 en | cut -d, -f1)" --exact; coach wait 300
  coach find role button click --name "Create link"; coach wait --text "Invite link for Ines from the gym"; LINK=$(coach get value 'input[readonly]')
  client open "$LINK"; client wait '[role=checkbox]'; client find role checkbox click --name "I agree to share this"; client wait 300; client find role button click --name "Accept invite"; client wait --url "**/profile"
  coach open $BASE/coach/clients; coach wait --text "ines@verify.invalid"; coach find role link click --name "Ines Verify"; profile; coach wait --text "Your client has not filled"; CLIENT=$(coach get url)
  coach find label "Steps per day" fill "9000"; coach find label "Calories (kcal)" fill "2150"; coach find label "Sleep (h)" fill "7,5"; coach find label "Protein (g)" fill "140"; coach find label "Cardio per week" fill "150"; coach find label "Water" fill "2,5"; save coach "Daily targets"; coach wait --text "Set on"
  client open $BASE/; client wait --text "You have not logged today yet."; shoot client checkin-home-empty
  ```

- **Log today on a phone.** Ten taps: the link, the eight fields and the button. The run takes two seconds to find each field and a third of a second for each digit. `checkin-timed.txt` has the seconds, which stay under 60.

  ```bash
  client set viewport 390 844; START=$(node -p 'Date.now()')
  client find role link click --name "Open check-in"; client wait --text "Save $(on 0 en)"
  while IFS='=' read -r label value; do
    client wait 2000; client find label "$label" click
    for key in $(echo "$value" | grep -o .); do client wait 300; client press "$key"; done
  done > /dev/null <<< $'Weight (kg)=72,4\nCalories (kcal)=2080\nProtein (g)=138\nCarbs (g)=231\nFat (g)=68\nSleep (h)=7,5\nSteps=9450\nCardio (min)=35'
  client wait 2000; button client "Save $(on 0 en)"; client wait --text "Saved"
  node -p "((Date.now() - $START) / 1000).toFixed(1) + ' s, 10 taps'" | tee "$EVIDENCE/checkin-timed.txt"; [ "$(cut -d. -f1 "$EVIDENCE/checkin-timed.txt")" -lt 60 ]
  $V expect "$(row 0)" "72.40 2080 138 231 68 7.5 9450 35"
  shoot client checkin-today-en; client open $BASE/; client wait --text "Today is logged."
  ```

- **Save two fields, then one more.** All three remain, in one row.

  ```bash
  client open $BASE/check-in; client wait --text "Save $(on 0 en)"; choose -1; client wait --text "Save $(on -1 en)"
  client find label "Weight (kg)" fill "72,9"; client find label "Steps" fill "8200"; button client "Save $(on -1 en)"; $V expect "$(row -1)" "72.90 - - - - - 8200 -"
  client find label "Sleep (h)" fill "6,5"; button client "Save $(on -1 en)"; $V expect "$(row -1)" "72.90 - - - - 6.5 8200 -"
  $V expect "select count(*) from daily_checkins where local_date = '$(on -1)'" 1
  ```

- **Fill days of last week.** The last one is from before the start, and says that the coach does not see it.

  ```bash
  choose -2; client find label "Weight (kg)" fill "73,1"; client find label "Calories (kcal)" fill "2230"; client find label "Protein (g)" fill "131"; client find label "Sleep (h)" fill "8"; client find label "Steps" fill "10100"; button client "Save $(on -2 en)"; $V expect "$(row -2)" "73.10 2230 131 - - 8.0 10100 -"
  choose -4; client find label "Weight (kg)" fill "73,35"; client find label "Calories (kcal)" fill "1990"; client find label "Sleep (h)" fill "7"; client find label "Steps" fill "7600"; client find label "Cardio (min)" fill "50"; button client "Save $(on -4 en)"; $V expect "$(row -4)" "73.35 1990 - - - 7.0 7600 50"
  choose -6; client wait --text "Your coach does not see it."; client find label "Weight (kg)" fill "99,9"; client find label "Steps" fill "111"; button client "Save $(on -6 en)"; $V expect "$(row -6)" "99.90 - - - - - 111 -"
  shoot client checkin-before-start-en
  ```

- **Name a day that is not open.** The strip starts with last week, so the request is written by hand. The server refuses the day before the week before that, which is over on any device, and the one two days ahead. It stores nothing.

  ```bash
  [ "$(client get attr 'button[aria-pressed]' aria-label | cut -d, -f1-2)" = "$(on -7 en)" ]
  for day in -15 2; do
    call client checkin.saveDay "{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date: '$(on $day)', values: { steps: 1 } }) }" | grep -q CHECKIN_DAY_NOT_OPEN
  done
  $V expect "select count(*) from daily_checkins" 5
  ```

- **Stop the server, save, start it, save again.** The values stay on the page. No storage of the browser has them.

  ```bash
  choose -3; client find label "Calories (kcal)" fill "1937"; client find label "Fat (g)" fill "61"
  kill $(lsof -nP -t -iTCP:"${BASE##*:}" -sTCP:LISTEN); client wait 1000
  button client "Save $(on -3 en)"; client wait --text "Can't reach the server."; shoot client checkin-server-down
  values() { client eval "[...document.querySelectorAll('input')].map((input) => input.value).join(' ')"; }
  values | grep -q "1937.*61"
  client eval "(async () => {
    const kept = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((done) => { const open = indexedDB.open(name); open.onsuccess = () => done(open.result); });
      for (const store of db.objectStoreNames) kept.push(JSON.stringify(await new Promise((done) => { const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => done(all.result); })));
      db.close();
    }
    return kept.length > 2 && !kept.join().includes('1937');
  })()" | grep -q true
  $V update | tail -1; values | grep -q "1937.*61"
  button client "Save $(on -3 en)"; $V expect "$(row -3)" "- 1937 - - 61 - - -"
  ```

- **Send the weekly check-in.** Its dates are the seven days that ended yesterday. A score of 11 is explained, and nothing is stored.

  ```bash
  RANGE=$(node -p "const f = new Intl.DateTimeFormat('en', { dateStyle: 'medium' }); f.formatRange(new Date('$(on -7)T12:00'), new Date('$(on -1)T12:00')).replace(/\u2009/g, ' ')")
  client wait --text "Weekly check-in: $RANGE"
  client find label "Adherence to the plan" fill "11"; client find label "Hunger" fill "4"; client wait --text "Enter a whole number from 0 to 10."
  client find label "Adherence to the plan" fill "8"; client find label "Sleep quality" fill "6"; client find label "Energy" fill "7"; client find label "Stress" fill "3"; client find label "Drive" fill "9"
  client find label "Notes for your coach" fill "Dormi pior na quarta"; shoot client checkin-weekly-en; button client "Send weekly check-in"; client wait --text "You sent this one."
  $V expect "select week_start || ' ' || concat_ws(' ', adherence, hunger, sleep_quality, energy, stress, drive, summary) from weekly_checkins" "$(on -7) 8 4 6 7 3 9 Dormi pior na quarta"
  ```

- **Correct it from an older page.** Another device changes a score and the note after this page was read. Its request has no version, as from a page of an older release, and is taken. The save of this page is refused and stores nothing. The form then follows the two changes, keeps the score that was typed and shows the stored one under it. The second press saves it.

  ```bash
  weekly() { echo "select week_start || ' ' || concat_ws(' ', adherence, hunger, sleep_quality, energy, stress, drive, summary) from weekly_checkins"; }
  call client checkin.saveWeek "{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ weekStart: '$(on -7)', stress: 5, summary: 'Dormi pior na quarta, melhor no domingo' }) }" | grep -q 'ok.*true'
  [ "$(client get value 'textarea')" = "Dormi pior na quarta" ]; client find label "Energy" fill "5"; button client "Save weekly check-in"
  client wait --text "This check-in changed since you opened it, so yours was not sent."; client wait --text "Saved now: 7"; $V expect "$(weekly)" "$(on -7) 8 4 6 7 5 9 Dormi pior na quarta, melhor no domingo"
  [ "$(client get value 'textarea')" = "Dormi pior na quarta, melhor no domingo" ]; client eval "[...document.querySelectorAll('input')].map((input) => input.value).join(' ')" | grep -q "8 4 6 5 5 9"; hush client; shoot client checkin-changed-en
  language client Account "Português"; client wait --text "Guardado agora: 7"; shoot client checkin-changed-pt; language client Conta "English"
  button client "Save weekly check-in"; $V expect "$(weekly)" "$(on -7) 8 4 6 5 5 9 Dormi pior na quarta, melhor no domingo"; client wait --fn "!document.body.innerText.includes('Saved now')"
  ```

- **Read it as the coach.** Carla gets a list of weeks and opens each one. She sees the averages and totals that Ines sees, and no field to change a day. The day before the start is not there. What she typed in the Profile tab waits for her while she looks at the list.

  ```bash
  numbers() { "$1" eval "[...document.querySelectorAll('dl')].find((list) => list.innerText.includes('Weight change')).innerText"; } # person
  own() { client eval "[...document.querySelectorAll('dl > div')].filter((row) => !/^(Weight change|Water)/.test(row.innerText)).map((row) => row.querySelector('dd').innerText.split(' ')[0]).join(' ')"; }
  seen() { coach eval "[...document.querySelectorAll('table[aria-label=\"This week\"] tbody tr:has(th)')].map((row) => row.querySelector('td').innerText).join(' ')"; }
  coach open "$CLIENT"; profile; coach wait --text "Private notes"; coach find label "Private notes" fill "Ligar na sexta"
  coach find role tab click --name "Check-ins"; coach wait 'table[aria-label=Weeks]'; [ "$(coach get count 'table[aria-label=Weeks] tbody tr')" = 2 ]; shoot coach checkin-coach-list-en
  profile; coach wait 300; coach eval "[...document.querySelectorAll('textarea')].some((field) => field.value === 'Ligar na sexta')" | grep -q true
  choose 0; client wait 500; numbers client > "$EVIDENCE/week-now-client.txt"; own > "$EVIDENCE/week-now-own.txt"
  coach open "$CLIENT/weeks/$(on 0)"; coach wait 'table[aria-label="This week"]'; seen > "$EVIDENCE/week-now-coach.txt"; diff "$EVIDENCE/week-now-own.txt" "$EVIDENCE/week-now-coach.txt"
  choose -1; client wait 500; numbers client > "$EVIDENCE/week-last-client.txt"; own > "$EVIDENCE/week-last-own.txt"; client get text body | grep -q "These numbers count only the days from"
  coach find role link click --name "Week before"; coach wait --text "Dormi pior na quarta"; seen > "$EVIDENCE/week-last-coach.txt"; diff "$EVIDENCE/week-last-own.txt" "$EVIDENCE/week-last-coach.txt"; grep -q "73.12" "$EVIDENCE/week-last-coach.txt"
  coach get text body > "$EVIDENCE/week-last-coach-page.txt"; [ "$(grep -c "99.9" "$EVIDENCE/week-last-coach-page.txt")" = 0 ]; grep -q "The coaching started on" "$EVIDENCE/week-last-coach-page.txt"
  coach eval "[...document.querySelectorAll('button')].find((button) => button.innerText === 'Week before').disabled" | grep -q true; [ "$(coach get count 'input')" = 0 ]
  shoot coach checkin-coach-en
  ```

- **Ask as another coach.** Vera gets a coach account, which only the database can give. She reads that Ines is not her client, and the server sends her nothing.

  ```bash
  $V sql "insert into coach_profiles (user_id, display_name) values ('11111111-1111-4111-8111-111111111111', 'Vera Fictícia')"
  $V login "$AB_SESSION-visitor" vera; visitor open $BASE/coach/clients; visitor wait --text "Invite your first client"
  visitor open "$CLIENT"; visitor wait --text "This person is not your client, or the coaching has ended."
  ASK="coach.reviews.week?input=$(node -p "encodeURIComponent(JSON.stringify({ clientId: '${CLIENT##*/}', date: null }))")"
  call coach "$ASK" | grep -q weightKg; call visitor "$ASK" | grep -q CLIENT_NOT_FOUND
  ```

- **Compare a week with a spreadsheet.** `checkin-sheet.csv` holds the four shared days of last week, the one day of this week and the formulas. Open it in a spreadsheet, and compare row 7 with `week-last-client.txt` and row 8 with the weight change in `week-now-client.txt`.

  ```bash
  cat > "$EVIDENCE/checkin-sheet.csv" <<CSV
  Day,Weight,Calories,Protein,Fat,Sleep,Steps,Cardio
  $(on -4),73.35,1990,,,7,7600,50
  $(on -3),,1937,,61,,,
  $(on -2),73.1,2230,131,,8,10100,
  $(on -1),72.9,,,,6.5,8200,
  $(on 0),72.4,2080,138,68,7.5,9450,35
  Last week,=AVERAGE(B2:B5),=AVERAGE(C2:C5),=AVERAGE(D2:D5),=AVERAGE(E2:E5),=AVERAGE(F2:F5),=AVERAGE(G2:G5),=SUM(H2:H5)
  Weight change,=AVERAGE(B6:B6)-AVERAGE(B2:B5)
  CSV
  tr '\n' ' ' < "$EVIDENCE/week-now-client.txt" | grep -q "Weight change.*0.72 kg"
  ```

- **Leave a page open until its day has closed.** An old answer is played back: the client's own, two weeks earlier. The refused save says so, names the open days and keeps the values.

  ```bash
  client network requests --clear; client reload; client wait --text "Save $(on 0 en)"; client wait 1000
  ANSWER=$(client network requests --filter "$(on 0)%22%2C%22today" --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.requests[0].requestId')
  OLD=$(client network request "$ANSWER" --json | node -e '
    const body = JSON.parse(require("fs").readFileSync(0)).data.responseBody;
    const answer = typeof body === "string" ? body : JSON.stringify(body);
    process.stdout.write(answer.replace(/"(\d{4}-\d\d-\d\d)"/g, (_, day) => JSON.stringify(new Date(Date.parse(day) - 14 * 864e5).toISOString().slice(0, 10))));')
  client network route "**/api/trpc/*checkin.week?*$(on 0)%22%2C%22today*" --body "$OLD"; client reload; client wait --text "Save $(on -14 en)"; client network unroute
  choose -16; client find label "Weight (kg)" fill "71,8"; client find label "Steps" fill "4321"; button client "Save $(on -16 en)"
  client wait --text "This day can't be changed now. Choose one of the open days."; client wait --text "This day has closed. You can log"; values | grep -q "71,8.*4321"; shoot client checkin-refused-en
  $V expect "select count(*) from daily_checkins where local_date = '$(on -16)'" 0
  ```

- **Release a new version while something is typed.** The new version changes `Templates`, which was not opened yet, takes over, and its server no longer has the old script of that page. The browser drops its copy of it too. The page still opens in the same document, and the value is there afterwards. Once it is cleared, the next page loads the new version.

  ```bash
  release() { client eval "String(window.release)" | grep -q "$1"; }
  client open $BASE/check-in; client wait --text "Save $(on 0 en)"; client eval "navigator.serviceWorker.ready.then(() => true)"; client wait --fn "navigator.serviceWorker.controller !== null"
  client eval "window.first = navigator.serviceWorker.controller; window.release = 'first'"
  client eval "caches.keys().then(async (names) => { for (const name of names) for (const { url } of await (await caches.open(name)).keys()) if (url.includes('/assets/templates-')) window.script = url.split('?')[0]; return window.script; })" | grep -q templates-; client find label "Steps" fill "9999"
  cp src/pages/templates.tsx "$EVIDENCE/templates.tsx.txt"; printf '\nObject.assign(globalThis, { release: "second" });\n' >> src/pages/templates.tsx
  $V update | tail -1; cp "$EVIDENCE/templates.tsx.txt" src/pages/templates.tsx
  client eval "navigator.serviceWorker.getRegistration().then((registration) => registration.update()).then(() => true)"; client wait --fn "navigator.serviceWorker.controller !== window.first"
  client eval "fetch(window.script, { cache: 'reload' }).then(({ status }) => status)" | grep -q 404
  templates() { client click "nav a[href='/templates']"; client wait --url "**/templates"; client wait --text "Create template"; client wait 700; }
  templates; release first; client eval "history.go(-1)"; client wait --text "Save $(on 0 en)"; values | grep -q 9999; shoot client checkin-release-en
  client find label "Steps" fill "9450"; client wait 300; templates; release second
  ```

- **Open it without a connection.** The page comes from the service worker and says what it needs. The device keeps no answer.

  ```bash
  client eval "navigator.serviceWorker.ready.then(() => true)"; client open $BASE/check-in; client wait --text "Save $(on 0 en)"
  client set offline on; client wait --fn "!navigator.onLine"; client open $BASE/check-in; client wait --text "Can't reach the server"
  client eval "performance.getEntriesByType('navigation')[0].workerStart > 0" | grep -q true; client screenshot "$EVIDENCE/checkin-offline.png"
  client eval "caches.keys().then(async names => {
    const lists = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    const paths = lists.flat().map(request => new URL(request.url).pathname);
    return paths.length > 0 && !paths.some(path => /^\/(api|check-in)/.test(path));
  })" | grep -q true
  client set offline off
  ```

- **Change the coach while a page is open.** Ines types a note for Carla. On another device she ends that coaching and accepts Vera, for the same weeks. The first page then sends nothing to Vera: the note moves to a form that says whose it was, and Vera's form is empty. A request that names the ended coaching, or one that does not exist, gets the same answer.

  ```bash
  second() { agent-browser --session "$AB_SESSION-b" "$@"; }
  ENDED=$($V sql "select id from coaching_relationships where status = 'Active'" | grep -oE '[0-9a-f]{8}-[0-9a-f-]{27}')
  client open $BASE/check-in; client wait --text "You sent this one."; client wait 1000; client find label "Notes for your coach" fill "Só para a Carla"
  visitor open $BASE/coach/clients; visitor wait --text "Invite your first client"; visitor find role button click --name "Invite client"; visitor wait '[role=dialog]'; visitor wait 300
  visitor find label "Name" fill "Ines from the club"; pick visitor "$(on -7)"; visitor find role combobox click --name "Check-in day"; visitor wait 500; visitor find role option click --name "$(on 0 en | cut -d, -f1)" --exact; visitor wait 300
  visitor find role button click --name "Create link"; visitor wait --text "Invite link for Ines from the club"; NEXT=$(visitor get value 'input[readonly]')
  $V login "$AB_SESSION-b" ines; second open $BASE/; second wait --text "Your coach"; second find role button click --name "End coaching"; second wait '[role=alertdialog]'; second wait 300; second click 'xpath=//*[@role="alertdialog"]//button[text()="End coaching"]'; $V expect "select count(*) from coaching_relationships where status = 'Active'" 0
  second open "$NEXT"; second wait '[role=checkbox]'; second find role checkbox click --name "I agree to share this"; second wait 300; second find role button click --name "Accept invite"; second wait --url "**/profile"
  client get value textarea | grep -q "Só para a Carla"; button client "Save weekly check-in"; client wait --text "This coaching no longer exists or has already ended."; client wait --text "You typed this for an earlier coaching, and it was not sent."
  client eval "[...document.querySelectorAll('textarea')].map((note) => note.value).join('|')" | grep -q '|.*Só para a Carla'; [ "$(client get count 'button[type=submit]:not([disabled])')" = 0 ]; hush client; shoot client checkin-next-coach-en
  language client Account "Português"; client wait --text "Escreveste isto para um acompanhamento anterior"; shoot client checkin-next-coach-pt; language client Conta "English"
  for id in "$ENDED" 99999999-9999-4999-8999-999999999999; do
    call client checkin.saveWeek "{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ weekStart: '$(on -7)', relationshipId: '$id', updatedAt: null, adherence: 1, hunger: 1, sleepQuality: 1, energy: 1, stress: 1, drive: 1 }) }"
  done | sort -u > "$EVIDENCE/checkin-other-ids.txt"; [ "$(wc -l < "$EVIDENCE/checkin-other-ids.txt")" -eq 1 ]; grep -q RELATIONSHIP_NOT_FOUND "$EVIDENCE/checkin-other-ids.txt"
  $V expect "$(weekly)" "$(on -7) 8 4 6 5 5 9 Dormi pior na quarta, melhor no domingo"; second close
  ```

- **End the coaching while the client types.** Today is still saved, as the client's own day, and has no unsaved mark. The page then says that the check-in is closed and that Progress takes today's weight. The notes that were not sent stay to be copied. Once they are cleared, the page has nothing to fill in. No session had an error.

  ```bash
  client open $BASE/check-in; client wait --text "Save $(on 0 en)"; client find label "Steps" fill "9999"; client find label "Notes for your coach" fill "Boa semana"
  visitor open $BASE/coach/clients; visitor wait --text "ines@verify.invalid"; visitor find role button click --name "End coaching"; visitor wait '[role=alertdialog]'; visitor wait 300; visitor click 'xpath=//*[@role="alertdialog"]//button[text()="End coaching"]'; $V expect "select count(*) from coaching_relationships where ended_at is null" 0
  button client "Save $(on 0 en)"; client wait --text "You have no coach right now, so your check-in is closed."; values | grep -q 9999; [ "$(client get count "button[aria-pressed][aria-label$='not saved']")" = 0 ]; [ "$(client get value textarea)" = "Boa semana" ]
  [ "$(client get count 'button[type=submit]:not([disabled])')" = 0 ]; shoot client checkin-ended-en; $V expect "$(row 0)" "72.40 2080 138 231 68 7.5 9999 35"; $V expect "select count(*) from weekly_checkins where summary = 'Boa semana'" 0
  hush client; language client Account "Português"; client wait --text "o teu check-in está fechado"; shoot client checkin-ended-pt; language client Conta "English"
  client find label "Notes for your coach" fill "x"; client focus textarea; client press Backspace; client wait --text "so there is no check-in to fill in"
  clean client coach visitor
  ```

## Gotchas

- `fill ""` empties the box without the page noticing. Fill one letter and press Backspace.
- A toast stays while its browser is behind another one. Close it with `hush`.
- The button is disabled until something is typed.
- A click that takes 5 s means headless Chrome stopped painting, and the timed run then fails. Close the session and start again.
- On the Check-in day the server still takes the week that the strip has just dropped, for a device that is a day behind. So a day is refused for certain from 15 days back.
- The date is part of the save button and of each day of the strip. Name the day with `on`, never with a fixed date.
- Do not run it across midnight: `on` and the page would mean different days.
- `$V update` after the stopped server builds the same code again. A page that is only left open does not notice.
- The first three days of last week are from before the start. `-7`, `-6` and `-5` never count in a number.
- Not provable here: the seconds a person needs. The timed run has a fixed pace.
