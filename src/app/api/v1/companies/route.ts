//src/app/api/v1/companies/route.ts
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireApiRole } from "@/lib/auth/apiAuth";
import { getDb } from "@/lib/db";
import { companies } from "@/drizzle/schema";
import { buildSearch } from "@/lib/buildSearch";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireApiRole(req, ["owner"]);
    if (auth.ok === false) return auth.response;
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search")?.trim() ?? "";

    const db = getDb();

    const searchCondition = buildSearch(search, [
      companies.name,
      companies.documentNumber,
      companies.email,
      companies.phone,
    ]);

    const rows = await db.select().from(companies)
      .where(and(eq(companies.id, auth.auth.companyId), searchCondition ?? undefined));

    return NextResponse.json({
      ok: true,
      items: rows,
    });
  } catch (error: any) {
    console.error("GET /api/v1/companies error:", error);

    return NextResponse.json(
      {
        ok: false,
        error: "internal_error",
        message: error?.message ?? "Erro ao buscar empresas.",
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireApiRole(req, ["owner"]);
  if (auth.ok === false) return auth.response;
  // Membership of one company does not authorize provisioning another.
  return NextResponse.json({
    ok: false,
    error: "company_provisioning_required",
    message: "A criação de empresas requer provisionamento pela plataforma.",
  }, { status: 403 });
}
