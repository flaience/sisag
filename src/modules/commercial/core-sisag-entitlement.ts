import { readFile } from "node:fs/promises";

type Scope = { coreTenantId: string; coreCompanyId: string };

export async function checkCoreSisagEntitlement(scope: Scope): Promise<"allowed" | "denied" | "unavailable"> {
  try {
    const base = new URL(process.env.FLAIENCE_CORE_ENTITLEMENT_URL ?? "");
    if (base.protocol !== "https:" || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
      return "unavailable";
    }
    const secret = (await readFile(process.env.FLAIENCE_SISAG_ENTITLEMENT_TOKEN_FILE ?? "", "utf8")).trim();
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return "unavailable";
    const url = new URL("/internal/entitlements/sisag", base);
    url.search = new URLSearchParams(scope).toString();
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${secret}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return "unavailable";
    const decision = await response.json();
    if (decision?.product !== "sisag" || decision.coreTenantId !== scope.coreTenantId ||
        decision.coreCompanyId !== scope.coreCompanyId || typeof decision.allowed !== "boolean") return "unavailable";
    return decision.allowed ? "allowed" : "denied";
  } catch {
    return "unavailable";
  }
}
