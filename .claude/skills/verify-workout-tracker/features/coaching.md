# Coaching

A coach invites a client with a link. The client reads what they will share, agrees, and accepts. From then on the coach sees them in the client list, until either of them ends it.

## Sub-features

- `coach-invite` makes a link that shows once, and a new link that replaces it.
- `coach-visitor` shows an invite to someone signed out, in both languages, and sends them to Google.
- `coach-in-app` asks to leave the browser inside another app.
- `coach-accept` accepts only after the tick, and shows the coach on the client's Home.
- `coach-list` shows the client as Active with name and email, and opens their page.
- `coach-dead-link` shows a used link and a guessed one the same page.
- `coach-spare` refuses another account on the link of a former client.
- `coach-end` ends the coaching from the client's side, and the coach loses the page at once.
- `coach-again` invites the former client again. The same row becomes Active.
- `coach-solo` shows a person without a coach none of it.
- `coach-offline` opens every new address without a connection.
- `sign-in` starts at Home and after a failure, without a page of the sign-in library.

## How to get to it (user POV)

- A coach: `Clients` in the nav, then `Invite client`.
- A client: the link the coach sent. After accepting, `Your coach` on Home.
- `/sign-in`: where a sign-in ends that did not work.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and English browsers.
- The fixture also holds Carla (a coach), Ines and Sam. Nobody has a coach.

- **One browser for each person.** Carla sees `Clients` in the nav, also on a phone, with every link in view.

  ```bash
  coach() { agent-browser --session "$AB_SESSION-coach" "$@"; }
  client() { agent-browser --session "$AB_SESSION-client" "$@"; }
  spare() { agent-browser --session "$AB_SESSION-spare" "$@"; }
  visitor() { agent-browser --session "$AB_SESSION-visitor" "$@"; }
  shoot() { local s="$1" n="$2" w; for w in 390 1280; do "$s" set viewport $w 900; "$s" wait 300; "$s" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "$s" screenshot --full "$EVIDENCE/$n-$w.png"; done; }
  clean() { local s; for s in "$@"; do "$s" errors --json | grep -q '"errors":\[\]'; done; }
  $V login "$AB_SESSION-coach" carla; $V login "$AB_SESSION-client" ines; $V login "$AB_SESSION-spare" sam
  coach set viewport 390 900; coach open $BASE/; coach wait 'nav a[href="/coach"]'; coach wait 300
  coach eval "[...document.querySelectorAll('nav a, nav button')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })" | grep -q true
  shoot coach coach-nav
  ```

- **Invite.** `Invite client` refuses an empty form. With a name and a Check-in day it shows the link once. The stored row holds only its hash.

  ```bash
  coach click 'nav a[href="/coach"]'; coach wait --text "Invite your first client"; shoot coach inbox-empty
  coach find role link click --name "Invite client"; coach wait --url "**/coach/clients"; coach wait --fn "[...document.querySelectorAll('button')].some(b => b.textContent === 'Invite client')"; shoot coach coach-empty
  coach find role button click --name "Invite client"; coach wait '[role=dialog]'; coach wait 300
  coach find role button click --name "Create link"; coach wait --text "Enter a name of up to 80 characters."; coach wait --text "Choose a day."
  coach find label "Name" fill "Ines from the gym"
  coach find role combobox click --name "Check-in day"; coach wait 500; coach find role option click --name "Wednesday" --exact; coach wait 300
  shoot coach coach-form
  coach find role button click --name "Create link"; coach wait --text "Invite link for Ines from the gym"
  LINK=$(coach get value '#main input[readonly], input[readonly]'); echo "$LINK" | grep -q "^$BASE/invite/."
  $V expect "select status || ' ' || checkin_weekday || ' ' || (start_date = current_date) from coaching_relationships" "Invited 3 true"
  $V expect "select count(*) from coaching_relationships where invite_token_hash = '${LINK##*/}'" 0
  shoot coach coach-link
  ```

