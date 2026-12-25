import { z } from "zod";

import { MuscleGroupEnum } from "@/lib/schemas";
import { TemplateExerciseOutput } from "@/server/templates/outputs";

// What each coaching procedure may answer. A field that is not listed here does not
// leave the server, so list one only after deciding that this reader may have it.

export const OkOutput = z.object({ ok: z.literal(true) });

/** The account and the payment date are there only while the client is Active. */
export const ListedClientOutput = z.object({
  relationshipId: z.string(),
  clientId: z.string().nullable(),
  status: z.enum(["Invited", "Active", "Ended"]),
  label: z.string(),
  startDate: z.string(),
  checkinWeekday: z.number(),
  inviteExpiresAt: z.date().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  nextPaymentDate: z.string().nullable(),
});

export const ClientOutput = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  startDate: z.string(),
  checkinWeekday: z.number(),
});

/** The only answer that holds a link's token. */
export const InviteLinkOutput = z.object({
  relationshipId: z.string(),
  token: z.string(),
  inviteExpiresAt: z.date(),
});

export const StatusOutput = z.object({
  coach: z.object({ displayName: z.string() }).nullable(),
  relationship: z
    .object({
      relationshipId: z.string(),
      coachName: z.string(),
      startDate: z.string(),
      checkinWeekday: z.number(),
    })
    .nullable(),
});

/** Why a person cannot accept a link. */
const InviteProblemOutput = z.enum([
  "OWN_INVITE",
  "INVITE_FOR_ANOTHER_ACCOUNT",
  "HAS_COACH",
  "FORMER_CLIENT",
]);
export type InviteProblem = z.infer<typeof InviteProblemOutput>;

/** Anyone with the link reads this, also signed out. */
export const InviteOutput = z.object({
  coachName: z.string(),
  startDate: z.string(),
  checkinWeekday: z.number(),
  consentVersion: z.string(),
  viewer: z
    .object({
      problem: InviteProblemOutput.nullable(),
      returning: z.boolean(),
    })
    .nullable(),
});

export const AcceptedOutput = z.object({ coachName: z.string() });

const IntakeOutput = z.object({
  birthYear: z.number().nullable(),
  heightCm: z.number().nullable(),
  goal: z.string().nullable(),
  targetWeightKg: z.number().nullable(),
  targetDate: z.string().nullable(),
  // No `z.enum` for what the client wrote: its error would put the value in the log.
  activityLevel: z.string().nullable(),
  allergies: z.string().nullable(),
  dislikedFoods: z.string().nullable(),
  foodRestrictions: z.string().nullable(),
  medication: z.string().nullable(),
});

const TargetsOutput = z.object({
  effectiveFrom: z.string(),
  /** The client's local date on which the coach saved them last. */
  setOn: z.string(),
  values: z.object({
    steps: z.number().nullable(),
    caloriesKcal: z.number().nullable(),
    proteinG: z.number().nullable(),
    carbsG: z.number().nullable(),
    fatG: z.number().nullable(),
    sleepHours: z.number().nullable(),
    cardioMinutesWeek: z.number().nullable(),
    workoutsWeek: z.number().nullable(),
    waterL: z.number().nullable(),
  }),
});
const TargetWeeksOutput = z.object({
  /** The first days of the two weeks that the coach can set targets for. */
  weeks: z.object({ current: z.string(), next: z.string() }),
  /** Those in force now. They can be from an earlier week. */
  current: TargetsOutput.nullable(),
  /** What replaces them next week, if the coach has set that already. */
  next: TargetsOutput.nullable(),
});

/** The client reads this. Nothing in it may come from `coach_notes`. */
export const OwnProfileOutput = z.object({
  intake: IntakeOutput.nullable(),
  targets: TargetWeeksOutput,
});

export const ProgrammeTemplateOutput = z.object({
  id: z.string(),
  name: z.string(),
  dayNumber: z.number(),
  archivedAt: z.date().nullable(),
  /** A change sends it back, so that it cannot undo one that this page has not seen. */
  updatedAt: z.date(),
  /** Written in this relationship, so this coach may change it. */
  editable: z.boolean(),
  template_exercises: z.array(TemplateExerciseOutput),
});

export const ProgrammeExerciseOutput = z.object({
  id: z.string(),
  name: z.string(),
  muscleGroup: MuscleGroupEnum,
  equipment: z.string().nullable(),
  isCustom: z.boolean().nullable(),
  /** The coach made it, so they may rename it. */
  own: z.boolean(),
});

export const TemplateIdOutput = z.object({ id: z.string() });

