import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AcceptInviteSchema,
  CheckinWeekdaySchema,
  ClientLabelSchema,
  StartDateSchema,
} from "./coaching";

const accepts = (schema: { safeParse: (value: unknown) => { success: boolean } }) =>
  (value: unknown) => schema.safeParse(value).success;

describe("what a coach enters for an invite", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2027-01-04T10:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes a start date within one year of today", () => {
    const valid = accepts(StartDateSchema);
    expect(["2026-01-04", "2027-01-04", "2028-01-04"].map(valid)).toEqual([true, true, true]);
    expect(["2026-01-03", "2028-01-05"].map(valid)).toEqual([false, false]);
    expect(
      ["2027-02-30", "2027-1-4", "04/01/2027", "2027-01-04T00:00:00Z", ""].map(valid)
    ).toEqual([false, false, false, false, false]);
  });

  it("takes an ISO weekday", () => {
    const valid = accepts(CheckinWeekdaySchema);
    expect([1, 7].map(valid)).toEqual([true, true]);
    expect([0, 8, 1.5, "1", null].map(valid)).toEqual([false, false, false, false, false]);
  });

  it("takes a label the column can hold", () => {
    expect(ClientLabelSchema.parse("  Ana  ")).toBe("Ana");
    const valid = accepts(ClientLabelSchema);
    expect(["x".repeat(80), "x".repeat(81), "   "].map(valid)).toEqual([true, false, false]);
  });
});

describe("what a client sends to accept", () => {
  const input = {
    token: "t",
    consentVersion: "2027-01",
    startDate: "2027-01-04",
    checkinWeekday: 1,
    locale: "pt-PT",
    timeZone: "Atlantic/Azores",
  };

  it("needs a zone that the server knows and one of our languages", () => {
    const valid = accepts(AcceptInviteSchema);
    expect(valid(input)).toBe(true);
    for (const timeZone of ["Europe/Atlantis", "+01:00", "", "x".repeat(65), null, undefined]) {
      expect(valid({ ...input, timeZone }), String(timeZone)).toBe(false);
    }
    for (const locale of ["fr", "pt", null, undefined]) {
      expect(valid({ ...input, locale }), String(locale)).toBe(false);
    }
  });
});
