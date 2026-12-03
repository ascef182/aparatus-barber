"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ActionError, staffActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { assertOwnBookingAccess } from "@/lib/authz";
import {
  BookingRefundError,
  settleLateCancelledDeposit as settleDeposit,
} from "@/lib/services/booking-refund-service";

const NOT_FOUND = "Reserva não encontrada.";

/**
 * Dono/gerente decide o destino do pagamento online de uma reserva
 * cancelada: devolve ou fica com o sinal retido (cancelamento tardio do
 * cliente), ou tenta de novo um reembolso devido que falhou. Devolve
 * { outcome, refundedInCents } para a UI mostrar a mensagem certa.
 *
 * staffActionClient (não o Write): reembolsar um cliente não deve ficar
 * bloqueado por trial expirado. RBAC booking:refund, que só owner e manager
 * têm (decisão sobre dinheiro do cliente; recepção e profissional ficam de
 * fora). assertOwnBookingAccess fica como defesa em profundidade caso um
 * dia "professional" ganhe a permissão. O valor NUNCA vem do input: o
 * service recalcula o saldo a partir do banco. Zod descarta campos extras.
 */
export const settleLateCancelledDeposit = staffActionClient({ booking: ["refund"] })
  .inputSchema(
    z.object({ bookingId: z.uuid(), decision: z.enum(["refund", "keep"]) }),
  )
  .action(async ({ parsedInput, ctx }) => {
    // db escopado pelo tenant do host: reserva de outra org vira null.
    const booking = await db.booking.findUnique({
      where: { id: parsedInput.bookingId },
      select: { id: true, staffId: true },
    });
    if (!booking) throw new ActionError(NOT_FOUND);
    await assertOwnBookingAccess(booking, ctx.membership, NOT_FOUND, ActionError);
    try {
      const result = await settleDeposit(booking.id, parsedInput.decision, ctx.user.id);
      revalidatePath("/dashboard");
      revalidatePath("/dashboard/agenda");
      return result;
    } catch (error) {
      if (error instanceof BookingRefundError) throw new ActionError(error.message);
      throw error;
    }
  });
