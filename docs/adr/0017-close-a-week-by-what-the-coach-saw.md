# Close a week by what the coach saw

A coach reads one Coaching week, writes about it and marks it as reviewed. The client then reads the feedback and cannot change that week. The numbers of a week are computed on each read ([ADR 0016](0016-let-the-device-name-the-day-of-a-check-in.md)), so a mark that only stored a date could stand on numbers that moved a second before. We rejected a stored copy of the numbers: it would be a second truth, and it would need a rule for which one to show. A mark stores a digest of what the coach saw instead, and the screen sends that digest with the mark.

## What is stored

- `weekly_reviews` has one row for each Coaching relationship and first day of a Coaching week.
- `draft` is the coach's alone. `feedback` is what the client reads, and only a mark writes it. A check in the table keeps text out of `feedback` before the first mark.
- A week is closed while `reviewed_at` is set and `reopened_at` is not. Opening it again keeps the feedback and the date of the mark. Marking it again publishes the new text.
- A draft closes nothing, and nothing the client gets tells that there is one.

## The digest

- `versionOf` in `src/server/coaching/reviews.ts` makes it from the relationship, the week, a start date inside the week, the days of this week and of the one before, the weekly check-in, the scores of the one before, the targets in force, and the workouts of both weeks with their completed sets.
- It covers the week before because the coach sees both. A change of last week's food is a conflict too, although no number of this week uses it. The note of the week before is not on the page, so it is not in the digest.
- It holds no number that our code computes. A release that rounds another way must not say that the client changed something.
- Nothing hidden from the coach is in it, not even a count of hidden days. The coach receives the digest, so it would tell.
- It starts with a prefix that names its recipe. Change the prefix with the recipe. `reviews.test.ts` holds the digest of one fixed week and fails when the recipe changes. A stored digest with another prefix cannot be compared, so `changedSince` is then null, for "unknown", and the screen says nothing. A page that was open during such a release gets `WEEK_CHANGED` once.

## A mark

- It takes the lock of `writeAsCoach`, reads both weeks again, and refuses with `WEEK_CHANGED` if the digest is another one. So the read on the screen may send its queries at the same time and see half of a save: the mark of such a read is refused.
- The week must have ended by the calendar of the coaching, as `ended` says.
- `was` is the text that the coach's page started from. A page that is behind another device is refused with `REVIEW_CHANGED`, for a draft too. The same text sent twice is no conflict.

## What a closed week closes

- `saveDay` and `saveWeek` refuse with `WEEK_REVIEWED`. They check after their own lock, because the coach can mark the week while they wait.
- Only the Active relationship counts, from its start date on. A former coach's review closes nothing, because nobody could open it again.
- **The week before stays open** while the client may still change it. Its days are in this week's weight change, so a reviewed week can still change in that number.
- **Workouts are not locked.** One that was offline must be able to arrive.
- Both show in `changedSince`, also after the week was opened again. The coach reads that something changed, not what.

## The screen

- What a coach types is kept above the pages, by client and week, both fixed when they start to type. A save never reads the address, so a text cannot reach another client or week. It stays in memory only. Until it is saved it stops a reload for a new version, and the browser asks before the tab closes.
- A save that failed is tried again when the connection returns, when the coach comes back to the page, and every thirty seconds. A refusal that would come again, such as after the coaching ended, is not. Each week has one notice, which shows on every page, leads to the week and stays until the text is saved. If the coach closes it, the next failure shows it again.
- A coach who lost the session or the client still sees the text, to copy or to discard.
- One save of a week runs at a time, and a mark waits for it. A lost answer is no conflict: if the stored text is one that this page sent, the page sends the next one on top of it.
- Typed text is never replaced by a read. After `REVIEW_CHANGED` the coach sees both texts and picks one.
- The screen compares what the coach opened with what it shows now, also after a read that the coach did not ask for. So a mark never publishes on numbers that changed without a word.
- The page marks each value that changed and leads to the first. A note that the client removed is marked as removed. If no value on the page differs, as with the effort of a set, the page says so.
- `Open the week again` is offered only while the client can still change that week. The server accepts it later too.

## After the end

- A former coach reads and writes nothing. The client keeps the feedback that was published to them ([ADR 0018](0018-read-the-inbox-from-the-weeks-themselves.md)).
- If the same two people start again, a week that ended before the new start stays hidden from the coach.
