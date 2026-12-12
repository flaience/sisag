import { and, eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { profiles, companies, companyUsers, flaienceProvisioningCompanyBindings as companyBindings,
  flaienceProvisioningTenantBindings as tenantBindings } from "@/drizzle/schema";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isAppRole, type AppRole } from "@/lib/auth/permissions";
import { checkCoreSisagEntitlement } from "@/modules/commercial/core-sisag-entitlement";
import {
  getCommercialAccessContext,
  type CommercialAccessContext,
} from "@/modules/commercial/commercial-access.service";

type AuthenticatedUserContext = {
  userId: string;
  companyId: string | null;
  tenantId: string | null;
  role: AppRole | null;
  name: string | null;
  commercialAccess: CommercialAccessContext;
  coreScope?: { coreTenantId: string; coreCompanyId: string };
};

export async function getAuthenticatedUserContext(
  accessToken?: string,
): Promise<AuthenticatedUserContext | null> {
  if (!accessToken) return null;

  const db = getDb();
  const admin = supabaseAdmin();

  const {
    data: { user },
    error,
  } = await admin.auth.getUser(accessToken);

  if (error || !user) {
    return null;
  }

  const profileRows = await db
    .select()
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1);

  const profile = profileRows[0] ?? null;

  const membershipRows = await db
    .select()
    .from(companyUsers)
    .where(
      and(eq(companyUsers.userId, user.id), eq(companyUsers.isActive, true)),
    )
    .limit(2);

  if (membershipRows.length > 1) return null;
  const membership = membershipRows[0] ?? null;
  const companyId = membership?.companyId ?? profile?.companyId ?? null;

  if (companyId) {
    const [scope] = await db.select({
      tenantId: companies.tenantId,
      companyOrigin: companyBindings.origin,
      tenantOrigin: tenantBindings.origin,
      coreCompanyId: companyBindings.coreCompanyId,
      coreTenantId: tenantBindings.coreTenantId,
    }).from(companies)
      .leftJoin(companyBindings, eq(companyBindings.companyId, companies.id))
      .leftJoin(tenantBindings, eq(tenantBindings.tenantId, companies.tenantId))
      .where(eq(companies.id, companyId)).limit(1);
    if (!scope) return null;
    if (scope.companyOrigin !== null || scope.tenantOrigin !== null) {
      const { coreTenantId, coreCompanyId } = scope;
      if (!membership || !scope.tenantId || membership.tenantId !== scope.tenantId ||
          (membership.role !== "owner" && membership.role !== "admin") ||
          scope.companyOrigin !== "flaience-core" || scope.tenantOrigin !== "flaience-core" ||
          !coreCompanyId || !coreTenantId) return null;
      const decision = await checkCoreSisagEntitlement({ coreTenantId, coreCompanyId });
      console.info(JSON.stringify({ event: "core_sisag_entitlement", companyId, decision }));
      if (decision !== "allowed") return null;
      return {
        userId: user.id, companyId, tenantId: membership.tenantId, role: membership.role, name: profile?.name ?? null,
        commercialAccess: { decision: "allowed", reason: "subscription_entitled", client: null, subscription: null, user: null },
        coreScope: { coreTenantId, coreCompanyId },
      };
    }
  }

  const role = isAppRole(membership?.role) ? membership.role : null;
  const tenantId = membership?.tenantId ?? profile?.tenantId ?? null;
  const commercialAccess = await getCommercialAccessContext({
    tenantId,
    userId: user.id,
  });

  return {
    userId: user.id,
    companyId,
    tenantId,
    role,
    name: profile?.name ?? null,
    commercialAccess,
  };
}
