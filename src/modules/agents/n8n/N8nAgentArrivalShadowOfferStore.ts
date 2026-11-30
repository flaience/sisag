import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";

type Scope = { companyId: string; whatsappAccountId: string; senderKey: string };
type Offer = { attendanceDate: string; periodIds: readonly string[]; offeredAt: Date; expiresAt: Date };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validScope(scope: Scope) {
  return uuid.test(scope.companyId) && uuid.test(scope.whatsappAccountId) && /^[0-9a-f]{64}$/.test(scope.senderKey);
}

export async function saveArrivalShadowOffer(scope: Scope, offer: Offer) {
  const offeredAt = offer.offeredAt.getTime();
  const expiresAt = offer.expiresAt.getTime();
  const day = new Date(offer.attendanceDate + "T12:00:00.000Z");
  const ids = offer.periodIds.map(id => id.toLowerCase());
  if (!validScope(scope) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== offer.attendanceDate ||
      !Number.isFinite(offeredAt) || !Number.isFinite(expiresAt) || expiresAt <= offeredAt || expiresAt - offeredAt > 30 * 60_000 ||
      ids.length > 5 || new Set(ids).size !== ids.length || ids.some(id => !uuid.test(id))) return false;

  const result = await getDb().execute(sql`
    INSERT INTO public.n8n_agent_arrival_shadow_offers AS current_offer
      (company_id, whatsapp_account_id, sender_key, attendance_date, period_ids, offered_at, expires_at)
    SELECT a.company_id, a.id, ${scope.senderKey}, ${offer.attendanceDate}::date,
      ${"{" + ids.join(",") + "}"}::uuid[], ${offer.offeredAt.toISOString()}::timestamptz, ${offer.expiresAt.toISOString()}::timestamptz
    FROM public.whatsapp_accounts a
    WHERE a.id = ${scope.whatsappAccountId}::uuid AND a.company_id = ${scope.companyId}::uuid
      AND ${offer.expiresAt.toISOString()}::timestamptz > now()
    ON CONFLICT (company_id, whatsapp_account_id, sender_key) DO UPDATE SET
      attendance_date = excluded.attendance_date, period_ids = excluded.period_ids,
      offered_at = excluded.offered_at, expires_at = excluded.expires_at
    WHERE current_offer.offered_at < excluded.offered_at
    RETURNING 1
  `);
  return result.rows.length === 1;
}

export async function loadArrivalShadowOffer(scope: Scope) {
  if (!validScope(scope)) return null;
  const result = await getDb().execute<{ attendance_date: string; period_ids: string[]; expires_at_ms: string }>(sql`
    SELECT o.attendance_date::text, o.period_ids, (extract(epoch FROM o.expires_at) * 1000)::text AS expires_at_ms
    FROM public.n8n_agent_arrival_shadow_offers o
    JOIN public.whatsapp_accounts a ON a.id = o.whatsapp_account_id AND a.company_id = o.company_id
    WHERE o.company_id = ${scope.companyId}::uuid AND o.whatsapp_account_id = ${scope.whatsappAccountId}::uuid
      AND o.sender_key = ${scope.senderKey} AND o.expires_at > now() AND cardinality(o.period_ids) > 0
  `);
  const row = result.rows[0];
  return row ? { attendanceDate: row.attendance_date, periodIds: row.period_ids, expiresAtMs: Number(row.expires_at_ms) } : null;
}
