import { CONSENT_VERSION } from "@/lib/coaching";
import type { Matrix } from "./harness";
import { START_DATE } from "./world";

const terms = { startDate: START_DATE, checkinWeekday: 1 };
const envelope = { controllerEpoch: 1, expectedRevision: 0 };
const templateData = (exerciseId: string) => ({
  name: "Changed",
  dayNumber: 2,
  exercises: [
    {
      exerciseId,
      orderIndex: 0,
      sets: 1,
      mode: "Reps" as const,
      repsMin: 5,
      repsMax: 8,
      targetSeconds: null,
      rpeTarget: 8,
      restTimeSeconds: 60,
    },
  ],
});

/**
 * How to build a valid input for each procedure. Take every id from `ids`: the
 * harness then calls the procedure with everyone's.
 */
export const matrix: Matrix = {
  "coach.clients.list": () => undefined,
  "coach.clients.get": ({ clientId }) => ({ clientId }),
  "coach.clients.end": ({ clientId }) => ({ clientId }),

  "coach.clients.profile": ({ clientId }) => ({ clientId }),
  "coach.clients.updateNotes": ({ clientId }) => ({
    clientId,
    planLabel: "Changed",
    nextPaymentDate: "2027-02-01",
    notes: "Changed",
  }),
  "coach.clients.setTargets": ({ clientId, weekStart }) => ({
    clientId,
    effectiveFrom: weekStart,
    values: {
      steps: 1,
      caloriesKcal: 1,
      proteinG: 1,
      carbsG: 1,
      fatG: 1,
      sleepHours: 1.5,
      cardioMinutesWeek: 1,
      workoutsWeek: 1,
      waterL: 1.5,
    },
  }),

  "coach.programme.list": ({ clientId }) => ({ clientId }),
  "coach.programme.get": ({ clientId, templateId }) => ({ clientId, templateId }),
  "coach.programme.exercises": ({ clientId }) => ({ clientId }),
  "coach.programme.create": ({ clientId, exerciseId }) => ({
    clientId,
    data: templateData(exerciseId),
  }),
  "coach.programme.update": ({ clientId, templateId, updatedAt, exerciseId }) => ({
    clientId,
    templateId,
    updatedAt,
    data: templateData(exerciseId),
  }),
  "coach.programme.archive": ({ clientId, templateId, updatedAt }) => ({
    clientId,
    templateId,
    updatedAt,
  }),
  "coach.programme.restore": ({ clientId, templateId, updatedAt }) => ({
    clientId,
    templateId,
    updatedAt,
  }),

  "coach.training.log": ({ clientId, date }) => ({ clientId, until: date }),

  "coach.reviews.inbox": () => undefined,
  "coach.reviews.week": ({ clientId, date }) => ({ clientId, date }),
  "coach.reviews.saveDraft": ({ clientId, reviewWeek }) => ({
    clientId,
    weekStart: reviewWeek,
    was: "",
    text: "Changed",
  }),
  "coach.reviews.mark": ({ clientId, reviewWeek, version }) => ({
    clientId,
    weekStart: reviewWeek,
    was: "",
    text: "Changed",
    version,
  }),
  "coach.reviews.reopen": ({ clientId, startWeek }) => ({ clientId, weekStart: startWeek }),

  "coach.invites.create": () => ({ label: "Changed", ...terms }),
  "coach.invites.update": ({ relationshipId }) => ({
    relationshipId,
    label: "Changed",
    ...terms,
  }),
  "coach.invites.renew": ({ relationshipId }) => ({ relationshipId }),
  "coach.invites.cancel": ({ relationshipId }) => ({ relationshipId }),
  "coach.invites.reinvite": ({ relationshipId }) => ({
    relationshipId,
    startDate: START_DATE,
  }),

  "coaching.status": () => undefined,
  "coaching.invite.read": ({ invite: { token } }) => ({ token }),
  "coaching.invite.accept": ({ invite }) => ({
    ...invite,
    consentVersion: CONSENT_VERSION,
    locale: "pt-PT",
    timeZone: "Europe/Lisbon",
  }),
  "coaching.profile.get": () => undefined,
  "coaching.profile.updateIntake": () => ({
    birthYear: 1991,
    heightCm: 171.5,
    goal: "Changed",
    targetWeightKg: 71.25,
    targetDate: "2027-06-01",
    activityLevel: "Changed",
    allergies: "Changed",
    dislikedFoods: "Changed",
    foodRestrictions: "Changed",
    medication: "Changed",
  }),
  "coaching.end": ({ relationshipId }) => ({ relationshipId }),

  "checkin.week": ({ date, today }) => ({ date, today }),
  "checkin.reviews": ({ date }) => ({ date }),
  "checkin.latestWeight": () => undefined,
  "checkin.saveDay": ({ today }) => ({
    date: today,
    values: {
      weightKg: 81.25,
      caloriesKcal: 1,
      proteinG: 1,
      carbsG: 1,
      fatG: 1,
      sleepHours: 1.5,
      steps: 1,
      cardioMinutes: 1,
    },
  }),
  "checkin.saveWeek": ({ lastWeek, relationshipId, sentAt }) => ({
    weekStart: lastWeek,
    relationshipId,
    updatedAt: sentAt,
    adherence: 1,
    hunger: 1,
    sleepQuality: 1,
    energy: 1,
    stress: 1,
    drive: 1,
    summary: "Changed",
  }),

  "exercise.getAll": () => ({}),
  "exercise.getCustom": () => undefined,
  "exercise.getById": ({ exerciseId }) => ({ id: exerciseId }),
  "exercise.getByMuscleGroup": () => ({ muscleGroup: "back" }),
  "exercise.create": () => ({ name: "Row", muscleGroup: "back" }),
  "exercise.update": ({ exerciseId }) => ({ id: exerciseId, data: { name: "Changed" } }),
  "exercise.delete": ({ exerciseId }) => ({ id: exerciseId }),
  // It answers a limited number of rows, so look only for those of this test file's world.
  "exercise.search": ({ exerciseId }) => ({ query: exerciseId.slice(0, 8) }),

  "template.getAll": () => ({ includeArchived: true }),
  "template.getByDay": () => ({ dayNumber: 1 }),
  "template.getById": ({ templateId }) => ({ id: templateId }),
  "template.create": ({ exerciseId }) => ({
    name: "Changed",
    dayNumber: 2,
    exercises: [{ exerciseId, orderIndex: 0, sets: 1, repsMin: 5, repsMax: 8 }],
  }),
  "template.update": ({ templateId }) => ({
    id: templateId,
    data: { name: "Changed", dayNumber: 2 },
  }),
  "template.archive": ({ templateId }) => ({ id: templateId }),
  "template.restore": ({ templateId }) => ({ id: templateId }),
  "template.duplicate": ({ templateId }) => ({
    id: templateId,
    newDayNumber: 2,
    newName: "Changed",
  }),

  "session.start": ({ templateId, deviceId }) => ({ templateId, deviceId }),
  "session.getCurrent": () => undefined,
  "session.getById": ({ sessionId }) => ({ sessionId }),
  "session.getSessionWithExercises": ({ sessionId }) => ({ sessionId }),
  "session.getHistory": () => ({ limit: 100 }),
  "session.getPriorSetValues": ({ templateId, exerciseId }) => ({
    templateId,
    exerciseId,
    mode: "Reps",
    setNumber: 1,
  }),
  "session.command": ({ sessionId, sessionSetId, deviceId }) => ({
    ...envelope,
    operationId: "00000000-0000-4000-8000-0000000000ff",
    sessionId,
    deviceId,
    command: { type: "SkipSet", sessionSetId },
  }),

  "progress.getOneRM": ({ exerciseId }) => ({ exerciseId }),
  "progress.getVolumeProgression": ({ exerciseId }) => ({ exerciseId }),
  "progress.getStrengthStandards": ({ exerciseId }) => ({ exerciseId }),
  "progress.getSessionHistory": ({ exerciseId }) => ({ exerciseId, limit: 100 }),
  "progress.getDurationSummary": () => ({}),
  "progress.getPersonalRecords": ({ exerciseId }) => ({ exerciseId }),

  "device.register": ({ deviceId }) => ({ deviceId, label: "Changed" }),
  "device.list": () => undefined,
  "device.getControllerState": ({ sessionId, deviceId }) => ({ sessionId, deviceId }),
  "device.handoff": ({ sessionId, deviceId }) => ({
    sessionId,
    currentDeviceId: deviceId,
    nextDeviceId: deviceId,
    controllerEpoch: 1,
    acknowledgedRevision: 0,
    pendingOperationCount: 0,
  }),
  "device.replaceLostDevice": ({ sessionId, deviceId }) => ({
    sessionId,
    nextDeviceId: deviceId,
    controllerEpoch: 1,
    confirmUnsyncedDataLoss: true,
  }),
  "device.pushStatus": ({ deviceId }) => ({ deviceId }),
  "device.replacePushSubscription": ({ deviceId }) => ({
    deviceId,
    endpoint: "https://fcm.googleapis.com/fcm/send/invented",
    p256dh: "invented-p256dh-key",
    auth: "invented-auth",
    installed: true,
    workerVersion: "1",
  }),
  "device.unsubscribePush": ({ subscriptionId }) => ({ subscriptionId }),
  "device.startReadinessTest": ({ deviceId, subscriptionId }) => ({
    deviceId,
    subscriptionId,
  }),
  "device.readinessTestStatus": ({ attemptId }) => ({ attemptId }),
  "device.alertDiagnostics": () => undefined,

  "preferences.get": () => undefined,
  "preferences.setLocale": () => ({ locale: "pt-PT" }),
  "preferences.setTimeZone": () => ({ timeZone: "Europe/Lisbon" }),
};
