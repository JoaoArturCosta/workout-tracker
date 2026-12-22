# Use an explicit workout and set state machine

Each planned set will be Pending, Completed, or Skipped, and each workout will be Active, Completed, Partial, or Discarded. The first Pending set in the fixed set sequence is the Current set. Only its checkbox can change set state. Checking a non-final Current set validates and completes it, then starts rest when another Pending set remains. Checking the final Pending set validates and opens the Finish confirmation; Cancel leaves it Pending, while Confirm atomically completes it and ends the workout as Completed only when every planned set is Completed, or Partial when any set is Skipped. Skip Set moves the Current set to Skipped without starting rest, and Restore returns a Skipped set to Pending before the workout ends. Undo can return only the latest Completed set to Pending before another completion, and it cancels that set's rest and alert. Ending early produces a Partial workout. Discard is a confirmed Controlling-device action that ends the workout, invalidates its Rest period and alert, hides it from normal history, and excludes every set from analytics and Prior set values. The system retains an immutable internal Discarded record rather than hard-delete it so offline replay, revisions, and retries remain safe. Ended and Discarded workouts accept no changes. Explicit states and guarded transitions require more schema and API work than the current completed booleans, but they prevent ambiguous progress, duplicate rest jobs, and edits after a workout ends.

## Amendment (2026-12-22)

These points replace the matching sentences above.

- The Current set follows the exercise completed most recently, as `CONTEXT.md` defines it. It is not always the first Pending set.
- Any Pending set can be completed, in any order. Skip Set still applies to the Current set only.
- Completion times always increase within a workout, even when device clocks disagree, so "latest Completed set" has one answer.
- One module, `src/lib/workouts/state-machine.ts`, holds these rules. The server and the offline copy on the device both apply commands through it, so they cannot disagree about a result.
- Undo can return any Completed set to Pending, not only the latest.
- Saving a result on a Skipped set completes it. When that completes the last planned set, the app asks for confirmation, as it does for Finish.
- Saving a set that is already Completed is an edit. It does not restart rest.
- Starting another workout ends the Active one by the same rule as ending early.
