// GET /api/v1/people/search?q=jo
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { clients } from "@/drizzle/schema";
import { and, eq, ilike } from "drizzle-orm";
import { requireApiRole } from "@/lib/auth/apiAuth";

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, ["owner", "admin", "staff"]);
  if (auth.ok === false) return auth.response;
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") ?? "";

  if (q.length < 2) {
    return NextResponse.json([]);
  }
  const db = getDb();
  const rows = await db
    .select({
      id: clients.id,
      name: clients.name,
    })
    .from(clients)
    .where(and(eq(clients.companyId, auth.auth.companyId), ilike(clients.name, `%${q}%`)));

  return NextResponse.json(rows);
}
