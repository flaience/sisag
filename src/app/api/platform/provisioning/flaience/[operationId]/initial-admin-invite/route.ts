import { z } from "zod";
import { resolvePlatformOperator } from "@/lib/auth/requirePlatformOperator";
import { provisioningUuid } from "@/modules/provisioning/FlaienceProvisioning.contract";
import { issueFlaienceInitialAdminInvite } from "@/modules/provisioning/FlaienceInitialAdmin.service";
import { provisioningError, provisioningResponse, readProvisioningBody } from "@/modules/provisioning/FlaienceProvisioning.http";

export const runtime = "nodejs";
const input = z.object({
  coreTenantId: provisioningUuid,
  replaceGeneration: z.number().int().min(1).max(2147483646).optional(),
}).strict();

export async function POST(request: Request, context: { params: Promise<{ operationId: string }> }) {
  const jwt = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!jwt) return provisioningError(401, "OPERATOR_AUTHENTICATION_REQUIRED");
  try {
    const auth = await resolvePlatformOperator(jwt);
    if (auth.ok === false) return provisioningError(auth.status, auth.status === 401
      ? "OPERATOR_AUTHENTICATION_REQUIRED" : "OPERATOR_SCOPE_DENIED");
    const operator = provisioningUuid.safeParse(auth.operator.userId);
    if (auth.operator.role !== "admin" || !operator.success) return provisioningError(403, "OPERATOR_SCOPE_DENIED");
    const id = provisioningUuid.safeParse((await context.params).operationId);
    if (!id.success) return provisioningError(404, "PROVISIONING_NOT_FOUND");
    const body = await readProvisioningBody(request);
    if (body.kind === "too_large") return provisioningError(413, "PAYLOAD_TOO_LARGE");
    if (body.kind === "unsupported") return provisioningError(415, "UNSUPPORTED_MEDIA_TYPE");
    if (body.kind !== "ok") return provisioningError(400, "INVALID_REQUEST");
    const data = input.safeParse(body.value);
    if (!data.success) return provisioningError(400, "INVALID_REQUEST");
    const result = await issueFlaienceInitialAdminInvite({
      coreTenantId: data.data.coreTenantId, replaceGeneration: data.data.replaceGeneration,
      operationId: id.data, operatorId: operator.data,
    });
    if (result.kind === "not_found") return provisioningError(404, "PROVISIONING_NOT_FOUND");
    if (result.kind === "invalid_state") return provisioningError(409, "INVITE_OPERATION_NOT_READY");
    if (result.kind === "already_issued") return provisioningResponse({
      error: { code: "INVITE_ALREADY_ISSUED", retryable: false },
      generation: result.generation, expiresAt: result.expiresAt,
    }, 409);
    return provisioningResponse({
      state: "awaiting_administrator", token: result.token,
      generation: result.generation, expiresAt: result.expiresAt,
    }, 201);
  } catch {
    return provisioningError(503, "TEMPORARILY_UNAVAILABLE");
  }
}
