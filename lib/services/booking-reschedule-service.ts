import { addMinutes } from "date-fns";
import * as Sentry from "@sentry/nextjs";
import { sanitizeError } from "@/lib/error-sanitizer";
import { db, runInTenantTransaction } from "@/lib/db";
import { getAvailableSlots } from "@/lib/scheduling/availability";
import { requireTenantId } from "@/lib/tenant-context";
import { getOrganizationById } from "@/lib/services/organization-service";
import { formatDateInTenantTz, overlaps } from "@/lib/dates";
import type { Booking } from "@/generated/prisma/client";
import { getResolvedRules } from "@/lib/services/settings-service";
import {
  enqueueBookingNotification,
  enqueueBookingReminder,
  removeBookingNotification,
} from "@/lib/notifications";
import {
  checkReschedule,
  MAX_RESCHEDULES,
  type RescheduleCheck,
} from "@/lib/rules/policies/reschedule";
import { logger } from "@/lib/logger";
import { logAuditEvent } from "@/lib/services/audit-service";
import { assertOwned } from "@/lib/authz";
import { notifyMatchingWaitlistEntries } from "@/lib/services/waitlist-service";
import {
  isSlotConflictError,
  revalidateBookingCaches,
  SLOT_TAKEN_MESSAGE,
  toError,
} from "@/lib/services/booking-errors";

/** Erro de negócio da remarcação, com mensagem segura para exibir. */
export class BookingRescheduleError extends Error {}

const RESCHEDULE_NOT_FOUND = "Reserva não encontrada.";
const RESCHEDULE_DENIED: Record<Extract<RescheduleCheck, { allowed: false }>["reason"], string> = {
  invalid_status: "Esta reserva não pode mais ser remarcada.",
  already_started: "Reserva já iniciada, não pode ser remarcada.",
  limit_reached: `Você atingiu o limite de ${MAX_RESCHEDULES} remarcações para esta reserva.`,
  outside_window:
    "Fora do prazo para remarcar pela conta. Fale com o estabelecimento.",
};

export type RescheduleBookingInput = {
  bookingId: string;
  newStartAt: Date;
  actor: "customer" | "staff";
  actorUserId: string;
};

/**
 * Remarca a reserva para `newStartAt`, com o mesmo serviço e profissional.
 *
 * PRIMITIVA INTERNA: assume a autorização já feita (posse do cliente via
 * rescheduleBookingForCustomer, ou RBAC de staff + assertOwnBookingAccess).
 *
 * - Política: checkReschedule (cliente só na janela grátis e até
 *   MAX_RESCHEDULES vezes; staff ignora janela e limite).
 * - Slot: getAvailableSlots ignorando a própria reserva (pode ir para um
 *   horário que sobrepõe o antigo). Também cobre passado, lead time e
 *   maxAdvanceDays.
 * - Gravação: updateMany guardado por id + status + startAt + rescheduleCount
 *   lidos. count 0 = outra mudança venceu a corrida (remarcação concorrente,
 *   cancelamento): SLOT_TAKEN_MESSAGE. A exclusion constraint continua sendo
 *   a autoridade contra sobreposição com OUTRA reserva (isSlotConflictError).
 * - originalStartAt é write-once (só na primeira remarcação).
 * - Pagamento fica como está: sem reembolso, sem taxa, sem nova cobrança.
 * - Atômico: update guardado, releitura e audit BOOKING_RESCHEDULED rodam na
 *   mesma transação. Falha em qualquer um desfaz a remarcação inteira; não
 *   existe remarcação gravada que responda erro ao usuário.
 * - Depois do commit, nada derruba a remarcação: lembrete, aviso e lista de
 *   espera são best-effort (log + Sentry).
 */
