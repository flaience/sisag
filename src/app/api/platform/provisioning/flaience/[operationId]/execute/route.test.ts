import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformOperator", () => ({ resolvePlatformOperator: mocks.auth }));
vi.mock("@/modules/provisioning/FlaienceProvisioning.executor", () => ({ executeFlaienceProvisioning: mocks.execute }));

const operationId = "a08c96ba-4dc3-44a8-a246-dff92aa2e646";
const coreTenantId = "9a4288e8-adf9-41a8-a6cc-d00847e09c46";
const operatorId = "513b6a65-5029-4f65-9d65-5ad17994003d";
const context = { params: Promise.resolve({ operationId }) };
const request = (token: string, body: object = { coreTenantId }) => new Request("https://sisag.test/execute", {
  method: "POST", body: JSON.stringify(body), headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json",
  },
});
beforeEach(() => {
  mocks.auth.mockReset().mockResolvedValue({ ok: true, operator: { userId: operatorId, role: "admin" } });
  mocks.execute.mockReset().mockResolvedValue({
    kind: "processed", operation: { state: "awaiting_operator", reasonCode: "ADMIN_INVITE_REQUIRES_OPERATOR" },
  });
});

it("rejects Core service tokens and human accounts without platform admin authority", async () => {
  expect((await POST(request("a".repeat(43)), context)).status).toBe(401);
  expect(mocks.auth).not.toHaveBeenCalled();
  mocks.auth.mockResolvedValueOnce({ ok: false, status: 401 });
  expect((await POST(request("a.b.c"), context)).status).toBe(401);
  mocks.auth.mockResolvedValueOnce({ ok: true, operator: { userId: operatorId, role: "operator" } });
  expect((await POST(request("a.b.c"), context)).status).toBe(403);
  expect(mocks.execute).not.toHaveBeenCalled();
});

it("requires an explicit tenant and takes operator identity from authentication only", async () => {
  expect((await POST(request("a.b.c", { coreTenantId, operatorId }), context)).status).toBe(400);
  expect(mocks.execute).not.toHaveBeenCalled();
  const result = await POST(request("a.b.c"), context);
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ state: "awaiting_operator", executed: true, commercialActivation: "not_performed" });
  expect(mocks.execute).toHaveBeenCalledWith({ operationId, coreTenantId, operatorId, confirmLegacyBlocked: false });
});

it("returns the same 404 for missing and out-of-scope operations", async () => {
  mocks.execute.mockResolvedValueOnce({ kind: "not_found" });
  expect((await POST(request("a.b.c", { coreTenantId, confirmLegacyBlocked: true }), context)).status).toBe(404);
  expect(mocks.execute).toHaveBeenCalledWith({ operationId, coreTenantId, operatorId, confirmLegacyBlocked: true });
});

it("returns a retryable sanitized error after persistence failure", async () => {
  mocks.execute.mockRejectedValueOnce(new Error("private database detail"));
  const result = await POST(request("a.b.c"), context);
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ error: { code: "TEMPORARILY_UNAVAILABLE", retryable: true } });
});
