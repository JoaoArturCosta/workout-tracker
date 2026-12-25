# Workout Tracking

This context covers planning and completing workouts, including the state shown while a workout is in progress.

## Language

**Exercise occurrence**:
One placement of an exercise within a Workout template or Workout plan. In v1, a template can contain an exercise once in Reps mode and once in Duration mode, but cannot contain two occurrences with the same exercise and mode.
_Avoid_: Exercise instance, exercise copy

**Workout template**:
A reusable definition for starting workouts, including its exercise occurrences, their order, set count, Reps or Duration mode, targets, RPE targets, and rest duration.
_Avoid_: Routine, program

**Coached template**:
A Workout template that a Coach wrote for a Client, for as long as their Coaching relationship is Active. It belongs to the Client, who can start and copy it, but only the Coach can change, archive or restore it. When the relationship ends it is an ordinary template of the Client, and it is Coached again if they accept a new Invite from the same Coach.
_Avoid_: Coach's template, shared template, assigned program

**Archived workout template**:
A workout template hidden from new workout choices but retained for existing workouts and history. It can be restored.
_Avoid_: Deleted template, inactive template

**Workout plan**:
The fixed exercise and target details copied from a workout template for one workout. Later template changes do not alter this plan.
_Avoid_: Session template, live template

**Active workout**:
A workout that has started but has not been ended or discarded. Leaving or closing the app does not end it.
_Avoid_: Open session, current session

**Partial workout**:
A workout ended before every planned set was completed. Its completed sets remain part of history, analytics, and future prior set values.
_Avoid_: Incomplete workout, abandoned workout

**Completed workout**:
A workout ended after every planned set was completed.
_Avoid_: Full workout, finished workout

**Ended workout**:
A Completed, Partial, or Discarded workout that no longer accepts changes.
_Avoid_: Closed session, workout history

**Discarded workout**:
A workout ended through a confirmed Discard action. It cancels any Rest-finished alert, is hidden from normal history, and contributes no sets to analytics or Prior set values. The system retains only an immutable internal record for safe sync, retry, and audit behavior; Discard never hard-deletes the workout.
_Avoid_: Deleted workout, cancelled workout

**Set sequence**:
The fixed order of sets in an active workout, sorted first by Exercise occurrence order and then by set number.
_Avoid_: Queue, workout order

**Current set**:
The one set in the set sequence that the athlete is performing or preparing to perform. Before any completion it is the first pending set in the set sequence. After any completion it is the first pending set of the exercise occurrence completed most recently; when that exercise has no pending set left, it falls back to the first pending set in the set sequence.
_Avoid_: Active set, selected set

**Skipped set**:
A planned set the athlete chose not to perform. It does not start rest or contribute to volume, records, or prior set values; it stays skipped unless restored before the workout ends.
_Avoid_: Incomplete set, omitted set

**Rep set**:
A planned set measured by repetitions. Its target guides the athlete, but an actual result outside the target range can still complete the set.
_Avoid_: Normal set, repetition mode

**Duration set**:
A planned set measured by elapsed seconds rather than repetitions. Its target guides the athlete, but an actual result below or above that target can still complete the set. In v1, completed Duration sets contribute only to completed-set count and total actual seconds. They do not contribute to volume, estimated one-rep max, strength standards, or personal-record cards, and seconds are never converted to reps.
_Avoid_: Timed rest, timer set

Completed Rep and Duration sets store their actual result and show a target-miss indicator when that result falls outside the planned target. A target mismatch never blocks completion.

**Set result**:
The actual value saved when a set completes. A Rep set requires 1–100 whole reps; a Duration set requires 1–3,600 whole seconds. Both store 0–1,000 kg of External load, defaulting to zero when no Prior set values exist. RPE is optional and, when present, must be a whole number from 6 through 10. While the workout is Active, saving a blank RPE explicitly clears the prior value. Pending and Skipped sets do not require a result.
_Avoid_: Set log, performance data

**Prior set values**:
The external load and actual reps or duration from the most recent completed set in the same workout template, with the same exercise, Reps or Duration mode, and set number. RPE is not a prior set value because it describes the effort of the current performance.
_Avoid_: Previous values, last workout values

