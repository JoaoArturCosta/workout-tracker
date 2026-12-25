# Account menu

A signed-in athlete sets up rest alerts for this device, or signs out. `Delete account` is in the same menu, and [account-deletion.md](./account-deletion.md) covers it.

## Sub-features

- `acc-alerts` opens the alert setup card in a dialog.
- `acc-signout` ends the session here and opens the signed-out Home.
- `acc-unsynced` asks first when this device has unsynced changes.

## How to get to it (user POV)

- The person icon at the end of the nav, on every page. Signed out, it is not there.

## Driving it with agent-browser

Preconditions:

- Baseline state.

- **Rest alerts.** Choose `Account`, then `Rest alerts`. A dialog shows `Get rest-finished alerts`. In a browser tab it asks to install the app first.

  ```bash
  ab open $BASE/; ab wait '[aria-label=Account]'; ab find role button click --name "Account"
  ab wait '[role=menuitem]'; ab find role menuitem click --name "Rest alerts"
  ab wait --text "Get rest-finished alerts"; ab screenshot "$EVIDENCE/acc-alerts.png"
  ab find role button click --name "Skip for now"
  ab wait --fn "!document.querySelector('[role=dialog]')"
  ```

- **Sign out.** Choose `Account`, then `Sign out`. Home shows `Get Started`, and the server no longer knows the browser. Run `$V login "$AB_SESSION"` to sign in again.

  ```bash
  ab find role button click --name "Account"; ab wait '[role=menuitem]'
  ab find role menuitem click --name "Sign out"; ab wait --text "Get Started"
  ab eval "fetch('/api/auth/session').then(r=>r.text())"   # null
  ab screenshot "$EVIDENCE/acc-signout.png"
  ```

- **Unsynced changes.** Needs a set completed while the server can't be reached, as in `offline-and-devices.md`. `Sign out` asks `Sign out with unsynced changes?`. `Cancel` changes nothing.

## Gotchas

- Setting up alerts and receiving one needs a real device: `docs/runbooks/rest-alerts.md`.
- Unsynced workouts stay on the device after signing out, and still show on the signed-out pages.
