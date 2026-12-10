import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { GET } from "./[operationId]/route";
import { provisioningFingerprint, provisioningPayload } from "@/modules/provisioning/FlaienceProvisioning.contract";

const db = vi.hoisted(() => ({ register: vi.fn(), read: vi.fn() }));
vi.mock("@/modules/provisioning/FlaienceProvisioning.repository", () => ({
  registerFlaienceProvisioning: db.register,
  getFlaienceProvisioning: db.read,
}));

const create = "c".repeat(43);
const read = "r".repeat(43);
const key = "513b6a65-5029-4f65-9d65-5ad17994003d";
const payload = {
  coreTenantId: "9a4288e8-adf9-41a8-a6cc-d00847e09c46",
  coreCompanyId: "a98c379e-0263-4696-a6e3-785c47d40649",
  tenant: { legalName: "Empresa", taxIdentifier: "12345678000195" },
  company: { displayName: "Empresa" },
  initialAdministrator: { email: "Admin@example.com", displayName: "Admin" },
};
const operation = {
  operationId: "a08c96ba-4dc3-44a8-a246-dff92aa2e646",
  coreTenantId: payload.coreTenantId, coreCompanyId: payload.coreCompanyId,
  tenantId: null, companyId: null, state: "accepted", reasonCode: null,
};
const endpoint = "https://sisag.test/api/v1/integrations/flaience/provisionings";
const post = (token = create, body = JSON.stringify(payload), idempotencyKey = key) =>
  new Request(endpoint, { method: "POST", body, headers: {
    authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": idempotencyKey,
  } });
const get = (token: string, tenant = payload.coreTenantId) => GET(
  new Request(`${endpoint}/${operation.operationId}?coreTenantId=${tenant}`, { headers: { authorization: `Bearer ${token}` } }),
  { params: Promise.resolve({ operationId: operation.operationId }) },
);

beforeEach(() => {
  vi.stubEnv("FLAIENCE_CORE_PROVISIONING_CREATE_TOKEN", create);
  vi.stubEnv("FLAIENCE_CORE_PROVISIONING_READ_TOKEN", read);
  db.register.mockReset().mockResolvedValue({ kind: "created", operation });
  db.read.mockReset().mockResolvedValue(operation);
});
afterEach(() => vi.unstubAllEnvs());

describe("Flaience provisioning HTTP", () => {
  it("rejects anonymous and wrong-scope requests before storage", async () => {
    expect((await POST(post(""))).status).toBe(401);
    expect((await POST(post("x".repeat(43)))).status).toBe(401);
    expect((await POST(post(read))).status).toBe(403);
    expect((await get(create)).status).toBe(403);
    expect(db.register).not.toHaveBeenCalled();
    expect(db.read).not.toHaveBeenCalled();
  });

  it("fails closed when dedicated credentials are configured identically", async () => {
    vi.stubEnv("FLAIENCE_CORE_PROVISIONING_READ_TOKEN", create);
    expect((await POST(post())).status).toBe(503);
    expect(db.register).not.toHaveBeenCalled();
  });

  it("rejects bad UUIDs, malformed JSON, foreign fields, invalid CNPJ and oversized bodies", async () => {
    expect((await POST(post(create, "{}", "invalid"))).status).toBe(400);
    expect((await POST(post(create, "{"))).status).toBe(400);
    expect((await POST(post(create, JSON.stringify({ ...payload, company: { ...payload.company, id: key } })))).status).toBe(400);
    expect((await POST(post(create, JSON.stringify({ ...payload, tenant: { ...payload.tenant, taxIdentifier: "12345678000199" } })))).status).toBe(400);
    expect((await POST(post(create, " ".repeat(16 * 1024 + 1)))).status).toBe(413);
    expect(db.register).not.toHaveBeenCalled();
  });

  it("returns 202 and Location for a durable operation without simulating completion", async () => {
    const response = await POST(post());
    expect(response.status).toBe(202);
    expect(response.headers.get("location")).toBe(`/api/v1/integrations/flaience/provisionings/${operation.operationId}?coreTenantId=${payload.coreTenantId}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const result = await response.json();
    expect(result).toEqual({ ...operation, contractVersion: "1", commercialActivation: "not_performed" });
    expect(db.register).toHaveBeenCalledWith("flaience-core", key, provisioningPayload.parse(payload));
  });

  it("returns an existing operation and distinguishes the two conflicts", async () => {
    db.register.mockResolvedValueOnce({ kind: "replayed", operation });
    expect((await POST(post())).status).toBe(200);
    for (const [kind, code] of [
      ["idempotency_key_reused", "IDEMPOTENCY_KEY_REUSED"],
      ["external_account_conflict", "EXTERNAL_ACCOUNT_CONFLICT"],
    ]) {
      db.register.mockResolvedValueOnce({ kind });
      const response = await POST(post());
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe(code);
    }
  });

  it("queries by service origin and tenant and hides missing operations", async () => {
    expect((await get(read)).status).toBe(200);
    expect(db.read).toHaveBeenCalledWith("flaience-core", payload.coreTenantId, operation.operationId);
    db.read.mockResolvedValueOnce(null);
    const response = await get(read, key);
    expect(response.status).toBe(404);
    expect(db.read).toHaveBeenLastCalledWith("flaience-core", key, operation.operationId);
  });

  it("exposes an operator handoff without implying commercial activation", async () => {
    db.read.mockResolvedValueOnce({ ...operation, state: "awaiting_operator", reasonCode: "ADMIN_INVITE_REQUIRES_OPERATOR" });
    const response = await get(read);
    expect(await response.json()).toMatchObject({
      state: "awaiting_operator", reasonCode: "ADMIN_INVITE_REQUIRES_OPERATOR", commercialActivation: "not_performed",
    });
  });

  it("does not disclose database errors", async () => {
    db.register.mockRejectedValueOnce(new Error("internal database detail"));
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "TEMPORARILY_UNAVAILABLE", retryable: true } });
  });

  it("hashes only normalized v1 values with stable key order", () => {
    const a = provisioningPayload.parse(payload);
    const b = provisioningPayload.parse({ ...payload, tenant: { taxIdentifier: payload.tenant.taxIdentifier, legalName: " Empresa " },
      initialAdministrator: { ...payload.initialAdministrator, email: "admin@example.com" } });
    expect(provisioningFingerprint(a)).toBe(provisioningFingerprint(b));
    expect(provisioningFingerprint(a)).not.toBe(provisioningFingerprint({ ...b, coreCompanyId: key }));
  });
});
