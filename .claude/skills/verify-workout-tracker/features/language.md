# Language

An athlete reads the app in English or European Portuguese. The choice belongs to the account, so it follows them to other devices, and each device remembers it for a start without a connection. Until they choose, the app follows the device.

## Sub-features

- `lang-pick` switches the app at once and stores the choice.
- `lang-screens` shows the nav, Home, the account menu and the alert dialog in Portuguese, on a wide screen and on a phone.
- `lang-lists` shows the workout list and the template list in Portuguese, and names a copy `(cópia)`.
- `lang-workout` runs a workout in Portuguese: values, rest, undo, a tick on a closed set, offline, device control, a conflict, the end.
- `lang-device` shows the choice on a second device without choosing there.
- `lang-zone` stores the device's time zone once.
- `lang-online` and `lang-offline` open every address in Portuguese without a rendering error.
- `lang-offline-pick` refuses a choice made offline and says so.
- `lang-signed-out` keeps the language after signing out.
- `lang-back` returns to English.

## How to get to it (user POV)

- `Account` at the end of the nav, then `English` or `Português` under `Language`.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`, and an English browser.

- **Pick Portuguese.** Choose `Account`, then `Português`. Home changes at once, the page declares `pt-PT`, and the account stores it.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  menu() { ab find role button click --name "$1"; ab wait '[role=menuitemradio]'; ab wait 300; }
  fits() { ab eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; }
  ab open $BASE/; ab wait --text "Your Templates"
  $V expect "select locale is null from users where email = 'vera@verify.invalid'" t
  ab screenshot "$EVIDENCE/lang-home-en-1280.png"
  menu Account; ab screenshot "$EVIDENCE/lang-menu-en-1280.png"
  ab find role menuitemradio click --name "Português"; ab wait --text "Os teus planos"
  ab eval "document.documentElement.lang" | grep -q pt-PT
  $V expect "select locale from users where email = 'vera@verify.invalid'" pt-PT | tee "$EVIDENCE/lang-pick-db.txt"
  ```

- **Look at each screen, wide and narrow.** Read every screenshot: the only English is the brand, the language name `English`, and names of exercises and templates. Nothing scrolls sideways.

  ```bash
  for width in 1280 390; do
    ab set viewport $width 1000; ab open $BASE/; ab wait --text "Os teus planos"; fits
    ab screenshot --full "$EVIDENCE/lang-home-pt-$width.png"
    menu Conta; fits; ab screenshot "$EVIDENCE/lang-menu-pt-$width.png"
    ab find role menuitem click --name "Alertas de descanso"
    ab wait --text "Recebe um alerta quando acaba o descanso"; ab wait 300; fits
    ab screenshot "$EVIDENCE/lang-alerts-pt-$width.png"
  done
  ab set viewport 1280 1000
  ```

- **Open Home on a second device.** It is in Portuguese without choosing there.

  ```bash
  $V login "$AB_SESSION-b"; b open $BASE/; b wait --text "Os teus planos"
  b screenshot "$EVIDENCE/lang-device.png"
  ```

- **Time zone.** The account holds this browser's zone, and a reload does not send it again.

  ```bash
  ZONE=$(ab eval "Intl.DateTimeFormat().resolvedOptions().timeZone" | tr -d '"')
  $V expect "select time_zone from users where email = 'vera@verify.invalid'" "$ZONE" | tee "$EVIDENCE/lang-zone-db.txt"
  ab network requests --clear; ab open $BASE/; ab wait --text "Os teus planos"; ab wait 1000
  ab network requests --filter preferences. | grep -q preferences.get   # requests are being recorded
  ab network requests --filter preferences.setTimeZone | grep -q "No requests captured"
  ```

