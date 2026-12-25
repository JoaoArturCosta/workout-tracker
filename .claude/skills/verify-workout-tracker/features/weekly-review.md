# Weekly review

A coach opens one week of a client, sees it beside the week before and the targets, writes feedback and marks the week as reviewed. The client then reads the feedback's week as closed, until the coach opens it again. A draft is the coach's alone.

## Sub-features

- `review-list` lists the weeks in the Check-ins tab with averages and state. Each links to its review.
- `review-week` shows the same averages as the client's own page, with last week and the targets beside them.
- `review-draft` saves what is typed about two seconds after the last key. The client gets nothing of it.
- `review-place` keeps a text with the week and the client it was typed for, also when the coach moves on before it is saved.
- `review-not-saved` says on every page that a save failed, keeps the text, asks before the tab closes, and saves it once it can.
- `review-conflict` refuses a mark if the week changed on the way. It marks the new values and keeps the text.
- `review-other-device` shows what another device of the coach saved, and lets the coach choose.
- `review-closed` lets the client read a reviewed week and tells them how to change it.
- `review-reopen` opens it again.
- `review-changed-since` says that something changed after the mark.
- `review-unfinished` offers no mark before the week has ended.
- `review-empty` says that nothing was entered.
- `review-timed` is the time and the presses from the client's page to `Reviewed`.

## How to get to it (user POV)

- A coach: `Clients` in the nav, the name of a client, the `Check-ins` tab, then a week.
- A client: `/check-in`, where a reviewed week says so.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- `$V seed coaching`, then `$V seed review`: Ines has eight ended weeks and the current one. The week that ended last waits for its review. Sam is a client too, and entered nothing.

