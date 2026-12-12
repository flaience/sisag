import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const remote = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/flaience-entry", async original => ({
  ...await original<typeof import("@/lib/auth/flaience-entry")>(), entryRequest: remote,
}));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it("clears the linked session and only this Supabase project's cookie chunks", async () => {
  vi.stubEnv("SISAG_FLAIENCE_ENTRY_ORIGIN", "https://core.example.test");
  vi.stubEnv("SISAG_FLAIENCE_LOCAL_ORIGIN", "https://sisag.example.test");
  vi.stubEnv("SISAG_FLAIENCE_ENTRY_TOKEN_FILE", "/fixture/secret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example.test");
  remote.mockResolvedValue(Response.json({ ok: true }));
  const handle = "A".repeat(43);
  const makeRequest = (origin: string) => new NextRequest("https://sisag.example.test/api/auth/flaience/logout", {
    method: "POST",
    headers: { origin, cookie: `sisag_entry_logout=${handle}; sb-auth-auth-token.0=one; sb-auth-auth-token.1=two; sb-other-auth-token.0=other` },
  });
  expect((await POST(makeRequest("https://other.example.test"))).status).toBe(403);
  expect(remote).not.toHaveBeenCalled();
  const response = await POST(makeRequest("https://sisag.example.test"));
  expect(await response.json()).toEqual({ linked: true, destination: "https://core.example.test/login" });
  expect(response.cookies.get("sisag_entry_logout")?.maxAge).toBe(0);
  expect(response.cookies.get("sb-auth-auth-token.0")?.maxAge).toBe(0);
  expect(response.cookies.get("sb-auth-auth-token.1")?.maxAge).toBe(0);
  expect(response.cookies.get("sb-other-auth-token.0")).toBeUndefined();
});
