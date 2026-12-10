import { expect, it, vi } from "vitest";
import { canExecuteProvisioning, LEGACY_PROVISIONING_BLOCK } from "./FlaienceProvisioning.executor";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));

it("only accepts new work or an explicitly confirmed known legacy block", () => {
  expect(canExecuteProvisioning({ state: "accepted", reasonCode: null }, false)).toBe(true);
  expect(canExecuteProvisioning({ state: "blocked", reasonCode: LEGACY_PROVISIONING_BLOCK }, false)).toBe(false);
  expect(canExecuteProvisioning({ state: "blocked", reasonCode: LEGACY_PROVISIONING_BLOCK }, true)).toBe(true);
  expect(canExecuteProvisioning({ state: "blocked", reasonCode: "OTHER_REASON" }, true)).toBe(false);
  for (const state of ["processing", "awaiting_operator", "awaiting_administrator", "completed", "failed"]) {
    expect(canExecuteProvisioning({ state, reasonCode: null }, true)).toBe(false);
  }
});
