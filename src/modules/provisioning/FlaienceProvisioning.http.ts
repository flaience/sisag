import { NextResponse } from "next/server";

export function provisioningResponse(body: object, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

export function provisioningError(status: number, code: string) {
  return provisioningResponse({ error: { code, retryable: status === 503 } }, status);
}

export function provisioningAuthError(status: 401 | 403 | 503) {
  return provisioningError(status, {
    401: "SERVICE_AUTHENTICATION_REQUIRED",
    403: "SERVICE_SCOPE_DENIED",
    503: "TEMPORARILY_UNAVAILABLE",
  }[status]);
}

const maxBodyBytes = 16 * 1024;

export async function readProvisioningBody(request: Request): Promise<
  { kind: "ok"; value: unknown } | { kind: "invalid" | "too_large" | "unsupported" }
> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return { kind: "unsupported" };
  const length = request.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) return { kind: "invalid" };
  if (length !== null && Number(length) > maxBodyBytes) return { kind: "too_large" };
  if (!request.body) return { kind: "invalid" };

  const reader = request.body.getReader();
  const buffer = new Uint8Array(maxBodyBytes);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        return { kind: "too_large" };
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
    return { kind: "ok", value: JSON.parse(text) as unknown };
  } catch {
    return { kind: "invalid" };
  } finally {
    reader.releaseLock();
  }
}
