"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  ActionError,
  customerBookingActionClient,
  staffWriteActionClient,
} from "@/lib/safe-action";
import { db } from "@/lib/db";
import { assertOwnBookingAccess } from "@/lib/authz";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  BookingRescheduleError,
  rescheduleBooking,
  rescheduleBookingForCustomer,
} from "@/lib/services/booking-reschedule-service";

const NOT_FOUND = "Reserva não encontrada.";

// ISO 8601 com fuso explícito (Z ou ±hh:mm): sem fuso, "10:00" seria lido no
// fuso do servidor. O teto de tamanho corta string gigante antes do regex.
const rescheduleInput = z.object({
  bookingId: z.uuid(),
  newStartAt: z.string().max(40).pipe(z.iso.datetime({ offset: true })),
});

/** Mesmo limite para cliente e staff: remarcar consulta disponibilidade e
 * grava, então um loop de tentativas pesa no banco (OWASP A04). */
async function assertRescheduleRateLimit(userId: string) {
  const { allowed } = await checkRateLimit(`reschedule:${userId}`, {
    windowSeconds: 60,
    max: 10,
  });
  if (!allowed) {
    throw new ActionError("Muitas tentativas. Aguarde um pouco e tente novamente.");
  }
}

/** Só erros de negócio viram mensagem visível; o resto vai para o handler
 * genérico (log sanitizado + "Erro interno"), nunca a mensagem crua. */
async function toActionError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BookingRescheduleError) throw new ActionError(error.message);
    throw error;
  }
}

function toResult(booking: { id: string; startAt: Date; endAt: Date; rescheduleCount: number }) {
  return {
    id: booking.id,
    startAt: booking.startAt.toISOString(),
    endAt: booking.endAt.toISOString(),
    rescheduleCount: booking.rescheduleCount,
  };
}

/** Cliente remarca a própria reserva. A posse (ctx.customer) é checada em
 * rescheduleBookingForCustomer, nunca só pelo bookingId do input. */
export const rescheduleMyBooking = customerBookingActionClient
  .inputSchema(rescheduleInput)
  .action(async ({ parsedInput, ctx }) => {
    await assertRescheduleRateLimit(ctx.user.id);
    const booking = await toActionError(() =>
      rescheduleBookingForCustomer(
        parsedInput.bookingId,
        ctx.customer.id,
        new Date(parsedInput.newStartAt),
        ctx.user.id,
      ),
    );
    return toResult(booking);
  });

/**
 * A barbearia remarca uma reserva (ignora janela e limite do cliente).
 * staffWriteActionClient: escrita de negócio, com o gate de trial expirado,
 * como cancelBookingAsStaff. RBAC booking:update; "professional" só remarca
 * reservas do próprio staff (assertOwnBookingAccess). Reserva de outra org
 * vira null no db escopado pelo tenant.
 */
export const rescheduleBookingAsStaff = staffWriteActionClient({ booking: ["update"] })
  .inputSchema(rescheduleInput)
  .action(async ({ parsedInput, ctx }) => {
    await assertRescheduleRateLimit(ctx.user.id);
    const existing = await db.booking.findUnique({
      where: { id: parsedInput.bookingId },
      select: { id: true, staffId: true },
    });
    if (!existing) throw new ActionError(NOT_FOUND);
    await assertOwnBookingAccess(existing, ctx.membership, NOT_FOUND, ActionError);

    const booking = await toActionError(() =>
      rescheduleBooking({
        bookingId: existing.id,
        newStartAt: new Date(parsedInput.newStartAt),
        actor: "staff",
        actorUserId: ctx.user.id,
      }),
    );
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/agenda");
    return toResult(booking);
  });
