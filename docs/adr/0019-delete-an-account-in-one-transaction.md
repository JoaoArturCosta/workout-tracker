# Delete an account in one transaction, and keep only a record

A person deletes their account and it is gone when the answer arrives. One transaction in `src/server/account/delete.ts` removes the user, and the foreign keys take the rest along. We rejected a mark on the account with a clean-up later: every read would have to skip marked rows, and one that forgot would show the health data of someone who left. We rejected a list of deletes for each table, because a new table is then forgotten in silence. The keys carry the rule, and a test reads them.

## What goes and what stays

- **Everything that leads to the user through a key goes**, also what a coach wrote about them: notes, targets, reviews and the record of consent. `src/server/coaching/tables.test.ts` fails for a key that does not cascade and for a column that looks like an id and has no key, until someone writes down why.
- **A name or an email address may stand only in a row that goes with its person.** A test cannot see one in a column with another name, so this is a rule for whoever adds a column. There are three exceptions. `verification_tokens.identifier` is an address without a key, and the deletion removes it by its text. The names that a coach typed into a label or a template title are the coach's own text. `coaching_consents.coach_name` stays with the client, because it says whom they gave access to.
- **Exercises:** those in no template and no history of anyone go. The others stay without an owner and are marked as custom, or they would join the library ([ADR 0015](0015-tie-a-coached-template-to-its-relationship.md)). One that stays is not removed when its last use goes later.
- **`deleted_accounts` holds the id and the time.** The transaction writes it. It is the only proof of a deletion: a missing user can also be a wrong address or a restored backup, and a device must not wipe itself for those. A second request finds the record and answers the same. Without a user and without a record the answer is an error.
- One log line with the id follows the commit. The runbook needs the record or that line after a restore: [account-deletion.md](../runbooks/account-deletion.md).

## A coach

- **A coach is refused who has clients, or former clients who still have an account,** with `COACH_HAS_CLIENTS`, whatever the status of the relationship is now. The check-ins and the feedback of those clients hang on the coach's rows. The keys to `coach_profiles` and from it are `restrict`, so a bug in this check fails and deletes nothing.
- A coach with only open first invites can go. Nobody accepted them, so they hold no data of a client.
- `scripts/remove-coach.ts` removes the others by hand. It keeps the account without a name, and the rows of the clients.
- It marks that account with `users.removed_at`, and only this makes someone a removed coach. We rejected to tell it from a missing address: Google can leave the address out, and that person would be locked out. We rejected a row in `deleted_accounts`: the account is still there, so the record would be false, and a restore would try to delete it.

## Locks

- `writeAsLeaving` in `src/server/coaching/access.ts` is the only way in. It takes the sealed `ctx.self`, so no input can name an account.
- **The order:** the person's coach profile, their relationships on both sides, templates, exercises, workouts, rests, and the user last. Each kind goes by id. It is the order of every other write ([ADR 0012](0012-run-server-code-in-effect-behind-trpc.md)). Every save holds the user's row through its key, so to lock the user first would make a coach's save fail with a 500.
- The coach profile comes first because a new invite holds it through its key. The invite is there for the next query, or it waits and is refused.
- A push holds its rest while it sends. The deletion waits for it, so no push leaves for an account that is gone.
- The exercises are read again under the lock of the user, because one can be added until then.
- A start of the same person can lock two templates in another order. The transaction that lost a deadlock runs again, up to three times, and then answers `WRITE_BUSY`. The limits are those of `writeAsCoach`.
- A coach's save that waited finds no relationship and is refused with `CLIENT_NOT_FOUND`. A save from another device of the same person can fail with a 500.

## Sessions of an account that is gone

A session is a signed cookie that lasts 30 days, so deleting the rows ends none of them. `src/server/account/session-check.ts` looks the account up for each signed-in request.

- **An account with a user row is signed in, whatever the records say.** A restored account is an account. The record is read only when the user is missing.
- **A row with `removed_at` is nobody's account.** Its sessions end, no device removes anything, and a new sign-in with Google opens a new account. Auth.js would link the Google account to the user that a leftover cookie names, so the adapter does not find a removed one.
- **No user and a record:** the session endpoint and every tRPC request answer `ACCOUNT_DELETED` with the id. **No user and no record:** the request counts as signed out, and a log line says so. No device removes anything for it.
- **No answer from the database within 2 seconds:** 503, and the cookie stays. An outage signs nobody out. The app then does what it does without a connection: it keeps the session it has and shows the stored workouts. The limit is there because the app shows nothing until the session endpoint answers, and a database that is slow, not down, would leave every signed-in person on that empty page.
- The check asks about the account that the request names, which is the one its tab shows. The cookie can already belong to someone else.
- **The server never clears or renews the cookie of a deleted account.** It is how the device hears of the deletion, and any request could use up an answer that came with a cleared cookie: one from an older tab, or one whose page closed before it noted anything. So it opens nothing, and the server says the same each time. The device signs out by itself when it has removed everything.
- For an account that is gone in any other way, a removed coach included, the session endpoint clears every part of the cookie, because Auth.js splits a long one.
- It costs one read by primary key for each signed-in HTTP request, and a second one only without a user. A batch of tRPC calls is one request.
- We rejected the `jwt` callback of Auth.js as the place for it. An error there clears the cookie, so a short outage would sign everyone out.

## The person's devices

- **A device removes data only for `ACCOUNT_DELETED` with an id,** never for a 401, a 503, or an answer without a session. `src/lib/deleted-account.ts` removes the workouts, unsent changes, archives and timers of that id, and what `localStorage` holds under it. It never deletes the whole database: another person can use the same browser, and their unsent changes exist nowhere else. The device keeps its id.
- It first writes down whom to forget. If the page closes halfway, or the browser refuses a write, the next start does it again, once the server has said who is signed in. If that is the noted person, a backup brought the account back: the note goes and the data stays. The other tabs hear of it through that same note.
- Only when everything is removed does it sign out. It names the account then, and the server ignores a sign-out for another one than the cookie's: someone else may have signed in from another tab meanwhile.
- **A device that does not open the app in time keeps its rows.** The cookie lasts 30 days (`SESSION_MAX_AGE_S`), counted from the last answer to a signed-in session request, and a deletion ends the renewals. After that the device asks for nobody and learns nothing.
- The device that deleted the account asks the session endpoint and learns it like any other one.
- **A device where the person signed out earlier learns nothing,** because it asks for nobody. The page says that those workouts stay.
- A stored workout that names no account stays too. The app shows it to nobody.
- `DELETED_ACCOUNT_WIPE` turns the code off on the server. A device then shows the signed-out page and removes nothing, and its cookie stays, so it learns of the deletion when the switch is on again. It is on when it is not set. Any value but `on` turns it off, so a typing mistake made in a hurry still turns it off.

## Google's tokens

The app asks Google who someone is and calls it for nothing else. So a sign-in stores no `access_token`, `id_token` or `refresh_token`, and the cookie holds none. `scripts/clear-google-tokens.ts` clears those stored before.
