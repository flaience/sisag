import { describe, expect, it } from "vitest";
import { resolveArrivalOfferSelection } from "./N8nAgentArrivalOfferSelection";

describe("arrival offer selection", () => {
  it("keeps the second displayed option when the first disappears", () => {
    expect(resolveArrivalOfferSelection("Quero o segundo período!", ["a", "b"], ["b"]))
      .toEqual({ status: "selected", periodId: "b" });
  });

  it("does not substitute a new second option when the chosen one disappears", () => {
    expect(resolveArrivalOfferSelection("o segundo", ["a", "b"], ["a", "c"]))
      .toEqual({ status: "unavailable" });
  });

  it.each(["primeiro ou segundo", "não quero o segundo", "o terceiro"])(
    "does not guess from %s", message => {
      expect(resolveArrivalOfferSelection(message, ["a", "b"], ["a", "b"]))
        .toEqual({ status: "not_resolved" });
    },
  );
});
