# Account deletion

A person deletes their account in the app (`account.delete`, see
[ADR 0019](../adr/0019-delete-an-account-in-one-transaction.md)). Two cases need a hand:
a coach with clients or with former clients who still have an account, and a restored backup.

Each deletion writes a row to `deleted_accounts` (the id and the time) and one log line,
`Account deleted`, with the id. Look for these when someone asks whether it happened.

## Before and after the deploy

1. Apply migration `0013` first. The new code reads `users.removed_at` on every request of a
   signed-in person, so without it they all get a 503. This also holds for a preview that
   uses the same database. The code that runs now works with the new columns.

   Do it while nobody trains, and close every open query first (a dump, a report, a console
   with a transaction): `select pid, state, xact_start, query from pg_stat_activity where
   xact_start is not null order by xact_start;` shows them. The migration waits up to 3
   seconds for each lock, not in all, so the waits can add up. In a test with several open
   transactions it took 12 seconds, and a sign-in waited 9. If it stops with
   `canceling statement due to lock timeout`, it changed nothing: end what holds the lock and
   run it again.
2. After the deploy, clear the Google tokens that earlier sign-ins stored. Start with a dry
   run, which prints the target and two counts:

   ```sh
   export CLEAR_TOKENS_DATABASE_URL=...
   npx tsx scripts/clear-google-tokens.ts
   ```

   For a database on another machine it asks for `--confirm <user>@<host>:<port>/<database>`.
   Run it again with the options it prints, then unset the variable. Nobody is signed out.

## Stop devices from removing data

When the server says that an account was deleted, each device of that person removes what
it stored about them. Only a row in `deleted_accounts` without a row in `users` causes this.
If it ever happens to someone who did not delete their account:

1. Set `DELETED_ACCOUNT_WIPE=off` in the environment of the app and **deploy again**: a
   running deployment keeps the old value. Devices then show the signed-out page and remove
   nothing. What a device already removed does not come back.
2. Find out why the user row is missing or the record is there, before you turn it on again.
   Unset, empty and `on` turn it on. Any other value turns it off, also `Off`, `ON` and
   `true`. When it is on again, the devices that opened meanwhile learn of their deletion
   the next time they open the app.

The switch does not stop a device that was told before and did not finish. It has a note and
finishes the next time the app opens there with a connection, unless that account is signed
in there again: then it drops the note and removes nothing.

A device removes its data the next time someone opens the app there, not before. It must
still have its session cookie, which lasts 30 days from the last time the app was used there
(`SESSION_MAX_AGE_S` in `src/server/auth/session-cookie.ts`; each session answer renews it,
and none does after the deletion). **A device that nobody opens within those 30 days keeps
the workouts it stored,** and so does one where the person signed out before. The app shows
them to nobody. To remove them, clear the site's data in that browser.

The log lines that matter:

| Line | Meaning |
| --- | --- |
| `Account deleted` | Someone deleted their account. |
| `Signed out an account that is gone and has no deletion record` | A session without a user and without a record. Many of these at once mean a wrong database address, a restored backup, or a role that reads no rows. No device removed anything. |
| `Signed out a removed coach` | Someone still had a session of a coach whom the script removed. It is over now. No device removed anything. |
| `Session check failed` | The database did not answer within 2 seconds. The app answered 503 and signed nobody out. People see what they see without a connection: their stored workouts. |

## Remove a coach

The app refuses a coach who has clients, or former clients who still have an account,
because the check-ins and the feedback of those people hang on the coach's account. `scripts/remove-coach.ts` removes the coach's
own training, check-ins, name and address, and keeps the rows of the clients.

1. Check that the request comes from the coach: it must arrive from the address of the
   account.
2. End the coaching of every Active client and cancel every open invite. The coach does
   this in the app, or each client ends it on their side. The script refuses until then.
3. Tell the coach that every device of theirs will be signed out, and that a device keeps the
   workouts it stored. The app shows those to nobody. To clear them, they remove the site's
   data in the browser.
