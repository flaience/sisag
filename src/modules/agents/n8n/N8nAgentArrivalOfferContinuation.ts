import { resolveArrivalOfferSelection } from "./N8nAgentArrivalOfferSelection";
import { createN8nAgentArrivalIntentionProposal, type TrustedArrivalPeriodTarget } from "./N8nAgentArrivalIntentionProposal";

type Scope = { companyId: string; whatsappAccountId: string; senderPhoneE164: string };
type Offer = {
  attendanceDate: string;
  periodIds: readonly string[];
  expiresAtMs: number;
};
type Dependencies = {
  loadLatestOffer: (scope: Scope) => Promise<Offer | null>;
  loadAvailablePeriod: (input: { companyId: string; attendanceDate: string; periodId: string }) => Promise<TrustedArrivalPeriodTarget | null>;
};

export async function resolveArrivalOfferContinuation(
  input: Scope & { message: string; correlationId: string; now: Date },
  dependencies: Dependencies,
) {
  const { companyId, whatsappAccountId, senderPhoneE164 } = input;
  const offer = await dependencies.loadLatestOffer({ companyId, whatsappAccountId, senderPhoneE164 });
  const now = input.now.getTime();
  if (!offer || !Number.isFinite(now) || !Number.isFinite(offer.expiresAtMs) || offer.expiresAtMs <= now) {
    return { status: "not_resolved" } as const;
  }

  const choice = resolveArrivalOfferSelection(input.message, offer.periodIds, offer.periodIds);
  if (choice.status !== "selected") return { status: "not_resolved" } as const;

  const period = await dependencies.loadAvailablePeriod({ companyId, attendanceDate: offer.attendanceDate, periodId: choice.periodId });
  if (!period || period.periodId !== choice.periodId) return { status: "unavailable" } as const;

  const proposal = createN8nAgentArrivalIntentionProposal({
    message: "o primeiro",
    attendanceDate: offer.attendanceDate,
    correlationId: input.correlationId,
    periods: [period],
  });
  return proposal ? { status: "proposal_ready", proposal } as const : { status: "unavailable" } as const;
}
