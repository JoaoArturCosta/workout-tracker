// What the compiler must refuse of a read for several clients at once, as in
// `access.types.ts`. Nothing runs it.

import type { Database } from "@/lib/db";
import type { Membership, Subject } from "./access";
import { listAllDays, listAllWeeklies, listOlderWeeklies } from "./checkins";
import { listAllTargets } from "./profiles";
import { listAllReviews } from "./reviews";
import { listWorkouts } from "./training";

declare const db: Database;
declare const subject: Subject;
declare const membership: Membership;
const from = "2026-07-06";
const to = "2026-07-12";

export const accepted = [
  () => listAllDays(db, [{ subject, from, to }]),
  () => listAllWeeklies(db, [{ subject, from, to }]),
  () => listOlderWeeklies(db, [{ subject, from, to }]),
  () => listAllTargets(db, [subject]),
  () => listAllReviews(db, [subject]),
  () => listWorkouts(db, [{ subject, from, to }]),
];

export const ids = [
  // @ts-expect-error An id is not a subject.
  () => listAllDays(db, [{ subject: "a", from, to }]),
  // @ts-expect-error The same for every read.
  () => listAllWeeklies(db, [{ subject: "a", from, to }]),
  // @ts-expect-error As above.
  () => listOlderWeeklies(db, [{ subject: "a", from, to }]),
  // @ts-expect-error As above.
  () => listAllTargets(db, ["a"]),
  // @ts-expect-error As above.
  () => listAllReviews(db, ["a"]),
  // @ts-expect-error As above.
  () => listWorkouts(db, [{ subject: "a", from, to }]),
];

export const copies = [
  // @ts-expect-error A copy with an earlier start is not a subject.
  () => listAllDays(db, [{ subject: { ...subject, since: "2000-01-01" }, from, to }]),
  // @ts-expect-error As above.
  () => listWorkouts(db, [{ subject: { ...subject, since: "2000-01-01" }, from, to }]),
  // @ts-expect-error Nor is a copy that changes nothing.
  () => listAllWeeklies(db, [{ subject: { ...subject }, from, to }]),
  // @ts-expect-error As above.
  () => listOlderWeeklies(db, [{ subject: { ...subject }, from, to }]),
  // @ts-expect-error As above.
  () => listAllTargets(db, [{ ...subject }]),
  // @ts-expect-error As above.
  () => listAllReviews(db, [{ ...subject }]),
];

export const clients = [
  // @ts-expect-error A client reads their own week, and nobody's list.
  () => listAllWeeklies(db, [{ subject: membership, from, to }]),
  // @ts-expect-error As above.
  () => listOlderWeeklies(db, [{ subject: membership, from, to }]),
  // @ts-expect-error As above.
  () => listAllTargets(db, [membership]),
  // @ts-expect-error As above.
  () => listAllReviews(db, [membership]),
];
