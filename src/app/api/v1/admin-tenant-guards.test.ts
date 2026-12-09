import { NextRequest } from "next/server";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";
import { AppointmentRepository } from "@/modules/appointments/Appointment.repository";
import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  context: vi.fn(), query: vi.fn(), detail: vi.fn(), update: vi.fn(),
}));
vi.mock("@/lib/auth/getAuthenticatedUserContext", () => ({ getAuthenticatedUserContext: f.context }));
vi.mock("@/modules/appointments/Appointment.service", () => ({
  AppointmentService: { getDetailed: f.detail, update: f.update },
}));
vi.mock("@/lib/db", () => ({ getDb: () => ({
  select: (fields?: Record<string, never>) => {
    // The reference checks embed an ID-only SELECT in EXISTS and never await it.
    // Endpoint reads (including the projected people search) await mocked rows.
    if (fields && Object.keys(fields).length === 1 && "id" in fields) {
      return new QueryBuilder().select(fields);
    }
    return { from: () => ({ where: f.query }) };
  },
  update: () => ({ set: () => ({ where: (condition: unknown) => ({ returning: () => f.query(condition) }) }) }),
  delete: () => ({ where: (condition: unknown) => ({ returning: () => f.query(condition) }) }),
}) }));

import * as people from "./people/[id]/route";
import * as search from "./people/search/route";
import * as companies from "./companies/route";
import * as appointment from "./appointments/[id]/route";

const companyId = "513b6a65-5029-4f65-9d65-5ad17994003d";
const id = "9a4288e8-adf9-41a8-a6cc-d00847e09c46";
const params = { params: Promise.resolve({ id }) };
const req = (method = "GET", body?: object, query = "") => new NextRequest("https://sisag.test/" + query, {
  method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { authorization: "Bearer test-session" },
});
const login = (role: "staff" | "admin" | "owner") =>
  f.context.mockResolvedValue({ userId: "test-user", companyId, tenantId: "test-tenant", role });

beforeEach(() => {
  f.context.mockReset().mockResolvedValue(null);
  f.query.mockReset().mockResolvedValue([]);
  f.detail.mockReset().mockResolvedValue(null);
  f.update.mockReset().mockResolvedValue({ ok: false, error: "not_found" });
});

describe("legacy administrative tenant guards", () => {
  it.each([
    () => people.GET(req(), params),
    () => people.PUT(req("PUT", { name: "Cliente" }), params),
    () => people.DELETE(req("DELETE"), params),
    () => search.GET(req("GET", undefined, "?q=Cl")),
    () => companies.GET(req()),
    () => companies.POST(req("POST", { name: "Empresa" })),
    () => appointment.GET(req(), params),
    () => appointment.PATCH(req("PATCH", { durationMinutes: 30 }), params),
    () => appointment.DELETE(req("DELETE"), params),
  ])("blocks an unauthenticated operation before database access", async (invoke) => {
    expect((await invoke()).status).toBe(401);
    expect(f.query).not.toHaveBeenCalled();
    expect(f.detail).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });

  it("rejects staff for privileged operations", async () => {
    login("staff");
    expect((await companies.GET(req())).status).toBe(403);
    expect((await people.DELETE(req("DELETE"), params)).status).toBe(403);
    expect((await appointment.PATCH(req("PATCH", { durationMinutes: 30 }), params)).status).toBe(403);
    expect(f.query).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });

  it("does not allow an owner to provision an unrelated company", async () => {
    login("owner");
    expect((await companies.POST(req("POST", { name: "Outra" }))).status).toBe(403);
    expect(f.query).not.toHaveBeenCalled();
  });

  it("scopes search, company listing and mutations and does not expose missing records", async () => {
    login("owner");
    expect((await search.GET(req("GET", undefined, "?q=Cl"))).status).toBe(200);
    expect((await companies.GET(req("GET", undefined, "?search=foo"))).status).toBe(200);
    expect((await people.PUT(req("PUT", { name: "Cliente" }), params)).status).toBe(404);
    expect((await people.DELETE(req("DELETE"), params)).status).toBe(404);
    expect((await appointment.DELETE(req("DELETE"), params)).status).toBe(404);
    const dialect = new PgDialect();
    expect(f.query.mock.calls).toHaveLength(5);
    const predicates = f.query.mock.calls.map(([condition]) => dialect.sqlToQuery(condition));
    expect(predicates.map(({ sql }) => sql.match(/"(?:clients|companies|appointments)"\."(?:company_id|id)" = \$1/)?.[0])).toEqual([
      '"clients"."company_id" = $1',
      '"companies"."id" = $1',
      '"clients"."company_id" = $1',
      '"clients"."company_id" = $1',
      '"appointments"."id" = $1',
    ]);
    for (const { params } of predicates) expect(params).toContain(companyId);
    expect(predicates[4].sql).toContain('"appointments"."company_id" = $2');
  });

  it("rejects reassignment and preserves a successful appointment response", async () => {
    login("admin");
    expect((await people.PUT(req("PUT", { companyId: id }), params)).status).toBe(400);
    expect((await appointment.PATCH(req("PATCH", { companyId: id }), params)).status).toBe(400);
    expect(f.update).not.toHaveBeenCalled();
    f.update.mockResolvedValue({ ok: true, appointment: { id } });
    const response = await appointment.PATCH(req("PATCH", { durationMinutes: 30 }), params);
    expect(await response.json()).toEqual({ ok: true, appointment: { id } });
    expect(f.update).toHaveBeenCalledWith(id, { durationMinutes: 30 }, companyId);
  });

  it("scopes client and professional references inside the appointment update", async () => {
    const clientId = "a98c379e-0263-4696-a6e3-785c47d40649";
    const professionalId = "a08c96ba-4dc3-44a8-a246-dff92aa2e646";
    await AppointmentRepository.update(id, { clientId, professionalId }, companyId);
    const query = new PgDialect().sqlToQuery(f.query.mock.calls[0][0]);
    expect(query.sql).toContain('"appointments"."company_id"');
    expect(query.sql).toContain('"clients"."company_id"');
    expect(query.sql).toContain('"professionals"."company_id"');
    expect(query.sql.match(/exists/g)).toHaveLength(2);
    expect(query.params).toEqual([id, companyId, clientId, companyId, professionalId, companyId]);
  });
});