**External load**:
Weight added to an exercise beyond the athlete's body weight. It must be zero or greater; zero is valid for an unweighted bodyweight set. V1 does not track assisted load, and negative values never represent assistance.
_Avoid_: Weight, body weight

**Rest period**:
The planned time between a newly completed set and the Current set that follows it. A workout has no rest period after its final set.
_Avoid_: Break, rest timer

**Rest-finished alert**:
The notification sent when a rest period ends. It identifies the Current set's exercise, set position, and target reps or duration, and opens that set without exposing load or RPE.
_Avoid_: Rest notification, timer alert

**Alert setup**:
The first-workout flow that guides the athlete to install the PWA when required, grant notification permission, save its push subscription, and send a uniquely identified test alert. The test passes only when the service worker shows the alert and its matching acknowledgement reaches the server within 15 seconds of dispatch. Errors, timeouts, and stale or late acknowledgements fail closed. Skipping or failing setup does not block the workout; it starts as Foreground-only and keeps the setup action available.
_Avoid_: Notification onboarding, push setup

**Background-alert ready**:
A device that has passed Alert setup and a delivery test, so it can receive timer-end alerts while the workout is not visible. Permission or a stored push subscription alone does not establish readiness. Readiness remains valid for that device until its permission, PWA installation, push subscription, or service worker changes. The product target is 95% of alerts within ten seconds when the device is online, notification permission is enabled, and Focus does not block the alert.
_Avoid_: Notifications enabled, push ready

**Foreground-only workout**:
An active workout on a device that is not Background-alert ready. The workout remains usable, but the app warns the athlete to keep it open for rest-finished alerts.
_Avoid_: Notifications-disabled workout, unsafe workout

**Offline-active workout**:
An active workout that started online and remains usable without a connection, including after the PWA is reopened. Its unsynced set changes and timer state stay on the device until a connection returns.
_Avoid_: Offline session, cached workout

**Sync-pending workout**:
A workout finished or discarded while offline and locked on the Controlling device while its ordered changes wait for server acceptance. It becomes an Ended workout only after sync succeeds.
_Avoid_: Completed offline workout, locally ended workout

**Sync-conflicted workout**:
An Active or Sync-pending workout with an offline change the server refused for good, either because its workout revision or Controlling device epoch was stale or because the change itself was not valid. A lost connection or a server error is not a conflict. Sync stops, the local snapshot and queued changes remain intact, and the workout stays read-only until the athlete explicitly resolves it.
_Avoid_: Broken workout, failed workout

**Recovery archive**:
The read-only local snapshot and queued changes preserved before resolving a Sync-conflicted workout with the server version. V1 keeps one device-only archive per conflicted workout, and adds to it if that workout conflicts again, until the athlete exports or deletes it; refresh and logout do not remove it. The app never evicts it for storage space and warns that clearing PWA or site data will delete it. It cannot overwrite server state.
_Avoid_: Backup workout, failed queue

**Controlling device**:
The one device allowed to change an active workout and schedule its alerts. Control can move through an online handoff after all pending changes sync. If that device is lost, an online Replace lost device flow can keep only server-acknowledged state and assign a new controller after a clear data-loss warning.
_Avoid_: Owner device, primary device

**Coach**:
A person with a Coach profile, who trains Clients through the app. During the pilot a script creates the profile. A coach can also be an athlete, and even another coach's Client.
_Avoid_: Trainer, admin

**Client**:
An athlete in an Active Coaching relationship. They keep owning their templates, workouts and check-ins. Someone whose relationship has Ended is a former client.
_Avoid_: Customer, member

**Coaching relationship**:
The one link between a Coach and a Client. It is Invited, Active or Ended. Only an Active one lets the Coach see or change anything, and either side can end it at once. An athlete has at most one Active relationship. Inviting a former client again reopens the same relationship.
_Avoid_: Subscription, contract, coaching

**Account deletion**:
A person removes themself and everything about them at once, also what their Coaches wrote about them. Nobody can undo it. Exercises of theirs that other people use stay as custom exercises without an owner. A Coach with Clients, or with former clients who still have an account, cannot do it, because the data of those people hangs on it.
_Avoid_: Deactivation, closing an account

