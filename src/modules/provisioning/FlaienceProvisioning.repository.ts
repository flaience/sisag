import { and, eq } from "drizzle-orm";
import { flaienceProvisioningOperations as operations } from "@/drizzle/schema";
import { getDb } from "@/lib/db";
import { provisioningFingerprint, type ProvisioningPayload } from "./FlaienceProvisioning.contract";

export const flaienceProvisioningPublicFields = {
  operationId: operations.id,
  coreTenantId: operations.coreTenantId,
  coreCompanyId: operations.coreCompanyId,
  tenantId: operations.tenantId,
  companyId: operations.companyId,
  state: operations.state,
  reasonCode: operations.reasonCode,
  createdAt: operations.createdAt,
  updatedAt: operations.updatedAt,
};
const publicFields = flaienceProvisioningPublicFields;

export async function registerFlaienceProvisioning(origin: string, key: string, payload: ProvisioningPayload) {
  const payloadHash = provisioningFingerprint(payload);
  return getDb().transaction(async tx => {
    const [inserted] = await tx.insert(operations).values({
      origin, idempotencyKey: key, payloadHash, payload,
      coreTenantId: payload.coreTenantId, coreCompanyId: payload.coreCompanyId,
      state: "accepted", reasonCode: null,
    }).onConflictDoNothing().returning(publicFields);
    if (inserted) return { kind: "created", operation: inserted } as const;

    // A new READ COMMITTED statement sees the committed winner after unique-index contention.
    const [existing] = await tx.select({ ...publicFields, payloadHash: operations.payloadHash })
      .from(operations).where(and(eq(operations.origin, origin), eq(operations.idempotencyKey, key))).limit(1);
    if (!existing) return { kind: "external_account_conflict" } as const;
    if (existing.payloadHash !== payloadHash) return { kind: "idempotency_key_reused" } as const;
    const { payloadHash: _hash, ...operation } = existing;
    return { kind: "replayed", operation } as const;
  }, { isolationLevel: "read committed" });
}

export async function getFlaienceProvisioning(origin: string, coreTenantId: string, operationId: string) {
  const [operation] = await getDb().select(publicFields).from(operations)
    .where(and(eq(operations.origin, origin), eq(operations.coreTenantId, coreTenantId), eq(operations.id, operationId)))
    .limit(1);
  return operation ?? null;
}
