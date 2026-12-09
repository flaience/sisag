export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth/apiAuth";
import { PeopleRepository } from "@/modules/people/People.repository";
import { z } from "zod";

const idSchema = z.string().uuid();
const editSchema = z.object({
  name: z.string().trim().min(1).optional(),
  phone: z.string().trim().min(1).nullable().optional(),
  birthDate: z.string().date().nullable().optional(),
  email: z.string().email().nullable().optional(),
  notes: z.string().nullable().optional(),
}).strict();

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApiRole(req, ["owner", "admin", "staff"]);
  if (auth.ok === false) return auth.response;
  const data = idSchema.safeParse(id).success
    ? await PeopleRepository.findByIdScoped({ companyId: auth.auth.companyId, personId: id })
    : null;

  if (!data)
    return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

  return NextResponse.json(data);
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApiRole(req, ["owner", "admin", "staff"]);
  if (auth.ok === false) return auth.response;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  const body = editSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_person" }, { status: 400 });
  const { phone, ...fields } = body.data;
  const updated = await PeopleRepository.updateScoped(auth.auth.companyId, id, {
    ...fields,
    ...(phone ? { phoneE164: phone } : {}),
  });

  if (!updated)
    return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

  return NextResponse.json(updated);
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await requireApiRole(req, ["owner", "admin"]);
  if (auth.ok === false) return auth.response;
  const deleted = idSchema.safeParse(id).success
    ? await PeopleRepository.deleteScoped(auth.auth.companyId, id)
    : null;

  if (!deleted)
    return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
