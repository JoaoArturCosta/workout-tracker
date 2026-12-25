# Review inbox and published feedback

A coach opens `Clients` in the nav, a page named `Weeks to review`, and sees which week of each client needs a look: ready, waiting for the client, or up to date. They mark a week and go on to the next. The client reads the feedback on Home and on a page of its own, and keeps it after the coaching ends.

## Sub-features

- `inbox-groups` puts each client in one group, by the newest week that needs a look.
- `inbox-row` leads to the review of that client and that week, and says what is missing.
- `inbox-next` names the next client and week after a mark. When none is ready it says so and leads back to the inbox.
- `inbox-reopened` waits for the client after the coach opened a week again, and is ready once they saved.
- `inbox-changed` says that a number changed after the mark.
- `inbox-ended` drops a client at once when the coaching ends.
- `feedback-home` shows the last text on the client's Home while it is new, or else the last mark. `New` lasts seven days, and one line stays after that. A week that the coach opened again is always named, with the way to the check-in.
- `feedback-page` lists every reviewed week with its text, also for a former client.
- `feedback-draft` shows the client nothing of a draft.
- `inbox-timed` is the time and the page loads of one weekly cycle with three clients.

## How to get to it (user POV)

- A coach: `Clients` in the nav. The list of all clients and the invites are behind `All clients and invites`.
- A coach, after `Mark as reviewed`: the button that starts with `Next:`, or `Weeks to review` after the last week.
- A client or a former one: the card `Feedback from` and the name of the coach on Home, then `Read feedback`. Without anything new, the line `Feedback from your coach` on Home.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- `$V seed inbox`: Carla coaches Ines, Sam and Vera, and the Check-in day of all three is today. A week of Ines and of Sam ended yesterday, and only Ines sent the weekly check-in. Vera is in the first week.

