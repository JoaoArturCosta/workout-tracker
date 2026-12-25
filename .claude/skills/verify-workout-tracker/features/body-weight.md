# Body weight

A person types their weight in one place and sees the latest one on Home. Without a coach that place is Progress, and only for today. With a coach it is the check-in, and the coach reads it from the start date on.

## Sub-features

- `weight-alone` saves today's weight on Progress, for a person without a coach.
- `weight-replace` replaces today's weight with a second one.
- `weight-refused` explains a weight that is out of range, and saves nothing.
- `weight-offline` fails at once without a connection and keeps what was typed. It never saves by itself later.
- `weight-window` keeps every day but today, the week and the weekly form closed to a person without a coach.
- `weight-old-tab` answers the two calls of an older version with "not found".
- `weight-coached` sends a client from Progress to the check-in.
- `weight-home` shows the latest weight on Home, with its date when it is not today's.
- `weight-coach` shows the coach the weights from the start date on, and no earlier one.
- `weight-ended` gives the field on Progress back when the coaching ends.

## How to get to it (user POV)

- `Progress` in the nav, then the `Body weight` card at the end of the page.
- With a coach: `Open check-in` on that card or on Home.
- The latest weight: the `Current Weight` card of Home.

## Driving it with agent-browser

Preconditions:

- Baseline state and English browsers. Nobody has a coach.

