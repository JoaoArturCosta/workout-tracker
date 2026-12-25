# Client profile and Daily targets

A client tells their coach about themself: height, goal, allergies, medication. The coach sets Daily targets for this Coaching week and the next, and keeps private notes, a plan name and a payment date. The client never receives those three.

## Sub-features

- `profile-first` opens the profile right after an invite is accepted, and can be skipped.
- `profile-intake` saves only the typed fields, and takes a comma as a decimal sign.
- `profile-refused` explains a value that cannot be saved, and stores nothing.
- `profile-coach` shows the intake to the coach, who cannot change it.
- `targets-weeks` sets targets for this week and the next. The client sees both.
- `profile-tabs` keeps what the coach typed while they look at another tab.
- `notes-private` stores the coach's notes. Nothing of them reaches the client's browser.
- `targets-passed` refuses a week that has passed, and keeps what was typed.
- `profile-ended` closes the profile for both once the coaching ends.
- `profile-offline` opens `/profile` without a connection.

## How to get to it (user POV)

- A client: `Your profile` on the `Your coach` card of Home, or accepting an invite.
- A coach: `Clients` in the nav, then the name of a client and the `Profile` tab. The payment date is also in the list.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- Nobody has a coach.

- **One browser for each person, and an accepted invite.** Ines lands on her profile, which has no targets yet. From here on, `client-profile.har` keeps every answer that her browser gets.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 900; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  button() { "$1" click "xpath=//button[starts-with(normalize-space(), '$2')]"; }
  save() { "$1" click "xpath=//*[@data-slot='card'][.//*[@role='heading'][text()='$2']]//button[@type='submit']"; } # person card
  keys() { local s="$1" k; "$s" focus 'input[type=date]'; for k in $(echo "$2" | grep -o .); do "$s" press "$k" > /dev/null; done; } # person digits
  profile() { coach wait '[role=tab]'; coach find role tab click --name "Profile"; } # after each load of a client's page
  language() { "$1" find role button click --name "$2"; "$1" wait '[role=menuitemradio]'; "$1" wait 300; "$1" find role menuitemradio click --name "$3"; "$1" wait 500; "$1" press Escape; "$1" wait 500; }
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines
  coach open $BASE/coach/clients; coach wait --text "Invite your first client"; coach find role button click --name "Invite client"; coach wait '[role=dialog]'; coach wait 300
  coach find label "Name" fill "Ines from the gym"; coach find role combobox click --name "Check-in day"; coach wait 500; coach find role option click --name "Monday" --exact; coach wait 300
  coach find role button click --name "Create link"; coach wait --text "Invite link for Ines from the gym"; LINK=$(coach get value 'input[readonly]')
  client network har start --content all
  client open "$LINK"; client wait '[role=checkbox]'; client find role checkbox click --name "I agree to share this"; client wait 300; client find role button click --name "Accept invite"
  client wait --url "**/profile"; client wait --text "No targets set."; client wait --text "Skip for now"; shoot client profile-empty-en
  client find role link click --name "Skip for now"; client wait --url "$BASE/"; client wait --text "Carla Fictícia"; shoot client profile-home-card
  client find role link click --name "Your profile"; client wait --url "**/profile"
  ```

- **Fill the intake in Portuguese.** A height of 1715 and half a date are explained when the field is left, and nothing is stored. `171,5` is stored as 171.5. The fields that were not typed stay empty.

  ```bash
  language client "Account" "Português"; client wait --text "O teu perfil"; shoot client profile-empty-pt
  client find label "Altura (cm)" fill "1715"; client find label "Alergias" click; client wait --text "Escreve um número de 100 a 250, com 1 casa decimal no máximo."
  shoot client profile-refused-pt; client find label "Objetivo" fill "Correr 10 km sem parar"; save client "Sobre ti"; client wait 1000
  $V expect "select count(*) from client_profiles" 0
  keys client 06; client find label "Alergias" click; client wait --text "Escreve uma data completa de 01/01/2000 a 31/12/2100."
  client find label "Altura (cm)" fill "171,5"; client find label "Peso-alvo (kg)" fill "64,25"; keys client 06062031
  client find label "Alergias" fill "Amendoim"; save client "Sobre ti"; client wait --text "Guardado"
  $V expect "select height_cm || ' ' || target_weight_kg || ' ' || target_date || ' ' || goal || ' ' || allergies || ' ' || (medication is null) from client_profiles" "171.5 64.25 2031-06-06 Correr 10 km sem parar Amendoim true"
  client reload; client wait --fn "[...document.querySelectorAll('input')].some(e => e.value === '171,5')"; shoot client profile-filled-pt
  client find label "Alergias" click; client eval "document.activeElement.select()"; client press Backspace; client find label "Medicação" fill "Nenhuma"; save client "Sobre ti"
  $V expect "select height_cm || ' ' || goal || ' ' || (allergies is null) || ' ' || medication from client_profiles" "171.5 Correr 10 km sem parar true Nenhuma"
  ```

- **See it as the coach.** Carla reads the intake in English. Its card has no field and no button.

  ```bash
  coach open $BASE/coach/clients; coach wait --text "ines@verify.invalid"; coach find role link click --name "Ines Verify"; profile; coach wait --text "171.5 cm"; coach wait --text "Correr 10 km sem parar"
  CLIENT=$(coach get url); coach wait --text "Only your client can change this."
  coach eval "(() => { const card = [...document.querySelectorAll('[data-slot=card]')].find(e => e.innerText.includes('Correr 10 km')); return card.querySelectorAll('input, textarea, button').length === 0; })()" | grep -q true
  shoot coach profile-coach-empty
  ```

- **Set the targets of this week and the next.** Next week starts from this week's, and only the changed field differs.

  ```bash
  coach find label "Steps per day" fill "9000"; coach find label "Calories (kcal)" fill "2150"; coach find label "Sleep (h)" fill "7,5"; save coach "Daily targets"; coach wait --text "Set on"
  button coach "Next week"; coach wait --text "Next week keeps this week's targets until you save others."
  coach find label "Steps per day" fill "10.000"; save coach "Daily targets"; coach wait --text "Enter a whole number from 0 to 100000."; coach screenshot "$EVIDENCE/targets-refused.png"
  coach find label "Steps per day" fill "10000"; save coach "Daily targets"
  $V expect "select string_agg(steps || ' ' || calories_kcal || ' ' || sleep_hours, ', ' order by effective_from) from daily_targets" "9000 2150 7.5, 10000 2150 7.5"
  $V expect "select max(effective_from) - min(effective_from) || ' ' || min(extract(isodow from effective_from)) from daily_targets" "7 1"
  client reload; client wait --text "Próxima semana, a partir de"; client wait --text "10000"; client wait --text "9000"; client wait --text "7,5 h"; shoot client profile-targets-pt
  ```

- **Write the private notes.** They wait while Carla looks at the other three tabs. The list shows the payment date.

  ```bash
  coach find label "Plan name" fill "Plano Zebra"; keys coach 03032031; coach find label "Private notes" fill "Faltou duas vezes"
  coach find role tab click --name "Training"; coach wait --text "there is no training to show"; coach find role tab click --name "Programme"; coach wait --text "Create the first one."; coach find role tab click --name "Check-ins"; coach wait "table[aria-label=Weeks]"
  [ "$(coach eval "document.querySelector('textarea').checkVisibility()")" = false ]; profile; coach wait 'textarea'; save coach "Your notes"
  $V expect "select plan_label || ' ' || next_payment_date || ' ' || notes from coach_notes" "Plano Zebra 2031-03-03 Faltou duas vezes"
  shoot coach profile-coach-full; coach find role link click --name "All clients"; coach wait --text "Next payment on Mar 3, 2031"; shoot coach profile-list
  ```

- **Set a week that has passed.** A tab of last week is played back: the coach's own answer, seven days earlier. The server refuses it, the sentence shows, and the typed value waits until the coach picks a week.

  ```bash
  coach network requests --clear; coach open "$CLIENT"; profile; coach wait --text "Set on"
  ANSWER=$(coach network requests --filter "trpc/coach.clients.profile" --json | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.requests.at(-1).requestId')
  OLD=$(coach network request "$ANSWER" --json | node -e '
    const body = JSON.parse(require("fs").readFileSync(0)).data.responseBody;
    const answer = typeof body === "string" ? JSON.parse(body) : body;
    const back = (day) => new Date(Date.parse(day) - 7 * 864e5).toISOString().slice(0, 10);
    const { targets } = answer[0].result.data;
    targets.weeks = { current: back(targets.weeks.current), next: targets.weeks.current };
    process.stdout.write(JSON.stringify(answer));')
  coach network route "**/api/trpc/coach.clients.profile?*" --body "$OLD"; coach reload; profile; coach wait --text "Set on"; coach network unroute
  coach find label "Steps per day" fill "7777"; save coach "Daily targets"; coach wait --text "This week has passed, so its targets can't change."; coach wait 500
  coach find label "Steps per day" get value 2>/dev/null | grep -q 7777 || coach eval "[...document.querySelectorAll('input')].some(e => e.value === '7777')" | grep -q true
  $V expect "select count(*) || ' ' || max(steps) from daily_targets" "2 10000"; shoot coach targets-passed
  button coach "This week"; save coach "Daily targets"
  $V expect "select string_agg(steps::text, ', ' order by effective_from) from daily_targets" "7777, 10000"
  ```

- **Nothing private reached the client.** Ines opens every page that knows of her coach. Neither her pages nor any answer her browser got since the invite hold the notes, the plan name or the payment date. The same search finds her targets and her allergies, so it does work.

  ```bash
  for page in / /profile; do client open "$BASE$page"; client wait --text "treinador"; client wait 1000; client get text body > "$EVIDENCE/client-page$(echo $page | tr / -).txt"; done
  client network har stop "$EVIDENCE/client-profile.har"
  node -e '
    const read = (file) => require("fs").readFileSync(file, "utf8");
    const [har, ...pages] = process.argv.slice(1);
    const answers = JSON.parse(read(har)).log.entries.filter(({ request }) => request.url.includes("/api/trpc/")).map(({ response: { content } }) =>
      Buffer.from(content.text ?? "", content.encoding === "base64" ? "base64" : "utf8").toString());
    const all = [...answers, ...pages.map(read)].join("\n");
    const found = ["Zebra", "Faltou duas", "2031-03-03", "03/03/2031", "planLabel", "nextPaymentDate", "coachNotes"].filter((word) => all.includes(word));
    if (found.length || answers.includes("") || !all.includes("7777") || !all.includes("Amendoim")) { console.error("found", found, "in", answers.length); process.exit(1); }
    console.log(answers.length, "answers read");' "$EVIDENCE/client-profile.har" "$EVIDENCE"/client-page*.txt | tee "$EVIDENCE/client-answers.txt"; [ -s "$EVIDENCE/client-answers.txt" ]
  ```

- **Open it without a connection.** The page comes from the service worker and says what it needs. The device keeps no answer.

  ```bash
  client eval "navigator.serviceWorker.ready.then(() => true)"; client reload; client wait --text "O teu perfil"
  client set offline on; client wait --fn "!navigator.onLine"; client open $BASE/profile; client wait --text "Sem ligação ao servidor"
  client eval "performance.getEntriesByType('navigation')[0].workerStart > 0" | grep -q true; client screenshot "$EVIDENCE/profile-offline.png"
  client eval "caches.keys().then(async names => {
    const lists = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    const paths = lists.flat().map(request => new URL(request.url).pathname);
    return paths.length > 0 && !paths.some(path => /^\/(api|profile)/.test(path));
  })" | grep -q true
  client set offline off
  ```

- **End the coaching.** Ines ends it while Carla has her profile open. Carla's next save is refused and the health data goes away. Ines reads one sentence. No session had an error.

  ```bash
  coach open "$CLIENT"; profile; coach wait --text "171.5 cm"
  client open $BASE/; client wait --text "O teu treinador"; client find role button click --name "Terminar acompanhamento"; answer "Terminar acompanhamento" client
  $V expect "select status from coaching_relationships" Ended
  coach find label "Plan name" fill "x"; save coach "Your notes"; coach wait --text "This person is not your client, or the coaching has ended."
  coach wait --fn "!document.body.innerText.includes('171.5 cm') && !document.querySelector('main textarea, textarea')"
  $V expect "select plan_label from coach_notes" "Plano Zebra"
  client open $BASE/profile; client wait --text "Neste momento não tens treinador"; [ "$(client get count 'textarea')" = 0 ]; shoot client profile-no-coach-pt
  clean coach client
  ```

## Gotchas

- `Save` is disabled until something is typed.
- `fill ""` does not reach the page and `press Meta+a` selects nothing. To clear a field, select its text with `eval` and press Backspace.
- `fill` does nothing in a date field. Press the digits, and use a date that reads the same with the month first, such as 6 June.
- Two cards have a `Save` button on the coach's page, so name the card.
- The Check-in day is a Monday here, so the targets start on Mondays. Around midnight in the client's time zone the week can change during the run.
- Not provable here: the date picker of a phone.
