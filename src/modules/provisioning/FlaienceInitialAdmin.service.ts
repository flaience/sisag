import { createHash, randomBytes } from "node:crypto";
import { and, eq, exists, sql, type SQL } from "drizzle-orm";
import {
  companies, companyUsers, profiles,
  flaienceProvisioningTenantBindings as tenantBindings,
  flaienceProvisioningCompanyBindings as companyBindings,
  flaienceProvisioningOperations as operations,
  flaienceInitialAdminInvites as invites,
} from "@/drizzle/schema";
import { getDb } from "@/lib/db";
import { provisioningFingerprint, provisioningPayload } from "./FlaienceProvisioning.contract";
import { FLAIENCE_PROVISIONING_ORIGIN as origin } from "./FlaienceProvisioning.executor";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const emailKey = (email: string) => email.trim().toLowerCase();
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type Operation = typeof operations.$inferSelect;

async function lockOperation(tx: Tx, id: string, authorization: SQL) {
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
  const [operation] = await tx.select().from(operations)
    .where(and(eq(operations.id, id), eq(operations.origin, origin), authorization)).for("update");
  return operation;
}

async function validateBindings(tx: Tx, operation: Operation) {
  const parsed = provisioningPayload.safeParse(operation.payload);
  if (!parsed.success || parsed.data.coreTenantId !== operation.coreTenantId ||
      parsed.data.coreCompanyId !== operation.coreCompanyId ||
      provisioningFingerprint(parsed.data) !== operation.payloadHash ||
      !operation.tenantId || !operation.companyId) return null;
  const [tenant] = await tx.select({ id: tenantBindings.tenantId }).from(tenantBindings)
    .where(and(eq(tenantBindings.origin, origin), eq(tenantBindings.coreTenantId, operation.coreTenantId),
      eq(tenantBindings.tenantId, operation.tenantId))).for("share");
  if (!tenant) return null;
  const [company] = await tx.select({ id: companies.id }).from(companyBindings)
    .innerJoin(companies, eq(companies.id, companyBindings.companyId))
    .where(and(eq(companyBindings.origin, origin), eq(companyBindings.coreCompanyId, operation.coreCompanyId),
      eq(companies.id, operation.companyId), eq(companies.tenantId, operation.tenantId))).for("share");
  if (!company) return null;
  return { tenantId: tenant.id, companyId: company.id, administrator: parsed.data.initialAdministrator };
}

export async function issueFlaienceInitialAdminInvite(input: {
  operationId: string; coreTenantId: string; operatorId: string; replaceGeneration?: number;
}) {
  return getDb().transaction(async tx => {
    const operation = await lockOperation(tx, input.operationId, eq(operations.coreTenantId, input.coreTenantId));
    if (!operation) return { kind: "not_found" } as const;
    if (operation.state !== "awaiting_administrator" &&
        !(operation.state === "awaiting_operator" && operation.reasonCode === "ADMIN_INVITE_REQUIRES_OPERATOR")) {
      return { kind: "invalid_state" } as const;
    }
    if (!await validateBindings(tx, operation)) return { kind: "invalid_state" } as const;
    const [previous] = await tx.select().from(invites).where(eq(invites.operationId, operation.id));
    if (previous && (previous.consumedAt || input.replaceGeneration !== previous.generation)) {
      return { kind: "already_issued", generation: previous.generation, expiresAt: previous.expiresAt } as const;
    }
    if (!previous && input.replaceGeneration !== undefined) return { kind: "invalid_state" } as const;

    const token = randomBytes(32).toString("base64url");
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + 48 * 60 * 60 * 1000);
    const generation = (previous?.generation ?? 0) + 1;
    const fields = { tokenHash: digest(token), generation, issuedAt, expiresAt, issuedByUserId: input.operatorId };
    if (previous) await tx.update(invites).set(fields).where(eq(invites.operationId, operation.id));
    else await tx.insert(invites).values({ operationId: operation.id, ...fields });
    await tx.update(operations).set({
      state: "awaiting_administrator", reasonCode: null, updatedAt: issuedAt,
    }).where(eq(operations.id, operation.id));
    return { kind: "issued", token, generation, expiresAt } as const;
  }, { isolationLevel: "read committed" });
}

export async function acceptFlaienceInitialAdminInvite(input: {
  operationId: string; token: string; userId: string; verifiedEmail: string;
}) {
  const tokenHash = digest(input.token);
  return getDb().transaction(async tx => {
    const operation = await lockOperation(tx, input.operationId, exists(tx.select({ id: invites.operationId }).from(invites)
      .where(and(eq(invites.operationId, input.operationId), eq(invites.tokenHash, tokenHash)))));
    if (!operation) return { kind: "invalid_invite" } as const;
    const [invite] = await tx.select().from(invites).where(and(
      eq(invites.operationId, operation.id), eq(invites.tokenHash, tokenHash)));
    if (!invite) return { kind: "invalid_invite" } as const;
    const binding = await validateBindings(tx, operation);
    if (!binding || emailKey(binding.administrator.email) !== emailKey(input.verifiedEmail)) {
      return { kind: "invalid_invite" } as const;
    }
    if (invite.consumedAt) return invite.consumedByUserId === input.userId && operation.state === "completed"
      ? { kind: "completed" } as const : { kind: "invalid_invite" } as const;
    if (operation.state !== "awaiting_administrator" || invite.expiresAt.getTime() <= Date.now()) {
      return { kind: "invalid_invite" } as const;
    }

    // Serialize acceptance across different operations for the same verified identity.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["sisag-initial-admin", input.userId])}, 0))`);
    const membership = await tx.select().from(companyUsers).where(eq(companyUsers.userId, input.userId));
    if (membership.some(row => row.isActive && row.companyId !== binding.companyId)) {
      return { kind: "membership_conflict" } as const;
    }
    const existing = membership.find(row => row.companyId === binding.companyId);
    if (existing && (!existing.isActive || existing.role !== "owner" || existing.tenantId !== binding.tenantId)) {
      return { kind: "membership_conflict" } as const;
    }
    const now = new Date();
    if (invite.expiresAt <= now) return { kind: "invalid_invite" } as const;
    await tx.insert(profiles).values({
      id: input.userId, name: binding.administrator.displayName,
      tenantId: binding.tenantId, companyId: binding.companyId, role: "owner",
    }).onConflictDoNothing({ target: profiles.id });
    if (!existing) await tx.insert(companyUsers).values({
      userId: input.userId, tenantId: binding.tenantId, companyId: binding.companyId, role: "owner", isActive: true,
      invitedByUserId: invite.issuedByUserId,
    });
    await tx.update(invites).set({ consumedAt: now, consumedByUserId: input.userId })
      .where(eq(invites.operationId, operation.id));
    await tx.update(operations).set({ state: "completed", reasonCode: null, updatedAt: now })
      .where(eq(operations.id, operation.id));
    return { kind: "completed" } as const;
  }, { isolationLevel: "read committed" });
}
