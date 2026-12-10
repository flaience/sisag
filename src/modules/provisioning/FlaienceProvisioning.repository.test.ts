import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { provisioningFingerprint, provisioningPayload } from "./FlaienceProvisioning.contract";
import { getFlaienceProvisioning, registerFlaienceProvisioning } from "./FlaienceProvisioning.repository";

const sql = vi.hoisted(() => ({
  transaction: vi.fn(), values: vi.fn(), returning: vi.fn(), where: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    transaction: sql.transaction,
    select: () => ({ from: () => ({ where: sql.where }) }),
  }),
}));

const origin = "flaience-core";
const key = "513b6a65-5029-4f65-9d65-5ad17994003d";
const id = "a08c96ba-4dc3-44a8-a246-dff92aa2e646";
const payload = provisioningPayload.parse({
  coreTenantId: "9a4288e8-adf9-41a8-a6cc-d00847e09c46",
  coreCompanyId: "a98c379e-0263-4696-a6e3-785c47d40649",
  tenant: { legalName: "Empresa", taxIdentifier: "12345678000195" },
  company: { displayName: "Empresa" },
  initialAdministrator: { email: "admin@example.com", displayName: "Admin" },
});
const operation = { operationId: id, state: "accepted" };

beforeEach(() => {
  sql.returning.mockReset().mockResolvedValue([]);
  sql.limit.mockReset().mockResolvedValue([]);
  sql.where.mockReset().mockReturnValue({ limit: sql.limit });
  sql.values.mockReset().mockReturnValue({ onConflictDoNothing: () => ({ returning: sql.returning }) });
  sql.transaction.mockReset().mockImplementation(async callback => callback({
    insert: () => ({ values: sql.values }),
    select: () => ({ from: () => ({ where: sql.where }) }),
  }));
});

describe("Flaience provisioning persistence", () => {
  it("inserts the normalized payload and does not read a winner after successful insertion", async () => {
    sql.returning.mockResolvedValueOnce([operation]);
    expect(await registerFlaienceProvisioning(origin, key, payload)).toEqual({ kind: "created", operation });
    expect(sql.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "read committed" });
    expect(sql.values).toHaveBeenCalledWith({ origin, idempotencyKey: key, payload,
      payloadHash: provisioningFingerprint(payload), coreTenantId: payload.coreTenantId, coreCompanyId: payload.coreCompanyId,
      state: "accepted", reasonCode: null });
    expect(sql.where).not.toHaveBeenCalled();
  });

  it("reads a committed winner after a unique conflict and never replays a changed tenant", async () => {
    sql.limit.mockResolvedValue([{ ...operation, payloadHash: provisioningFingerprint(payload) }]);
    expect(await registerFlaienceProvisioning(origin, key, payload)).toEqual({ kind: "replayed", operation });
    const predicate = new PgDialect().sqlToQuery(sql.where.mock.calls[0][0]);
    expect(predicate.sql).toContain('"origin"');
    expect(predicate.sql).toContain('"idempotency_key"');
    expect(predicate.params).toEqual([origin, key]);
    expect(await registerFlaienceProvisioning(origin, key, { ...payload, coreTenantId: id }))
      .toEqual({ kind: "idempotency_key_reused" });
  });

  it("rejects new idempotency keys after a company conflict", async () => {
    expect(await registerFlaienceProvisioning(origin, key, payload)).toEqual({ kind: "external_account_conflict" });
  });

  it("includes origin, tenant and operation id together in every status query", async () => {
    expect(await getFlaienceProvisioning(origin, payload.coreTenantId, id)).toBeNull();
    const predicate = new PgDialect().sqlToQuery(sql.where.mock.calls[0][0]);
    expect(predicate.sql).toContain('"origin"');
    expect(predicate.sql).toContain('"core_tenant_id"');
    expect(predicate.sql).toContain('"id"');
    expect(predicate.params).toEqual([origin, payload.coreTenantId, id]);
  });
});
