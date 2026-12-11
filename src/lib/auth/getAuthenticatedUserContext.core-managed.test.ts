import { beforeEach, expect, it, vi } from "vitest";
import { getAuthenticatedUserContext } from "./getAuthenticatedUserContext";

const m = vi.hoisted(() => ({ select: vi.fn(), commercial: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({ select: m.select }) }));
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: () => ({ auth: { getUser: async () => ({ data: { user: { id: "user" } }, error: null }) } }),
}));
vi.mock("@/modules/commercial/commercial-access.service", () => ({
  getCommercialAccessContext: m.commercial,
}));
beforeEach(() => { m.select.mockReset(); m.commercial.mockReset(); });
function query(rows: object[]) {
  return { from: () => ({ where: () => ({ limit: async () => rows }) }) };
}
const membership = { companyId: "company", tenantId: "tenant", role: "owner" };

it("never treats a Core-managed membership as licensed through the legacy fallback", async () => {
  m.select.mockReturnValueOnce(query([])).mockReturnValueOnce(query([membership]))
    .mockReturnValueOnce(query([{ id: membership.companyId }]));
  expect(await getAuthenticatedUserContext("token")).toBeNull();
  expect(m.commercial).not.toHaveBeenCalled();
});

it("leaves existing non-Core memberships on the existing commercial path", async () => {
  m.select.mockReturnValueOnce(query([])).mockReturnValueOnce(query([membership])).mockReturnValueOnce(query([]));
  m.commercial.mockResolvedValue({ decision: "unconfigured" });
  expect(await getAuthenticatedUserContext("token")).toMatchObject(membership);
  expect(m.commercial).toHaveBeenCalledWith({ tenantId: membership.tenantId, userId: "user" });
});