export const TrainingLogOutput = z.object({
  /** Newest first. The week of the start date has index 1. */
  weeks: z.array(z.object({ weekStart: z.string(), index: z.number() })),
  /** There are weeks before these. It says nothing about workouts in them. */
  hasEarlier: z.boolean(),
  /** Newest first, each on the client's own calendar. */
  workouts: z.array(
    z.object({
      id: z.string(),
      templateId: z.string(),
      templateName: z.string().nullable(),
      status: z.enum(["Completed", "Partial"]),
      localDate: z.string(),
      weekStart: z.string(),
      /** Those with a completed set, as they were called then. */
      exercises: z.array(
        z.object({
          exerciseId: z.string(),
          name: z.string().nullable(),
          mode: z.enum(["Reps", "Duration"]),
          sets: z.array(
            z.object({
              setNumber: z.number(),
              externalLoadKg: z.number(),
              actualReps: z.number().nullable(),
              actualSeconds: z.number().nullable(),
              rpe: z.number().nullable(),
            })
          ),
        })
      ),
    })
  ),
});

export const ClientProfileOutput = z.object({
  intake: IntakeOutput.nullable(),
  notes: z
    .object({
      planLabel: z.string().nullable(),
      nextPaymentDate: z.string().nullable(),
      notes: z.string().nullable(),
    })
    .nullable(),
  targets: TargetWeeksOutput,
});

const DayOutput = z.object({
  localDate: z.string(),
  weightKg: z.number().nullable(),
  caloriesKcal: z.number().nullable(),
  proteinG: z.number().nullable(),
  carbsG: z.number().nullable(),
  fatG: z.number().nullable(),
  sleepHours: z.number().nullable(),
  steps: z.number().nullable(),
  cardioMinutes: z.number().nullable(),
});
const WeeklyOutput = z.object({
  adherence: z.number().nullable(),
  hunger: z.number().nullable(),
  sleepQuality: z.number().nullable(),
  energy: z.number().nullable(),
  stress: z.number().nullable(),
  drive: z.number().nullable(),
  summary: z.string().nullable(),
});
const AverageOutput = z.object({ average: z.number().nullable(), days: z.number() });
export const ClientWeekOutput = z.object({
  weekStart: z.string(),
  days: z.array(DayOutput),
  /** Null until the client sends it. */
  checkin: WeeklyOutput.nullable(),
  /** Those in force on the first day of the week. */
  targets: TargetsOutput.shape.values.nullable(),
  /** Only from what the coach can see, for the client too. */
  summary: z.object({
    averages: z.object({
      weightKg: AverageOutput,
      caloriesKcal: AverageOutput,
      proteinG: AverageOutput,
      carbsG: AverageOutput,
      fatG: AverageOutput,
      sleepHours: AverageOutput,
      steps: AverageOutput,
    }),
    fromTarget: z.object({
      caloriesKcal: z.number().nullable(),
      proteinG: z.number().nullable(),
      carbsG: z.number().nullable(),
      fatG: z.number().nullable(),
      sleepHours: z.number().nullable(),
    }),
    weightChangeKg: z.number().nullable(),
    cardioMinutes: z.object({ total: z.number().nullable(), days: z.number() }),
    workouts: z.number(),
    met: z.object({
      steps: z.boolean().nullable(),
      cardio: z.boolean().nullable(),
      workouts: z.boolean().nullable(),
    }),
  }),
  /** Its last day has passed in the time zone of the relationship. */
  ended: z.boolean(),
  /**
   * The last save of a check-in that these numbers use. Days of the week before are
   * among them, for the weight change. Workouts and targets are not.
   */
  changedAt: z.date().nullable(),
});

/** Their own, with a coach or without. Null: none of their days has a weight. */
export const LatestWeightOutput = z
  .object({ date: z.string(), weightKg: z.number() })
  .nullable();

/** The client reads this. Nothing in it may come from `coach_notes`. */
const OwnWeeklyOutput = WeeklyOutput.extend({
  /** A save sends it back, so that it replaces nothing newer. */
  updatedAt: z.date(),
});
export const OwnWeekOutput = ClientWeekOutput.extend({
  /** A save of the weekly answers names it, so that they reach no other coach. */
  relationshipId: z.string(),
  checkin: OwnWeeklyOutput.nullable(),
  /** Their coach marked this week, so its days and its answers are closed. */
  reviewed: z.boolean(),
  /** The first day that the coach sees. An earlier one counts in no number. */
  sharedFrom: z.string(),
  /** The date where the client is. */
  today: z.string(),
  /** The first and the last day that a screen lets them log. */
  openDays: z.object({ from: z.string(), to: z.string() }),
  /**
   * What the weekly form is about, with what they sent. Null: no week has ended yet, or
   * the coach marked those that did.
   */
  report: z.object({ weekStart: z.string(), checkin: OwnWeeklyOutput.nullable() }).nullable(),
});

