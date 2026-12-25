# Tie a Coached template to its relationship

A coach writes workout templates for a client, and those templates belong to the client. `workout_templates.user_id` is always the client, and `coach_relationship_id` names the Coaching relationship a template was written in. A template is Coached while that relationship is Active. This is computed in `src/server/coaching/coached.ts` and stored nowhere, so ending the coaching gives the templates back without writing to them, and a new accept makes them the coach's again. We rejected a stored flag, because every end and every accept would have to change it and one missed write would leave a client locked out of their own template. We rejected templates owned by the coach, because the client's history and Prior set values hang on them.

- The key is `(coach_relationship_id, user_id)` against `(id, client_id)` of the relationship. A template cannot name the relationship of another client, even through a bug. It has no action on delete: `set null` on a key of two columns would clear `user_id` too.
- While a template is Coached, only the coach creates, changes, archives or restores it. The client can start it and copy it. A copy is the client's own.
- The coach reads the client's own templates, as the consent text tells the client, and cannot change them.
- A refusal is decided on the locked template, after the lock on the relationship (ADR 0012). The `coached` and `editable` that a screen reads only choose which buttons to show.
- A save names the `updated_at` of the template that its page read. If the locked template has another one, the save is refused with `TEMPLATE_CHANGED`, so nobody undoes a change they have not seen. The coach must send it to save, archive or restore. The athlete's save may leave it out, because older builds do, and then the last save wins. The athlete's archive and restore do not take it.
- `coach.programme.exercises` and the coach's save share one rule for which exercises may be used: the library, the client's own, the coach's own, and any that a template of this client already has. The athlete's own save does not check this yet. Phase 6 scopes the library for everyone.
- `template.*` answers `coached`, and never the relationship id or the owner of an exercise.

## Who may learn what

- `template` is an athlete's router: its athlete comes from the session. But a coach writes what it answers, so it keeps the rules of the coaching routers that fit. Each answer has a closed schema, and the disturbance test proves that a client's `template.*` queries depend on their own templates and on whether their coaching is Active, and on nothing else.
- The athlete's writes lock their relationship first (`writeAsClient`). Like every caller of it, they pass the sealed `ctx.self` (ADR 0014) and never an id from an input.
- The writes of `coach.programme.*` change no health data and no private notes. So they are in `NOT_IN_WRITES`, each with its reason, and answer the template's id.
- No `coach.*` answer holds an account id other than the client's, the coach's own included. In a list that id says who made an exercise. The coach gets `own` instead.
- When any tab of a client's page learns that the coach has lost access (`lostAccess`), the whole page goes, so nothing of that person stays beside the refusal. A tab that was opened stays mounted while another one shows, and keeps what was typed.

## Exercises and deleted accounts

- `exercise.delete` refuses an exercise that any template or workout uses. The keys refuse it as well (`restrict`), so history survives a mistake in the code.
- An exercise's owner can always rename it, since a workout keeps the name it started with. Any other change is refused while a template or workout of another account uses it. The refusal tells a former coach that someone still uses their exercise, but not who. We accept that.
- That rename also reaches the templates of a former client: a coach who has left still changes the text that person sees there. We accept that too.
- An exercise outlives the account that made it, because others may use it: its owner becomes null and it stays custom, so it does not join the library. A library exercise has no owner and `is_custom` is not true. That column can be null, so `is_custom = false` misses some.
- Deleting an account deletes those of its exercises that nobody uses, in the same transaction. [ADR 0018](0018-delete-an-account-in-one-transaction.md) has the order of its locks.
- The account of a coach who ever had a client is never deleted, so no template of a client loses the relationship it names. We planned to clear `coach_relationship_id` first and to delete the relationships then, and rejected it: it would also have deleted the clients' check-ins and feedback.
