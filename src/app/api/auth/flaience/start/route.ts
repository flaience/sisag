import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { entryConfig, verifierCookie } from "@/lib/auth/flaience-entry";

export async function GET() {
  const config = entryConfig();
  if (!config) return NextResponse.json({ error: "entry_unavailable" }, { status: 503 });
  const verifier = randomBytes(32).toString("base64url");
  const target = new URL("/entry/sisag", config.core);
  target.searchParams.set("challenge", createHash("sha256").update(verifier).digest("base64url"));
  const response = NextResponse.redirect(target, { status: 303, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  response.cookies.set(verifierCookie, verifier, {
    httpOnly: true, secure: config.secure, sameSite: "lax", path: "/api/auth/flaience", maxAge: 90,
  });
  return response;
}