- **Open every address online.** Five loads of each come from the service worker, in Portuguese, without an error.

  ```bash
  five() { # address text
    for _ in 1 2 3 4 5; do
      ab open "$BASE$1"; ab wait --text "$2"; ab wait 300
      ab eval "performance.getEntriesByType('navigation')[0].workerStart > 0" | grep -q true
      ab errors --json | grep -q '"errors":\[\]'
    done
  }
  ab eval "navigator.serviceWorker.ready.then(() => true)"
  five / "Os teus planos"; five /sessions "Treinos"; five /nowhere "Não foi possível encontrar esta página."
  ```

- **Choose offline.** Lose the network without reloading, then choose `English`. A message says that it failed, and nothing changes.

  ```bash
  ab open $BASE/; ab wait --text "Os teus planos"
  ab set offline on; ab wait --fn "!navigator.onLine"
  menu Conta; ab find role menuitemradio click --name "English"
  ab wait --text "Não foi possível mudar o idioma"; ab wait 300; ab screenshot "$EVIDENCE/lang-offline-pick.png"
  ab wait --text "Os teus planos"; $V expect "select locale from users where email = 'vera@verify.invalid'" pt-PT
  ```

- **Open every address offline.** Pages that need the account say `Sem ligação ao servidor`. An unknown address has its own Portuguese text.

  ```bash
  five / "Sem ligação ao servidor"; ab screenshot "$EVIDENCE/lang-offline-home.png"
  five /sessions "Sem ligação ao servidor"
  five /nowhere "Não foi possível encontrar esta página."; ab screenshot "$EVIDENCE/lang-offline-unknown.png"
  ab eval "caches.keys().then(async names => {
    const lists = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    const paths = lists.flat().map(request => new URL(request.url).pathname);
    return paths.length > 0 && !paths.some(path => path.startsWith('/api'));
  })" | grep -q true
  ab set offline off
  ```

- **Lists.** The workout list and the template list are in Portuguese on a wide screen and on a phone. `Duplicar` names the copy `Verify Push Day (cópia)`. `Arquivar` keeps it on `Dia 2` with `Arquivado`, and `Restaurar` brings it back.

  ```bash
  shoot() { for width in 390 1280; do "${2:-ab}" set viewport $width 1000; "${2:-ab}" wait 300; "${2:-ab}" eval "document.documentElement.scrollWidth <= innerWidth" | grep -q true; "${2:-ab}" screenshot "$EVIDENCE/$1-$width.png"; done; }
  ab open $BASE/sessions; ab wait --text "Ainda não tens treinos terminados."; shoot lang-sessions-empty
  ab open $BASE/templates; ab wait --text "Planos de treino"; ab wait --text "Verify Push Day"; shoot lang-templates
  ab click '[aria-label="Duplicar"]'; ab wait --text "Plano duplicado"
  $V expect "select string_agg(name, ', ' order by name) from workout_templates" "Verify Push Day, Verify Push Day (cópia)"
  ab find role tab click --name "Dia 2"; ab wait --text "Verify Push Day (cópia)"
  COPY='xpath=//*[@data-slot="card"][.//*[text()="Verify Push Day (cópia)"]]'; ab wait 500
  ab click "$COPY//button[@aria-label=\"Arquivar\"]"; ab wait --text "Plano arquivado"; ab wait '[aria-label="Restaurar"]'; shoot lang-template-archived
  ab click '[aria-label="Restaurar"]'; ab wait --text "Plano restaurado"
  $V expect "select count(*) from workout_templates where archived_at is not null" 0
  ```

