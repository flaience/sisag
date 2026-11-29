type Selection =
  | { status: "selected"; periodId: string }
  | { status: "unavailable" | "not_resolved" };

export function resolveArrivalOfferSelection(
  message: string,
  offeredPeriodIds: readonly string[],
  availablePeriodIds: readonly string[],
): Selection {
  // The caller must load the original offer for this conversation and
  // revalidate availability for the same tenant and attendance date.
  if (!offeredPeriodIds.length || offeredPeriodIds.length > 5 ||
      offeredPeriodIds.some(id => !id.trim()) ||
      new Set(offeredPeriodIds).size !== offeredPeriodIds.length) {
    return { status: "not_resolved" };
  }

  const text = message.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[.!?]+$/, "").trim().replace(/\s+/g, " ");
  const choice = /^(?:(?:eu )?(?:quero|prefiro|escolho) )?(?:o )?(primeiro|segundo|terceiro|quarto|quinto|ultimo)(?: periodo)?$/.exec(text)?.[1];
  if (!choice) return { status: "not_resolved" };

  const index = choice === "ultimo" ? offeredPeriodIds.length - 1
    : ["primeiro", "segundo", "terceiro", "quarto", "quinto"].indexOf(choice);
  const periodId = offeredPeriodIds[index];
  if (!periodId) return { status: "not_resolved" };
  return availablePeriodIds.includes(periodId)
    ? { status: "selected", periodId }
    : { status: "unavailable" };
}
