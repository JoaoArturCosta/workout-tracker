#!/usr/bin/env bash
# Disposable Workout Tracker instance for verification. Usage: see SKILL.md.
#   verify.sh up | update | doctor | env | login [session] [person] | seed coaching, review or inbox | sql "<query>" | expect "<query>" "<value>" | down
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)"
HERE="$ROOT/.claude/skills/verify-workout-tracker/scripts"
SLOT="${VERIFY_SLOT:-0}"
[[ "$SLOT" =~ ^[0-9]{1,2}$ ]] || { echo "VERIFY_SLOT must be 0-99" >&2; exit 2; }
SLOT=$((10#$SLOT))
PORT=$((3400 + SLOT)); PG_PORT=$((55400 + SLOT)); QSTASH_PORT=$((56400 + SLOT))
BASE="http://localhost:$PORT"
STATE="${TMPDIR:-/tmp}"; STATE="${STATE%/}/verify-workout-tracker-$SLOT"
RUN="$(cat "$STATE/run" 2>/dev/null || true)"
EVIDENCE="$ROOT/.verify/evidence/${RUN:-none}"
COOKIE=next-auth.session-token
export LC_ALL=C

# Process env wins over .env.local, so these always replace the real values.
export DATABASE_URL="postgresql://postgres@127.0.0.1:$PG_PORT/workout_verify"
export NEXTAUTH_URL="$BASE" NEXTAUTH_SECRET=verify-only-secret
export GOOGLE_CLIENT_ID=verify GOOGLE_CLIENT_SECRET=verify
# QSTASH_URL points at the local stub, so no publish leaves this machine.
# VERIFY_ALERTS=off launches without alert keys, like an ordinary dev setup.
export QSTASH_URL="http://127.0.0.1:$QSTASH_PORT" QSTASH_TOKEN=verify
export QSTASH_CURRENT_SIGNING_KEY=verify QSTASH_NEXT_SIGNING_KEY=verify
export APP_URL=https://verify.invalid VAPID_SUBJECT=mailto:verify@verify.invalid
unset NODE_ENV QSTASH_REGION QSTASH_DEV VERCEL

die() { echo "FAIL: $*" >&2; exit 1; }
port_pid() { lsof -nP -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1 || true; }
sql() { psql -X -q -v ON_ERROR_STOP=1 "$DATABASE_URL" "$@"; }
owned() { [[ -f "$STATE/root" && "$(cat "$STATE/root")" == "$ROOT" ]]; }
# Each server runs as its own process group; NAME.pid records the group id.
listener_is_ours() { # name port
  local pid; pid="$(port_pid "$2")"
  [[ -n "$pid" && -f "$STATE/$1.pid" ]] &&
    [[ "$(ps -o pgid= -p "$pid" | tr -d ' ')" == "$(cat "$STATE/$1.pid")" ]]
}
stop_group() { # name command-pattern
  [[ -f "$STATE/$1.pid" ]] || return 0
  local pg; pg="$(cat "$STATE/$1.pid")"
  # Match the command too, in case the id was reused by an unrelated process.
  ps -axo pgid=,command= | awk -v g="$pg" '$1==g' | grep -Eq "$2" || return 0
  kill -TERM -- "-$pg" 2>/dev/null || true
  for _ in $(seq 50); do kill -0 -- "-$pg" 2>/dev/null || return 0; sleep 0.1; done
  kill -KILL -- "-$pg" 2>/dev/null || true
}
db_is_ours() {
  [[ -d "$STATE/pg" ]] && [[ "$(sql -Atc 'show data_directory' 2>/dev/null)" -ef "$STATE/pg" ]]
}
# The accounts of seed.sql, all invented.
PEOPLE='vera carla ines sam'
account() { # person: id|name
  case "$1" in
    vera) echo '11111111-1111-4111-8111-111111111111|Vera Verify' ;;
    carla) echo '33333333-3333-4333-8333-333333333333|Carla Verify' ;;
    ines) echo '44444444-4444-4444-8444-444444444444|Ines Verify' ;;
    sam) echo '55555555-5555-4555-8555-555555555555|Sam Verify' ;;
    *) die "unknown person '$1'; one of: $PEOPLE" ;;
  esac
}
token() { # person
  local who; who="$(account "$1")" || exit 1
  (cd "$ROOT" && node_modules/.bin/tsx -e '
    import("./src/server/auth/session-cookie.ts").then(async ({ encodeSessionToken }) =>
      process.stdout.write(await encodeSessionToken(
        { sub: process.argv[1], userId: process.argv[1], name: process.argv[2], email: process.argv[3] },
        process.env.NEXTAUTH_SECRET)))' "${who%%|*}" "${who#*|}" "$1@verify.invalid" 2>/dev/null)
}

teardown() {
  owned || { echo "nothing to clean for slot $SLOT in this checkout"; return 0; }
  local b
  for b in "wt-verify-$SLOT" "wt-verify-$SLOT"-{b,coach,client,spare,visitor,in-app}; do agent-browser --session "$b" close >/dev/null 2>&1 || true; done
  stop_group app 'vite|.output/server'
  stop_group qstash 'qstash-stub'
  if [[ -f "$STATE/pg/postmaster.pid" ]]; then pg_ctl -D "$STATE/pg" -m immediate -w stop >/dev/null; fi
  cp "$STATE"/*.log "$EVIDENCE"/ 2>/dev/null || true
  rm -rf "$STATE"
  echo "cleaned slot $SLOT; evidence and logs kept in $EVIDENCE"
}

make_alert_keys() {
  local vapid; vapid="$(cd "$ROOT" && node -p 'const k=require("web-push").generateVAPIDKeys();k.publicKey+" "+k.privateKey')"
  export NEXT_PUBLIC_VAPID_PUBLIC_KEY="${vapid% *}" VAPID_PRIVATE_KEY="${vapid#* }"
}

# VERIFY_APP=build serves the production build, the only one with a service worker.
start_app() { # dev|build
  local command="exec node node_modules/vite/bin/vite.js dev --port $PORT --strictPort"
  READY_LINE='ready in'
  if [[ "$1" == build ]]; then
    command="node node_modules/vite/bin/vite.js build && exec env NODE_ENV=production PORT=$PORT node .output/server/index.mjs"
    READY_LINE='Listening on'
  fi
  set -m
  (cd "$ROOT" && eval "$command") > "$STATE/app.log" 2>&1 < /dev/null &
  echo $! > "$STATE/app.pid"
  set +m
}

wait_for_app() {
  for _ in $(seq 120); do
    grep -q "$READY_LINE" "$STATE/app.log" && break
    kill -0 "$(cat "$STATE/app.pid")" 2>/dev/null || { tail -20 "$STATE/app.log" >&2; die "the app exited"; }
    sleep 0.5
  done
}

# Release the checkout as it is now, as a second version on the same address.
# Open tabs and the database stay.
update() {
  owned && db_is_ours || die "no instance for slot $SLOT; run up"
  grep -q 'Listening on' "$STATE/app.log" || die "only a VERIFY_APP=build instance can be updated"
  stop_group app 'vite|.output/server'
  make_alert_keys
  start_app build
  wait_for_app
  doctor
}

up() {
  for t in node initdb pg_ctl psql curl lsof; do command -v "$t" >/dev/null || die "missing tool: $t"; done
  [[ -d "$ROOT/node_modules/vite" ]] || die "dependencies missing; run: npm ci"
  [[ ! -e "$STATE" ]] || die "$STATE exists; run doctor to reuse it or down to remove it"
  [[ -z "$(port_pid "$PORT")" ]] || die "port $PORT is in use; set VERIFY_SLOT"
  [[ -z "$(port_pid "$QSTASH_PORT")" ]] || die "port $QSTASH_PORT is in use; set VERIFY_SLOT"
  [[ -z "$(port_pid "$PG_PORT")" ]] || die "port $PG_PORT is in use; set VERIFY_SLOT"
  RUN="$(date +%Y%m%d-%H%M%S)-slot$SLOT"; EVIDENCE="$ROOT/.verify/evidence/$RUN"
  mkdir -p "$STATE" "$EVIDENCE"
  echo "$RUN" > "$STATE/run"
  echo "$ROOT" > "$STATE/root"
  trap 'code=$?; if [[ $code -ne 0 ]]; then echo "launch failed" >&2; teardown >&2; fi' EXIT

  if [[ "${VERIFY_ALERTS:-on}" == off ]]; then
    # An unset key falls back to .env files, which could hold a real QStash token.
    ! grep -qsE '^ *(export +)?(QSTASH_|VAPID_|NEXT_PUBLIC_VAPID_|APP_URL)' "$ROOT"/.env "$ROOT"/.env.local "$ROOT"/.env.development "$ROOT"/.env.development.local ||
      die "a .env file sets alert keys; VERIFY_ALERTS=off needs a checkout without them"
    unset QSTASH_URL QSTASH_TOKEN QSTASH_CURRENT_SIGNING_KEY QSTASH_NEXT_SIGNING_KEY
    unset APP_URL VAPID_SUBJECT VAPID_PRIVATE_KEY NEXT_PUBLIC_VAPID_PUBLIC_KEY
  else
    make_alert_keys
  fi
  # The app boots while the database is prepared; it opens no connection until a request.
  start_app "${VERIFY_APP:-dev}"
  set -m
  node "$HERE/qstash-stub.mjs" "$QSTASH_PORT" "$STATE/qstash.log" > "$STATE/qstash-stub.log" 2>&1 < /dev/null &
  echo $! > "$STATE/qstash.pid"
  set +m

  initdb -D "$STATE/pg" -U postgres --auth=trust --no-sync -E UTF8 --locale=C > "$STATE/initdb.log"
  pg_ctl -D "$STATE/pg" -l "$STATE/postgres.log" -w \
    -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off" start >/dev/null
  # Supabase provides these roles; migration 0005 revokes grants from them.
  psql -X -q -v ON_ERROR_STOP=1 "postgresql://postgres@127.0.0.1:$PG_PORT/postgres" \
    -c 'CREATE ROLE anon' -c 'CREATE ROLE authenticated' -c 'CREATE DATABASE workout_verify'
  (cd "$ROOT" && npm run db:migrate && npm run db:seed) > "$STATE/migrate.log" 2>&1 || { tail -20 "$STATE/migrate.log" >&2; die "migrate/seed failed"; }
  sql -f "$HERE/seed.sql"

  wait_for_app
  # Compile the routes now so the first browser visit does not time out.
  local pids=() p
  for p in / /templates /sessions /progress /sessions/warmup /coach /coach/clients /profile /check-in /feedback /delete-account /invite/warmup /sign-in /api/auth/session; do
    curl -fsS -m 90 -o /dev/null "$BASE$p" & pids+=($!)
  done
  for p in "${pids[@]}"; do wait "$p" || die "a route failed to compile; see app.log"; done
  doctor
}

doctor() {
  local bad=0 body
  check() { if [[ "$2" == ok ]]; then echo "ok    $1"; else echo "FAIL  $1"; bad=1; fi; }
  check "slot $SLOT state belongs to $ROOT" "$(owned && echo ok || echo no)"
  check "app on $BASE was started by this run" "$(listener_is_ours app "$PORT" && echo ok || echo no)"
  check "QStash stub on $QSTASH_PORT was started by this run" "$(listener_is_ours qstash "$QSTASH_PORT" && echo ok || echo no)"
  check "postgres on $PG_PORT uses $STATE/pg" "$(db_is_ours && echo ok || echo no)"
  check "all $(ls "$ROOT"/drizzle/*.sql | wc -l | tr -d ' ') migrations applied" \
    "$([[ "$(sql -Atc 'select count(*) from drizzle.__drizzle_migrations' 2>/dev/null)" == "$(ls "$ROOT"/drizzle/*.sql | wc -l | tr -d ' ')" ]] && echo ok || echo no)"
  body="$(curl -fsS -m 60 -H "Cookie: $COOKIE=$(token vera)" "$BASE/api/trpc/template.getAll?input=%7B%7D" 2>/dev/null || true)"
  check "signed-in API returns data from the fixture database" "$([[ "$body" == *'"result"'*'22222222-2222-4222-8222-222222222222'* ]] && echo ok || echo no)"
  echo "evidence $EVIDENCE"
  echo "head  $(git -C "$ROOT" rev-parse --short HEAD)$([[ -z "$(git -C "$ROOT" status --porcelain)" ]] || echo ' + uncommitted changes')"
  [[ $bad == 0 ]] || die "instance is not worth driving"
  echo "READY $BASE"
}

login() {
  local session="${1:-wt-verify-$SLOT}" person="${2:-vera}" cookie
  listener_is_ours app "$PORT" || die "app is not running for this slot"
  cookie="$(token "$person")"
  agent-browser --session "$session" cookies set "$COOKIE" "$cookie" --url "$BASE" --httpOnly --sameSite Lax >/dev/null
  # Tall enough that dialog buttons are not clipped by their scroll container.
  agent-browser --session "$session" set viewport 1280 1000 >/dev/null
  agent-browser --session "$session" open "$BASE/sessions"
  # Only Vera has a template. The account menu is the only button of the nav.
  if [[ "$person" == vera ]]; then agent-browser --session "$session" wait --text "Verify Push Day"
  else agent-browser --session "$session" wait 'nav button'; fi
}

# Add a fixture of its own to a baseline database. Each file is seed-<name>.sql.
seed() { # name
  db_is_ours || die "fixture database is not running"
  [[ "$1" =~ ^[a-z]+$ && -f "$HERE/seed-$1.sql" ]] || die "no fixture named '$1'"
  sql -f "$HERE/seed-$1.sql"
  echo "seeded $1 in 127.0.0.1:$PG_PORT/workout_verify"
}

# Poll until a one-value query returns the expected value (10 s), then let the
# page apply the refetch that follows a save.
expect_row() {
  db_is_ours || die "fixture database is not running"
  local got
  for _ in $(seq 50); do
    got="$(sql -Atc "$1")"
    if [[ "$got" == "$2" ]]; then sleep 0.5; echo "stored: $got"; return 0; fi
    sleep 0.2
  done
  die "expected '$2', stored '$got': $1"
}

case "${1:-}" in
  up) up ;;
  update) update ;;
  doctor) doctor ;;
  env)
    [[ -n "$RUN" ]] || die "no instance for slot $SLOT; run up"
    printf 'export BASE=%q AB_SESSION=%q EVIDENCE=%q APP_LOG=%q QSTASH_LOG=%q VERIFY_SLOT=%q\nV=%q\n' \
      "$BASE" "wt-verify-$SLOT" "$EVIDENCE" "$STATE/app.log" "$STATE/qstash.log" "$SLOT" "$HERE/verify.sh"
    echo 'ab() { agent-browser --session "$AB_SESSION" "$@"; }'
    # answer "<button>" [ab-like function]: answer the open question, then wait until it is gone.
    echo 'answer() { local on="${2:-ab}"; "$on" wait "[role=alertdialog]" && "$on" click "xpath=//*[@role='"'alertdialog'"']//button[normalize-space()='"'"'$1'"'"']" && "$on" wait --fn "!document.querySelector('"'[role=alertdialog]'"')"; }' ;;
  login) login "${2:-}" "${3:-}" ;;
  seed) seed "${2:?fixture required}" ;;
  sql) db_is_ours || die "fixture database is not running"; sql -c "${2:?query required}" ;;
  expect) expect_row "${2:?query required}" "${3?expected value required}" ;;
  down) teardown ;;
  *) sed -n '2,3p' "$0"; exit 2 ;;
esac