- **Save a weight without a coach.** Home shows it without a date, because it is today's.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 1280 390; do "$s" set viewport $w 844; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  button() { "$1" click "xpath=//button[starts-with(normalize-space(), '$2')]"; }
  keys() { local s="$1" k; "$s" focus 'input[type=date]'; for k in $(echo "$2" | grep -o .); do "$s" press "$k" > /dev/null; done; } # person digits
  language() { "$1" find role button click --name "$2"; "$1" wait '[role=menuitemradio]'; "$1" wait 300; "$1" find role menuitemradio click --name "$3"; "$1" wait 500; "$1" press Escape; "$1" wait 500; }
  on() { node -p "const d = new Date(); d.setDate(d.getDate() + ($1)); '$2' ? new Intl.DateTimeFormat('$2', { weekday: 'long', month: 'long', day: 'numeric' }).format(d) : new Intl.DateTimeFormat('sv').format(d)"; } # days from today, and a language for words
  pick() { local y m d k; IFS=- read -r y m d <<< "$2"; for k in "$m$d$y" "$d$m$y"; do "$1" eval "document.activeElement.blur()" > /dev/null; keys "$1" "$k"; if [ "$("$1" get value 'input[type=date]')" = "$2" ]; then return; fi; done; return 1; } # person yyyy-mm-dd
  call() { "$1" eval "fetch('/api/trpc/$2', $3).then((answer) => answer.text())"; } # person procedure options
  post() { call client "$1" "{ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify($2) }"; } # procedure input
  stored() { echo "select string_agg(local_date || ' ' || weight_kg, ', ' order by local_date) from daily_checkins"; }
  weigh() { client find label "Weight (kg)" fill "$1"; client find role button click --name "Save" --exact; }
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines
  client open $BASE/progress; client wait --text "One weight a day."; weigh "72,95"; client wait --text "Saved"; $V expect "$(stored)" "$(on 0) 72.95"
  shoot client weight-alone-en; client open $BASE/; client wait --text "72.95 kg"; [ "$(client get text body | grep -c "Body weight on")" = 0 ]; shoot client weight-home-today-en
  ```

- **Save again today.** The second weight replaces the first.

  ```bash
  client open $BASE/progress; client wait --text "One weight a day."; weigh "72,8"; $V expect "$(stored)" "$(on 0) 72.80"
  client open $BASE/; client wait --text "72.8 kg"
  ```

- **Type a weight that is out of range.** The page explains it, and nothing is sent.

  ```bash
  client open $BASE/progress; client wait --text "One weight a day."; weigh "401"; client wait --text "Enter a number from 20 to 400"; shoot client weight-refused-en
  $V expect "$(stored)" "$(on 0) 72.80"
  ```

- **Save without a connection.** It fails at once, and the weight stays in the field. The connection comes back and nothing is sent, until `Save` is chosen again.

  ```bash
  client open $BASE/progress; client wait --text "One weight a day."; client set offline on; weigh "72,6"; client wait --text "Can't reach the server."
  client set offline off; client wait 3000; $V expect "$(stored)" "$(on 0) 72.80"
  [ "$(client eval "[...document.querySelectorAll('input')].some((input) => input.value === '72,6')")" = true ]
  client find role button click --name "Save" --exact; $V expect "$(stored)" "$(on 0) 72.60"
  ```

- **Ask for more than today without a coach.** The page offers no other day, so the requests are written by hand. The server refuses another day, the week and the weekly form. It no longer knows the two calls of an older version.

  ```bash
  for day in -2 2; do post checkin.saveDay "{ date: '$(on $day)', values: { weightKg: 60 } }" | grep -q CHECKIN_DAY_NOT_OPEN; done
  post checkin.saveWeek "{ weekStart: '$(on -7)', adherence: 8, hunger: 4, sleepQuality: 6, energy: 7, stress: 3, drive: 9 }" | grep -q RELATIONSHIP_NOT_FOUND
  ASK="checkin.week?input=$(node -p "encodeURIComponent(JSON.stringify({ date: '$(on 0)', today: '$(on 0)' }))")"; call client "$ASK" | grep -q RELATIONSHIP_NOT_FOUND
  post progress.logBodyWeight "{ weight: 60, unit: 'kg' }" | grep -q '404'; call client "progress.getBodyWeightHistory?input=%7B%7D" | grep -q '404'
  $V expect "$(stored)" "$(on 0) 72.60"; $V expect "select count(*) from weekly_checkins" 0
  ```

- **Get a coach, who starts today.** Progress has no field any more. It links to the check-in.

  ```bash
  coach open $BASE/coach/clients; coach wait --text "Invite your first client"; coach find role button click --name "Invite client"; coach wait '[role=dialog]'; coach wait 300
  coach find label "Name" fill "Ines from the gym"; pick coach "$(on 0)"; coach find role combobox click --name "Check-in day"; coach wait 500; coach find role option click --name "$(on 0 en | cut -d, -f1)" --exact; coach wait 300
  coach find role button click --name "Create link"; coach wait --text "Invite link for Ines from the gym"; LINK=$(coach get value 'input[readonly]')
  client open "$LINK"; client wait '[role=checkbox]'; client find role checkbox click --name "I agree to share this"; client wait 300; client find role button click --name "Accept invite"; client wait --url "**/profile"
  client open $BASE/progress; client wait --text "Your weight is part of your check-in."; [ "$(client get count 'input')" = 0 ]; shoot client weight-coached-en
  client find role link click --name "Open check-in"; client wait --url "**/check-in"; client wait --text "Save $(on 0 en)"
  ```

- **Log yesterday, and clear today.** Home then shows yesterday's weight with its date, and in Portuguese too. The page says that the coach does not see yesterday.

  ```bash
  client click "button[aria-pressed][aria-label^='$(on -1 en)']"; client wait --text "Your coach does not see it."; client find label "Weight (kg)" fill "73,45"; button client "Save $(on -1 en)"; $V expect "$(stored)" "$(on -1) 73.45, $(on 0) 72.60"
  client click "button[aria-pressed][aria-label^='$(on 0 en)']"; client find label "Weight (kg)" click; client press End; for key in 1 2 3 4; do client press Backspace; done; client wait 300; button client "Save $(on 0 en)"; $V expect "$(stored)" "$(on -1) 73.45"
  client wait --fn "!document.querySelector('li.toast')"; client find role link click --name "Workout Tracker"; client wait --text "73.45 kg"; client wait --text "Body weight on"; shoot client weight-home-earlier-en
  language client Account "Português"; client wait --text "73,45 kg"; client wait --text "Peso corporal a"; shoot client weight-home-earlier-pt
  client open $BASE/progress; client wait --text "O teu peso faz parte do teu check-in."; shoot client weight-coached-pt; language client Conta "English"
  ```

- **Read it as the coach.** Carla sees today's weight and not yesterday's.

  ```bash
  client open $BASE/check-in; client wait --text "Save $(on 0 en)"; client find label "Weight (kg)" fill "72,5"; button client "Save $(on 0 en)"; $V expect "$(stored)" "$(on -1) 73.45, $(on 0) 72.50"
  coach open $BASE/coach/clients; coach wait --text "ines@verify.invalid"; coach find role link click --name "Ines Verify"; coach wait '[role=tab]'; coach find role tab click --name "Check-ins"; coach wait --text "72.5"
  shoot coach weight-coach-en; [ "$(coach get text body | grep -c "73.45")" = 0 ]
  ```

- **End the coaching.** The field is back on Progress, and Home still shows the weight.

  ```bash
  client open $BASE/; client wait --text "72.5 kg"; client find role button click --name "End coaching"; client wait '[role=alertdialog]'; client wait 300; client click 'xpath=//*[@role="alertdialog"]//button[text()="End coaching"]'; $V expect "select count(*) from coaching_relationships where ended_at is null" 0
  client open $BASE/progress; client wait --text "One weight a day."; weigh "72,4"; $V expect "$(stored)" "$(on -1) 73.45, $(on 0) 72.40"
  client open $BASE/; client wait --text "72.4 kg"; shoot client weight-ended-en
  clean client coach
  ```

## Gotchas

- Do not run it across midnight: `on` and the page would mean different days.
- The server's day is the date in UTC, and it takes one day more on each side. Only a date two days away is refused for certain.
- `Weight (kg)` is on Progress and in the check-in. Only the check-in names the day on its button.
- Home and Progress keep an answer for minutes, but a save refreshes the latest weight, also through a nav link. Changes made with `sql` need `open`.
- `fill ""` empties a field without telling the page. Clear one with `Backspace`.
- An empty field on Progress sends nothing. Only the check-in can clear a weight.
