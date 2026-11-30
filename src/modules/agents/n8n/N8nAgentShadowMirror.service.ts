import fs from "node:fs/promises";
import { N8N_AGENT_FOUNDATION_VERSION, N8nAgentRequestSchema } from "./N8nAgentFoundation.contract";
import { N8nAgentShadowMirrorResponseSchema } from "./N8nAgentShadowMirrorResponse.schema";

export type N8nAgentShadowMirrorInput = {
  companyId: string;
  whatsappAccountId: string;
  senderPhoneE164: string;
  providerMessageId: string;
  text: string;
  receivedAt: Date;
  timeZone?: string;
};

type MirrorDependencies = {
  readSecret: (file: string) => Promise<string>;
  fetch: typeof fetch;
};

const defaultDependencies: MirrorDependencies = {
  readSecret: (file) => fs.readFile(file, "utf8"),
  fetch,
};

const enabled = () => process.env.N8N_AGENT_SHADOW_MIRROR_ENABLED === "true";
const mirrorTimeoutMs = () => {
  const configured = Number(process.env.N8N_AGENT_SHADOW_MIRROR_TIMEOUT_MS ?? 15_000);
  return Number.isFinite(configured) ? Math.min(Math.max(configured, 10_000), 30_000) : 15_000;
};
export const isN8nAgentShadowMirrorEnabled = () => enabled();

export async function mirrorN8nAgentShadowMessage(
  input: N8nAgentShadowMirrorInput,
  dependencies: MirrorDependencies = defaultDependencies,
) {
  if (!enabled()) return { ok: true as const, skipped: true as const, reason: "disabled" as const };
  const endpoint = process.env.N8N_AGENT_SHADOW_WEBHOOK_URL;
  const secretFile = process.env.N8N_AGENT_SHADOW_WEBHOOK_SECRET_FILE;
  if (!endpoint || !secretFile) return { ok: false as const, error: "shadow_configuration_missing" as const };
  let url: URL;
  try { url = new URL(endpoint); } catch { return { ok: false as const, error: "shadow_endpoint_invalid" as const }; }
  if (url.protocol !== "https:") return { ok: false as const, error: "shadow_endpoint_invalid" as const };

  const request = N8nAgentRequestSchema.parse({
    policyVersion: N8N_AGENT_FOUNDATION_VERSION,
    trustedContext: {
      companyId: input.companyId,
      whatsappAccountId: input.whatsappAccountId,
      channel: "whatsapp",
      senderPhoneE164: input.senderPhoneE164,
      correlationId: input.providerMessageId,
      receivedAt: input.receivedAt,
      timeZone: input.timeZone ?? "America/Sao_Paulo",
    },
    message: { providerMessageId: input.providerMessageId, text: input.text },
  });

  try {
    const secret = (await dependencies.readSecret(secretFile)).trim();
    if (!secret) return { ok: false as const, error: "shadow_secret_empty" as const };
    const response = await dependencies.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-sisag-agent-shadow-secret": secret },
      body: JSON.stringify({ request, toolCall: { name: "scheduling.find_available_slots", arguments: {} } }),
      signal: AbortSignal.timeout(mirrorTimeoutMs()),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false as const, error: "shadow_webhook_rejected" as const };
    let metadata = null;
    try {
      const parsed = N8nAgentShadowMirrorResponseSchema.safeParse(await response.json());
      if (parsed.success && parsed.data.correlationId === input.providerMessageId) metadata = parsed.data;
    } catch {}
    return metadata
      ? { ok: true as const, skipped: false as const, decision: metadata.decision, execution: metadata.execution, toolObservation: metadata.toolObservation, answerCandidate: metadata.answerCandidate ?? null, bookingConfirmationProposal: metadata.bookingConfirmationProposal ?? null, bookingCancellationProposal: metadata.bookingCancellationProposal ?? null, bookingReschedulingProposal: metadata.bookingReschedulingProposal ?? null, ...(metadata.arrivalIntentionProposal ? { arrivalIntentionProposal: metadata.arrivalIntentionProposal } : {}) }
      : { ok: true as const, skipped: false as const };
  } catch {
    return { ok: false as const, error: "shadow_transport_failed" as const };
  }
}
