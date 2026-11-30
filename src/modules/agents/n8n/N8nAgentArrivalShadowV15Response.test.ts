import { expect, it } from "vitest";
import { N8nAgentShadowMirrorResponseSchema as schema } from "./N8nAgentShadowMirrorResponse.schema";

const legacy = { accepted: true, mode: "shadow", correlationId: "shadow-test", sideEffects: "none",
  decision: { action: "request_read_only_tool", toolName: "scheduling.list_arrival_periods", reasonCode: "arrival_order_availability_required", confidence: 1 },
  execution: { mode: "fallback", provider: "deterministic", model: null, promptVersion: "n8n_agent_shadow_decision_v1", durationMs: 1, errorCode: null },
  toolObservation: { requested: true, status: "succeeded", errorCode: null, policyVersion: "n8n_agent_foundation_v1" },
};
const proposal = { kind: "arrival_intention", status: "awaiting_explicit_confirmation", text: "Deseja comparecer?", dispatchAllowed: false, arrivalIntentionExecutionAllowed: false };
const response = { ...legacy, decision: { ...legacy.decision, toolName: "scheduling.prepare_arrival_intention" }, arrivalIntentionProposal: proposal };

it("accepts existing responses and a display-only arrival proposal", () => {
  expect(schema.safeParse(legacy).success).toBe(true);
  expect(schema.parse(response).arrivalIntentionProposal).toEqual(proposal);
});

it.each([{ dispatchAllowed: true }, { arrivalIntentionExecutionAllowed: true }, { periodId: "private" }, { draft: {} }])("rejects unsafe proposal fields %o", fields => {
  expect(schema.safeParse({ ...response, arrivalIntentionProposal: { ...proposal, ...fields } }).success).toBe(false);
});
