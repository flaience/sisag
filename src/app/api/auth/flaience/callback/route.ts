import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserContext } from "@/lib/auth/getAuthenticatedUserContext";
import { entryConfig, entryCookie, entryRequest, exchangeResult, opaque, verifierCookie } from "@/lib/auth/flaience-entry";

export async function GET(request: NextRequest) {
  const config = entryConfig();
  if (!config) return NextResponse.json({ error: "entry_unavailable" }, { status: 503 });
  const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
  const clear = (response: NextResponse) => {
    response.cookies.set(verifierCookie, "", {
      httpOnly: true, secure: config.secure, sameSite: "lax", path: "/api/auth/flaience", maxAge: 0,
    });
    return response;
  };
  const denied = () => clear(NextResponse.redirect(new URL("/account?entry_failed=1", config.core), { status: 303, headers }));
  const code = opaque.safeParse(request.nextUrl.searchParams.get("code"));
  const verifier = opaque.safeParse(request.cookies.get(verifierCookie)?.value);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!code.success || !verifier.success || !url || !key) return denied();
  try {
    const exchanged = await entryRequest(config.core, "exchange", { code: code.data, verifier: verifier.data });
    if (!exchanged.ok) return denied();
    const session = exchangeResult.parse(await exchanged.json());
    if (session.issuer !== new URL("/auth/v1", url).href) return denied();
    const user = await getAuthenticatedUserContext(session.accessToken);
    if (!user || user.userId !== session.subject || !user.companyId || !user.tenantId ||
        (user.role !== "owner" && user.role !== "admin") ||
        user.commercialAccess.decision !== "allowed" ||
        !user.coreScope || user.coreScope.coreTenantId !== session.coreTenantId ||
        user.coreScope.coreCompanyId !== session.coreCompanyId) return denied();
    const response = clear(NextResponse.redirect(new URL("/admin", config.sisag), { status: 303, headers }));
    const supabase = createServerClient(url, key, {
      cookies: { getAll: () => request.cookies.getAll(), setAll: values => {
        for (const { name, value, options } of values) response.cookies.set(name, value, options);
      } },
    });
    const result = await supabase.auth.setSession({ access_token: session.accessToken, refresh_token: session.refreshToken });
    if (result.error || !result.data.session || result.data.user?.id !== session.subject) return denied();
    response.cookies.set(entryCookie, session.logoutHandle, {
      httpOnly: true, secure: config.secure, sameSite: "lax", path: "/api/auth/flaience", maxAge: 3600,
    });
    return response;
  } catch { return denied(); }
}
