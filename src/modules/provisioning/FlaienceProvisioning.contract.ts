import { createHash } from "node:crypto";
import { z } from "zod";

export const provisioningUuid = z.string().uuid().transform(value => value.toLowerCase());
const name = z.string().trim().min(1).max(200).refine(value => !/[\u0000-\u001f\u007f]/.test(value));

function validCnpj(value: string): boolean {
  if (!/^\d{14}$/.test(value) || /^(\d)\1{13}$/.test(value)) return false;
  function digit(length: number) {
    const sum = Array.from(value.slice(0, length), (char, index) =>
      Number(char) * (2 + ((length - index - 1) % 8)),
    ).reduce((total, item) => total + item, 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  }
  return digit(12) === Number(value[12]) && digit(13) === Number(value[13]);
}

export const provisioningPayload = z.object({
  coreTenantId: provisioningUuid,
  coreCompanyId: provisioningUuid,
  tenant: z.object({ legalName: name, taxIdentifier: z.string().refine(validCnpj) }).strict(),
  company: z.object({ displayName: name }).strict(),
  initialAdministrator: z.object({
    email: z.string().trim().max(254).email().transform(value => value.toLowerCase()),
    displayName: name,
  }).strict(),
}).strict();

export type ProvisioningPayload = z.infer<typeof provisioningPayload>;

export const provisioningStates = [
  "accepted", "processing", "awaiting_operator", "awaiting_administrator",
  "completed", "blocked", "failed",
] as const;

export function provisioningFingerprint(payload: ProvisioningPayload): string {
  // Explicit field order is part of the durable v1 fingerprint.
  return createHash("sha256").update(JSON.stringify([
    "1", payload.coreTenantId, payload.coreCompanyId,
    payload.tenant.legalName, payload.tenant.taxIdentifier,
    payload.company.displayName, payload.initialAdministrator.email,
    payload.initialAdministrator.displayName,
  ])).digest("hex");
}