4. Set the address in a variable of its own, and start with a dry run:

   ```sh
   export REMOVE_COACH_DATABASE_URL=...
   npx tsx scripts/remove-coach.ts --email <address>
   ```

   It prints the host, the port, the user and the database first. For a database on
   another machine it asks for `--confirm <user>@<host>:<port>/<database>`.
5. Compare the account and the numbers with what you expect. Then run it again with the
   options it prints: `--apply --user-id <id> --confirm <target>`.
6. Copy the last line, `Coach removed: <id>`, to where you keep the notes of the app. If the
   database is lost, only that line says that this coach has to go again.
7. Unset the variable.

The script sets `users.removed_at`. From then on the coach's sessions end at their next
request, and none of them opens anything or makes an invite. To see whether a coach is
removed, run the script with `--email <address> --user-id <id>`: it says so and changes
nothing.

What stays: the account's id without a name or an address, a coach profile named
`Removed`, what the coach wrote about their clients, and the coach's name in each client's
record of consent, because it says whom the client gave access to. Exercises that other
people use stay without an owner.

## Restore a backup

A backup holds the accounts that were deleted after it was made. They have to go again
before anyone can open the app.

1. Close the app: nobody may write or sign in until step 6.
2. Copy the records out of the database you are about to replace. If it is lost, collect
   the ids from the `Account deleted` log lines instead, one line `<id>,<time>` for each,
   and those of removed coaches from the `Coach removed` lines you kept.

   ```sh
   psql "$ADDRESS" -c "\copy public.deleted_accounts to 'deleted-accounts.csv' csv"
   psql "$ADDRESS" -c "\copy (select id from public.users where removed_at is not null) to 'removed-coaches.csv' csv"
   ```

3. Restore the backup, and apply the migrations that it lacks.
4. Delete the accounts again. Save the block as `delete-again.sql`, next to the copy, and
   run it with `psql "$ADDRESS" -v ON_ERROR_STOP=1 -f delete-again.sql`. It changes
   everything or nothing.

   ```sql
   begin;
   create temp table gone (user_id uuid primary key, deleted_at timestamp not null) on commit drop;
   \copy gone from 'deleted-accounts.csv' csv
   create temp table left_exercises on commit drop as
     select id from public.exercises where user_id in (select user_id from gone);
   delete from public.verification_tokens where identifier in
     (select email from public.users where id in (select user_id from gone));
   delete from public.workout_templates where user_id in (select user_id from gone);
   delete from public.coaching_relationships where client_id in (select user_id from gone);
   -- Of a coach only open invites are left. A client who is still here stops all of it.
   delete from public.coaching_relationships
     where coach_id in (select user_id from gone) and client_id is null;
   delete from public.coach_profiles where user_id in (select user_id from gone);
   delete from public.users where id in (select user_id from gone);
   delete from public.exercises e where id in (select id from left_exercises)
     and not exists (select from public.template_exercises t where t.exercise_id = e.id)
     and not exists (select from public.session_exercises s where s.exercise_id = e.id);
   update public.exercises set is_custom = true where id in (select id from left_exercises);
   insert into public.deleted_accounts select user_id, deleted_at from gone
     on conflict do nothing;
   commit;
   ```

5. Run `scripts/remove-coach.ts` again for each coach of `removed-coaches.csv`, as above. They
   have no row in `deleted_accounts`, so step 4 does not do it. The backup has their address:
   `select email from public.users where id = '<id>'`.
6. Check that this answers 0, and open the app:

   ```sh
   psql "$ADDRESS" -c "select count(*) from public.users join public.deleted_accounts on user_id = id"
   ```

7. Delete both files.

To keep an account that the backup brought back, leave its id out of the copy. The person signs
in as before, and a device that was still to remove their data then keeps it.

The backup itself still holds the deleted accounts until the provider removes it.
