# Let the device name the day of a check-in

A daily check-in is about a day where the client is, and only their device knows which day that is. So the screen names the day, on the button too, and the server never works it out from the time a save arrives. We rejected that rule because a client who logs at 23:59, or on a trip, would fill a day they did not mean. The server only checks the day against its own date in UTC, which is at most one day away from any device.

## Who owns what

- **A day belongs to the athlete, a weekly check-in to the relationship.** `daily_checkins` has one row for each athlete and date, and `weekly_checkins` one for each Coaching relationship and first day of a Coaching week. Weight and sleep are the client's own history and stay with them under a later coach. The six scores and the note answer one coach.
- **So a query on days must apply the start date itself.** The key does not name a coach. `src/server/coaching/checkins.ts` reads a client's days for a coach from the start date on, and `coachClientProcedure` hands it that date.
- The client sees their days from before the start. The screen says that the coach does not.

## Which days are open

- This Coaching week and the one before it. `src/lib/checkins/window.ts` holds the whole rule.
- The server takes one day more on each side, for devices ahead of UTC or behind it. On the Check-in day it therefore still takes the week that the screen has just dropped.
- The server refuses any other day with `CHECKIN_DAY_NOT_OPEN`. The screen never decides that. It names the open days and keeps what was typed.
- If the device names a date that exists nowhere on Earth now, its clock is wrong. The server then answers with the date in the relationship's time zone.

### Without a coach

- Only today is open: a date that is today somewhere on Earth, so the server's date in UTC or one day either side. There is no Coaching week to fill in, and no screen that offers another day.
- `checkin.latestWeight` answers the caller's own latest weight, with a coach or without one. Every other read and save of a check-in is refused with `RELATIONSHIP_NOT_FOUND`.
- When the coaching ends while the client types, today can still be saved, as their own day.

## Which week the weekly form is about

- The latest week whose last day has come. On the Check-in day that is the week that ended the day before. The server names it in `report`, and the form shows its dates.
- On the last day of a week, the week before it comes first if it was not sent.
- `week_start` is a Check-in day, so a feature that changes the Check-in day must move `weekly_checkins` with `daily_targets`.
- A save carries only the values that changed, for a day and for a week, so a page left open on another device does not undo a newer one. The first save of a week needs all six scores. The server decides whether it is the first, and refuses with `CHECKIN_WEEK_INCOMPLETE`.

### A weekly save names what the page had read

The first save of a week carries everything, so "only what changed" does not protect a newer one. And a page can stay open across a change of coach: its answers were meant for the coach before.

- `checkin.week` answers the client with their `relationshipId`, and with the `updatedAt` of the weekly row. `checkin.saveWeek` sends both back. A null `updatedAt` says that none was sent.
- **The server never writes to the id it receives.** It writes to the caller's own Active relationship, and refuses with `RELATIONSHIP_NOT_FOUND` if the id is another one. That comes before every other check and is the same for an id that exists and one that does not, so the answer does not tell them apart.
- A row that changed since it was read is refused with `CHECKIN_WEEK_CHANGED`. The check runs under the lock of `writeAsClient`, so of two first saves at once one is refused.
- It is not refused if every answer it carries is already stored. The answer to the first save was lost, and the client pressed again.
- Both fields are optional, for a page from before they existed. Such a page saves as it did: it can still send to the next coach, and replace newer answers with its first save. Make them required once no such page can be open.
- The coach's answers do not have `updatedAt`. The digest of [ADR 0017](0017-close-a-week-by-what-the-coach-saw.md) covers what the coach needs.
- The daily save has neither. A day belongs to the athlete, and each of its values is sent only when it changed.

## What the numbers mean

- An average skips an empty day, counts a typed zero, and is rounded once. The number of days stands beside it.
- The weight change is this week's average minus last week's, subtracted before rounding, as a spreadsheet does it.
- Steps are judged on the average, cardio and workouts on the total of the week. There is no verdict on those totals when the coaching started inside the week.
- A week has ended when its last day has passed in the time zone of the relationship. The server says so in `ended`, for both sides. Before that steps have no verdict, because the average can still fall, and the screen does not say "Not met" of a total.
- Calories, macros and sleep show the distance from the target and no verdict. Water has a target and is not logged.
- The targets are those in force on the first day of the week.
- No number is stored. `summarizeWeek` computes them on each read, the distance from a target too, for the client and the coach alike, from the days that the coach can see.

## What was typed stays in the memory of the page

- `CheckinDrafts` in `src/components/checkins/drafts.tsx` keeps one draft for each day and week, above the routes, for the signed-in account. A week is filed under the relationship too, so the next coach is not offered what was typed for the one before. It stays on the page in a form of its own that says so and cannot be sent, to be copied or cleared. Leaving the page or a failed save keeps them. A reload loses them, and so does signing out.
- After a release, the next change of page reloads the app, but not while there is a draft (`holdReload` in `src/lib/app-update.ts`). A new version removes the scripts of the old one, so opening `/check-in` loads those of every page. A draft that can't be saved any more, because its day or its coaching is over, holds the new version back too, until it is cleared or the app is closed.
- When a read fails, the last answer stays on the screen while something is typed. When the coaching has ended, the form stays too, but can't be saved.
- The draft of a week keeps the `updatedAt` that it was typed over. When the stored one is another, the form says so and shows the stored value under each field that differs. The next save replaces it, because then the client has seen it.
- They never go to `localStorage`, `sessionStorage` or IndexedDB. The offline workout keeps its actions on the device; health values do not get that.
- A save does not wait for a connection. One that waits could arrive when the day means something else.
- A chosen day stays chosen while it holds unsaved values, also after midnight.

## What this does not catch

- A request for a day that the network delivers twice, or late, overwrites a newer value while the day is open.
- If a weekly save is stored and the page can't read the week afterwards, a different correction is refused once. The refusal reads it again.
- A first invite accepted during a save is not held back, because its row names no client until then. It does no harm: a save that found no coach takes only today, which a client can save too.
- With statement logging on, a normal save puts health values in the Postgres log. See [ADR 0014](0014-keep-what-a-coach-writes-for-themself-in-its-own-table.md).
- A closed week still changes in one number: its weight change follows the days of the week before it, while those are open.