- **The list and the week that ended last.** The averages are the ones on the client's own page.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  second() { agent-browser --session "$AB_SESSION-second" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 844; "$s" wait 400; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  monday() { node -p "const d = new Date(); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7 + ($1)); d.toISOString().slice(0, 10)"; } # days from the Monday of this week
  words() { node -p "new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date('$1T12:00'))"; } # yyyy-mm-dd
  stored() { echo "select concat_ws(' | ', coalesce(draft, '-'), coalesce(feedback, '-'), reviewed_at is not null and reopened_at is null) from weekly_reviews where week_start = '$1' and relationship_id::text like '${2:-6}%'"; } # week, first digit of the relationship
  call() { "$1" eval "fetch('/api/trpc/$2', $3).then((answer) => answer.text())"; } # person procedure options
  post() { call "$1" "$2" "{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify($3) }"; } # person procedure input
  input() { node -p "encodeURIComponent(JSON.stringify($1))"; }
  box() { coach get value 'textarea[aria-label=Feedback]'; }
  write() { coach fill 'textarea[aria-label=Feedback]' "$1"; }
  mark() { coach find role button click --name "Mark as reviewed"; }
  INES=44444444-4444-4444-8444-444444444444; SAM=55555555-5555-4555-8555-555555555555; WEEK=$(monday -7); BEFORE=$(monday -14); NOW=$(monday 0)
  $V seed coaching; $V seed review; $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-second" carla; $V login "$AB_SESSION-client" ines
  coach open "$BASE/coach/clients/$INES"; coach wait '[role=tab]'; coach find role tab click --name "Check-ins"; coach wait 'table[aria-label=Weeks]'
  [ "$(coach get count 'table[aria-label=Weeks] tbody tr')" = 8 ]; shoot coach review-list-en
  coach find role button click --name "Earlier weeks"; coach wait --fn "document.querySelectorAll('table[aria-label=Weeks] tbody tr').length === 9"
  coach click "a[href$='/weeks/$WEEK']"; coach wait --text "Feedback on the week before"; shoot coach review-open-en
  coach eval "[...document.querySelectorAll('table[aria-label=\"This week\"] tbody tr:has(th)')].map((row) => row.querySelector('td').innerText).join(' ')" > "$EVIDENCE/review-coach.txt"
  client open $BASE/check-in; client wait "button[aria-pressed][aria-label^='$(words "$WEEK")']"; client click "button[aria-pressed][aria-label^='$(words "$WEEK")']"; client wait 500
  client eval "[...document.querySelectorAll('dl > div')].filter((row) => !/^(Weight change|Water)/.test(row.innerText)).map((row) => row.querySelector('dd').innerText.split(' ')[0]).join(' ')" > "$EVIDENCE/review-client.txt"; diff "$EVIDENCE/review-client.txt" "$EVIDENCE/review-coach.txt"
  ```

- **Type feedback and leave before it is saved.** The text is stored for the week it was typed in, and is there on return. Neither the week before nor Sam gets it. The client's own answers hold nothing of it.

  ```bash
  write "Boa semana, Ines."; coach find role link click --name "Week before"; coach wait --url "**/weeks/$BEFORE"; coach wait --text "Week of"; coach wait 'textarea[aria-label=Feedback]'
  box | grep -q "Guarda uma peça"; $V expect "$(stored "$WEEK")" "Boa semana, Ines. | - | f"; $V sql "$(stored "$BEFORE")" | grep -q -- "- | Boa semana. Guarda"
  coach find role link click --name "Week after"; coach wait --url "**/weeks/$WEEK"; coach wait --text "Draft saved. Your client cannot see it."; [ "$(box)" = "Boa semana, Ines." ]
  write "Boa semana, Ines. Mais água."; coach find role link click --name "Ines Verify"; coach wait '[role=tab]'; coach find role link click --name "All clients"; coach wait --text "sam@verify.invalid"; coach find role link click --name "Sam Verify"; coach wait '[role=tab]'
  coach find role tab click --name "Check-ins"; coach wait "a[href$='$SAM/weeks/$WEEK']"; coach click "a[href$='$SAM/weeks/$WEEK']"; coach wait --text "Your client entered nothing in this week."; [ -z "$(box)" ]; shoot coach review-empty-en
  $V expect "$(stored "$WEEK")" "Boa semana, Ines. Mais água. | - | f"; $V expect "select count(*) from weekly_reviews where relationship_id::text like '9%'" 0
  coach open "$BASE/coach/clients/$INES/weeks/$WEEK"; coach wait --text "Draft saved."; [ "$(box)" = "Boa semana, Ines. Mais água." ]; shoot coach review-draft-en
  client reload; client wait 1500; [ "$(client get text body | grep -c 'Mais água')" = 0 ]; call client "checkin.reviews?input=$(input "{ date: null }")" "{}" > "$EVIDENCE/review-client-feed.txt"; [ "$(grep -c 'Mais água' "$EVIDENCE/review-client-feed.txt")" = 0 ]; grep -q "Guarda uma" "$EVIDENCE/review-client-feed.txt"
  ```

- **Lose the connection for a save.** The page says so and keeps the text. No storage of the browser has it. The notice goes along to the next page and leads back. Once the connection returns the text is saved, without a press, and the notice goes.

  ```bash
  coach network route "**/api/trpc/coach.reviews.saveDraft*" --abort; write "Boa semana, Ines. Mais água e mais sono."; coach wait --text "Not saved."; shoot coach review-not-saved-en
  coach eval "JSON.stringify([localStorage, sessionStorage]).includes('mais sono')" | grep -q false
  coach eval "!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))" | grep -q true
  coach find role link click --name "Ines Verify"; coach wait '[role=tab]'; coach get text .toast | grep -q "Your feedback for Ines Verify on the week of .* is not saved."
  coach find role link click --name "Open the week"; coach wait --url "**/weeks/$WEEK"; coach wait --text "Not saved."; [ "$(box)" = "Boa semana, Ines. Mais água e mais sono." ]
  coach network unroute; coach eval "window.dispatchEvent(new Event('online'))"; coach wait --text "Draft saved."; coach wait --fn "!document.querySelector('.toast')"; coach eval "window.dispatchEvent(new Event('beforeunload', { cancelable: true }))" | grep -q true; $V expect "$(stored "$WEEK")" "Boa semana, Ines. Mais água e mais sono. | - | f"
  ```

- **Mark a week that changed on the way.** The client saves a day after the coach opened the page. The mark is refused and stores nothing, the new values are marked, and the text stays. The second press publishes it.

  ```bash
  post client checkin.saveDay "{ date: '$WEEK', values: { steps: 12345 } }" | grep -q result
  mark; coach wait --text "This week changed after you opened it. Your text is still here."; [ "$(box)" = "Boa semana, Ines. Mais água e mais sono." ]; coach get text body | grep -q 12345
  coach eval "[...document.querySelectorAll('mark')].some((value) => value.innerText.startsWith('12345'))" | grep -q true; $V expect "$(stored "$WEEK")" "Boa semana, Ines. Mais água e mais sono. | - | f"
  coach find role button click --name "Go to the first change"; coach eval "document.activeElement.tagName" | grep -q MARK; shoot coach review-conflict-en
  mark; coach wait --text "You marked this week on"; $V expect "$(stored "$WEEK")" "- | Boa semana, Ines. Mais água e mais sono. | t"; shoot coach review-reviewed-en
  ```

- **Read the closed week as the client.** It says why, offers no field to change, and the server refuses a save. The days of this week stay open.

  ```bash
  client open $BASE/check-in; client wait --text "Your coach has reviewed this week. To change it, ask them to open it again."; client click "button[aria-pressed][aria-label^='$(words "$WEEK")']"; client wait 500; shoot client review-client-en
  [ "$(client get count 'form :is(input, textarea):not([readonly])')" = 0 ]; post client checkin.saveDay "{ date: '$WEEK', values: { steps: 1 } }" | grep -q WEEK_REVIEWED; post client checkin.saveWeek "{ weekStart: '$WEEK', energy: 1 }" | grep -q WEEK_REVIEWED
  post client checkin.saveDay "{ date: '$NOW', values: { steps: 7000 } }" | grep -q result
  ```

- **Open it again.** The client can save. The coach then reads that something changed, and still has the feedback.

  ```bash
  coach find role button click --name "Open the week again"; coach wait --text "Your client can change this week again."
  client open $BASE/check-in; client wait --text "You can still correct it."; client click "button[aria-pressed][aria-label^='$(words "$WEEK")']"; client wait 500; client find label "Steps" fill "11111"; client find role button click --name "Save $(words "$WEEK")"
  $V expect "select steps from daily_checkins where user_id = '$INES' and local_date = '$WEEK'" 11111
  coach reload; coach wait --text "Something in this week or the one before has changed since you marked it."; [ "$(box)" = "Boa semana, Ines. Mais água e mais sono." ]; mark; coach wait --text "Open the week again"
  ```

- **Change something in the week before.** The client can no longer do it on that date, so the database does: a set of a workout that arrived late.

  ```bash
  $V sql "update session_sets set actual_reps = 9 where id = (select session_sets.id from session_sets join session_exercises on session_exercises.id = session_exercise_id join workout_sessions on workout_sessions.id = session_id where start_time >= '$BEFORE' and start_time < '$WEEK' and session_sets.mode = 'Reps' limit 1)"
  coach reload; coach wait --text "has changed since you marked it."; mark; coach wait --fn "!document.body.innerText.includes('has changed since you marked it.')"
  ```

- **Write on two devices.** The second one saved first. The coach sees that text and keeps their own.

  ```bash
  second open "$BASE/coach/clients/$INES/weeks/$WEEK"; second wait 'textarea[aria-label=Feedback]'; second fill 'textarea[aria-label=Feedback]' "Do telemóvel."; second wait --text "Draft saved."
  coach eval "document.querySelector('textarea[aria-label=Feedback]').value.length > 0" | grep -q true; write "Do portátil."; coach wait --text "This feedback was changed on another device."; coach get text body | grep -q "Do telemóvel."; shoot coach review-other-device-en
  coach find role button click --name "Keep mine"; coach wait --text "Draft saved."; $V expect "select draft from weekly_reviews where week_start = '$WEEK'" "Do portátil."; mark; coach wait --fn "!document.body.innerText.includes('Draft saved')"
  ```

- **The current week.** It has no mark yet and says when. A request that is written by hand is refused.

  ```bash
  coach open "$BASE/coach/clients/$INES/weeks/$NOW"; coach wait --text "You can mark it after that day."; [ "$(coach get count 'aside button[disabled]')" = 1 ]; shoot coach review-unfinished-en
  ASK=$(input "{ clientId: '$INES', date: '$NOW' }"); VERSION=$(call coach "coach.reviews.week?input=$ASK" "{}" | grep -o 'version[^,}]*' | grep -o '1-[A-Za-z0-9_-]*' | head -1); [ -n "$VERSION" ]
  post coach coach.reviews.mark "{ clientId: '$INES', weekStart: '$NOW', was: '', text: 'x', version: '$VERSION' }" | grep -q WEEK_NOT_ENDED; $V expect "select count(*) from weekly_reviews where week_start = '$NOW'" 0
  ```

- **The same on a phone.** The box is under the numbers, and the bar at the bottom leads to it.

  ```bash
  $V sql "delete from weekly_reviews where week_start = '$WEEK'"; coach set viewport 390 844; coach open "$BASE/coach/clients/$INES/weeks/$WEEK"; coach wait --text "Write feedback"
  coach find role button click --name "Write feedback"; coach eval "document.activeElement.getAttribute('aria-label')" | grep -q Feedback; write "Do telemóvel, com calma."; coach wait --text "Draft saved"
  coach find role link click --name "Week before"; coach wait --url "**/weeks/$BEFORE"; coach wait "a[href$='/weeks/$WEEK']"; coach find role link click --name "Week after"; coach wait --url "**/weeks/$WEEK"; coach wait 'textarea[aria-label=Feedback]'; coach wait 500; [ "$(box)" = "Do telemóvel, com calma." ]
  post client checkin.saveDay "{ date: '$WEEK', values: { steps: 10101 } }" | grep -q result; mark; coach wait --text "This week changed after you opened it."; [ "$(box)" = "Do telemóvel, com calma." ]; mark; coach wait --text "You marked this week on"; $V expect "$(stored "$WEEK")" "- | Do telemóvel, com calma. | t"
  ```

- **Time one review.** Five presses from the client's page: the tab, the week, the box, the paste and the mark. The text of sixty words was prepared. The run waits two seconds before each press. `review-timed.txt` has the seconds, without the time a person needs to read.

  ```bash
  $V sql "delete from weekly_reviews where week_start = '$WEEK'"; coach set viewport 1280 844
  TEXT="Boa semana, Ines. O peso desce ao ritmo certo e as calorias ficaram perto do objetivo quase todos os dias. A proteína falhou na quinta, por isso junta um iogurte ao lanche. Os passos ficaram abaixo no fim de semana, tenta uma caminhada depois do almoço. No agachamento mantém a carga até fazeres três séries de oito. Descansa bem e diz-me como corre tudo."
  START=$(node -p 'Date.now()'); coach open "$BASE/coach/clients/$INES"; coach wait '[role=tab]'; coach wait 2000; coach find role tab click --name "Check-ins"; coach wait "a[href$='/weeks/$WEEK']"
  coach wait 2000; coach click "a[href$='/weeks/$WEEK']"; coach wait 'textarea[aria-label=Feedback]'; coach wait 2000; coach click 'textarea[aria-label=Feedback]'; coach wait 2000; coach keyboard inserttext "$TEXT"
  coach wait 2000; mark; coach wait --text "You marked this week on"
  echo "$(echo "$TEXT" | wc -w | tr -d ' ') words, 5 presses, $(node -p "((Date.now() - $START) / 1000).toFixed(1)") s with 2 s before each press" | tee "$EVIDENCE/review-timed.txt"; $V expect "$(stored "$WEEK")" "- | $TEXT | t"
  clean coach second client
  ```

## Gotchas

- While a text is not saved the browser asks before it leaves the page, so `open` and `reload` wait for an answer. Wait for `Draft saved` first, or use `dialog accept`.
- `$V seed review` needs `$V seed coaching` first. Each works once on an instance.
- The seeded reviews have no comparable version, so the app does not say whether those weeks changed.
- `Feedback` labels the text box and its region. Name the box as `textarea[aria-label=Feedback]`, because `find label` takes the region.
- The change since a mark shows after the page reads the week again: on a load, and when the window gets the focus.
- Do not run it across midnight, or on a device that is not in UTC or Western Europe at the turn of a week.
- Not provable here: the time a coach needs to read the week and to think.
