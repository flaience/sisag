import { expect, it } from "vitest";
import { buildArrivalOrderOffer } from "./N8nAgentArrivalOrderAnswerCandidate";

const periodIds = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
const periods = periodIds.map(periodId => ({
  periodId, serviceName: "E".repeat(80), unitName: "U".repeat(80),
  startTime: "08:00", endTime: "12:00", capacity: null, registered: 0,
}));
const input = { ok: true, attendanceDate: "2026-11-30" };

it("keeps the ordered IDs of rendered rows only", () => {
  const { candidate, displayedPeriodIds } = buildArrivalOrderOffer({ ...input, periods: [{ ...periods[0], capacity: 1, registered: 1 }, ...periods.slice(1)] });
  expect(candidate).toMatchObject({ status: "ready", periodCount: 2 });
  expect(displayedPeriodIds).toEqual(periodIds.slice(1, 3));
  expect(candidate).not.toHaveProperty("displayedPeriodIds");
  for (const id of periodIds) expect(candidate.text).not.toContain(id);
});

it("does not build a selection list if a displayed row lacks an ID", () => {
  expect(buildArrivalOrderOffer({ ...input, periods: [{ ...periods[0], periodId: undefined }, periods[1]] }).displayedPeriodIds).toEqual([]);
});
