import { expect, it, vi } from "vitest";
import { arrivalShadowOfferScope, prepareArrivalShadowOffer } from "./N8nAgentArrivalShadowOfferPublication";

const scope = { companyId: "company", whatsappAccountId: "account", senderPhoneE164: "+5554999999999" };
const periodId = "22222222-2222-4222-8222-222222222222";
const period = { periodId, serviceName: "Exame", unitName: "Matriz", startTime: "08:00", endTime: "12:00", capacity: null, registered: 0 };
const offeredAt = new Date("2026-11-26T12:00:00Z");
const input = { ...scope, offeredAt, availability: { ok: true, attendanceDate: "2026-11-30", periods: [period] } };

it("stores only rendered IDs under a scoped derived key", async () => {
  const save = vi.fn().mockResolvedValue(true);
  const result = await prepareArrivalShadowOffer(input, "test-secret", save);
  expect(result.offerSaved).toBe(true);
  expect(result.candidate.text).not.toContain(periodId);
  expect(save).toHaveBeenCalledExactlyOnceWith(arrivalShadowOfferScope(scope, "test-secret"), {
    attendanceDate: input.availability.attendanceDate, periodIds: [periodId], offeredAt,
    expiresAt: new Date("2026-11-26T12:15:00Z"),
  });
  expect(arrivalShadowOfferScope(scope, "test-secret")?.senderKey)
    .not.toBe(arrivalShadowOfferScope({ ...scope, whatsappAccountId: "other" }, "test-secret")?.senderKey);
});

it("does not store an incomplete offer", async () => {
  const save = vi.fn();
  const availability = { ...input.availability, periods: [{ ...period, periodId: undefined }] };
  expect((await prepareArrivalShadowOffer({ ...input, availability }, "test-secret", save)).offerSaved).toBe(false);
  expect(save).not.toHaveBeenCalled();
});
