import { createHash, timingSafeEqual } from "node:crypto";
import { getPlatformSecret } from "../config";

const names = {
  create: "FLAIENCE_CORE_PROVISIONING_CREATE_TOKEN",
  read: "FLAIENCE_CORE_PROVISIONING_READ_TOKEN",
} as const;
const tokenFormat = /^[A-Za-z0-9_-]{43,256}$/;
const origin = "flaience-core";

function equal(left: string, right: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

export function authorizeFlaienceProvisioning(
  request: Request,
  scope: keyof typeof names,
  readSecret: (name: string) => string | null = getPlatformSecret,
): { ok: true; origin: string } | { ok: false; status: 401 | 403 | 503 } {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer ([A-Za-z0-9_-]{43,256})$/i.exec(header)?.[1];
  if (!token) return { ok: false as const, status: 401 };

  try {
    const create = readSecret(names.create);
    const read = readSecret(names.read);
    if (!create || !read || !tokenFormat.test(create) || !tokenFormat.test(read) || equal(create, read)) {
      return { ok: false as const, status: 503 };
    }
    if (equal(token, scope === "create" ? create : read)) return { ok: true as const, origin };
    if (equal(token, scope === "create" ? read : create)) return { ok: false as const, status: 403 };
    return { ok: false as const, status: 401 };
  } catch {
    return { ok: false as const, status: 503 };
  }
}