- **Who is ready.** Ines is ready, Sam is waited for, and Vera is up to date, with the day on which the week ends. The clock starts.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  sam() { agent-browser --session "$AB_SESSION-spare" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 844; "$s" wait 400; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  day() { node -p "const d = new Date(); d.setUTCDate(d.getUTCDate() + ($1)); d.toISOString().slice(0, 10)"; } # days from today
  words() { node -p "new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date('$1T12:00'))"; } # yyyy-mm-dd
  group() { coach wait --fn "[...document.querySelectorAll('section')].some((one) => one.querySelector('h2')?.innerText.startsWith('$1') && one.innerText.includes('$2'))"; } # title, a text in it
  press() { local s="$1"; shift; "$s" wait 2000; "$s" "$@"; } # as a person would, after two seconds
  news() { client eval "[...document.querySelectorAll('[data-slot=badge]')].filter((badge) => badge.innerText === '$1').length" | grep -qx "$2"; } # word, how often on the page of Ines
  stored() { echo "select concat_ws(' | ', coalesce(draft, '-'), coalesce(feedback, '-'), reviewed_at is not null and reopened_at is null) from weekly_reviews where relationship_id::text like 'a$1%'"; } # 1 Ines, 2 Sam
  open_day() { client open $BASE/check-in; client wait "button[aria-pressed][aria-label^='$(words "$1")']"; client click "button[aria-pressed][aria-label^='$(words "$1")']"; client wait 500; } # yyyy-mm-dd
  INES=44444444-4444-4444-8444-444444444444; SAM=55555555-5555-4555-8555-555555555555; WEEK=$(day -7)
  $V seed inbox; $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines; $V login "$AB_SESSION-spare" sam
  START=$(node -p 'Date.now()'); LOADS=1; coach open $BASE/coach; group "Ready for review" "Ines Verify"; group "Waiting for the client" "Sam Verify"; group "Up to date" "Vera Verify"
  coach get text h1 | grep -qx "Weeks to review"; coach get text body | grep -q "Weekly check-in not sent · 5 of 7 days logged"; coach get text body | grep -q "Ends on"
  ```

- **Write to Ines and mark.** The row leads to the week. Before the mark, Home of Ines has no sign of the text. No other week is ready, so the page says so and leads back.

  ```bash
  press coach click "a[href='/coach/clients/$INES/weeks/$WEEK']"; coach wait 'textarea[aria-label=Feedback]'; coach get text h1 | grep -q "Week of"
  press coach fill 'textarea[aria-label=Feedback]' "Boa semana, Ines. Mantém os passos."; coach wait --text "Draft saved. Your client cannot see it."
  client open $BASE/; client wait --text "Your coach"; client wait 1000; [ "$(client get text body | grep -c 'Mantém os passos\|Feedback from')" = 0 ]
  press coach find role button click --name "Mark as reviewed"; coach wait --text "You marked this week on"; coach wait --text "No week is waiting for you."; [ "$(coach get text body | grep -c 'Next:')" = 0 ]
  press coach find role link click --name "Weeks to review"; coach wait --url "**/coach"; group "Up to date" "Ines Verify"; $V expect "$(stored 1)" "- | Boa semana, Ines. Mantém os passos. | t"
  ```

- **Read it as Ines.** Home has the card with `New`, and the page has the whole text with the week and the date.

  ```bash
  client open $BASE/; client wait --text "Feedback from Carla Fictícia"; client wait --text "Boa semana, Ines. Mantém os passos."; news New 1
  client find role link click --name "Read feedback"; client wait --url "**/feedback"; client wait --text "Boa semana, Ines. Mantém os passos."
  ```

- **Sam sends, and is marked without a text.** After a reload Sam is ready. The clock stops. `inbox-timed.txt` has the time and what the coach loaded.

  ```bash
  sam open $BASE/check-in; for SCORE in "Adherence to the plan=7" "Hunger=5" "Sleep quality=6" "Energy=6" "Stress=4" "Drive=8"; do sam wait --text "${SCORE%=*}"; sam find label "${SCORE%=*}" fill "${SCORE#*=}"; done
  press sam find role button click --name "Send weekly check-in"; sam wait --text "You sent this one."
  coach wait 2000; LOADS=$((LOADS + 1)); coach reload; group "Ready for review" "Sam Verify"
  press coach click "a[href='/coach/clients/$SAM/weeks/$WEEK']"; coach wait 'textarea[aria-label=Feedback]'; press coach find role button click --name "Mark as reviewed"; coach wait --text "You marked this week on"
  echo "3 clients, 2 weeks marked, $LOADS page loads and 3 pages opened inside the app by the coach, 6 presses of the coach, $(node -p "((Date.now() - $START) / 1000).toFixed(1)") s with both clients and 2 s before each press" | tee "$EVIDENCE/inbox-timed.txt"
  coach click 'nav a[href="/coach"]'; group "Up to date" "Sam Verify"; coach wait --text "No week is waiting for you."; $V expect "$(stored 2)" "- | - | t"; shoot coach inbox-done-en
  sam open $BASE/; sam wait --text "Your coach reviewed this week and left no comment."
  ```

- **Open the week of Ines again.** The coach waits for Ines, who still has the feedback. Once Ines saves a day the week is ready. The next mark brings the card back as `New`, also when the first one was a week ago.

  ```bash
  coach open "$BASE/coach/clients/$INES/weeks/$WEEK"; coach wait 'textarea[aria-label=Feedback]'; coach find role button click --name "Open the week again"; coach wait --text "Your client can change this week again."
  coach click 'nav a[href="/coach"]'; group "Waiting for the client" "You opened this week again. No change yet."
  client open $BASE/feedback; client wait --text "Your coach opened this week again. You can correct it in your check-in."; client get text body | grep -q "Mantém os passos"
  $V sql "update weekly_reviews set reviewed_at = reviewed_at - interval '8 days' where relationship_id::text like 'a1%'"; client open $BASE/; client wait --text "Feedback from your coach"; news New 0; shoot client feedback-line-en
  open_day "$WEEK"; client find label "Steps" fill "11111"; client find role button click --name "Save $(words "$WEEK")"; $V expect "select steps from daily_checkins where user_id = '$INES' and local_date = '$WEEK'" 11111
  coach reload; group "Ready for review" "You opened this week again."
  coach click "a[href='/coach/clients/$INES/weeks/$WEEK']"; coach wait 'textarea[aria-label=Feedback]'; coach fill 'textarea[aria-label=Feedback]' "Obrigado por corrigires."; coach wait --text "Draft saved."; coach find role button click --name "Mark as reviewed"; coach wait --text "You marked this week on"
  client open $BASE/; client wait --text "Obrigado por corrigires."; news New 1; shoot client feedback-card-en
  ```

- **Change a number after the mark, and leave a newer text.** The app changes no target of a past week, so the database does. Then a newer text is typed and not published. The row says each of them, and the client still reads the published text.

  ```bash
  $V sql "update daily_targets set steps = 9500 where relationship_id::text like 'a1%'"; coach click 'nav a[href="/coach"]'; group "Ready for review" "Changed since you reviewed it"
  coach click "a[href='/coach/clients/$INES/weeks/$WEEK']"; coach wait --text "has changed since you marked it."; coach find role button click --name "Mark as reviewed"; coach wait --fn "!document.body.innerText.includes('has changed since you marked it.')"
  coach fill 'textarea[aria-label=Feedback]' "Ainda por publicar."; coach wait --text "Draft saved."; coach click 'nav a[href="/coach"]'; group "Ready for review" "Newer text not published"; shoot coach inbox-unpublished-en
  client open $BASE/feedback; client wait --text "Obrigado por corrigires."; [ "$(client get text body | grep -c 'Ainda por publicar')" = 0 ]
  ```

- **Again on a phone, in Portuguese, with a next week.** Both weeks are ready. The mark of Ines leads to Sam, at the top of the page and with an empty box. After Sam the page leads back to the inbox.

  ```bash
  $V sql "delete from weekly_reviews"; coach set viewport 390 844; client set viewport 390 844; coach open $BASE/coach; coach wait --text "All clients and invites"; coach find role button click --name "Account"; coach wait '[role=menuitemradio]'; coach wait 300; coach find role menuitemradio click --name "Português"; coach wait --text "Todos os clientes e convites"; coach press Escape; coach wait 500
  group "Por rever" "Ines Verify"; group "Por rever" "Sam Verify"; group "Em dia" "Vera Verify"; coach eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; coach screenshot --full "$EVIDENCE/inbox-pt-390.png"
  coach click "a[href='/coach/clients/$INES/weeks/$WEEK']"; coach wait 'textarea[aria-label=Feedback]'; coach find role button click --name "Escrever feedback"; coach fill 'textarea[aria-label=Feedback]' "Só para a Ines."; coach wait --text "Rascunho guardado."; coach find role button click --name "Marcar como revista"; coach wait --text "A seguir: Sam Verify"; coach screenshot --full "$EVIDENCE/inbox-next-pt-390.png"
  coach click "a[href='/coach/clients/$SAM/weeks/$WEEK'].w-full"; coach wait --url "**/$SAM/weeks/$WEEK"; coach wait 'textarea[aria-label=Feedback]'; coach wait 500; [ -z "$(coach get value 'textarea[aria-label=Feedback]')" ]; coach eval "scrollY === 0" | grep -q true
  coach find role button click --name "Escrever feedback"; coach fill 'textarea[aria-label=Feedback]' "Só para o Sam."; coach wait --text "Rascunho guardado."; coach find role button click --name "Marcar como revista"; coach wait --text "Marcaste esta semana como revista"; coach wait --text "Não tens nenhuma semana por rever."; [ "$(coach get text body | grep -c 'A seguir:')" = 0 ]
  $V expect "$(stored 1)" "- | Só para a Ines. | t"; $V expect "$(stored 2)" "- | Só para o Sam. | t"; coach find role link click --name "Semanas por rever"; coach wait --url "**/coach"; group "Em dia" "Sam Verify"; coach wait --text "Não tens nenhuma semana por rever."
  client open $BASE/; client wait --text "Só para a Ines."; client find role button click --name "Account"; client wait '[role=menuitemradio]'; client wait 300; client find role menuitemradio click --name "Português"; client wait --text "Feedback de Carla Fictícia"; client press Escape; client wait 500; news Novo 1
  client find role link click --name "Ler feedback"; client wait --url "**/feedback"; client wait --text "Só para a Ines."; client eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; client screenshot --full "$EVIDENCE/feedback-pt-390.png"
  client eval "JSON.stringify([localStorage, sessionStorage]).includes('Só para')" | grep -q false; coach eval "JSON.stringify([localStorage, sessionStorage]).includes('Só para')" | grep -q false
  ```

- **End the coaching of Ines.** Ines leaves the inbox at once, still reads the feedback, and finds it from Home.

  ```bash
  coach open "$BASE/coach/clients/$INES"; coach wait --text "Terminar acompanhamento"; coach find role button click --name "Terminar acompanhamento"; answer "Terminar acompanhamento" coach; coach wait --url "**/coach/clients"
  coach click 'nav a[href="/coach"]'; coach wait --text "Sam Verify"; [ "$(coach get text body | grep -c 'Ines Verify')" = 0 ]
  client open $BASE/; client wait --text "Só para a Ines."; client wait 1000; [ "$(client get text body | grep -c 'O teu treinador')" = 0 ]; client open $BASE/feedback; client wait --text "Só para a Ines."
  clean coach client sam
  ```

## Gotchas

- `$V seed inbox` works once, on a baseline instance. It does not go together with `$V seed coaching`: both make Carla the coach of Ines.
- Do not run it across midnight in UTC. The Check-in day is the day of the seed.
- A client is waited for only until their next Check-in day. After it the week is ready with what is there.
- Wait for `Draft saved` before you press the mark. The line about the save moves the button.
- `New` ends seven days after the mark, not when the text is read. Nothing stores whether it was read, and the coach is not told.
- `Next:` reads the inbox after the mark. It goes away while the box holds a text that is not published.
- Not provable here: the time a coach needs to read a week and to think.
