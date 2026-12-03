"use server";

import { staffActionClient } from "@/lib/safe-action";
import { agendaRangeSchema } from "@/lib/agenda/range";
import { listAgendaBookings } from "@/lib/services/agenda-service";

/** Reservas da janela visível da agenda (semana, mês ou quadro). A regra de
 * acesso (tenant, "próprio staff" do professional e limite de intervalo) vive
 * em lib/services/agenda-service.ts, usada também pelo primeiro render (SSR) —
 * um único caminho de leitura, sem cópias que possam divergir (foi o que
 * aconteceu antes: a cópia em agenda/page.tsx ficou fail-open, achado na
 * Sprint 2). */
export const getAgendaBookings = staffActionClient({ booking: ["read_own"] })
  .inputSchema(agendaRangeSchema)
  .action(async ({ parsedInput, ctx }) => listAgendaBookings(parsedInput, ctx.membership));