const ReviewStateOutput = z.enum(["none", "draft", "reviewed", "reopened"]);
/** Only the coach reads this. */
export const ReviewWeekOutput = z.object({
  /** The first days of the current week, and of the first one that the coach sees. */
  current: z.string(),
  first: z.string(),
  week: ClientWeekOutput,
  /** Up to eight weeks, the oldest first. The last is `week`. */
  trend: z.array(
    ClientWeekOutput.pick({
      weekStart: true,
      checkin: true,
      targets: true,
      summary: true,
    }).extend({
      /** The week of the start date has index 1. */
      index: z.number(),
      review: ReviewStateOutput,
    })
  ),
  /** This week and the one before it. */
  training: TrainingLogOutput,
  review: z.object({
    state: ReviewStateOutput,
    /** What the text box holds: the draft, or else what the client reads. */
    text: z.string(),
    published: z.string().nullable(),
    /** When it was last marked, also after it was opened again. */
    reviewedAt: z.date().nullable(),
    /**
     * Whether something of the two weeks is not what the coach marked, such as a workout
     * that was offline. Null: never marked, or marked with an older release.
     */
    changedSince: z.boolean().nullable(),
  }),
  /** What the client reads about the week before. Null: never marked, or without a word. */
  lastFeedback: z.string().nullable(),
  /** Names what this answer shows. Marking the week sends it back. */
  version: z.string(),
});

const InboxWeekOutput = z.object({
  weekStart: z.string(),
  /**
   * - `ready`: never marked, or opened again. The client answered, or cannot any more.
   * - `waiting`: the client can still answer. Only the last week that ended.
   * - `changed`: marked, and something of it is not what the coach marked. Only of the
   *   last eight weeks that ended.
   * - `unpublished`: marked, and the coach typed another text since.
   * - `reviewed`: marked. Only the last week that ended.
   */
  status: z.enum(["ready", "waiting", "changed", "unpublished", "reviewed"]),
  /** Whether the weekly check-in was sent. */
  checkin: z.boolean(),
  /** The days that hold something. Null: too old to count. */
  daysLogged: z.number().nullable(),
  /**
   * The text box holds something that was not published. It can be true of any status but
   * `reviewed`, and it is false for a text that was cleared.
   */
  draft: z.boolean(),
  /** The coach opened it again, and did not mark it since. */
  reopened: z.boolean(),
});
export type InboxWeek = z.infer<typeof InboxWeekOutput>;
/** One row for each Active client, in the order of their names. Only the coach reads it. */
export const InboxOutput = z.array(
  z.object({
    clientId: z.string(),
    /** The name of the account, or else what the coach calls them. */
    name: z.string(),
    /** The last day of the first week, while there is no week to show. */
    firstWeekEnds: z.string().nullable(),
    /**
     * The newest week that needs a look. Without one, the last week that ended. Its
     * status is the group of the client.
     */
    week: InboxWeekOutput.nullable(),
    /** The older weeks that need a look too, the newest first. */
    older: z.array(InboxWeekOutput),
    /** The last week that ended, while it waits for the client and `week` is older. */
    newer: InboxWeekOutput.nullable(),
  })
);

const OwnReviewOutput = z.object({
  weekStart: z.string(),
  /** Null: the coach marked the week without a word. */
  feedback: z.string().nullable(),
  /** When it was marked last. */
  reviewedAt: z.date(),
  /** Also of someone who is not their coach any more. */
  coachName: z.string(),
  /** Their coach opened the week again, and their check-in still offers it. */
  canChange: z.boolean(),
  /** Marked in the last seven days. Nothing stores whether it was read. */
  isNew: z.boolean(),
});
export type OwnReview = z.infer<typeof OwnReviewOutput>;
/** A client or a former one reads this. Nothing in it may come from a draft. */
export const OwnReviewsOutput = z.object({
  /** The newest week first, at most twelve. */
  reviews: z.array(OwnReviewOutput),
  /** The date to ask the weeks before these with. Null: there are none. */
  earlier: z.string().nullable(),
  /** The last mark that has a text, or else the last one. It can be of an older week. */
  latest: OwnReviewOutput.nullable(),
  /** How many marks are new, of any week, with a text or without. */
  newCount: z.number(),
});
export type OwnReviewsOutput = z.infer<typeof OwnReviewsOutput>;
