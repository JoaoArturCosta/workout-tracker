# Delete an account in one transaction, and keep only a record

A person deletes their account and it is gone when the answer arrives. One transaction in `src/server/account/delete.ts` removes the user, and the foreign keys take the rest along. We rejected a mark on the account with a clean-up later: every read would have to skip marked rows, and one that forgot would show the health data of someone who left. We rejected a list of deletes for each table, because a new table is then forgotten in silence. The keys carry the rule, and a test reads them.

## What goes and what stays

- **Everything that leads to the user through a key goes**, also what a coach wrote about them: notes, targets, reviews and the record of consent. `src/server/coaching/tables.test.ts` fails for a key that does not cascade and for a column that looks like an id and has no key, until someone writes down why.
- **A name or an email address may stand only in a row that goes with its person.** A test cannot see one in a column with another name, so this is a rule for whoever adds a column. There are three exceptions. `verification_tokens.identifier` is an address without a key, and the deletion removes it by its text. The names that a coach typed into a label or a template title are the coach's own text. `coaching_consents.coach_name` stays with the client, because it says whom they gave access to.
- **Exercises:** those in no template and no history of anyone go. The others stay without an owner and are marked as custom, or they would join the library ([ADR 0015](0015-tie-a-coached-template-to-its-relationship.md)). One that stays is not removed when its last use goes later.
- **`deleted_accounts` holds the id and the time.** The transaction writes it. It is the only proof of a deletion: a missing user can also be a wrong address or a restored backup, and a device must not wipe itself for those. A second request finds the record and answers the same. Without a user and without a record the answer is an error.
- One log line with the id follows the commit. The runbook needs the record or that line after a restore: [account-deletion.md](../runbooks/account-deletion.md).

## A coach

- **A coach who has or ever had a client is refused** with `COACH_HAS_CLIENTS`, whatever the status of the relationship is now. The check-ins and the feedback of those clients hang on the coach's rows. The keys to `coach_profiles` and from it are `restrict`, so a bug in this check fails and deletes nothing.
- A coach with only open first invites can go. Nobody accepted them, so they hold no data of a client.
- `scripts/remove-coach.ts` removes the others by hand. It keeps the account without a name, and the rows of the clients.

## Locks

- `writeAsLeaving` in `src/server/coaching/access.ts` is the only way in. It takes the sealed `ctx.self`, so no input can name an account.
- **The order:** the person's coach profile, their relationships on both sides, templates, exercises, workouts, rests, and the user last. Each kind goes by id. It is the order of every other write ([ADR 0012](0012-run-server-code-in-effect-behind-trpc.md)). Every save holds the user's row through its key, so to lock the user first would make a coach's save fail with a 500.
- The coach profile comes first because a new invite holds it through its key. The invite is there for the next query, or it waits and is refused.
- A push holds its rest while it sends. The deletion waits for it, so no push leaves for an account that is gone.
- The exercises are read again under the lock of the user, because one can be added until then.
- A start of the same person can lock two templates in another order. The transaction that lost a deadlock runs again, up to three times, and then answers `WRITE_BUSY`. The limits are those of `writeAsCoach`.
- A coach's save that waited finds no relationship and is refused with `CLIENT_NOT_FOUND`. A save from another device of the same person can fail with a 500.