- **Log a set.** Start the first plan. Type `78,5` and 8 repetitions, and tick the set. The row reads `78,5 kg · 8 reps` and 78.5 is stored. `Descanso` counts down and `Saltar descanso` ends it. `Anular última série` brings the header back to `0/3 séries`. Type the values again and choose set 2. The first tick on set 1 only opens it, showing `78,5` and `8`, and stores nothing. The second stores them. Reload: the value is still there. `load-field.md` proves the other values, also in Portuguese.

  ```bash
  row() { echo "[data-testid=set-row-$1] [id\$=-$2]"; }
  tick() { "${2:-ab}" find role checkbox click --name "Concluir a série $1 de Bench Press"; }
  options() { "${2:-ab}" find role button click --name "Opções do treino"; "${2:-ab}" find role menuitem click --name "$1"; }
  ab open $BASE/; ab wait '[aria-label="Começar Verify Push Day"]:not([disabled])'; ab click '[aria-label="Começar Verify Push Day"]'
  ab wait --url "**/sessions/*-*"; ab wait '[data-testid=set-inline-editor]'; WORKOUT=$(ab get url)
  ab fill "$(row 1 external-load)" "78,5"; ab fill "$(row 1 actual-value)" 8; tick 1
  ab wait --text "78,5 kg · 8 reps"; ab wait '[data-testid=rest-timer]'; ab wait --text "1/3 séries"
  $V expect "select string_agg(external_load_kg::float::text, ' ') from session_sets where status = 'Completed'" 78.5
  ab wait 4000; shoot lang-workout-rest
  ab find role button click --name "Saltar descanso"; ab wait --fn "!document.querySelector('[data-testid=rest-timer]')"
  ab find role button click --name "Anular última série"; ab wait --text "0/3 séries"
  $V expect "select count(*) from session_sets where status = 'Completed'" 0
  ab click '[data-testid=set-row-1] [role=button]'; ab wait 300
  ab fill "$(row 1 external-load)" "78,5"; ab fill "$(row 1 actual-value)" 8
  ab click '[data-testid=set-row-2] [role=button]'; ab wait '[data-testid=set-row-2] [data-testid=set-inline-editor]'; ab wait 300
  tick 1; ab wait '[data-testid=set-row-1] [data-testid=set-inline-editor]'
  ab get value "$(row 1 external-load)" | grep -qx 78,5; ab get value "$(row 1 actual-value)" | grep -qx 8
  ab screenshot "$EVIDENCE/lang-workout-open.png"; ab wait 1000; ab wait --text "0/3 séries"
  $V expect "select count(*) from session_sets where status = 'Completed'" 0
  tick 1
  $V expect "select string_agg(external_load_kg::float::text, ' ') from session_sets where status = 'Completed'" 78.5
  ab reload; ab wait --text "78,5 kg · 8 reps"
  ```

- **Log a set offline.** The page says `1 alteração vai sincronizar mais tarde.` Every address still opens. After reconnecting, 62.5 is stored once and nothing waits.

  ```bash
  ab wait "$(row 2 external-load)"; ab set offline on; ab wait --fn "!navigator.onLine"
  ab fill "$(row 2 external-load)" "62,5"; ab fill "$(row 2 actual-value)" 7; tick 2
  ab wait --text "Estás offline. 1 alteração vai sincronizar mais tarde."; shoot lang-workout-offline
  five "${WORKOUT#"$BASE"}" "1 alteração vai sincronizar mais tarde."
  five /sessions "Sem ligação ao servidor"; five /templates "Sem ligação ao servidor"
  ab screenshot "$EVIDENCE/lang-offline-templates.png"
  ab open "$WORKOUT"; ab wait --text "2/3 séries"; ab set offline off
  $V expect "select count(*) from session_sets where external_load_kg = 62.5" 1 | tee "$EVIDENCE/lang-workout-db.txt"
  ab wait --fn "!document.body.innerText.includes('mais tarde')"
  ```

- **Hand off.** The second device shows the workout as `Só de leitura`. Choose `Opções do treino`, `Controlo do dispositivo` on the first, then the second device. The first says `O controlo passou para o outro dispositivo`, and the second can edit.

  ```bash
  b open "$WORKOUT"; b wait '[data-testid=workout-actions]'; b wait 2000
  options "Controlo do dispositivo" b; b wait --text "Só de leitura"; b wait 300; shoot lang-control-read-only b; b press Escape
  options "Controlo do dispositivo"; ab wait '[data-testid=controller-controls] li button'; ab wait 300; shoot lang-control
  ab click '[data-testid=controller-controls] li button'; ab wait --text "O controlo passou para o outro dispositivo"; ab press Escape
  b wait '[role=checkbox]:not([disabled])'
  ```

