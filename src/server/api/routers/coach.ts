import { DateTime, Effect } from "effect";
import { z } from "zod";

import { CheckinDateSchema, ClientWeekSchema } from "@/lib/checkins/input";
import {
  CheckinWeekdaySchema,
  ClientLabelSchema,
  StartDateSchema,
} from "@/lib/coaching";
import { FEEDBACK_LIMIT } from "@/lib/coaching/limits";
import {
  CoachNotesSchema,
  EffectiveFromSchema,
  TargetValuesSchema,
} from "@/lib/coaching/profile";
import { CreateWorkoutTemplateSchema, OpenedAtSchema } from "@/lib/schemas";
import {
  coachClientProcedure,
  coachProcedure,
  createTRPCRouter,
} from "@/server/api/trpc";
import { clientIdInput, writeAsCoach } from "@/server/coaching/access";
import { readClientWeek } from "@/server/coaching/checkins";
import {
  ClientOutput,
  ClientProfileOutput,
  ClientWeekOutput,
  InviteLinkOutput,
  ListedClientOutput,
  OkOutput,
  ProgrammeExerciseOutput,
  ProgrammeTemplateOutput,
  ReviewWeekOutput,
  TemplateIdOutput,
  TrainingLogOutput,
} from "@/server/coaching/outputs";
import {
  getClientProfile,
  saveCoachNotes,
  setTargets,
} from "@/server/coaching/profiles";
import {
  getProgrammeTemplate,
  listProgramme,
  listProgrammeExercises,
} from "@/server/coaching/programme";
import { getClient, listClients } from "@/server/coaching/queries";
import {
  cancelInvite,
  createInvite,
  endAsCoach,
  refuse,
  reinvite,
  renewInvite,
  updateInvite,
} from "@/server/coaching/relationships";
import {
  markReviewed,
  readReviewWeek,
  reopenWeek,
  saveDraft,
} from "@/server/coaching/reviews";
import { getTrainingLog } from "@/server/coaching/training";
import { Db } from "@/server/effect/db";
import { atOnce } from "@/server/effect/reads";
import { runProcedure } from "@/server/effect/trpc";
import {
  archiveTemplate,
  createTemplate,
  orNotFound,
  restoreTemplate,
  updateTemplate,
} from "@/server/templates/service";

const clientsRouter = createTRPCRouter({
  /** Everyone the coach invited, trains or trained. */
  list: coachProcedure.output(z.array(ListedClientOutput)).query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.run((q) => listClients(q, ctx.coach)))
    )
  ),

  get: coachClientProcedure.output(ClientOutput.nullable()).query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.run((q) => getClient(q, ctx.subject)))
    )
  ),

  /** What the client wrote, the coach's own notes, and the Daily targets. */
  profile: coachClientProcedure.output(ClientProfileOutput).query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Effect.gen(function* () {
        const db = yield* Db;
        const now = yield* DateTime.nowAsDate;
        return yield* db.run((q) => getClientProfile(q, ctx.subject, now));
      })
    )
  ),

  /** Send only the fields that changed. */
  updateNotes: coachProcedure
    .input(
      CoachNotesSchema.extend({ clientId: clientIdInput }).refine(
        (input) =>
          Object.entries(input).some(
            ([name, value]) => name !== "clientId" && value !== undefined
          ),
        "Send at least one field"
      )
    )
    .output(OkOutput)
    .mutation(({ ctx, input: { clientId, ...notes } }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, clientId, (subject) => saveCoachNotes(subject, notes))
          )
        )
      )
    ),

  /** For this Coaching week or the next. `profile` names their first days. */
  setTargets: coachProcedure
    .input(
      z
        .object({
          clientId: clientIdInput,
          effectiveFrom: EffectiveFromSchema,
          values: TargetValuesSchema,
        })
        .strict()
    )
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              setTargets(subject, input)
            )
          )
        )
      )
    ),

  end: coachProcedure
    .input(z.object({ clientId: clientIdInput }))
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(writeAsCoach(ctx.coach, input.clientId, endAsCoach))
        )
      )
    ),
});

const TemplateDataSchema = CreateWorkoutTemplateSchema.omit({ userId: true }).strict();
const OneClientSchema = z.object({ clientId: clientIdInput }).strict();
const OneTemplateSchema = OneClientSchema.extend({ templateId: z.string().uuid() });
const OpenedTemplateSchema = OneTemplateSchema.extend({ updatedAt: OpenedAtSchema });

