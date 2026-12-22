# Workout Tracker verification map

The maintained source for verifying user-facing behavior. Read this, then use the matching feature file as the recipe.

## Baseline preconditions

- `verify.sh up` ended in `READY`, and `$V doctor` passes.
- `eval "$(.../verify.sh env)"` ran in this shell and `$V login` ran once.
- User `Vera Verify` has one template, `Verify Push Day` (Day 1): Bench Press, 2 Reps sets of 8-12, 60 s rest; then Planks, 1 Duration set of 30 s, 30 s rest.
- The seeded exercise library is present. There are no workouts, body weights or custom exercises.

## Driving conventions

- Each recipe starts from the baseline unless its preconditions say otherwise. The cheapest reset is `$V down` then `up`.
- Run the commands literally and in order, under `set -e`.
- A user has at most one Active workout, so run one workout recipe at a time per slot.

## Proof and skip reporting

- Save the action and resulting state as a screenshot plus `ab snapshot`, and the stored rows with `$V sql`.
- Record the sub-feature ID and entry point with each artifact.
- Report an unreachable path with the command tried and the unmet precondition. Never report it as verified through another path.
- Steps marked **Known failure** record current app bugs. Run them and report the result. If one passes, update the map.

## Feature entry contract

H1 and one paragraph, then exactly four H2s: `Sub-features`, `How to get to it (user POV)`, `Driving it with agent-browser`, `Gotchas`. Pair each user action with an exact command and an observable result. Leave implementation details out.

## Features

- [Log a workout](./log-workout.md): start, complete, rest, undo, skip, finish, end early, discard, prior values.
- [Workout templates](./templates.md): create, edit, reorder, duplicate, archive.
- [Offline and device control](./offline-and-devices.md): offline changes, read-only second device, takeover.
- [Progress and history](./progress.md): totals, history, exercise analytics, body weight.

Not mapped yet: custom exercises, sync-conflict recovery, controller hand-off, signed-out pages. Alert setup exists as a component, but no page renders it.
