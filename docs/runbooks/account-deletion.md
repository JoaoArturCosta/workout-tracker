# Account deletion

A person deletes their account in the app (`account.delete`, see
[ADR 0018](../adr/0018-delete-an-account-in-one-transaction.md)). Two cases need a hand:
a coach who has or had clients, and a restored backup.

Each deletion writes a row to `deleted_accounts` (the id and the time) and one log line,
`Account deleted`, with the id. Look for these when someone asks whether it happened.

## Before and after the deploy

1. Apply migration `0013` first. Without `deleted_accounts` a session whose account is gone
   gets a 503. Everyone else is not affected.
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
   running deployment keeps the old value. Devices then only sign out. What a device already
   removed does not come back.
2. Find out why the user row is missing or the record is there, before you turn it on again.
   Unset, empty and `on` turn it on. Any other value turns it off.

The log lines that matter:

| Line | Meaning |
| --- | --- |
| `Account deleted` | Someone deleted their account. |
| `Signed out an account that is gone and has no deletion record` | A session without a user and without a record. Many of these at once mean a wrong database address, a restored backup, or a role that reads no rows. No device removed anything. |
| `Session check failed` | The database did not answer within 2 seconds. The app answered 503 and signed nobody out. People see what they see without a connection: their stored workouts. |

## Remove a coach

The app refuses a coach who ever had a client, because the check-ins and the feedback of
those clients hang on the coach's account. `scripts/remove-coach.ts` removes the coach's
own training, check-ins, name and address, and keeps the rows of the clients.

1. Check that the request comes from the coach: it must arrive from the address of the
   account.
2. End the coaching of every Active client and cancel every open invite. The coach does
   this in the app, or each client ends it on their side. The script refuses until then.
3. Ask the coach to sign out on every device. A browser that stays signed in still opens
   the empty account until its session ends. It shows nothing of a client.
4. Set the address in a variable of its own, and start with a dry run:

   ```sh
   export REMOVE_COACH_DATABASE_URL=...
   npx tsx scripts/remove-coach.ts --email <address>
   ```

   It prints the host, the port, the user and the database first. For a database on
   another machine it asks for `--confirm <user>@<host>:<port>/<database>`.
5. Compare the account and the numbers with what you expect. Then run it again with the
   options it prints: `--apply --user-id <id> --confirm <target>`.
6. Unset the variable.

What stays: the account's id without a name or an address, a coach profile named
`Removed`, what the coach wrote about their clients, and the coach's name in each client's
record of consent, because it says whom the client gave access to. Exercises that other
people use stay without an owner.

## Restore a backup

A backup holds the accounts that were deleted after it was made. They have to go again
before anyone can open the app.

1. Close the app: nobody may write or sign in until step 6.
2. Copy the records out of the database you are about to replace. If it is lost, collect
   the ids from the `Account deleted` log lines instead, one line `<id>,<time>` for each.

   ```sh
   psql "$ADDRESS" -c "\copy public.deleted_accounts to 'deleted-accounts.csv' csv"
   psql "$ADDRESS" -c "\copy (select u.id from public.users u join public.coach_profiles c on c.user_id = u.id where u.email is null) to 'removed-coaches.csv' csv"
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

5. Remove each coach of `removed-coaches.csv` again, as above. The backup has their address:
   `select email from public.users where id = '<id>'`.
6. Check that this answers 0, and open the app:

   ```sh
   psql "$ADDRESS" -c "select count(*) from public.users join public.deleted_accounts on user_id = id"
   ```

7. Delete both files.

The backup itself still holds the deleted accounts until the provider removes it.
