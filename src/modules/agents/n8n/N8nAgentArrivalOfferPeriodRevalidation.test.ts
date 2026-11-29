import { describe, expect, it, vi } from "vitest";
import { loadAvailableArrivalOfferPeriod } from "./N8nAgentArrivalOrderReadModel.service";

const input = { companyId: "company-a", attendanceDate: "2026-11-30", periodId: "22222222-2222-4222-8222-222222222222" };
const details = { serviceName: "Exame", unitName: "Matriz", startTime: "13:30", endTime: "17:30", capacity: 2, registered: 1 };
const row = { id: input.periodId, ...details };

describe("arrival offer period revalidation", () => {
  it("queries the exact period for the company and date", async () => {
    const load = vi.fn().mockResolvedValue([row]);
    await expect(loadAvailableArrivalOfferPeriod(input, load)).resolves.toEqual({ ...details, periodId: input.periodId });
    expect(load).toHaveBeenCalledExactlyOnceWith(input.companyId, input.attendanceDate, 1, input.periodId);
  });

  it.each([
    { name: "absent", rows: [] },
    { name: "full", rows: [{ ...row, registered: 2 }] },
    { name: "different ID", rows: [{ ...row, id: "33333333-3333-4333-8333-333333333333" }] },
  ])("rejects a period that is $name", async ({ rows }) => {
    await expect(loadAvailableArrivalOfferPeriod(input, async () => rows)).resolves.toBeNull();
  });

  it("rejects an impossible date without querying", async () => {
    const load = vi.fn();
    await expect(loadAvailableArrivalOfferPeriod({ ...input, attendanceDate: "2026-02-30" }, load)).resolves.toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
});
