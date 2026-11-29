import { describe, expect, it, vi } from "vitest";
import { resolveArrivalOfferContinuation } from "./N8nAgentArrivalOfferContinuation";

const scope = { companyId: "company-a", whatsappAccountId: "account-a", senderPhoneE164: "+5554999999999" };
const now = new Date("2026-11-26T12:00:00Z");
const input = { ...scope, now, correlationId: "test", message: "quero o segundo período" };
const periodId = "22222222-2222-4222-8222-222222222222";
const offer = { attendanceDate: "2026-11-30", periodIds: ["first", periodId], expiresAtMs: now.getTime() + 1000 };
const period = { periodId, serviceName: "Exame", unitName: "Matriz", startTime: "13:30", endTime: "17:30", capacity: 5, registered: 0 };

describe("arrival offer continuation", () => {
  it("loads the same conversation and revalidates only the original second period", async () => {
    const loadLatestOffer = vi.fn().mockResolvedValue(offer);
    const loadAvailablePeriod = vi.fn().mockResolvedValue(period);
    expect(await resolveArrivalOfferContinuation(input, { loadLatestOffer, loadAvailablePeriod })).toMatchObject({
      status: "proposal_ready", proposal: { draft: { periodId }, dispatchAllowed: false, arrivalIntentionExecutionAllowed: false },
    });
    expect(loadLatestOffer).toHaveBeenCalledWith(scope);
    expect(loadAvailablePeriod).toHaveBeenCalledExactlyOnceWith({ companyId: scope.companyId, attendanceDate: offer.attendanceDate, periodId });
  });

  it.each([null, { ...period, periodId: "replacement" }, { ...period, registered: 5 }])("does not replace an unavailable period", async available => {
    expect(await resolveArrivalOfferContinuation(input, {
      loadLatestOffer: async () => offer, loadAvailablePeriod: async () => available,
    })).toEqual({ status: "unavailable" });
  });

  it("does not query availability for an expired offer", async () => {
    const loadAvailablePeriod = vi.fn();
    expect(await resolveArrivalOfferContinuation(input, {
      loadLatestOffer: async () => ({ ...offer, expiresAtMs: now.getTime() }), loadAvailablePeriod,
    })).toEqual({ status: "not_resolved" });
    expect(loadAvailablePeriod).not.toHaveBeenCalled();
  });
});
