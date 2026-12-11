import { beforeEach, expect, it, vi } from "vitest";
import { getAuthenticatedUserContext } from "./getAuthenticatedUserContext";

const m = vi.hoisted(() => ({ select: vi.fn(), commercial: vi.fn(), core: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({ select: m.select }) }));
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: () => ({ auth: { getUser: async () => ({ data: { user: { id: "user" } }, error: null }) } }),
}));
vi.mock("@/modules/commercial/commercial-access.service", () => ({
  getCommercialAccessContext: m.commercial,
}));
vi.mock("@/modules/commercial/core-sisag-entitlement", () => ({ checkCoreSisagEntitlement: m.core }));
beforeEach(() => { m.select.mockReset(); m.commercial.mockReset(); m.core.mockReset(); });
function query(rows: object[]) {
  const chain = { leftJoin: () => chain, where: () => ({ limit: async () => rows }) };
  return { from: () => chain };
}
const membership = { companyId: "company", tenantId: "tenant", role: "owner" };
const mapped = { tenantId: "tenant", companyOrigin: "flaience-core", tenantOrigin: "flaience-core",
  coreTenantId: "external-tenant", coreCompanyId: "external-company" };

it("never treats a Core-managed membership as licensed through the legacy fallback", async () => {
  m.core.mockResolvedValue("unavailable");
  m.select.mockReturnValueOnce(query([])).mockReturnValueOnce(query([membership]))
    .mockReturnValueOnce(query([mapped]));
  expect(await getAuthenticatedUserContext("token")).toBeNull();
  expect(m.commercial).not.toHaveBeenCalled();
});

it("leaves existing non-Core memberships on the existing commercial path", async () => {
  m.select.mockReturnValueOnce(query([])).mockReturnValueOnce(query([membership]))
    .mockReturnValueOnce(query([{ tenantId: "tenant", companyOrigin: null, tenantOrigin: null }]));
  m.commercial.mockResolvedValue({ decision: "unconfigured" });
  expect(await getAuthenticatedUserContext("token")).toMatchObject(membership);
  expect(m.commercial).toHaveBeenCalledWith({ tenantId: membership.tenantId, userId: "user" });
});

it("requires a fresh grant and revokes access on a later denial or outage", async () => {
  for (let i = 0; i < 3; i++) m.select.mockReturnValueOnce(query([]))
    .mockReturnValueOnce(query([membership])).mockReturnValueOnce(query([mapped]));
  m.core.mockResolvedValueOnce("allowed").mockResolvedValueOnce("denied").mockResolvedValueOnce("unavailable");
  expect(await getAuthenticatedUserContext("token")).toMatchObject({ ...membership, commercialAccess: { decision: "allowed" } });
  expect(await getAuthenticatedUserContext("token")).toBeNull();
  expect(await getAuthenticatedUserContext("token")).toBeNull();
  expect(m.core).toHaveBeenCalledWith({ coreTenantId: mapped.coreTenantId, coreCompanyId: mapped.coreCompanyId });
  expect(m.commercial).not.toHaveBeenCalled();
});

it.each([{ ...membership, tenantId: "other-tenant" }, { ...membership, role: "staff" }])(
  "does not consult Core for an invalid operational membership", async candidate => {
    m.select.mockReturnValueOnce(query([])).mockReturnValueOnce(query([candidate])).mockReturnValueOnce(query([mapped]));
    expect(await getAuthenticatedUserContext("token")).toBeNull();
    expect(m.core).not.toHaveBeenCalled();
  },
);