- **Cause a conflict.** The second device changes set 1 to 99 kg offline. The first takes control back with `Substituir dispositivo perdido` and stores 70. When the second reconnects, it shows `Conflito de sincronização`. Export the copy, then choose `Usar versão do servidor`: the row reads `70 kg`.

  ```bash
  edit() { "$1" click '[aria-label="Bench Press (concluído)"]'; "$1" wait 300; "$1" click '[data-testid=set-row-1] [role=button]'; "$1" wait 300; "$1" fill "$(row 1 external-load)" "$2"; "$1" press Tab; "$1" wait 500; }
  b set offline on; b wait --fn "!navigator.onLine"; edit b 99; b wait --text "1 alteração vai sincronizar mais tarde."
  ab open "$WORKOUT"; ab wait '[data-testid=workout-actions]'
  options "Controlo do dispositivo"; ab wait '[data-testid=controller-controls] button:not([disabled])'
  ab find role button click --name "Substituir dispositivo perdido"; ab wait '[role=alertdialog]'; ab wait 300; ab screenshot "$EVIDENCE/lang-control-replace.png"
  answer "Substituir"; ab wait --text "Este dispositivo controla agora o treino"; ab press Escape
  ab wait '[role=checkbox]:not([disabled])'; edit ab 70
  $V expect "select count(*) from session_sets where external_load_kg = 70" 1
  b set offline off; b wait '[data-testid=sync-conflict-dialog]'; b wait --text "Conflito de sincronização"; shoot lang-conflict b
  b find role button click --name "Exportar cópia local"
  b wait '[data-testid=sync-conflict-dialog] button:not([disabled])'   # both are disabled during the export
  b find role button click --name "Usar versão do servidor"; answer "Usar versão do servidor" b
  b wait --fn "!document.querySelector('[data-testid=sync-conflict-dialog]')"; b wait --text "Exportar cópia de recuperação"
  $V expect "select count(*) from session_sets where external_load_kg = 99" 0
  ```

- **End it.** Choose `Terminar` and confirm. The header reads `Parcial`, and the workout is in the history.

  ```bash
  options Terminar; ab wait '[role=alertdialog]'; ab wait 300; shoot lang-workout-end; answer Terminar
  ab wait --text "Voltar ao histórico"; ab wait --text "Parcial"; $V expect "select status from workout_sessions" Partial
  ab open $BASE/sessions; ab wait --text "Histórico de treinos"; ab wait --text "Parcial"; shoot lang-sessions
  ab errors --json | grep -q '"errors":\[\]'; b errors --json | grep -q '"errors":\[\]'
  ```

- **Sign out.** Home for visitors is in Portuguese.

  ```bash
  ab open $BASE/; ab wait --text "Os teus planos"
  menu Conta; ab find role menuitem click --name "Terminar sessão"
  ab wait --text "Acompanha a tua evolução"; ab screenshot "$EVIDENCE/lang-signed-out.png"
  ```

- **Back to English.** Sign in again, then choose `English`.

  ```bash
  $V login "$AB_SESSION"; ab open $BASE/; ab wait --text "Os teus planos"
  menu Conta; ab find role menuitemradio click --name "English"; ab wait --text "Your Templates"
  $V expect "select locale from users where email = 'vera@verify.invalid'" en | tee "$EVIDENCE/lang-back-db.txt"
  ab screenshot "$EVIDENCE/lang-back.png"
  ```

## Gotchas

- Every other recipe except `load-field.md` finds things by their English names. Run them with an English browser and an account that never chose, or chose `English`.
- `/progress`, the template editor, alerts from the system and the sign-in page still have English text of their own.
- A rendering error does not show on the page, because React recovers from it. Only `ab errors --json` tells.
- The language shown before choosing is the device's, so the stored value is empty and choosing the language already shown stores nothing.
- The time zone is checked when the app opens and when it returns to the front.
- Not provable here: an installed app on an iPhone.
