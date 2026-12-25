# Read the inbox from the weeks themselves

A coach needs one list that tells, for every Active client, which Coaching week needs a look and why. We compute it on each read, from the check-ins, the workouts and the reviews. We rejected a stored status: every save of a client would have to update it, also a workout that arrives late from an offline device, and a status that was missed would call a changed week settled. There is no table, no column and no job for it.

## One row for each client

- `readInbox` in `src/server/coaching/inbox.ts` answers with one row for each client: the newest week that needs a look, and the older ones that do.
- A week leaves the list only when the coach marks it. There is no cut-off and no "mark all", so that no week is forgotten without a word.
- A week from before the Start date is never in it. A week that ended before the client accepted is left out too, unless a weekly check-in or a review is left of it from an earlier period. Days and workouts belong to the athlete, so they do not count as left.

## The five states

| State                    | When                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Ready for review         | The client answered, or can no longer answer                                                        |
| Waiting                  | The client did not answer, and their check-in still offers the week                                 |
| Changed                  | Marked, and the digest of [ADR 0017](0017-close-a-week-by-what-the-coach-saw.md) is another one now |
| Newer text not published | Marked, and the coach typed after the mark. Also if they took the text out                          |
| Reviewed                 | Marked, and neither of the two above. Shown only for the last ended week                            |

- An answer is the weekly check-in. After the coach opened a week again, it is any day or weekly check-in of that week that was saved later. A workout is no answer.
- "Can still answer" is `clientCanChange` in `src/lib/checkins/window.ts`, in the time zone of the coaching. `isWeekOpen` takes a week for a day longer, for a device that is behind. Nobody should wait for that day.

## Changed is compared for eight weeks

- The inbox computes the digest of the last eight ended weeks, as many as the review screen shows. **A change older than that shows only on the review screen of that week.** Reading every week of every client on each visit would cost more with every month of coaching.
- It calls the same `versionOf` as the review screen, so the two agree. A digest with another prefix cannot be compared, and the week counts as reviewed.
- The scores and the note of a weekly check-in are read for those eight weeks and the one before them, which the oldest is compared with. Of an older week the inbox reads only that something was sent. It never reads a feedback text or a draft, only whether there is a draft.
- `daysLogged` is null for a week that was not read. Newer text and unmarked weeks need no digest, so they show at any age.

## Many clients in one read

- `listSubjects` in `access.ts` is the only way to more than one `Subject`. The reads for several clients take subjects, not ids, and apply each one's Start date themselves.
- `anyOf` joins their conditions. `or()` of nothing is no condition, which would read the rows of everyone. `anyOf` of nothing matches no row.
- The queries are sent at once, so their number does not grow with the clients. A save between two of them can show an old state until the next read. Nothing is written from it: a mark checks the digest again under its lock.

## Feedback stays with the client

- `checkin.reviews` returns what every coach of that person published to them, also after the end, before a later start and without an Active coach. It was written for them, and they may have acted on it. The consent text says so.
- We rejected keeping the feedback behind the Active relationship: a client would lose what they were told by ending the coaching.
- `findReceived` gives a `Received` for each relationship. It opens nothing but this read. A former coach still reads nothing.
- Only marked weeks are read, and no condition or value depends on a draft. The harness cannot see that a client learns that a draft exists. The test in `feedback.integration.test.ts` does, so keep it.
- "New" means marked in the last seven days. What the person has read is not stored, on the device or on the server, and the coach is not told.
