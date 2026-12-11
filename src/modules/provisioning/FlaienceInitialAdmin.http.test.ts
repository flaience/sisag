import { beforeEach, expect, it, vi } from "vitest";
import { POST as issue } from "@/app/api/platform/provisioning/flaience/[operationId]/initial-admin-invite/route";
import { POST as accept } from "@/app/api/v1/provisioning/flaience/initial-admin/accept/route";

const m = vi.hoisted(() => ({ operator: vi.fn(), getUser: vi.fn(), issue: vi.fn(), accept: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformOperator", () => ({ resolvePlatformOperator: m.operator }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: () => ({ auth: { getUser: m.getUser } }) }));
vi.mock("./FlaienceInitialAdmin.service", () => ({
  issueFlaienceInitialAdminInvite: m.issue, acceptFlaienceInitialAdminInvite: m.accept,
}));

const operationId = "a08c96ba-4dc3-44a8-a246-dff92aa2e646";
const coreTenantId = "9a4288e8-adf9-41a8-a6cc-d00847e09c46";
const userId = "513b6a65-5029-4f65-9d65-5ad17994003d";
const token = "t".repeat(43);
const context = { params: Promise.resolve({ operationId }) };
const user = { id: userId, email: "verified@example.com", email_confirmed_at: "2026-12-10T12:00:00Z" };
const request = (body: object, jwt = "a.b.c") => new Request("https://sisag.test/invite", {
  method: "POST", body: JSON.stringify(body),
  headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
});
beforeEach(() => {
  m.operator.mockReset().mockResolvedValue({ ok: true, operator: { userId, role: "admin" } });
  m.getUser.mockReset().mockResolvedValue({ data: { user }, error: null });
  m.issue.mockReset().mockResolvedValue({ kind: "issued", token, generation: 1, expiresAt: new Date(0) });
  m.accept.mockReset().mockResolvedValue({ kind: "completed" });
});

it("issues a private token only to an authenticated platform administrator", async () => {
  expect((await issue(request({ coreTenantId }, "a".repeat(43)), context)).status).toBe(401);
  m.operator.mockResolvedValueOnce({ ok: true, operator: { userId, role: "operator" } });
  expect((await issue(request({ coreTenantId }), context)).status).toBe(403);
  expect(m.issue).not.toHaveBeenCalled();
  const response = await issue(request({ coreTenantId }), context);
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ state: "awaiting_administrator", token, generation: 1 });
  expect(m.issue).toHaveBeenCalledWith({ operationId, coreTenantId, operatorId: userId });
});

it("does not return a token again when emission is retried", async () => {
  m.issue.mockResolvedValueOnce({ kind: "already_issued", generation: 1, expiresAt: new Date(0) });
  const response = await issue(request({ coreTenantId }), context);
  expect(response.status).toBe(409);
  expect(await response.json()).not.toHaveProperty("token");
});

it("will not consume a token for an unconfirmed email or caller-provided identity", async () => {
  m.getUser.mockResolvedValueOnce({ data: { user: { ...user, email_confirmed_at: null } }, error: null });
  expect((await accept(request({ operationId, token }))).status).toBe(401);
  expect((await accept(request({ operationId, token, userId }))).status).toBe(400);
  expect(m.accept).not.toHaveBeenCalled();
});

it("uses the verified identity and hides differences among invalid or expired invites", async () => {
  m.accept.mockResolvedValueOnce({ kind: "invalid_invite" });
  expect((await accept(request({ operationId, token }))).status).toBe(404);
  expect(m.accept).toHaveBeenCalledWith({ operationId, token, userId, verifiedEmail: user.email });
  const response = await accept(request({ operationId, token }));
  expect(await response.json()).toEqual({ state: "completed", commercialActivation: "not_performed" });
});
