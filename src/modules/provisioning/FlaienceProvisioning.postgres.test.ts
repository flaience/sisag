import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { provisioningPayload } from "./FlaienceProvisioning.contract";
import { getFlaienceProvisioning, registerFlaienceProvisioning } from "./FlaienceProvisioning.repository";
import { executeFlaienceProvisioning } from "./FlaienceProvisioning.executor";

const db = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("@/lib/db", () => db);

const testUrl = process.env.SISAG_PROVISIONING_TEST_DATABASE_URL;

it.skipIf(!testUrl)("deduplicates provisionings across PostgreSQL connections", async () => {
  const url = new URL(testUrl!);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1" ||
      !url.port || url.pathname !== "/sisag_provisioning_test" || url.search || url.hash) {
    throw new Error("Use only the disposable local PostgreSQL database sisag_provisioning_test");
  }
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { Pool } = await import("pg");
  const schema = `provisioning_test_${randomUUID().replace(/-/g, "")}`;
  const admin = new Pool({ connectionString: testUrl, max: 1, connectionTimeoutMillis: 3000 });
  const pool = new Pool({ connectionString: testUrl, max: 5, connectionTimeoutMillis: 3000, options: `-c search_path=${schema}` });
  let created = false;
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    created = true;
    await pool.query(`
      CREATE TABLE tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cnpj text UNIQUE NOT NULL,
        name text NOT NULL, is_active boolean DEFAULT true, contact_name text, contact_email text,
        contact_phone text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
      CREATE TABLE companies (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid REFERENCES tenants(id), name text NOT NULL, business_type text DEFAULT 'generic',
        document_number text, address text, phone text, email text, trade_name text, logo_path text,
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
    `);
    for (const migration of ["0026_flaience_provisioning_operations.sql", "0027_flaience_operational_provisioning.sql"]) {
      await pool.query(readFileSync(`src/drizzle/${migration}`, "utf8").replaceAll("public.", `${schema}.`));
    }
    db.getDb.mockReturnValue(drizzle(pool));
    const origin = "flaience-core";
    const key = randomUUID();
    const payload = provisioningPayload.parse({
      coreTenantId: randomUUID(), coreCompanyId: randomUUID(),
      tenant: { legalName: "Empresa", taxIdentifier: "12345678000195" },
      company: { displayName: "Empresa" },
      initialAdministrator: { email: "admin@example.com", displayName: "Admin" },
    });
    const responses = await Promise.all(Array.from({ length: 8 }, () => registerFlaienceProvisioning(origin, key, payload)));
    const winner = responses.find(result => result.kind === "created");
    if (!winner || winner.kind !== "created") throw new Error("Provisioning did not create an operation");
    expect(responses.filter(result => result.kind === "created")).toHaveLength(1);
    expect(responses.filter(result => result.kind === "replayed")).toHaveLength(7);
    for (const result of responses) {
      if ("operation" in result) expect(result.operation.operationId).toBe(winner.operation.operationId);
    }
    expect(winner.operation).toMatchObject({ state: "accepted", tenantId: null, companyId: null });
    expect(await registerFlaienceProvisioning(origin, key, { ...payload, company: { displayName: "Outra" } }))
      .toEqual({ kind: "idempotency_key_reused" });
    expect(await registerFlaienceProvisioning(origin, randomUUID(), { ...payload, coreTenantId: randomUUID() }))
      .toEqual({ kind: "external_account_conflict" });
    expect(await getFlaienceProvisioning(origin, randomUUID(), winner.operation.operationId)).toBeNull();
    expect(await getFlaienceProvisioning("another-origin", payload.coreTenantId, winner.operation.operationId)).toBeNull();
    expect(await getFlaienceProvisioning(origin, payload.coreTenantId, winner.operation.operationId)).toEqual(winner.operation);

    const secondCompany = { ...payload, coreCompanyId: randomUUID() };
    const competingKeys = await Promise.all([
      registerFlaienceProvisioning(origin, randomUUID(), secondCompany),
      registerFlaienceProvisioning(origin, randomUUID(), secondCompany),
    ]);
    expect(competingKeys.map(result => result.kind).sort()).toEqual(["created", "external_account_conflict"]);
    const second = competingKeys.find(result => result.kind === "created");
    if (!second || second.kind !== "created") throw new Error("Second company was not registered");

    const operatorId = randomUUID();
    const scope = { operationId: winner.operation.operationId, coreTenantId: payload.coreTenantId,
      operatorId, confirmLegacyBlocked: false };
    expect(await executeFlaienceProvisioning({ ...scope, coreTenantId: randomUUID() })).toEqual({ kind: "not_found" });
    const executions = await Promise.all([
      ...Array.from({ length: 6 }, () => executeFlaienceProvisioning(scope)),
      executeFlaienceProvisioning({ ...scope, operationId: second.operation.operationId }),
    ]);
    expect(executions.filter(result => result.kind === "processed")).toHaveLength(2);
    const firstDone = await getFlaienceProvisioning(origin, scope.coreTenantId, scope.operationId);
    const secondDone = await getFlaienceProvisioning(origin, scope.coreTenantId, second.operation.operationId);
    expect(firstDone).toMatchObject({ state: "awaiting_operator", reasonCode: "ADMIN_INVITE_REQUIRES_OPERATOR" });
    expect(firstDone?.tenantId).toBeTruthy();
    expect(firstDone?.tenantId).toBe(secondDone?.tenantId);
    expect(firstDone?.companyId).not.toBe(secondDone?.companyId);
    expect((await pool.query("SELECT * FROM tenants")).rows).toMatchObject([{ cnpj: payload.tenant.taxIdentifier, is_active: false }]);
    expect((await pool.query("SELECT * FROM companies")).rowCount).toBe(2);
    expect((await pool.query("SELECT executed_by_user_id FROM flaience_provisioning_operations WHERE id = $1", [scope.operationId])).rows)
      .toEqual([{ executed_by_user_id: operatorId }]);

    // Failure after tenant creation must roll back the tenant and its binding.
    const otherPayload = { ...payload, coreTenantId: randomUUID(), coreCompanyId: randomUUID(),
      tenant: { ...payload.tenant, taxIdentifier: "04252011000110" } };
    const other = await registerFlaienceProvisioning(origin, randomUUID(), otherPayload);
    if (other.kind !== "created") throw new Error("Recovery operation was not registered");
    await pool.query("ALTER TABLE companies ADD CONSTRAINT reject_test_insert CHECK (name <> 'Empresa') NOT VALID");
    const otherScope = { ...scope, coreTenantId: otherPayload.coreTenantId, operationId: other.operation.operationId };
    await expect(executeFlaienceProvisioning(otherScope)).rejects.toThrow();
    expect((await pool.query("SELECT * FROM tenants WHERE cnpj = '04252011000110'")).rowCount).toBe(0);
    expect((await pool.query("SELECT * FROM flaience_provisioning_tenant_bindings WHERE core_tenant_id = $1", [otherPayload.coreTenantId])).rowCount).toBe(0);
    expect(await getFlaienceProvisioning(origin, otherScope.coreTenantId, otherScope.operationId)).toMatchObject({ state: "accepted" });
    await pool.query("ALTER TABLE companies DROP CONSTRAINT reject_test_insert");

    await pool.query("UPDATE flaience_provisioning_operations SET state = 'blocked', reason_code = 'OPERATIONAL_PROVISIONING_NOT_CONFIGURED' WHERE id = $1", [otherScope.operationId]);
    expect(await executeFlaienceProvisioning(otherScope)).toMatchObject({ kind: "unchanged", operation: { state: "blocked" } });
    expect(await executeFlaienceProvisioning({ ...otherScope, confirmLegacyBlocked: true }))
      .toMatchObject({ kind: "processed", operation: { state: "awaiting_operator" } });

    // A CNPJ overlap with another external account is not an authorization to link it.
    const collision = { ...payload, coreTenantId: randomUUID(), coreCompanyId: randomUUID() };
    const collided = await registerFlaienceProvisioning(origin, randomUUID(), collision);
    if (collided.kind !== "created") throw new Error("Collision test operation was not registered");
    expect(await executeFlaienceProvisioning({ ...scope, operationId: collided.operation.operationId, coreTenantId: collision.coreTenantId }))
      .toMatchObject({ kind: "processed", operation: {
        state: "awaiting_operator", reasonCode: "LEGACY_TENANT_REVIEW_REQUIRED", tenantId: null, companyId: null,
      } });
  } finally {
    try {
      await pool.end();
      if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  }
}, 30000);
