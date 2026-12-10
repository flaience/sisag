import { redirect } from "next/navigation";

import { supabaseAdmin } from "@/lib/supabase-admin";

export type PlatformRole = "operator" | "admin";

export type PlatformOperatorContext = {
  userId: string;
  email: string | null;
  name: string | null;
  role: PlatformRole;
};

export function isPlatformRole(value: unknown): value is PlatformRole {
  return value === "operator" || value === "admin";
}

export async function resolvePlatformOperator(
  accessToken?: string,
): Promise<{ ok: true; operator: PlatformOperatorContext } | { ok: false; status: 401 | 403 }> {
  if (!accessToken) return { ok: false, status: 401 };

  const admin = supabaseAdmin();
  const {
    data: { user },
    error,
  } = await admin.auth.getUser(accessToken);

  if (error || !user) return { ok: false, status: 401 };

  const role = user.app_metadata?.platform_role;
  if (!isPlatformRole(role)) return { ok: false, status: 403 };

  const rawName = user.user_metadata?.name
    ?? user.user_metadata?.full_name
    ?? null;
  const name = typeof rawName === "string" && rawName.trim()
    ? rawName.trim()
    : null;

  return { ok: true, operator: {
    userId: user.id,
    email: user.email ?? null,
    name,
    role,
  } };
}

export async function requirePlatformOperator(
  accessToken?: string,
): Promise<PlatformOperatorContext> {
  const result = await resolvePlatformOperator(accessToken);
  if (result.ok === false) redirect(result.status === 401 ? "/login" : "/unauthorized");
  return result.operator;
}
