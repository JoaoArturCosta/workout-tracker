# Language

An athlete reads the app in English or European Portuguese. The choice belongs to the account, so it follows them to other devices, and each device remembers it for a start without a connection. Until they choose, the app follows the device.

## Sub-features

- `lang-pick` switches the app at once and stores the choice.
- `lang-screens` shows the nav, Home, the account menu and the alert dialog in Portuguese, on a wide screen and on a phone.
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
  $V expect "select locale is null from users" t
  ab screenshot "$EVIDENCE/lang-home-en-1280.png"
  menu Account; ab screenshot "$EVIDENCE/lang-menu-en-1280.png"
  ab find role menuitemradio click --name "Português"; ab wait --text "Os teus planos"
  ab eval "document.documentElement.lang" | grep -q pt-PT
  $V expect "select locale from users" pt-PT | tee "$EVIDENCE/lang-pick-db.txt"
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
  $V expect "select time_zone from users" "$ZONE" | tee "$EVIDENCE/lang-zone-db.txt"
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
  ab wait --text "Os teus planos"; $V expect "select locale from users" pt-PT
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

- **Sign out.** Home for visitors is in Portuguese.

  ```bash
  ab open $BASE/; ab wait --text "Os teus planos"
  menu Conta; ab find role menuitem click --name "Terminar sessão"
  ab wait --text "Acompanha a tua evolução"; ab screenshot "$EVIDENCE/lang-signed-out.png"
  ```

- **Back to English.** Sign in again, then choose `English`.

  ```bash
  $V login; ab open $BASE/; ab wait --text "Os teus planos"
  menu Conta; ab find role menuitemradio click --name "English"; ab wait --text "Your Templates"
  $V expect "select locale from users" en | tee "$EVIDENCE/lang-back-db.txt"
  ab screenshot "$EVIDENCE/lang-back.png"
  ```

## Gotchas

- Every other recipe finds things by their English names. Run them with an English browser and an account that never chose, or chose `English`.
- `/sessions`, `/templates`, `/progress` and the workout page still have English text of their own.
- A rendering error does not show on the page, because React recovers from it. Only `ab errors --json` tells.
- The language shown before choosing is the device's, so the stored value is empty and choosing the language already shown stores nothing.
- The time zone is checked when the app opens and when it returns to the front.
- Not provable here: an installed app on an iPhone.