- **Replace the link.** `New link` shows another one, and the first stops working. A reload shows no link.

  ```bash
  FIRST=$LINK; coach find role button click --name "New link"; coach wait --text "The link you sent before no longer works."
  LINK=$(coach get value 'input[readonly]'); [ "$LINK" != "$FIRST" ]
  visitor open "$FIRST"; visitor wait --text "This invite link does not work."
  coach reload; coach wait --text "Link works until"; [ "$(coach get count 'input[readonly]')" = 0 ]
  ```

- **Open it signed out.** The page names the coach, the start date, the Check-in day and what is shared, but offers no way to accept. `Português` changes it, a reload keeps it, and `Iniciar sessão com o Google` goes to Google with this page as the way back. The route is cut there, so nothing reaches Google.

  ```bash
  visitor network route "https://accounts.google.com/**" --abort
  visitor open "$LINK"; visitor wait --text "Invite from Carla Fictícia"; visitor wait --text "Wednesday"
  visitor wait --text "allergies, foods you avoid, food restrictions and medication"
  [ "$(visitor get count '[role=checkbox]')" = 0 ]; shoot visitor invite-visitor-en
  visitor find role button click --name "Português"; visitor wait --text "Convite de Carla Fictícia"
  visitor reload; visitor wait --text "Convite de Carla Fictícia"; visitor wait --text "quarta-feira"; shoot visitor invite-visitor-pt
  visitor network requests --clear; visitor find role button click --name "Iniciar sessão com o Google"
  for _ in $(seq 20); do visitor network requests --json | grep -q accounts.google.com && break; visitor wait 250; done
  visitor network requests --json > "$EVIDENCE/coach-google.json"; grep -q "accounts.google.com/o/oauth2" "$EVIDENCE/coach-google.json"
  visitor open $BASE/sign-in; visitor cookies get --json | grep -q "%2Finvite%2F${LINK##*/}%3Flang%3Dpt-PT"
  ```

- **Sign in from Home and after a failure.** `Get Started` posts and goes to Google too. A sign-in that failed lands on the app's own page.

  ```bash
  visitor cookies clear; visitor network requests --clear; visitor open $BASE/; visitor wait --text "Get Started"
  visitor find role button click --name "Get Started"
  for _ in $(seq 20); do visitor network requests --json | grep -q accounts.google.com && break; visitor wait 250; done
  visitor network requests --json | grep -q "accounts.google.com/o/oauth2"
  visitor open "$BASE/api/auth/error?error=AccessDenied"; visitor wait --url "**/sign-in?error=AccessDenied"; visitor wait --text "Sign-in did not finish"; shoot visitor sign-in-en
  visitor find role button click --name "Português"; visitor wait --text "O início de sessão não terminou"; shoot visitor sign-in-pt
  ```

- **Open it inside another app.** The page asks for Safari or Chrome, and still lets the person try.

  ```bash
  agent-browser --session "$AB_SESSION-in-app" --user-agent "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0" open "$LINK"
  inapp() { agent-browser --session "$AB_SESSION-in-app" "$@"; }
  inapp wait --text "Open this page in Safari or Chrome"; inapp wait --text "Try to sign in here anyway"; shoot inapp invite-in-app
  clean inapp; inapp close
  ```

- **Accept.** Ines ticks the box, which frees the button. Her profile opens. Home shows `Your coach`, with the terms.

  ```bash
  client open "$LINK"; client wait --text "Invite from Carla Fictícia"; client wait --text "Signed in as ines@verify.invalid"
  client wait '[role=checkbox]'; shoot client invite-client
  client is enabled 'xpath=//button[text()="Accept invite"]' | grep -q false
  $V expect "select status from coaching_relationships" Invited
  client find role checkbox click --name "I agree to share this"; client wait 300; client find role button click --name "Accept invite"
  client wait --url "**/profile"; client wait --text "Your profile"; client open $BASE/; client wait --text "Your coach"; client wait --text "Carla Fictícia"; client wait --text "Wednesday"; shoot client home-card
  $V expect "select status || ' ' || (client_id = (select id from users where email = 'ines@verify.invalid')) || ' ' || consent_version from coaching_relationships" "Active true 2027-01"
  $V expect "select count(*) from coaching_consents" 1
  client open "$LINK"; client wait --text "You are already coached by Carla Fictícia"; shoot client invite-coached
  ```

