import { NextRequest, NextResponse } from "next/server";
import { AppointmentService } from "@/modules/appointments/Appointment.service";
import { AppointmentRepository } from "@/modules/appointments/Appointment.repository";
import { requireApiRole } from "@/lib/auth/apiAuth";
import { z } from "zod";

const idSchema = z.string().uuid();
const dateSchema = z.string().pipe(z.coerce.date());
const editSchema = z.object({
  professionalId: idSchema.nullable().optional(),
  clientId: idSchema.nullable().optional(),
  scheduledTime: dateSchema.optional(),
  durationMinutes: z.number().int().positive().optional(),
  serviceNameSnapshot: z.string().nullable().optional(),
  status: z.string().optional(),
  confirmedAt: dateSchema.nullable().optional(),
}).strict();
const notFound = () => NextResponse.json({
  ok: false, error: "not_found", message: "Agendamento não encontrado.",
}, { status: 404 });

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireApiRole(req, ["owner", "admin"]);
    if (auth.ok === false) return auth.response;
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success) return notFound();

    const appointment = await AppointmentService.getDetailed(id, auth.auth.companyId);

    if (!appointment) {
      return NextResponse.json(
        {
          ok: false,
          error: "not_found",
          message: "Agendamento não encontrado.",
        },
        { status: 404 },
      );
    }

    return NextResponse.json({
      ok: true,
      appointment,
    });
  } catch (err: any) {
    console.error("APPOINTMENT DETAIL GET ERROR:", err);

    return NextResponse.json(
      {
        ok: false,
        error: err?.message ?? "Erro ao buscar agendamento.",
      },
      { status: 400 },
    );
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireApiRole(req, ["owner", "admin"]);
    if (auth.ok === false) return auth.response;
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success) return notFound();
    const body = editSchema.safeParse(await req.json().catch(() => null));
    if (!body.success || !Object.keys(body.data).length) {
      return NextResponse.json({ ok: false, error: "invalid_appointment" }, { status: 400 });
    }

    const result = await AppointmentService.update(id, body.data, auth.auth.companyId);

    if (!result.ok) {
      if ("error" in result && result.error === "not_found") return notFound();
      return NextResponse.json(result, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    console.error("APPOINTMENT PATCH ERROR:", err);

    return NextResponse.json(
      {
        ok: false,
        error: err?.message ?? "Erro ao atualizar agendamento.",
      },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireApiRole(req, ["owner", "admin"]);
    if (auth.ok === false) return auth.response;
    const { id } = await context.params;
    if (!idSchema.safeParse(id).success) return notFound();
    if (!await AppointmentRepository.deleteScoped(id, auth.auth.companyId)) return notFound();

    return NextResponse.json({
      ok: true,
    });
  } catch (err: any) {
    console.error("APPOINTMENT DELETE ERROR:", err);

    return NextResponse.json(
      {
        ok: false,
        error: err?.message ?? "Erro ao remover agendamento.",
      },
      { status: 400 },
    );
  }
}
