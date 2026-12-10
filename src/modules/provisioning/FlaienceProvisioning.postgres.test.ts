import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { provisioningPayload } from "./FlaienceProvisioning.contract";
import { getFlaienceProvisioning, registerFlaienceProvisioning } from "./FlaienceProvisioning.repository";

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
    await pool.query("CREATE TABLE tenants (id uuid PRIMARY KEY); CREATE TABLE companies (id uuid PRIMARY KEY)");
    await pool.query(readFileSync("src/drizzle/0026_flaience_provisioning_operations.sql", "utf8").replaceAll("public.", `${schema}.`));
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
    expect(winner.operation).toMatchObject({ state: "blocked", tenantId: null, companyId: null });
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
  } finally {
    try {
      await pool.end();
      if (created) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  }
}, 15000);
