import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { expect, it, vi } from "vitest";
import { loadArrivalShadowOffer, saveArrivalShadowOffer } from "./N8nAgentArrivalShadowOfferStore";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => mocks);

it.skipIf(!process.env.SISAG_OFFER_TEST_MIGRATION)("round-trips real offers in disposable PostgreSQL", async () => {
  const client = new Client({ host: "127.0.0.1", port: 55432, user: "postgres", password: "sisag_apenas_teste", database: "sisag_offer_integration" });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("CREATE TABLE public.companies (id uuid PRIMARY KEY); CREATE TABLE public.whatsapp_accounts (id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES public.companies(id));");
    await client.query(readFileSync(process.env.SISAG_OFFER_TEST_MIGRATION!, "utf8"));
    mocks.getDb.mockReturnValue(drizzle(client));
    const scope = { companyId: "11111111-1111-4111-8111-111111111111", whatsappAccountId: "22222222-2222-4222-8222-222222222222", senderKey: "a".repeat(64) };
    await client.query("INSERT INTO public.companies VALUES ($1)", [scope.companyId]);
    await client.query("INSERT INTO public.whatsapp_accounts VALUES ($1, $2)", [scope.whatsappAccountId, scope.companyId]);
    const periodIds = ["44444444-4444-4444-8444-444444444444", "33333333-3333-4333-8333-333333333333"];
    const now = Date.now();
    const offer = { attendanceDate: "2026-11-30", periodIds, offeredAt: new Date(now), expiresAt: new Date(now + 900_000) };
    expect(await saveArrivalShadowOffer(scope, offer)).toBe(true);
    expect(await saveArrivalShadowOffer(scope, { ...offer, periodIds: periodIds.slice().reverse(), offeredAt: new Date(now - 1000) })).toBe(false);
    expect(await loadArrivalShadowOffer(scope)).toEqual({ attendanceDate: offer.attendanceDate, periodIds, expiresAtMs: offer.expiresAt.getTime() });
    expect(await loadArrivalShadowOffer({ ...scope, senderKey: "b".repeat(64) })).toBeNull();
    await client.query("UPDATE public.n8n_agent_arrival_shadow_offers SET offered_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes'");
    expect(await loadArrivalShadowOffer(scope)).toBeNull();
    await client.query("CREATE TABLE services (id uuid PRIMARY KEY, company_id uuid, name text, active boolean, attendance_mode text); CREATE TABLE company_units (id uuid PRIMARY KEY, company_id uuid, name text, active boolean); CREATE TABLE service_arrival_periods (id uuid PRIMARY KEY, company_id uuid, service_id uuid, unit_id uuid, weekday integer, start_time text, end_time text, capacity integer, active boolean); CREATE TABLE arrival_intentions (period_id uuid, company_id uuid, attendance_date date, status text);");
    await client.query("INSERT INTO services VALUES ($1,$2,$3,true,$4);".trim(), [scope.whatsappAccountId, scope.companyId, "Exame", "arrival_order"]);
    await client.query("INSERT INTO company_units VALUES ($1,$2,$3,true)", [scope.whatsappAccountId, scope.companyId, "Matriz"]);
    await client.query("INSERT INTO service_arrival_periods VALUES ($1,$3,$4,$4,1,'08:00','12:00',2,true),($2,$3,$4,$4,1,'13:30','17:30',2,true)", [...periodIds, scope.companyId, scope.whatsappAccountId]);
    const { POST } = await import("@/app/api/platform/agents/n8n/arrival-shadow/route");
    const secret = "local-test-key-not-used-in-production";
    vi.stubEnv("PLATFORM_INTERNAL_SECRET_FILE", "");
    vi.stubEnv("PLATFORM_INTERNAL_SECRET", secret);
    vi.stubEnv("N8N_AGENT_ARRIVAL_SHADOW_OFFER_KEY", secret);
    const call = async (action: "list" | "select", text: string) => {
      const id = "local-arrival-" + action;
      const response = await POST(new Request("http://localhost/api/platform/agents/n8n/arrival-shadow", {
        method: "POST", headers: { "x-platform-internal-secret": secret },
        body: JSON.stringify({ action, request: { policyVersion: "n8n_agent_foundation_v1",
          trustedContext: { companyId: scope.companyId, whatsappAccountId: scope.whatsappAccountId, senderPhoneE164: "+5554999999999", channel: "whatsapp", correlationId: id, receivedAt: new Date().toISOString(), timeZone: "America/Sao_Paulo" },
          message: { providerMessageId: id, text },
        } }),
      }));
      return response.json();
    };
    try {
      expect(await call("list", "Quero atendimento por ordem de chegada em 30/11/2026")).toMatchObject({ status: "ready", candidate: { periodCount: 2 } });
      await client.query("UPDATE service_arrival_periods SET active = false WHERE id = $1", [periodIds[0]]);
      expect(await call("select", "o segundo")).toMatchObject({ status: "proposal_ready", text: expect.stringContaining("13:30"), dispatchAllowed: false, arrivalIntentionExecutionAllowed: false });
      await client.query("UPDATE service_arrival_periods SET active = false WHERE id = $1", [periodIds[1]]);
      expect(await call("select", "o segundo")).toMatchObject({ status: "unavailable" });
      await client.query("UPDATE service_arrival_periods SET active = true");
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(await call("list", "Quero atendimento por ordem de chegada em 30/11/2026")).toMatchObject({ status: "ready" });
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(await call("list", "Quero atendimento por ordem de chegada em 01/12/2026")).toMatchObject({ status: "empty" });
      expect(await call("select", "o segundo")).toMatchObject({ status: "not_resolved" });
      expect((await client.query("SELECT 1 FROM arrival_intentions")).rows).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
  } finally {
    try { await client.query("ROLLBACK"); } finally { await client.end(); }
  }
});
