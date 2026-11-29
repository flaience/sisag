import { resolveArrivalOfferContinuation } from "./N8nAgentArrivalOfferContinuation";
import { loadAvailableArrivalOfferPeriod } from "./N8nAgentArrivalOrderReadModel.service";
import { arrivalShadowOfferScope } from "./N8nAgentArrivalShadowOfferPublication";
import { loadArrivalShadowOffer } from "./N8nAgentArrivalShadowOfferStore";

type Input = Parameters<typeof resolveArrivalOfferContinuation>[0];

export async function resolveStoredArrivalShadowOffer(
  input: Input,
  secret: string,
  dependencies = { loadOffer: loadArrivalShadowOffer, loadPeriod: loadAvailableArrivalOfferPeriod },
) {
  const scope = arrivalShadowOfferScope(input, secret);
  if (!scope) return { status: "not_resolved" } as const;
  return resolveArrivalOfferContinuation(input, {
    loadLatestOffer: () => dependencies.loadOffer(scope),
    loadAvailablePeriod: period => dependencies.loadPeriod(period),
  });
}