- **See the client.** Carla's list has Ines under `Active` with her name and email. The page of a client shows the same, and an address that is nobody's client shows one sentence.

  ```bash
  coach reload; coach wait --text "ines@verify.invalid"; coach get text 'section[aria-labelledby]' | grep -q Active
  coach find role link click --name "Ines Verify"; coach wait --url "**/coach/clients/*"; coach wait --text "ines@verify.invalid"; coach wait --text "Wednesday"
  CLIENT=$(coach get url); shoot coach client-page
  coach open "$BASE/coach/clients/00000000-0000-4000-8000-000000000000"; coach wait --text "This person is not your client, or the coaching has ended."
  coach open "$BASE/coach/clients/nobody"; coach wait --text "This person is not your client, or the coaching has ended."
  spare open "$CLIENT"; spare wait --text "Only a coach can do this."
  for PAGE in coach coach/clients; do spare open "$BASE/$PAGE"; spare wait --text "Only a coach can do this."; done
  ```

- **Try a used link and a guessed one.** Both show the same page.

  ```bash
  page() { { spare open "$1"; spare wait --text "You can't use this invite"; spare wait 500; } > /dev/null; spare get text main; }
  page "$LINK" > "$EVIDENCE/coach-link-used.txt"; page "$BASE/invite/$(printf 'x%.0s' $(seq 43))" > "$EVIDENCE/coach-link-guessed.txt"
  cmp "$EVIDENCE/coach-link-used.txt" "$EVIDENCE/coach-link-guessed.txt"; shoot spare invite-invalid
  ```

- **End it as the client.** Carla has the page of Ines open. Ines ends the coaching, and her card goes away. Carla's next request is refused, and her list has Ines under `Ended`, without her email.

  ```bash
  coach open "$CLIENT"; coach wait --text "ines@verify.invalid"
  client open $BASE/; client wait --text "Your coach"; client find role button click --name "End coaching"; answer "Cancel" client
  $V expect "select status from coaching_relationships" Active
  client find role button click --name "End coaching"; client wait '[role=alertdialog]'; client wait 300; client screenshot "$EVIDENCE/home-end.png"; answer "End coaching" client
  client wait --fn "!document.body.innerText.includes('Your coach')"
  $V expect "select status || ' ' || (ended_by = client_id) from coaching_relationships" "Ended true"
  coach find role button click --name "End coaching"; answer "End coaching" coach
  coach wait --text "This person is not your client, or the coaching has ended."; coach wait --fn "!document.body.innerText.includes('ines@verify.invalid')"
  coach find role link click --name "All clients"; coach wait --text "Invite again"; coach wait --fn "!document.body.innerText.includes('ines@verify.invalid')"
  ```

- **Invite her again.** The form asks only for a start date. Sam is refused on that link. Ines is told that her earlier data becomes visible again, and accepts. The same row is Active, with a second consent.

  ```bash
  ROW=$($V sql "select id from coaching_relationships" | sed -n 3p | tr -d ' ')
  coach find role button click --name "Invite again"; coach wait '[role=dialog]'; [ "$(coach get count '[role=dialog] [role=combobox]')" = 0 ]
  coach find role button click --name "Create link"; coach wait --text "Invite link for Ines from the gym"; LINK=$(coach get value 'input[readonly]')
  spare open "$LINK"; spare wait --text "This invite is for another account."; [ "$(spare get count '[role=checkbox]')" = 0 ]
  client open "$LINK"; client wait --text "You worked with Carla Fictícia before."; shoot client invite-again
  client find role checkbox click --name "I agree to share this"; client wait 300; client find role button click --name "Accept invite"; client wait --text "Your coach"
  $V expect "select id || ' ' || status || ' ' || checkin_weekday from coaching_relationships" "$ROW Active 3"
  $V expect "select count(*) from coaching_consents" 2
  ```

