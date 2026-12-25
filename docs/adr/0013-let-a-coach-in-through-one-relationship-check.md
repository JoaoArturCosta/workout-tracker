# Let a coach in through one relationship check

The athlete owns their data, and a coach reaches it only while a Coaching relationship is Active. `src/server/coaching/access.ts` alone decides that, and answers with a `Subject`: whose data, who is acting, from which date. Every function that touches a client's data for a coach asks for a `Subject` instead of a user id, so code that skipped the check does not compile. The routers an athlete uses stay on `ctx.session.user.id` and never take a client id. This is health data, so a mistake here costs more than any other in the app. We rejected a role check in each procedure, because it is easy to leave out and nothing notices, and row level security, because one server connection serves everyone.

- A client id from the browser is `clientIdInput`. It stays sealed until `findSubject` or `writeAsCoach` has checked it, so it cannot go into a query.
- A read takes a `Subject`, checked once in the same request. A write goes through `writeAsCoach`, which locks the relationship in the transaction and hands on a `LockedSubject`. The check of the middleware is only an early refusal, because a relationship can end at any time.
- The relationship is locked before any other row (ADR 0012).
- An ended relationship keeps its row. Inviting the same person again makes that row Active again, and only their account can accept. `coaching_consents` holds one row for each accepted period, with the text's version and the terms the client saw.

## Rules for a new `coach.*` procedure

- **List what it answers.** Every `coach.*` and `coaching.*` procedure has an output schema in `src/server/coaching/outputs.ts`, and a field that is not listed does not leave the server. A test refuses a procedure without one, and an open one.
- **Give it a line in the matrix** (`matrix.integration.test.ts`). The harness then calls it as every kind of person with every kind of id. A second test changes everything the coach may not see and expects the same answer. A column that a coach may read goes into `COACH_MAY_READ` in `testing/disturb.ts`, and that list deserves the closest review.
- **Compare a timestamp with `sinceInstant(subject)`,** never with `subject.since`. The start date is a local date. Its time zone is the one the client had when they accepted, and it does not follow a device: they agreed to share data from that moment on.
- **Filter on `subject.athleteId` also when the row is found by its own id.** A table that belongs to a relationship filters on `subject.actor.relationshipId`, so a later coach does not read what was written to an earlier one.
- **New data needs new consent.** The text names each kind of data. Another kind changes the text and `CONSENT_VERSION`.

## What this does not catch

- `any` forges a `Subject` without a cast, and a cast through a type alias passes the lint rule. The types protect only functions that ask for a `Subject`.
- A `Subject` can leave its transaction through a variable outside it, or nested deeper than one property. Its lock is then gone.
- Raw SQL that names the coaching tables passes the lint rule.
- The test that changes hidden data covers queries, not the answers of mutations. Ten columns cannot change alone, because a constraint ties them to others. The test lists them.
- That test does not recognise a date sent as a number.
- The matrix covers tRPC. A test pins the list of files in `src/routes/api/`, but not a handler in another route file, or a server function.
- A wrong field listed both in the output schema and in `COACH_MAY_READ` passes. Only a review finds it.
