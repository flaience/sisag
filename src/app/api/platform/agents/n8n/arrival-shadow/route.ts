import { NextResponse } from "next/server";
import { z } from "zod";
import { validateInternalRequest } from "@/platform/core/security";
import { getPlatformSecret } from "@/platform/core/config";
import { N8nAgentRequestSchema } from "@/modules/agents/n8n/N8nAgentFoundation.contract";
import { groundN8nAgentArrivalOrderDecision } from "@/modules/agents/n8n/N8nAgentArrivalOrderDecision";
import { prepareArrivalShadowOfferFromAvailability } from "@/modules/agents/n8n/N8nAgentArrivalShadowOfferPublication";
import { resolveStoredArrivalShadowOffer } from "@/modules/agents/n8n/N8nAgentArrivalShadowOfferFollowUp";

const schema = z.object({ action: z.enum(["list", "select"]), request: N8nAgentRequestSchema }).strict();

export async function POST(httpRequest: Request) {
  const auth = validateInternalRequest(httpRequest);
  if (auth.ok === false) return auth.response;
  const secret = getPlatformSecret("N8N_AGENT_ARRIVAL_SHADOW_OFFER_KEY");
  if (!secret || secret.trim().length < 32) return NextResponse.json({ ok: false, error: "arrival_shadow_disabled" }, { status: 503 });
  const parsed = schema.safeParse(await httpRequest.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "invalid_request" }, { status: 400 });

  const { action, request } = parsed.data;
  const { companyId, whatsappAccountId, senderPhoneE164, timeZone, receivedAt, correlationId } = request.trustedContext;
  const scope = { companyId, whatsappAccountId, senderPhoneE164 };
  const message = request.message.text;
  const now = new Date();
  const received = new Date(receivedAt);
  if (received > now || now.getTime() - received.getTime() >= 15 * 60_000) {
    return NextResponse.json({ ok: false, error: "stale_request" }, { status: 400 });
  }

  try {
    if (action === "select") {
      const result = await resolveStoredArrivalShadowOffer({ ...scope, message, correlationId, now }, secret);
      return NextResponse.json(result.status === "proposal_ready"
        ? { ok: true, status: result.status, text: result.proposal.text, dispatchAllowed: false, arrivalIntentionExecutionAllowed: false }
        : { ok: true, status: result.status, text: "Consulte os períodos novamente antes de escolher." });
    }
    const decision = groundN8nAgentArrivalOrderDecision(message, received, timeZone, {
      action: "handoff", toolName: null, toolArguments: null, answerDraft: null, clarificationQuestion: null,
      confidence: 0, reasonCode: "unsupported_request",
    });
    const args = decision.toolArguments;
    if (decision.toolName !== "scheduling.list_arrival_periods" || !args || !("attendanceDate" in args) || !("dayPeriod" in args) || !("serviceText" in args)) {
      return NextResponse.json({ ok: true, status: "not_resolved", text: "Informe a data para consultar os períodos por ordem de chegada." });
    }
    const result = await prepareArrivalShadowOfferFromAvailability({
      ...scope,
      offeredAt: received,
      query: { attendanceDate: args.attendanceDate, dayPeriod: args.dayPeriod ?? null, serviceText: args.serviceText ?? null },
    }, secret);
    if ((result.candidate.status === "ready" || result.candidate.status === "empty") && !result.offerSaved) {
      return NextResponse.json({ ok: true, status: "not_resolved", text: "Não foi possível guardar a oferta. Consulte os períodos novamente." });
    }
    return NextResponse.json({ ok: true, status: result.candidate.status, candidate: result.candidate });
  } catch {
    return NextResponse.json({ ok: false, error: "arrival_shadow_failed" }, { status: 502 });
  }
}
