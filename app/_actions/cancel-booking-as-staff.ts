"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ActionError, staffWriteActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { assertOwnBookingAccess } from "@/lib/authz";
import { checkRateLimit } from "@/lib/rate-limit";
import { cancelBooking } from "@/lib/services/booking-service";
import { BookingCancelError } from "@/lib/services/booking-errors";

const NOT_FOUND = "Reserva não encontrada.";

/**
 * A barbearia cancela uma reserva. Passa cancelledBy = id do staff, o que faz
 * cancelBooking tratar como "cancelado pela barbearia": reembolso de 100% do
 * pago, mesmo dentro da janela tardia.
 *
 * staffWriteActionClient (não o staffActionClient): cancelar é escrita de
 * negócio e segue o gate de trial expirado, como completeBooking e
 * markBookingNoShow. Já settle-deposit (devolver sinal retido) fica no
 * client sem esse gate. RBAC booking:cancel; "professional" só cancela reservas do
 * próprio staff (assertOwnBookingAccess). Reserva de outra org vira null no
 * db escopado pelo tenant.
 *
 * Reserva já iniciada continua bloqueada (checkCancellation do service);
 * para esse caso o staff usa concluir ou no-show. COMPLETED/NO_SHOW são
 * recusadas aqui. CANCELLED é no-op idempotente no service.
 */
export const cancelBookingAsStaff = staffWriteActionClient({ booking: ["cancel"] })
  .inputSchema(
    z.object({
      bookingId: z.uuid(),
      reason: z.string().trim().max(500).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const { allowed } = await checkRateLimit(`cancel-booking-staff:${ctx.user.id}`, {
      windowSeconds: 60,
      max: 30,
    });
    if (!allowed) {
      throw new ActionError("Muitas tentativas. Aguarde um pouco e tente novamente.");
    }

    const booking = await db.booking.findUnique({
      where: { id: parsedInput.bookingId },
      select: { id: true, staffId: true, status: true, startAt: true },
    });
    if (!booking) throw new ActionError(NOT_FOUND);
    await assertOwnBookingAccess(booking, ctx.membership, NOT_FOUND, ActionError);

    if (booking.status === "COMPLETED" || booking.status === "NO_SHOW") {
      throw new ActionError("Este agendamento não pode mais ser cancelado.");
    }
    if (booking.status !== "CANCELLED" && booking.startAt <= new Date()) {
      throw new ActionError(
        "Reserva já iniciada. Conclua o atendimento ou marque como não compareceu.",
      );
    }

    let cancelled;
    try {
      cancelled = await cancelBooking(booking.id, ctx.user.id, parsedInput.reason || undefined);
    } catch (error) {
      if (error instanceof BookingCancelError) throw new ActionError(error.message);
      throw error;
    }
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/agenda");
    return { id: cancelled.id, status: cancelled.status };
  });
