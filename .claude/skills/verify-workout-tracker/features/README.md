# Workout Tracker verification map

The maintained source for verifying user-facing behavior. Read this, then use the matching feature file as the recipe.

## Baseline preconditions

- `verify.sh up` ended in `READY`, and `$V doctor` passes.
- `eval "$(.../verify.sh env)"` ran in this shell and `$V login "$AB_SESSION"` ran once.
- User `Vera Verify` has one template, `Verify Push Day` (Day 1): Bench Press, 2 Reps sets of 8-12, 60 s rest; then Planks, 1 Duration set of 30 s, 30 s rest.
- Three more people have an account and nothing else: Carla, a coach whose clients see `Carla Fictícia`, and Ines and Sam. `$V login <session> carla` signs one in. Nobody has a coach. `$V seed coaching` changes that for the recipes that ask for it.
- The seeded exercise library is present. There are no workouts, body weights or custom exercises.

## Driving conventions

- Each recipe starts from the baseline unless its preconditions say otherwise. The cheapest reset is `$V down` then `up`.
- Run the commands literally and in order, under `set -e`.
- A user has at most one Active workout, so run one workout recipe at a time per slot.

## Proof and skip reporting

- Save the action and resulting state as a screenshot plus `ab snapshot`, and the stored rows with `$V sql`.
- Record the sub-feature ID and entry point with each artifact.
- Report an unreachable path with the command tried and the unmet precondition. Never report it as verified through another path.
- If a step fails because of an app bug, mark it **Known failure** here and report it. None is known now.

## Feature entry contract

H1 and one paragraph, then exactly four H2s: `Sub-features`, `How to get to it (user POV)`, `Driving it with agent-browser`, `Gotchas`. Pair each user action with an exact command and an observable result. Leave implementation details out.

## Features

- [Log a workout](./log-workout.md): start, complete, rest, undo, skip, finish, end early, discard, prior values.
- [Load field](./load-field.md): comma and point, refused values, three decimals, offline, control returning mid-edit.
- [Workout templates](./templates.md): create, edit, reorder, duplicate, archive, a save that fails, a template archived elsewhere.
- [Offline and device control](./offline-and-devices.md): offline changes, read-only second device, takeover, hand-off, sync conflicts.
- [Account menu](./account.md): rest alert setup, signing out.
- [Account deletion](./account-deletion.md): the page, a refused coach, a second device, another person in the same browser. Needs `$V seed coaching`.
- [Language](./language.md): switch, other devices, offline start, time zone, a whole workout in Portuguese.
- [Coaching](./coaching.md): invite, consent, sign-in, the client list, ending, inviting again, a person without a coach.
- [Coached programme](./coaching-programme.md): a coach's templates for a client, the badge, the training log by week, refused saves. Needs `$V seed coaching`.
- [Client profile and Daily targets](./client-profile.md): intake, targets for two weeks, private notes, a week that passed, ending.
- [Daily and weekly check-in](./check-in.md): today on a phone, a missed day, a stopped server, the weekly form, the coach's view, a spreadsheet.
- [Weekly review](./weekly-review.md): the coach's list of weeks, one week beside the last, drafts, marking, conflicts, reopening, a timed run. Needs `$V seed coaching` and `$V seed review`.
- [Review inbox and published feedback](./review-inbox.md): who is ready, the next client after a mark, a week that changed, the feedback on Home and `/feedback`, a former client, a timed cycle. Needs `$V seed inbox`.
- [App updates](./updates.md): a new page in an old tab, unknown addresses.
- [Body weight](./body-weight.md): on Progress without a coach, in the check-in with one, the latest one on Home, no connection, an old tab.
- [Progress and history](./progress.md): totals, history, exercise analytics, a weight, a save that fails.

Not mapped yet: custom exercises.
