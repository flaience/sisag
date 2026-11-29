import { expect, it, vi } from "vitest";
import { resolveStoredArrivalShadowOffer } from "./N8nAgentArrivalShadowOfferFollowUp";
import { arrivalShadowOfferScope } from "./N8nAgentArrivalShadowOfferPublication";

const now = new Date("2026-11-29T12:00:00Z");
const input = { companyId: "company-a", whatsappAccountId: "account-a", senderPhoneE164: "+5554999999999", message: "o segundo", correlationId: "test", now };
const periodId = "22222222-2222-4222-8222-222222222222";

it("recovers the scoped offer and revalidates only the original selection", async () => {
  const loadOffer = vi.fn().mockResolvedValue({ attendanceDate: "2026-11-30", periodIds: ["first", periodId], expiresAtMs: now.getTime() + 1000 });
  const loadPeriod = vi.fn().mockResolvedValue(null);
  await expect(resolveStoredArrivalShadowOffer(input, "test-secret", { loadOffer, loadPeriod })).resolves.toEqual({ status: "unavailable" });
  expect(loadOffer).toHaveBeenCalledExactlyOnceWith(arrivalShadowOfferScope(input, "test-secret"));
  expect(loadPeriod).toHaveBeenCalledExactlyOnceWith({ companyId: input.companyId, attendanceDate: "2026-11-30", periodId });
});

it("does not read the store when the key cannot be derived", async () => {
  const loadOffer = vi.fn();
  const loadPeriod = vi.fn();
  await expect(resolveStoredArrivalShadowOffer(input, "", { loadOffer, loadPeriod })).resolves.toEqual({ status: "not_resolved" });
  expect(loadOffer).not.toHaveBeenCalled();
  expect(loadPeriod).not.toHaveBeenCalled();
});