**Deletion record**:
The id of a deleted account and the time, and nothing else. The person's other devices learn of the deletion from it the next time the app opens there, and only then remove what they store about that person and sign out. Only this proves that an account was deleted: that an account is not found can also mean a wrong address or a restored backup.
_Avoid_: Tombstone, audit log

**Removed coach**:
A Coach with former Clients whose own training, check-ins, name and address a script removed at their request. The empty account stays, because the Clients' data hangs on it, and it is marked as removed. Nobody can be signed in to it.
_Avoid_: Deleted coach, inactive coach

**Invite**:
A link that a Coach sends to one person. It works once, for 14 days, and the app shows it only right after making it. A new link replaces the earlier one. The invite of a former client can be accepted only by that client's account.
_Avoid_: Invitation code, referral

**Consent**:
What a Client agrees to when they accept an Invite: a text that names each kind of data the Coach will see, and the terms. Each accepted period keeps its own.
_Avoid_: Terms of service, permission

**Start date**:
The first day of a Client's data that their Coach can see, in the time zone the Client was in when they accepted. It can change only with a new Invite.
_Avoid_: Join date, accepted date

**Check-in day**:
The weekday a Coach and a Client agree on for the weekly check-in, and the first day of each Coaching week. It never changes after the first acceptance, also not with a later Invite. A later way to change it must move the Daily targets and the Weekly check-ins in the same transaction, because they start on that day.
_Avoid_: Review day, week start

**Coaching week**:
Seven days from one Check-in day to the day before the next, on the calendar of the time zone the Client was in when they accepted.
_Avoid_: Calendar week, training week

**Client profile**:
What a Client tells one Coach about themself, such as height, goal, allergies and medication. Only the Client writes it. A new Coach starts with an empty one, and it comes back when the same Coach invites the Client again.
_Avoid_: Intake form, account, user profile

**Coach's notes**:
The private notes, the plan name and the next payment date that a Coach keeps about a Client. The Client never receives them.
_Avoid_: Feedback, comments

**Daily targets**:
What a Coach asks of a Client: steps, calories, protein, carbs, fat, sleep and water for each day, cardio and workouts for each week. They hold from the first day of a Coaching week until later ones start. A Coach can set them for this week and the next, never for one that has passed.
_Avoid_: Goals, macros, limits

**Daily check-in**:
What an athlete logs for one date: weight, calories, protein, carbs, fat, sleep, steps and cardio. Any of them can be empty. It belongs to the athlete, and a Coach sees it from the Start date on.
_Avoid_: Daily log, entry

**Weekly check-in**:
What a Client answers about one Coaching week: how well they followed the plan, hunger, sleep quality, energy, stress and drive, each from 0 to 10, and a note. It belongs to the Coaching relationship. On the Check-in day it is about the week that ended the day before.
_Avoid_: Review, report

**Weekly review**:
What a Coach does with one Coaching week that has ended: compares it with the week before and the Daily targets, writes Feedback and marks it. A marked week is Reviewed, and the Client can no longer change it. The Coach can open it again.
_Avoid_: Approval, weekly report

**Review inbox**:
What a Coach has to look at: one row for each Active Client, about their newest Coaching week that needs a look. A week that ended stays in it until it is Reviewed. A Reviewed week comes back when its numbers changed, for the last eight weeks, or when the Coach typed a newer text and did not publish it. A change older than eight weeks shows only on the review of that week. After a mark the Coach is led to the next week in it.
_Avoid_: Notifications, to-do list, dashboard

**Waiting for the client**:
The last Coaching week that ended, while its Client can still send the Weekly check-in and has not. After the Coach opened a week again, it waits until the Client saves something in it. From the next Check-in day on, the week is Ready for review with what is there.
_Avoid_: Overdue, missing

**Feedback**:
The text of a Weekly review. Until the Coach marks the week it is a draft that only they see. The mark publishes it to the Client. The Client reads it as new for seven days, and keeps it after the coaching ends.
_Avoid_: Comment, message, Coach's notes

**Open day**:
A date that a Client can still log: any day of this Coaching week up to today, and of the one before, unless that week is Reviewed. Without a coach only today is open. Today is the date on their device.
_Avoid_: Editable day

**Week summary**:
The averages, totals and weight change of one Coaching week, computed from the days that the Coach sees. An average counts only the days that have a value. The Client and the Coach see the same numbers.
_Avoid_: Weekly stats
