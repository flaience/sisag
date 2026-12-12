import { readFile } from "node:fs/promises";
import { z } from "zod";

export const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const verifierCookie = "sisag_entry_verifier";
export const entryCookie = "sisag_entry_logout";

function origin(value?: string) {
  try {
    const url = new URL(value ?? "");
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
        (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))) return null;
    return url.origin;
  } catch { return null; }
}

export function entryConfig() {
  const core = origin(process.env.SISAG_FLAIENCE_ENTRY_ORIGIN);
  const sisag = origin(process.env.SISAG_FLAIENCE_LOCAL_ORIGIN);
  if (!core || !sisag || core === sisag || !process.env.SISAG_FLAIENCE_ENTRY_TOKEN_FILE) return null;
  return { core, sisag, secure: sisag.startsWith("https:") };
}

export async function entryRequest(core: string, endpoint: "exchange" | "logout", body: object) {
  const key = (await readFile(process.env.SISAG_FLAIENCE_ENTRY_TOKEN_FILE ?? "", "utf8")).trim();
  if (!opaque.safeParse(key).success) throw new Error("Invalid service credential");
  return fetch(new URL("/internal/entry/sisag/" + endpoint, core), {
    method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(7000),
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const exchangeResult = z.strictObject({
  issuer: z.string().url(), subject: z.string().uuid(), coreTenantId: z.string().uuid(), coreCompanyId: z.string().uuid(),
  accessToken: z.string().min(1).max(8192), refreshToken: z.string().min(1).max(8192), logoutHandle: opaque,
});