/** The client's templates. A coach changes only those written in this relationship. */
const programmeRouter = createTRPCRouter({
  list: coachClientProcedure
    .input(OneClientSchema)
    .output(z.array(ProgrammeTemplateOutput))
    .query(({ ctx }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => listProgramme(q, ctx.subject)))
      )
    ),

  get: coachClientProcedure
    .input(OneTemplateSchema)
    .output(ProgrammeTemplateOutput)
    .query(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.run((q) => getProgrammeTemplate(q, ctx.subject, input.templateId))
        ).pipe(Effect.flatMap(orNotFound))
      )
    ),

  /** What a save may name. */
  exercises: coachClientProcedure
    .input(OneClientSchema)
    .output(z.array(ProgrammeExerciseOutput))
    .query(({ ctx }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => listProgrammeExercises(q, ctx.subject)))
      )
    ),

  create: coachProcedure
    .input(OneClientSchema.extend({ data: TemplateDataSchema }))
    .output(TemplateIdOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              createTemplate(subject, input.data)
            )
          )
        )
      )
    ),

  update: coachProcedure
    .input(OpenedTemplateSchema.extend({ data: TemplateDataSchema.partial() }))
    .output(TemplateIdOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              updateTemplate(subject, {
                id: input.templateId,
                updatedAt: input.updatedAt,
                data: input.data,
              })
            )
          )
        )
      )
    ),

  archive: coachProcedure
    .input(OpenedTemplateSchema)
    .output(TemplateIdOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              archiveTemplate(subject, {
                id: input.templateId,
                updatedAt: input.updatedAt,
              })
            )
          )
        )
      )
    ),

  restore: coachProcedure
    .input(OpenedTemplateSchema)
    .output(TemplateIdOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              restoreTemplate(subject, {
                id: input.templateId,
                updatedAt: input.updatedAt,
              })
            )
          )
        )
      )
    ),
});

const trainingRouter = createTRPCRouter({
  /** Up to eight Coaching weeks. For those before, ask `until` the day before them. */
  log: coachClientProcedure
    .input(OneClientSchema.extend({ until: z.string().date().nullable() }))
    .output(TrainingLogOutput)
    .query(({ ctx, input: { until } }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const now = yield* DateTime.nowAsDate;
          return yield* db.run((q) => getTrainingLog(q, ctx.subject, { until, now }));
        })
      )
    ),
});

const checkinsRouter = createTRPCRouter({
  /** One Coaching week, from the start date on: what the client logged, and its numbers. */
  week: coachClientProcedure
    .input(ClientWeekSchema)
    .output(ClientWeekOutput)
    .query(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const now = yield* DateTime.nowAsDate;
          return yield* db.run((q) => readClientWeek(q, ctx.subject, input.date, now));
        })
      )
    ),
});

const FeedbackSchema = z
  .string()
  .trim()
  .max(FEEDBACK_LIMIT.maxLength)
  .refine((value) => !value.includes("\0"), "Remove the character that cannot be stored");
const OneWeekSchema = OneClientSchema.extend({ weekStart: CheckinDateSchema });
/** `was` is what the text box held before the coach typed. */
const WrittenSchema = OneWeekSchema.extend({ was: FeedbackSchema, text: FeedbackSchema });

const reviewsRouter = createTRPCRouter({
  /** One Coaching week beside the seven before it. Without a date it is the current one. */
  week: coachClientProcedure
    .input(ClientWeekSchema)
    .output(ReviewWeekOutput)
    .query(({ ctx, input: { date } }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const now = yield* DateTime.nowAsDate;
          const read = yield* db.run((q) =>
            readReviewWeek(q, ctx.subject, { date, now, inOrder: atOnce })
          );
          return read ?? (yield* refuse("WEEK_NOT_THEIRS"));
        })
      )
    ),

  /** Only the coach reads it. */
  saveDraft: coachProcedure
    .input(WrittenSchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) => saveDraft(subject, input))
          )
        )
      )
    ),

  /** `version` is the one that `week` answered with the numbers the coach looked at. */
  mark: coachProcedure
    .input(WrittenSchema.extend({ version: z.string().max(100) }))
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              markReviewed(subject, input)
            )
          )
        )
      )
    ),

  reopen: coachProcedure
    .input(OneWeekSchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsCoach(ctx.coach, input.clientId, (subject) =>
              reopenWeek(subject, input.weekStart)
            )
          )
        )
      )
    ),
});

const InviteTermsSchema = z.object({
  label: ClientLabelSchema,
  startDate: StartDateSchema,
  checkinWeekday: CheckinWeekdaySchema,
});
const OwnInviteSchema = z.object({ relationshipId: z.string().uuid() });

// They change the coach's own row and touch no data of an athlete, so they need
// no `Subject`. The link is in the answer once, and cannot be read again.
const invitesRouter = createTRPCRouter({
  create: coachProcedure
    .input(InviteTermsSchema)
    .output(InviteLinkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(createInvite(ctx.coach, input)))
      )
    ),

  update: coachProcedure
    .input(OwnInviteSchema.merge(InviteTermsSchema))
    .output(ListedClientOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(updateInvite(ctx.coach, input)))
      )
    ),

  renew: coachProcedure
    .input(OwnInviteSchema)
    .output(InviteLinkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(renewInvite(ctx.coach, input.relationshipId)))
      )
    ),

  cancel: coachProcedure
    .input(OwnInviteSchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(cancelInvite(ctx.coach, input.relationshipId)))
      )
    ),

  /** The Check-in day is not an input: it never changes for a former client. */
  reinvite: coachProcedure
    .input(OwnInviteSchema.extend({ startDate: StartDateSchema }))
    .output(InviteLinkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(reinvite(ctx.coach, input)))
      )
    ),
});

export const coachRouter = createTRPCRouter({
  clients: clientsRouter,
  programme: programmeRouter,
  training: trainingRouter,
  checkins: checkinsRouter,
  reviews: reviewsRouter,
  invites: invitesRouter,
});
