import { z } from "zod";
import { resolvePlatformOperator } from "@/lib/auth/requirePlatformOperator";
import { provisioningUuid } from "@/modules/provisioning/FlaienceProvisioning.contract";
import { executeFlaienceProvisioning } from "@/modules/provisioning/FlaienceProvisioning.executor";
import { provisioningError, provisioningResponse, readProvisioningBody } from "@/modules/provisioning/FlaienceProvisioning.http";

export const runtime = "nodejs";

const schema = z.object({
  coreTenantId: provisioningUuid,
  confirmLegacyBlocked: z.boolean().optional(),
}).strict();

export async function POST(request: Request, context: { params: Promise<{ operationId: string }> }) {
  // Deliberate human action inside SISAG, not a Core service endpoint. No
  // implicit cookie authorization and no shared n8n/licensing credentials.
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return provisioningError(401, "OPERATOR_AUTHENTICATION_REQUIRED");
  try {
    const auth = await resolvePlatformOperator(token);
    if (auth.ok === false) return provisioningError(auth.status, auth.status === 401
      ? "OPERATOR_AUTHENTICATION_REQUIRED" : "OPERATOR_SCOPE_DENIED");
    if (auth.operator.role !== "admin") return provisioningError(403, "OPERATOR_SCOPE_DENIED");
    const operatorId = provisioningUuid.safeParse(auth.operator.userId);
    if (!operatorId.success) return provisioningError(403, "OPERATOR_SCOPE_DENIED");

    const id = provisioningUuid.safeParse((await context.params).operationId);
    if (!id.success) return provisioningError(404, "PROVISIONING_NOT_FOUND");
    const body = await readProvisioningBody(request);
    if (body.kind === "too_large") return provisioningError(413, "PAYLOAD_TOO_LARGE");
    if (body.kind === "unsupported") return provisioningError(415, "UNSUPPORTED_MEDIA_TYPE");
    if (body.kind !== "ok") return provisioningError(400, "INVALID_REQUEST");
    const payload = schema.safeParse(body.value);
    if (!payload.success) return provisioningError(400, "INVALID_REQUEST");
    const result = await executeFlaienceProvisioning({
      operationId: id.data, operatorId: operatorId.data, coreTenantId: payload.data.coreTenantId,
      confirmLegacyBlocked: payload.data.confirmLegacyBlocked === true,
    });
    if (result.kind === "not_found") return provisioningError(404, "PROVISIONING_NOT_FOUND");
    return provisioningResponse({
      ...result.operation, executed: result.kind === "processed",
      contractVersion: "1", commercialActivation: "not_performed",
    }, 200);
  } catch {
    return provisioningError(503, "TEMPORARILY_UNAVAILABLE");
  }
}
