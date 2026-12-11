import { afterEach, expect, it, vi } from "vitest";
import { checkCoreSisagEntitlement } from "./core-sisag-entitlement";

vi.mock("node:fs/promises", () => ({ readFile: async () => "T".repeat(48) }));
const scope = { coreTenantId: "tenant-a", coreCompanyId: "company-a" };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("rechecks each grant and rejects mismatched decisions and network errors", async () => {
  vi.stubEnv("FLAIENCE_CORE_ENTITLEMENT_URL", "https://core.example.invalid");
  vi.stubEnv("FLAIENCE_SISAG_ENTITLEMENT_TOKEN_FILE", "/lab/token");
  const result = (data: object) => new Response(JSON.stringify({ product: "sisag", ...scope, ...data }));
  const request = vi.fn()
    .mockResolvedValueOnce(result({ allowed: true }))
    .mockResolvedValueOnce(result({ allowed: false }))
    .mockResolvedValueOnce(result({ allowed: true, coreCompanyId: "company-b" }))
    .mockRejectedValueOnce(new Error("network unavailable"));
  vi.stubGlobal("fetch", request);
  for (const expected of ["allowed", "denied", "unavailable", "unavailable"]) {
    expect(await checkCoreSisagEntitlement(scope)).toBe(expected);
  }
  expect(request).toHaveBeenCalledTimes(4);
  expect(request).toHaveBeenCalledWith(
    new URL("https://core.example.invalid/internal/entitlements/sisag?coreTenantId=tenant-a&coreCompanyId=company-a"),
    expect.objectContaining({ cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) }),
  );
});

it("does not transmit credentials to an unencrypted origin", async () => {
  vi.stubEnv("FLAIENCE_CORE_ENTITLEMENT_URL", "http://core.example.invalid");
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  expect(await checkCoreSisagEntitlement(scope)).toBe("unavailable");
  expect(request).not.toHaveBeenCalled();
});
