import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { provisioningUuid } from "@/modules/provisioning/FlaienceProvisioning.contract";
import { acceptFlaienceInitialAdminInvite } from "@/modules/provisioning/FlaienceInitialAdmin.service";
import { provisioningError, provisioningResponse, readProvisioningBody } from "@/modules/provisioning/FlaienceProvisioning.http";

export const runtime = "nodejs";
const input = z.object({
  operationId: provisioningUuid,
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

export async function POST(request: Request) {
  const jwt = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!jwt) return provisioningError(401, "VERIFIED_IDENTITY_REQUIRED");
  const body = await readProvisioningBody(request);
  if (body.kind === "too_large") return provisioningError(413, "PAYLOAD_TOO_LARGE");
  if (body.kind === "unsupported") return provisioningError(415, "UNSUPPORTED_MEDIA_TYPE");
  if (body.kind !== "ok") return provisioningError(400, "INVALID_REQUEST");
  const data = input.safeParse(body.value);
  if (!data.success) return provisioningError(400, "INVALID_REQUEST");
  try {
    const { data: { user }, error } = await supabaseAdmin().auth.getUser(jwt);
    const userId = provisioningUuid.safeParse(user?.id);
    if (error || !userId.success || !user?.email || !user.email_confirmed_at) {
      return provisioningError(401, "VERIFIED_IDENTITY_REQUIRED");
    }
    const result = await acceptFlaienceInitialAdminInvite({
      operationId: data.data.operationId, token: data.data.token,
      userId: userId.data, verifiedEmail: user.email,
    });
    if (result.kind === "invalid_invite") return provisioningError(404, "INVITE_NOT_AVAILABLE");
    if (result.kind === "membership_conflict") return provisioningError(409, "ADMIN_ACTIVE_MEMBERSHIP_CONFLICT");
    return provisioningResponse({ state: "completed", commercialActivation: "not_performed" }, 200);
  } catch {
    return provisioningError(503, "TEMPORARILY_UNAVAILABLE");
  }
}
