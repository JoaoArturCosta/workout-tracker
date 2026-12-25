# App updates

A tab or an installed app can stay open on an old version of the app. When it reaches an address that only the new version knows, it loads the new version by itself.

## Sub-features

- `upd-open-tab` moves an open tab from the old version to a new page.
- `upd-link` opens a link to a new page on a device that still has the old version stored.
- `upd-unknown` leaves an address that no version knows on `404`, without reloading again and again.

## How to get to it (user POV)

- Open a link to a page that was added after the app was last opened.

## Driving it with agent-browser

Preconditions:

- Baseline state, launched with `VERIFY_APP=build`. `$V login "$AB_SESSION-b"` ran for the second device.
- No other work in `src/routes`: the recipe adds a page there, and removes it at the end.

- **Unknown address, no new version.** `404` shows as soon as the app knows that there is no newer version, and the page does not reload.

  ```bash
  b() { agent-browser --session "$AB_SESSION-b" "$@"; }
  loaded() { "${2:-ab}" eval "performance.getEntriesByType('navigation')[0].type" | grep -q "$1"; }
  for device in ab b; do
    $device open $BASE/; $device wait --text "Your Templates"
    $device eval "navigator.serviceWorker.ready.then(() => true)"
    $device open $BASE/nowhere; $device wait --text "This page could not be found."; $device wait 3000; loaded navigate $device
    $device open $BASE/; $device wait --text "Your Templates"
  done
  ```

- **Release a version with a new page.** The open tabs keep the old one.

  ```bash
  printf 'import { createFileRoute } from "@tanstack/react-router";\n\nexport const Route = createFileRoute("/new-page")({ ssr: false, component: () => <p>Second version</p> });\n' > src/routes/new-page.tsx
  $V update
  ```

- **Move the open tab there.** It shows the loading screen while the new version installs, never `404`, then reloads once and shows `Second version`.

  ```bash
  ab eval "history.pushState(null, '', '/new-page')"
  ab wait --text "Second version"; loaded reload; ab screenshot "$EVIDENCE/upd-open-tab.png"
  ```

- **Open a link on the second device.** Its first document is still the old version's. It ends on `Second version` too.

  ```bash
  b open $BASE/new-page; b wait --text "Second version"; loaded reload b; b screenshot "$EVIDENCE/upd-link.png"
  ```

- **Unknown address after the update.** `404` stays, and the page does not reload.

  ```bash
  ab open $BASE/nowhere; ab wait --text "This page could not be found."; ab wait 3000; loaded navigate
  ab errors --json | grep -q '"errors":\[\]'; b errors --json | grep -q '"errors":\[\]'
  rm src/routes/new-page.tsx; git checkout src/routeTree.gen.ts
  ```

## Gotchas

- `$V update` builds the checkout as it is and serves it on the same address, with the same database. After this recipe the instance still serves the extra page: run `$V down`.
- A tab reloads once for each version it ran, so a second try needs a new browser session or another `$V update`.