export async function rescheduleBooking(input: RescheduleBookingInput): Promise<Booking> {
  const organizationId = requireTenantId();
  const [existing, rules, organization] = await Promise.all([
    db.booking.findUnique({ where: { id: input.bookingId }, include: { service: true } }),
    getResolvedRules(),
    getOrganizationById(organizationId),
  ]);
  if (!existing || !organization) throw new BookingRescheduleError(RESCHEDULE_NOT_FOUND);

  const now = new Date();
  const check = checkReschedule(existing, rules, now, input.actor);
  if (!check.allowed) throw new BookingRescheduleError(RESCHEDULE_DENIED[check.reason]);
  if (input.newStartAt.getTime() === existing.startAt.getTime()) {
    throw new BookingRescheduleError("Escolha um horário diferente do atual.");
  }

  const slots = await getAvailableSlots({
    serviceId: existing.serviceId,
    staffId: existing.staffId,
    dateISO: formatDateInTenantTz(input.newStartAt, organization.timezone),
    excludeBookingId: existing.id,
    now,
  });
  if (!slots.some((slot) => slot.startAt.getTime() === input.newStartAt.getTime())) {
    throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);
  }

  // Mesma fórmula de createBooking: o bloco inteiro ocupa buffers + duração.
  const { service } = existing;
  const totalMinutes =
    service.bufferBeforeMinutes + service.durationMinutes + service.bufferAfterMinutes;
  let booking: Booking;
  try {
    booking = await runInTenantTransaction(async (tx) => {
      const { count } = await tx.booking.updateMany({
        where: {
          id: existing.id,
          status: existing.status,
          startAt: existing.startAt,
          rescheduleCount: existing.rescheduleCount,
        },
        data: {
          startAt: input.newStartAt,
          endAt: addMinutes(input.newStartAt, totalMinutes),
          rescheduleCount: { increment: 1 },
          ...(existing.originalStartAt ? {} : { originalStartAt: existing.startAt }),
        },
      });
      if (!count) throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);
      const updated = await tx.booking.findUniqueOrThrow({ where: { id: existing.id } });
      await logAuditEvent(
        {
          entity: "Booking",
          action: "BOOKING_RESCHEDULED",
          entityId: updated.id,
          actorId: input.actorUserId,
          organizationId,
          metadata: { from: existing.startAt.toISOString(), to: updated.startAt.toISOString() },
        },
        tx,
      );
      return updated;
    });
  } catch (error) {
    if (isSlotConflictError(error)) throw new BookingRescheduleError(SLOT_TAKEN_MESSAGE);
    throw error;
  }

  const log = logger({ organizationId, bookingId: booking.id });
  const sideEffect = async (step: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (error) {
      const sanitized = sanitizeError(toError(error));
      log.error({ err: sanitized, step }, "booking.reschedule_side_effect_failed");
      Sentry.captureException(sanitized, {
        tags: { area: "booking.reschedule", step },
        extra: { bookingId: booking.id, organizationId },
      });
    }
  };

  // O lembrete antigo sai da fila; se não sair (job já em execução, Redis),
  // o worker o descarta porque o startAt do job não bate mais.
  await sideEffect("remove_old_reminder", () =>
    removeBookingNotification({
      bookingId: booking.id,
      type: "reminder",
      revision: existing.rescheduleCount,
    }),
  );
  await sideEffect("enqueue_reminder", () => enqueueBookingReminder(booking));
  await sideEffect("enqueue_rescheduled", () =>
    enqueueBookingNotification({
      bookingId: booking.id,
      type: "rescheduled",
      startAt: booking.startAt.toISOString(),
      revision: booking.rescheduleCount,
    }),
  );
  // Só oferece o horário antigo se ele ficou livre de fato: se o novo
  // sobrepõe o antigo (10:00 -> 10:15), sobra menos que um slot inteiro.
  if (!overlaps(existing.startAt, existing.endAt, booking.startAt, booking.endAt)) {
    await sideEffect("notify_waitlist", () =>
      notifyMatchingWaitlistEntries({
        id: existing.id,
        serviceId: existing.serviceId,
        staffId: existing.staffId,
        startAt: existing.startAt,
        endAt: existing.endAt,
      }),
    );
  }

  log.info({ actor: input.actor, rescheduleCount: booking.rescheduleCount }, "booking.rescheduled");
  revalidateBookingCaches();
  return booking;
}

/** Único ponto sancionado para um cliente remarcar a própria reserva: a posse
 * é revalidada aqui, com o `db` do tenant (reserva de outra org vira null). */
export async function rescheduleBookingForCustomer(
  bookingId: string,
  expectedCustomerId: string,
  newStartAt: Date,
  actorUserId: string,
): Promise<Booking> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: { customerId: true },
  });
  assertOwned(booking, "customerId", expectedCustomerId, RESCHEDULE_NOT_FOUND, BookingRescheduleError);
  return rescheduleBooking({ bookingId, newStartAt, actor: "customer", actorUserId });
}
