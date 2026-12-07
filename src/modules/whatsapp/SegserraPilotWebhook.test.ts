import { createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/platform/whatsapp/segserra-pilot-webhook/route";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("only returns the challenge with the dedicated verification token", async () => {
  vi.stubEnv("SEG_SERRA_PILOT_WEBHOOK_VERIFY_TOKEN", "verify-test");
  const url = "https://example.invalid/?hub.mode=subscribe&hub.challenge=123";
  expect(GET(new Request(url)).status).toBe(403);
  expect(await GET(new Request(url + "&hub.verify_token=verify-test")).text()).toBe("123");
});

it("accepts signed events for the pilot and logs the count only", async () => {
  vi.stubEnv("SEG_SERRA_PILOT_META_APP_SECRET", "app-test");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const input = (phone: string, signatureOverride?: string) => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "2418627805610200", changes: [
      { field: "messages", value: { metadata: { phone_number_id: phone }, messages: [{ text: { body: "private payload" }, from: "private sender" }] } },
    ] }] });
    const signature = "sha256=" + createHmac("sha256", "app-test").update(body).digest("hex");
    return new Request("https://example.invalid/", { method: "POST", body, headers: { "x-hub-signature-256": signatureOverride ?? signature } });
  };
  expect((await POST(input("1490224060838993", "sha256=" + "0".repeat(64)))).status).toBe(403);
  expect((await POST(input("999"))).status).toBe(200);
  expect(log).not.toHaveBeenCalled();
  expect((await POST(input("1490224060838993"))).status).toBe(200);
  expect(log).toHaveBeenCalledExactlyOnceWith('{"event":"segserra_pilot_whatsapp_received","count":1}');
});
