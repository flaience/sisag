import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({ exchange: vi.fn(), authenticate: vi.fn(), setSession: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { setSession: mocks.setSession } }) }));
vi.mock("@/lib/auth/getAuthenticatedUserContext", () => ({ getAuthenticatedUserContext: mocks.authenticate }));
vi.mock("@/lib/auth/flaience-entry", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/auth/flaience-entry")>(), entryRequest: mocks.exchange,
}));

const subject = "11111111-1111-4111-8111-111111111111";
const scope = { coreTenantId: "22222222-2222-4222-8222-222222222222", coreCompanyId: "33333333-3333-4333-8333-333333333333" };
const session = { issuer: "https://auth.example.test/auth/v1", subject, ...scope,
  accessToken: "access", refreshToken: "refresh", logoutHandle: "A".repeat(43) };
const user = { userId: subject, companyId: "local-company", tenantId: "local-tenant", role: "owner",
  commercialAccess: { decision: "allowed" }, coreScope: scope };

function setup(data: object = session, account: object | null = user) {
  vi.stubEnv("SISAG_FLAIENCE_ENTRY_ORIGIN", "https://core.example.test");
  vi.stubEnv("SISAG_FLAIENCE_LOCAL_ORIGIN", "https://sisag.example.test");
  vi.stubEnv("SISAG_FLAIENCE_ENTRY_TOKEN_FILE", "/fixture/secret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  mocks.exchange.mockResolvedValue(Response.json(data));
  mocks.authenticate.mockResolvedValue(account);
  mocks.setSession.mockResolvedValue({ error: null, data: { session: {}, user: { id: subject } } });
}

const request = (cookie = true) => new NextRequest(
  "https://sisag.example.test/api/auth/flaience/callback?code=" + "B".repeat(43),
  { headers: cookie ? { cookie: "sisag_entry_verifier=" + "C".repeat(43) } : {} },
);
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

describe("SISAG entry", () => {
  it("reuses the existing Supabase session only after identity and exact operational scope checks", async () => {
    setup();
    const result = await GET(request());
    expect(result.headers.get("location")).toBe("https://sisag.example.test/admin");
    expect(mocks.authenticate).toHaveBeenCalledWith("access");
    expect(mocks.setSession).toHaveBeenCalledWith({ access_token: "access", refresh_token: "refresh" });
    expect(result.cookies.get("sisag_entry_logout")?.value).toBe(session.logoutHandle);
  });

  it("rejects callback in a browser that did not start entry", async () => {
    setup();
    expect((await GET(request(false))).headers.get("location")).toContain("entry_failed=1");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...session, issuer: "https://other.example.test/auth/v1" }, user],
    [session, null],
    [session, { ...user, userId: scope.coreCompanyId }],
    [session, { ...user, commercialAccess: { decision: "restricted" } }],
    [session, { ...user, coreScope: { ...scope, coreCompanyId: subject } }],
  ])("does not set a session for an untrusted identity or scope", async (result, account) => {
    setup(result, account);
    expect((await GET(request())).headers.get("location")).toContain("entry_failed=1");
    expect(mocks.setSession).not.toHaveBeenCalled();
  });
});
