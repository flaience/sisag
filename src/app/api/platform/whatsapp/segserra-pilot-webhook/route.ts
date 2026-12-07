import { createHmac, timingSafeEqual } from "node:crypto";
import { getPlatformSecret } from "@/platform/core/config";

const WABA_ID = "2418627805610200";
const PHONE_ID = "1490224060838993";
const LIMIT = 64 * 1024;

type Diagnostic = "signature_mismatch" | "verified_no_pilot_message";
const lastDiagnosticAt: Partial<Record<Diagnostic, number>> = {};
function reportDiagnostic(outcome: Diagnostic, flags?: Record<string, boolean>) {
  const now = Date.now();
  if (now - (lastDiagnosticAt[outcome] ?? 0) < 60_000) return;
  lastDiagnosticAt[outcome] = now;
  console.warn(JSON.stringify({ event: "segserra_pilot_webhook_diagnostic", outcome, ...flags }));
}

function equal(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function GET(request: Request) {
  const secret = getPlatformSecret("SEG_SERRA_PILOT_WEBHOOK_VERIFY_TOKEN");
  const query = new URL(request.url).searchParams;
  const challenge = query.get("hub.challenge");
  if (!secret || query.get("hub.mode") !== "subscribe" ||
      !equal(query.get("hub.verify_token") ?? "", secret) || !challenge || challenge.length > 256) {
    return new Response(null, { status: 403 });
  }
  return new Response(challenge, { headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: Request) {
  const secret = getPlatformSecret("SEG_SERRA_PILOT_META_APP_SECRET");
  const signature = request.headers.get("x-hub-signature-256") ?? "";
  if (!secret || !/^sha256=[a-f0-9]{64}$/.test(signature)) return new Response(null, { status: 403 });

  const reader = request.body?.getReader();
  if (!reader) return new Response(null, { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > LIMIT) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(chunk.value);
    }
  } catch {
    return new Response(null, { status: 400 });
  } finally {
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks);
  const expected = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  if (!equal(signature, expected)) {
    reportDiagnostic("signature_mismatch");
    return new Response(null, { status: 403 });
  }
  let event;
  try { event = JSON.parse(body.toString("utf8")); } catch { return new Response(null, { status: 400 }); }
  if (event?.object === "whatsapp_business_account" && Array.isArray(event.entry)) {
    let count = 0;
    const flags = { matchedWaba: false, matchedPhone: false, hasMessages: false, hasStatuses: false };
    for (const entry of event.entry) {
      if (entry?.id === WABA_ID) flags.matchedWaba = true;
      if (!Array.isArray(entry?.changes)) continue;
      for (const change of entry.changes) {
        const value = change?.value;
        if (change?.field !== "messages") continue;
        const phoneMatches = value?.metadata?.phone_number_id === PHONE_ID;
        flags.matchedPhone ||= phoneMatches;
        flags.hasMessages ||= Array.isArray(value?.messages) && value.messages.length > 0;
        flags.hasStatuses ||= Array.isArray(value?.statuses) && value.statuses.length > 0;
        if (entry.id === WABA_ID && phoneMatches && Array.isArray(value.messages)) {
          count += value.messages.length;
        }
      }
    }
    if (count > 0) console.info(JSON.stringify({ event: "segserra_pilot_whatsapp_received", count }));
    else reportDiagnostic("verified_no_pilot_message", flags);
  }
  return new Response(null, { status: 200 });
}