- **All three groups, in both languages.** Invite two more people under `Invited` and cancel one of them. Then read each screenshot in Portuguese: only names and addresses stay as they are.

  ```bash
  invite() { coach find role button click --name "Invite client"; coach wait '[role=dialog]'; coach wait 300; coach find label "Name" fill "$1"; coach find role combobox click --name "Check-in day"; coach wait 500; coach find role option click --name "Monday" --exact; coach wait 300; coach find role button click --name "Create link"; coach wait --text "Invite link for $1"; }
  coach open $BASE/coach/clients; coach wait --text "ines@verify.invalid"; invite "Sam"; LINK=$(coach get value 'input[readonly]'); invite "Nobody"
  coach click 'xpath=//li[.//p[text()="Nobody"]]//button[text()="Cancel invite"]'; answer "Cancel invite" coach
  coach wait --fn "!document.body.innerText.includes('Nobody')"; $V expect "select count(*) from coaching_relationships" 2
  spare open "$LINK"; spare wait '[role=checkbox]'; spare find role checkbox click --name "I agree to share this"; spare wait 300; spare find role button click --name "Accept invite"; spare wait --text "Your coach"
  coach reload; coach wait --text "sam@verify.invalid"
  coach click 'xpath=//li[contains(., "sam@verify.invalid")]//button[text()="End coaching"]'; answer "End coaching" coach; coach wait --text "Invite again"
  spare open $BASE/; spare wait --text "Your Templates"; spare wait 1000; spare wait --fn "!document.body.innerText.includes('Your coach')"
  invite "Olga"; shoot coach coach-groups-en
  coach find role button click --name "Account"; coach wait '[role=menuitemradio]'; coach wait 300; coach find role menuitemradio click --name "Português"; coach wait --text "Convidar cliente"
  coach press Escape; coach wait 500; shoot coach coach-groups-pt
  coach open "$CLIENT"; coach wait --text "Dia de check-in"; shoot coach client-page-pt
  ```

- **Open every new address without a connection.** Each comes from the service worker and says what it needs. No address of an invite or a client is stored on the device.

  ```bash
  five() { # address text
    for _ in 1 2 3 4 5; do coach open "$1"; coach wait --text "$2"; coach wait 300; coach eval "performance.getEntriesByType('navigation')[0].workerStart > 0" | grep -q true; done
  }
  coach eval "navigator.serviceWorker.ready.then(() => true)"
  five $BASE/coach "Ines Verify"; five $BASE/feedback "Ainda não tens feedback"; five $BASE/coach/clients "ines@verify.invalid"; five "$CLIENT" "ines@verify.invalid"; five "$BASE/invite/guess" "Não podes usar este convite"; five "$BASE/sign-in" "O início de sessão não terminou"
  coach set offline on; coach wait --fn "!navigator.onLine"
  five $BASE/coach "Sem ligação ao servidor"; five $BASE/feedback "Sem ligação ao servidor"; five $BASE/coach/clients "Sem ligação ao servidor"; coach screenshot "$EVIDENCE/coach-offline.png"
  five "$CLIENT" "Sem ligação ao servidor"; five "$BASE/invite/guess" "Um convite só abre com ligação"; five "$BASE/sign-in" "O início de sessão não terminou"
  coach eval "caches.keys().then(async names => {
    const lists = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    const paths = lists.flat().map(request => new URL(request.url).pathname);
    return paths.length > 0 && !paths.some(path => /^\/(api|invite|coach|feedback)/.test(path));
  })" | grep -q true
  coach set offline off
  ```

- **A person without a coach.** Vera's nav has no `Clients`, and her Home has no `Your coach`. No session had an error.

  ```bash
  $V login "$AB_SESSION"; ab open $BASE/; ab wait --text "Verify Push Day"; ab wait 1000
  [ "$(ab get count 'nav a[href="/coach"]')" = 0 ]; ab wait --fn "!document.body.innerText.includes('Your coach')"
  ab screenshot "$EVIDENCE/coach-solo.png"; clean ab coach client spare visitor
  ```

## Gotchas

- `login` takes the person as its second argument: `carla`, `ines`, `sam`. Without one it signs in Vera.
- The link is on the screen only until `Done`, a reload or another page. The database has only its hash, so read it from the field.
- A tick has no effect on the server. Only `Accept invite` stores something.
- Not provable here: Google's own pages, the browsers inside Instagram and WhatsApp, and Safari on an iPhone.
