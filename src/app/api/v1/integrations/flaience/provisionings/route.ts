import { authorizeFlaienceProvisioning } from "@/platform/core/security/flaience-provisioning-auth";
import { provisioningPayload, provisioningUuid } from "@/modules/provisioning/FlaienceProvisioning.contract";
import { provisioningAuthError, provisioningError, provisioningResponse, readProvisioningBody } from "@/modules/provisioning/FlaienceProvisioning.http";
import { registerFlaienceProvisioning } from "@/modules/provisioning/FlaienceProvisioning.repository";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = authorizeFlaienceProvisioning(request, "create");
  if (auth.ok === false) return provisioningAuthError(auth.status);

  const key = provisioningUuid.safeParse(request.headers.get("idempotency-key"));
  if (!key.success) return provisioningError(400, "INVALID_IDEMPOTENCY_KEY");

  const body = await readProvisioningBody(request);
  if (body.kind !== "ok") {
    if (body.kind === "too_large") return provisioningError(413, "PAYLOAD_TOO_LARGE");
    if (body.kind === "unsupported") return provisioningError(415, "UNSUPPORTED_MEDIA_TYPE");
    return provisioningError(400, "INVALID_REQUEST");
  }
  const payload = provisioningPayload.safeParse(body.value);
  if (!payload.success) return provisioningError(400, "INVALID_REQUEST");

  try {
    const result = await registerFlaienceProvisioning(auth.origin, key.data, payload.data);
    if (result.kind === "idempotency_key_reused") return provisioningError(409, "IDEMPOTENCY_KEY_REUSED");
    if (result.kind === "external_account_conflict") return provisioningError(409, "EXTERNAL_ACCOUNT_CONFLICT");
    const { operation } = result;
    const location = `/api/v1/integrations/flaience/provisionings/${operation.operationId}?coreTenantId=${operation.coreTenantId}`;
    return provisioningResponse(
      { ...operation, contractVersion: "1", commercialActivation: "not_performed" },
      result.kind === "created" ? 202 : 200,
      { Location: location },
    );
  } catch {
    return provisioningError(503, "TEMPORARILY_UNAVAILABLE");
  }
}
