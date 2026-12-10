import { authorizeFlaienceProvisioning } from "@/platform/core/security/flaience-provisioning-auth";
import { provisioningUuid } from "@/modules/provisioning/FlaienceProvisioning.contract";
import { provisioningAuthError, provisioningError, provisioningResponse } from "@/modules/provisioning/FlaienceProvisioning.http";
import { getFlaienceProvisioning } from "@/modules/provisioning/FlaienceProvisioning.repository";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ operationId: string }> }) {
  const auth = authorizeFlaienceProvisioning(request, "read");
  if (auth.ok === false) return provisioningAuthError(auth.status);

  const id = provisioningUuid.safeParse((await context.params).operationId);
  const tenantValues = new URL(request.url).searchParams.getAll("coreTenantId");
  const tenant = provisioningUuid.safeParse(tenantValues.length === 1 ? tenantValues[0] : null);
  if (!tenant.success) return provisioningError(400, "INVALID_CORE_TENANT");
  if (!id.success) return provisioningError(404, "PROVISIONING_NOT_FOUND");

  try {
    const operation = await getFlaienceProvisioning(auth.origin, tenant.data, id.data);
    if (!operation) return provisioningError(404, "PROVISIONING_NOT_FOUND");
    return provisioningResponse({ ...operation, contractVersion: "1", commercialActivation: "not_performed" }, 200);
  } catch {
    return provisioningError(503, "TEMPORARILY_UNAVAILABLE");
  }
}
