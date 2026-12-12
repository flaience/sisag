import { NextRequest, NextResponse } from "next/server";
import { entryConfig, entryCookie, entryRequest, opaque } from "@/lib/auth/flaience-entry";

export async function POST(request: NextRequest) {
  const handle = opaque.safeParse(request.cookies.get(entryCookie)?.value);
  const options = { headers: { "cache-control": "no-store" } };
  if (!handle.success) return NextResponse.json({ linked: false }, options);
  const config = entryConfig();
  if (!config || request.headers.get("origin") !== config.sisag) {
    return NextResponse.json({ linked: true }, { ...options, status: 403 });
  }
  try {
    const remote = await entryRequest(config.core, "logout", { handle: handle.data });
    if (!remote.ok) throw new Error();
    const response = NextResponse.json({ linked: true, destination: new URL("/login", config.core).href }, options);
    response.cookies.set(entryCookie, "", {
      httpOnly: true, secure: config.secure, sameSite: "lax", path: "/api/auth/flaience", maxAge: 0,
    });
    // Use the same default storage key as the existing Supabase SSR client,
    // including its chunked cookie representation. Core has already revoked
    // the upstream session; clear it locally before returning the redirect.
    const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    const key = `sb-${supabase.hostname.split(".")[0]}-auth-token`;
    for (const { name } of request.cookies.getAll()) {
      if (name !== key && !(name.startsWith(key + ".") && /^[0-9]+$/.test(name.slice(key.length + 1)))) continue;
      response.cookies.set(name, "", { path: "/", sameSite: "lax", secure: config.secure, maxAge: 0 });
    }
    return response;
  } catch { return NextResponse.json({ linked: true }, { ...options, status: 503 }); }
}
