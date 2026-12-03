"use server";

import { z } from "zod";
import { ActionError, customerActionClient, staffActionClient } from "@/lib/safe-action";
import { db } from "@/lib/db";
import { assertOwnBookingAccess } from "@/lib/authz";
import { getAvailableSlots } from "@/lib/scheduling/availability";

const NOT_FOUND = "Reserva não encontrada.";

const input = z.object({ bookingId: z.uuid(), dateISO: z.string().date() });

/**
 * Horários para remarcar. Serviço e profissional vêm SEMPRE da reserva (não do
 * input): remarcar mantém os dois, e assim a UI não consegue pedir outro. A
 * própria reserva é ignorada na checagem de conflito (excludeBookingId), então
 * dá para ir a um horário que sobrepõe o atual. Leitura apenas; quem decide é
 * a action de remarcar.
 */
async function slotsForBooking(
  booking: { id: string; serviceId: string; staffId: string },
  dateISO: string,
) {
  const slots = await getAvailableSlots({
    serviceId: booking.serviceId,
    staffId: booking.staffId,
    dateISO,
    excludeBookingId: booking.id,
  });
  return slots.map(({ startAt, time }) => ({ startAt: startAt.toISOString(), time }));
}

/** Cliente: só a própria reserva (customerId vem da sessão, nunca do input). */
export const getMyRescheduleAvailability = customerActionClient
  .inputSchema(input)
  .action(async ({ parsedInput, ctx }) => {
    const booking = await db.booking.findFirst({
      where: { id: parsedInput.bookingId, customerId: ctx.customer.id },
      select: { id: true, serviceId: true, staffId: true },
    });
    if (!booking) throw new ActionError(NOT_FOUND);
    return slotsForBooking(booking, parsedInput.dateISO);
  });

/** Staff: RBAC booking:update; "professional" só vê a própria agenda. */
export const getStaffRescheduleAvailability = staffActionClient({ booking: ["update"] })
  .inputSchema(input)
  .action(async ({ parsedInput, ctx }) => {
    const booking = await db.booking.findUnique({
      where: { id: parsedInput.bookingId },
      select: { id: true, serviceId: true, staffId: true },
    });
    if (!booking) throw new ActionError(NOT_FOUND);
    await assertOwnBookingAccess(booking, ctx.membership, NOT_FOUND, ActionError);
    return slotsForBooking(booking, parsedInput.dateISO);
  });
