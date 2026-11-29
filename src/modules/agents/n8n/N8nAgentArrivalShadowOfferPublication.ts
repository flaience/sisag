import { createHmac } from "node:crypto";
import { buildArrivalOrderOffer } from "./N8nAgentArrivalOrderAnswerCandidate";
import { loadArrivalOrderOfferAvailability } from "./N8nAgentArrivalOrderReadModel.service";
import { saveArrivalShadowOffer } from "./N8nAgentArrivalShadowOfferStore";

type Conversation = { companyId: string; whatsappAccountId: string; senderPhoneE164: string };

export function arrivalShadowOfferScope(input: Conversation, secret: string) {
  if (!secret.trim() || !/^\+[1-9]\d{7,14}$/.test(input.senderPhoneE164)) return null;
  const companyId = input.companyId.toLowerCase();
  const whatsappAccountId = input.whatsappAccountId.toLowerCase();
  const senderKey = createHmac("sha256", secret)
    .update(JSON.stringify(["sisag:arrival-shadow-offer:v1", companyId, whatsappAccountId, input.senderPhoneE164]))
    .digest("hex");
  return { companyId, whatsappAccountId, senderKey };
}

export async function prepareArrivalShadowOfferFromAvailability(
  input: Conversation & { query: Omit<Parameters<typeof loadArrivalOrderOfferAvailability>[0], "companyId">; offeredAt: Date },
  secret: string,
) {
  const availability = await loadArrivalOrderOfferAvailability({ ...input.query, companyId: input.companyId });
  return prepareArrivalShadowOffer({ ...input, availability }, secret);
}

export async function prepareArrivalShadowOffer(
  input: Conversation & { availability: Parameters<typeof buildArrivalOrderOffer>[0]; offeredAt: Date },
  secret: string,
  save = saveArrivalShadowOffer,
) {
  const { candidate, displayedPeriodIds } = buildArrivalOrderOffer(input.availability);
  const scope = arrivalShadowOfferScope(input, secret);
  if (!scope || (displayedPeriodIds.length === 0 && candidate.status !== "empty") || !Number.isFinite(input.offeredAt.getTime())) {
    return { candidate, offerSaved: false };
  }
  const offerSaved = await save(scope, {
    attendanceDate: candidate.attendanceDate,
    periodIds: displayedPeriodIds,
    offeredAt: input.offeredAt,
    expiresAt: new Date(input.offeredAt.getTime() + 15 * 60_000),
  });
  return { candidate, offerSaved };
}
