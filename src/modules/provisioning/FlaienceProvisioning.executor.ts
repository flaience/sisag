import { and, eq, sql } from "drizzle-orm";
import {
  companies,
  flaienceProvisioningCompanyBindings as companyBindings,
  flaienceProvisioningOperations as operations,
  flaienceProvisioningTenantBindings as tenantBindings,
  tenants,
} from "@/drizzle/schema";
import { getDb } from "@/lib/db";
import { provisioningFingerprint, provisioningPayload } from "./FlaienceProvisioning.contract";
import { flaienceProvisioningPublicFields as publicFields } from "./FlaienceProvisioning.repository";

export const LEGACY_PROVISIONING_BLOCK = "OPERATIONAL_PROVISIONING_NOT_CONFIGURED";
export const FLAIENCE_PROVISIONING_ORIGIN = "flaience-core";

export function canExecuteProvisioning(
  operation: { state: string; reasonCode: string | null },
  confirmLegacyBlocked: boolean,
) {
  return operation.state === "accepted" ||
    (confirmLegacyBlocked && operation.state === "blocked" && operation.reasonCode === LEGACY_PROVISIONING_BLOCK);
}

export async function executeFlaienceProvisioning(input: {
  operationId: string;
  coreTenantId: string;
  operatorId: string;
  confirmLegacyBlocked: boolean;
}) {
  const origin = FLAIENCE_PROVISIONING_ORIGIN;
  return getDb().transaction(async tx => {
    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    const scope = and(eq(operations.id, input.operationId), eq(operations.origin, origin),
      eq(operations.coreTenantId, input.coreTenantId));
    const [operation] = await tx.select({
      ...publicFields, payload: operations.payload, payloadHash: operations.payloadHash,
    }).from(operations).where(scope).limit(1).for("update");
    if (!operation) return { kind: "not_found" } as const;
    const { payload, payloadHash, ...snapshot } = operation;
    if (!canExecuteProvisioning(operation, input.confirmLegacyBlocked)) {
      return { kind: "unchanged", operation: snapshot } as const;
    }

    const finish = async (reasonCode: string, binding?: { tenantId: string; companyId: string }) => {
      const [result] = await tx.update(operations).set({
        ...binding, state: "awaiting_operator", reasonCode,
        executedByUserId: input.operatorId, executedAt: new Date(), updatedAt: new Date(),
      }).where(scope).returning(publicFields);
      if (!result) throw new Error("PROVISIONING_OPERATION_UPDATE_FAILED");
      return { kind: "processed", operation: result } as const;
    };

    const parsed = provisioningPayload.safeParse(payload);
    if (!parsed.success || parsed.data.coreTenantId !== input.coreTenantId ||
        parsed.data.coreCompanyId !== operation.coreCompanyId ||
        provisioningFingerprint(parsed.data) !== payloadHash) {
      return finish("INVALID_OPERATION_PAYLOAD");
    }
    if (operation.tenantId || operation.companyId) return finish("LOCAL_BINDING_REVIEW_REQUIRED");

    const data = parsed.data;
    // Different companies under the same external tenant serialize here. The
    // operation lock handles duplicate commands; the unique indexes are final guards.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["sisag-provisioning", origin, input.coreTenantId])}, 0))`);
    const [existingTenant] = await tx.select({ id: tenants.id, cnpj: tenants.cnpj })
      .from(tenantBindings).innerJoin(tenants, eq(tenantBindings.tenantId, tenants.id))
      .where(and(eq(tenantBindings.origin, origin), eq(tenantBindings.coreTenantId, input.coreTenantId))).limit(1);
    const [existingCompany] = await tx.select({ id: companies.id, tenantId: companies.tenantId })
      .from(companyBindings).innerJoin(companies, eq(companyBindings.companyId, companies.id))
      .where(and(eq(companyBindings.origin, origin), eq(companyBindings.coreCompanyId, data.coreCompanyId))).limit(1);

    if (existingTenant && existingTenant.cnpj.replace(/[^0-9]/g, "") !== data.tenant.taxIdentifier) {
      return finish("CORE_TENANT_DATA_CONFLICT");
    }
    if (existingCompany && (!existingTenant || existingCompany.tenantId !== existingTenant.id)) {
      return finish("LOCAL_BINDING_REVIEW_REQUIRED");
    }

    let tenantId = existingTenant?.id;
    if (!tenantId) {
      // CNPJ overlap is a signal for review, never evidence of ownership.
      // Normalization here also detects old rows with punctuated documents.
      const [legacy] = await tx.select({ id: tenants.id }).from(tenants)
        .where(sql`regexp_replace(${tenants.cnpj}, '[^0-9]', '', 'g') = ${data.tenant.taxIdentifier}`).limit(1);
      if (legacy) return finish("LEGACY_TENANT_REVIEW_REQUIRED");
      const [created] = await tx.insert(tenants).values({
        name: data.tenant.legalName, cnpj: data.tenant.taxIdentifier, isActive: false,
      }).onConflictDoNothing({ target: tenants.cnpj }).returning({ id: tenants.id });
      if (!created) return finish("LEGACY_TENANT_REVIEW_REQUIRED");
      tenantId = created.id;
      await tx.insert(tenantBindings).values({ origin, coreTenantId: input.coreTenantId, tenantId });
    }

    let companyId = existingCompany?.id;
    if (!companyId) {
      const [created] = await tx.insert(companies).values({
        name: data.company.displayName, tenantId,
      }).returning({ id: companies.id });
      if (!created) throw new Error("PROVISIONING_COMPANY_INSERT_FAILED");
      companyId = created.id;
      await tx.insert(companyBindings).values({ origin, coreCompanyId: data.coreCompanyId, companyId });
    }

    // The persisted request is the administrator handoff. Do not issue a legacy
    // invitation or activate a membership while verified atomic acceptance is unavailable.
    return finish("ADMIN_INVITE_REQUIRES_OPERATOR", { tenantId, companyId });
  }, { isolationLevel: "read committed" });
}
