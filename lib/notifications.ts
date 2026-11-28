import { Queue } from "bullmq";
import * as Sentry from "@sentry/nextjs";
import { getEmailTranslator } from "@/lib/email-translations";
import { renderBrandedEmail } from "@/lib/email-template";
import { buildBookingIcs } from "@/lib/ics";
import { logger } from "@/lib/logger";
import { redisConnection as connection } from "@/lib/redis-connection";

export type BookingNotificationJob = {
  bookingId: string;
  type: "confirmation" | "cancellation" | "reminder" | "expired" | "rescheduled";
  /**
   * Horário (ISO) que o job anuncia. Se a reserva mudou de horário depois do
   * enfileiramento (remarcação), o worker descarta o job: um lembrete antigo
   * que não pôde ser removido da fila vira no-op em vez de avisar o horário errado.
   */
  startAt?: string;
  /**
   * rescheduleCount da reserva no enfileiramento. Entra no jobId e na chave
   * de idempotência do Resend: sem isso o lembrete e o aviso de cada
   * remarcação teriam o mesmo jobId e o BullMQ ignoraria o add (dedupe).
   */
  revision?: number;
};

type BookingNotificationRef = Pick<BookingNotificationJob, "bookingId" | "type" | "revision">;

/** Entidade lógica do e-mail: a reserva, ou a reserva numa revisão de horário. */
export function bookingNotificationEntityId(job: Pick<BookingNotificationJob, "bookingId" | "revision">): string {
  return job.revision === undefined ? job.bookingId : `${job.bookingId}-r${job.revision}`;
}

export function bookingNotificationJobId(job: BookingNotificationRef): string {
  return `${job.type}-${bookingNotificationEntityId(job)}`;
}

// Sem listener de 'error', um evento 'error' emitido pela conexão Redis
// subjacente (ex.: blip de rede num Redis gerenciado) derruba o processo
// inteiro -- EventEmitter relança 'error' sem handler registrado. Um
// handler aqui vira só log+Sentry, deixando o processo (web) de pé.
function logQueueError(queueName: string) {
  return (err: Error) => {
    logger({ queue: queueName }).error({ err }, "queue.connection_error");
    Sentry.captureException(err, { extra: { queue: queueName } });
  };
}

export const bookingNotifications = new Queue<BookingNotificationJob>("booking-notifications", { connection });
bookingNotifications.on("error", logQueueError("booking-notifications"));

export async function enqueueBookingNotification(job: BookingNotificationJob, delay = 0) {
  // BullMQ rejeita jobId com ":" (separador interno de chave no Redis).
  await bookingNotifications.add(job.type, job, { jobId: bookingNotificationJobId(job), delay, attempts: 5, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 500, removeOnFail: 1000 });
}

const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

/** Lembrete 24h antes do horário (imediato se já faltar menos que isso). */
export async function enqueueBookingReminder(booking: { id: string; startAt: Date; rescheduleCount: number }) {
  await enqueueBookingNotification(
    {
      bookingId: booking.id,
      type: "reminder",
      startAt: booking.startAt.toISOString(),
      revision: booking.rescheduleCount,
    },
    Math.max(0, booking.startAt.getTime() - Date.now() - REMINDER_LEAD_MS),
  );
}

/**
 * Tira da fila um job ainda não processado (ex.: o lembrete do horário
 * antigo). Job inexistente é no-op. Se o job estiver em execução o BullMQ
 * recusa a remoção e o erro sobe; quem chama trata como best-effort, já que
 * a checagem de startAt no worker (buildNotificationEmail) neutraliza o job.
 */
export async function removeBookingNotification(job: BookingNotificationRef) {
  const existing = await bookingNotifications.getJob(bookingNotificationJobId(job));
  await existing?.remove();
}

/**
 * Backstop para holds PENDING_PAYMENT expirados sem webhook do Stripe
 * (sessão nunca aberta, rede caiu, etc.) — job repetível, registrado uma
 * única vez no boot do worker (jobId fixo evita duplicar o schedule).
 */
export const bookingMaintenance = new Queue("booking-maintenance", { connection });
bookingMaintenance.on("error", logQueueError("booking-maintenance"));

export async function scheduleStaleHoldSweep() {
  await bookingMaintenance.add(
    "expire-stale-holds",
    {},
    { jobId: "expire-stale-holds", repeat: { every: 60_000 }, removeOnComplete: 10, removeOnFail: 10 },
  );
}

export type NotificationBooking = {
  id: string;
  status: string;
  rescheduleCount: number;
  startAt: Date;
  endAt: Date;
  customer: { email: string | null; locale: string | null };
  service: { name: string };
  organization: { name: string; defaultLocale: string; timezone: string };
};

export type NotificationEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string; contentType: string }[];
};

export type InvitationNotificationJob = {
  invitationId: string;
  organizationId: string;
  email: string;
  organizationName: string;
  inviteUrl: string;
  /** Locale da organização que convidou (defaultLocale) — o convidado ainda não tem User/locale próprio neste ponto. */
  locale: string;
};

/**
 * Convite de equipe é não-bloqueante (staff não está esperando na tela) e
 * merece retry como as notificações de booking — por isso vai pela mesma
 * infra de fila em vez de um envio síncrono direto (diferente de
 * reset de senha/verificação de e-mail em lib/auth.ts, que são
 * bloqueantes e enviadas inline).
 */
export const invitationNotifications = new Queue<InvitationNotificationJob>("invitation-notifications", { connection });
invitationNotifications.on("error", logQueueError("invitation-notifications"));

export async function enqueueInvitationEmail(job: InvitationNotificationJob) {
  await invitationNotifications.add("invite", job, {
    jobId: `invite-${job.invitationId}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}

export type QuoteRequestNotificationJob = { quoteRequestId: string };

/** E-mail pro staff avisando de um novo pedido de orçamento (categorias
 * sem horário fixo, ver lib/business-category.ts) — sem retry agressivo
 * como booking (não é crítico pro fluxo de pagamento), mas ainda merece
 * tentar de novo se o Resend falhar. */
export const quoteRequestNotifications = new Queue<QuoteRequestNotificationJob>("quote-request-notifications", { connection });
quoteRequestNotifications.on("error", logQueueError("quote-request-notifications"));

export async function enqueueQuoteRequestNotification(job: QuoteRequestNotificationJob) {
  await quoteRequestNotifications.add("notify", job, {
    jobId: `quote-request-${job.quoteRequestId}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}

/**
 * Varredura periódica (mesmo padrão de scheduleStaleHoldSweep) que avisa
 * owners cujo prazo de graça de 2FA expira em ~24h e ainda não ativaram —
 * job idempotente (jobId fixo), registrado uma vez no boot do worker.
 * A decisão de quem precisa do lembrete (e o registro de "já enviado")
 * fica em lib/services/member-service.ts, não aqui.
 */
export const mfaReminderMaintenance = new Queue("mfa-reminder-maintenance", { connection });
mfaReminderMaintenance.on("error", logQueueError("mfa-reminder-maintenance"));

export async function scheduleMfaReminderSweep() {
  await mfaReminderMaintenance.add(
    "sweep-mfa-reminders",
    {},
    { jobId: "sweep-mfa-reminders", repeat: { every: 60 * 60_000 }, removeOnComplete: 10, removeOnFail: 10 },
  );
}

/**
 * Varredura diária (mesmo padrão de scheduleMfaReminderSweep) que, por
 * tenant com `winback.enabled` nas regras (lib/rules/schemas/v2.ts), busca
 * clientes inativos com consentimento de marketing e enfileira um
 * lembrete cada — a decisão de quem é candidato fica em
 * lib/services/winback-service.ts, não aqui. Diário (não a cada hora
 * como o de 2FA) porque a unidade de configuração é em dias.
 */
export const winbackMaintenance = new Queue("winback-maintenance", { connection });
winbackMaintenance.on("error", logQueueError("winback-maintenance"));

export async function scheduleWinbackSweep() {
  await winbackMaintenance.add(
    "sweep-winback-candidates",
    {},
    { jobId: "sweep-winback-candidates", repeat: { every: 24 * 60 * 60_000 }, removeOnComplete: 10, removeOnFail: 10 },
  );
}

export type WinbackNotificationJob = { customerId: string };

/**
 * jobId determinístico por dia (não só por customerId) — se o sweep
 * rodasse duas vezes no mesmo dia por algum motivo (restart, replay),
 * BullMQ deduplica o enfileiramento em vez de mandar dois e-mails antes
 * que markWinbackNudgeSent tenha chance de registrar o primeiro envio.
 */
export const winbackNotifications = new Queue<WinbackNotificationJob>("winback-notifications", { connection });
winbackNotifications.on("error", logQueueError("winback-notifications"));

export async function enqueueWinbackNotification(job: WinbackNotificationJob) {
  const today = new Date().toISOString().slice(0, 10);
  await winbackNotifications.add("notify", job, {
    jobId: `winback-${job.customerId}-${today}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}

export type WaitlistNotificationJob = { waitlistEntryId: string };

export const waitlistNotifications = new Queue<WaitlistNotificationJob>("waitlist-notifications", { connection });
waitlistNotifications.on("error", logQueueError("waitlist-notifications"));

export async function enqueueWaitlistNotification(job: WaitlistNotificationJob) {
  await waitlistNotifications.add("notify", job, {
    // jobId fixo por entrada: se notifyMatchingWaitlistEntries for chamado
    // de novo pro mesmo cancelamento (retry de job, por exemplo), BullMQ
    // deduplica o enfileiramento em vez de mandar o e-mail duas vezes.
    jobId: `waitlist-notify-${job.waitlistEntryId}`,
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  });
}

/**
 * Varredura de manutenção (mesmo padrão de scheduleStaleHoldSweep) que
 * reverte entradas NOTIFIED cuja janela de reivindicação passou de volta
 * pra ACTIVE — a decisão de quais entradas fica em
 * lib/services/waitlist-service.ts. De hora em hora (não diário como
 * win-back): a janela de reivindicação é medida em horas, uma varredura
 * diária deixaria clientes com a notificação "presa" expirada por até um
 * dia antes de voltarem a concorrer pela próxima vaga.
 */
export const waitlistMaintenance = new Queue("waitlist-maintenance", { connection });
waitlistMaintenance.on("error", logQueueError("waitlist-maintenance"));

export async function scheduleWaitlistMaintenanceSweep() {
  await waitlistMaintenance.add(
    "expire-stale-waitlist-notifications",
    {},
    { jobId: "expire-stale-waitlist-notifications", repeat: { every: 60 * 60_000 }, removeOnComplete: 10, removeOnFail: 10 },
  );
}

/**
 * Chave de idempotência passada pro Resend (resend.emails.send(email, {
 * idempotencyKey })) — formato recomendado pela própria Resend,
 * "<event-type>/<entity-id>". Dado a MESMA chave + MESMO payload, o
 * Resend devolve a resposta original sem reenviar (dedupe server-side,
 * até 24h) — é o que protege contra o worker (attempts:5, backoff
 * exponencial) reenviar o mesmo e-mail se o processo crashar entre o
 * Resend aceitar o envio e o job ser marcado completed no BullMQ. jobId
 * determinístico (enqueueBookingNotification) evita duplicar o
 * ENFILEIRAMENTO; esta chave evita duplicar o ENVIO num retry do mesmo
 * job já enfileirado. Extraída aqui (não em worker/index.ts) pra ser
 * testável sem subir um Worker/Redis real, mesmo motivo de
 * buildNotificationEmail abaixo.
 */
export function buildNotificationIdempotencyKey(
  type: string,
  entityId: string,
): string {
  return `${type}/${entityId}`;
}

/**
 * Decide se e o que enviar para um job de notificação — extraído do worker
 * para ser testável sem subir um Worker/Redis real. Retorna null quando a
 * notificação deve ser suprimida (sem e-mail, sem status compatível).
 */
export function buildNotificationEmail(
  job: BookingNotificationJob,
  booking: NotificationBooking,
): NotificationEmail | null {
  if (!booking.customer.email) return null;
  // Job de um horário que não vale mais (reserva remarcada depois do enqueue).
  if (job.startAt && booking.startAt.toISOString() !== job.startAt) return null;
  // Lembrete de revisão antiga: cobre A->B->A, em que o startAt volta a bater
  // mas o job r0 não foi removido da fila (remoção é best-effort).
  if (job.type === "reminder" && job.revision !== undefined && job.revision < booking.rescheduleCount) {
    return null;
  }
  if (
    (job.type === "reminder" || job.type === "confirmation" || job.type === "rescheduled") &&
    booking.status !== "CONFIRMED"
  ) {
    return null;
  }

  const locale = booking.customer.locale ?? booking.organization.defaultLocale;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: booking.organization.timezone,
  }).format(booking.startAt);

  const t = getEmailTranslator(locale);
  const vars = { service: booking.service.name, organization: booking.organization.name, date };
  const key = `booking.${job.type}` as const;

  const { html, text } = renderBrandedEmail({
    preheader: t(`${key}.heading`),
    heading: t(`${key}.heading`),
    paragraphs: [t(`${key}.body`, vars)],
    footerNote: t("footer", { organization: booking.organization.name }),
  });

  // Anexo .ics só na confirmação — "adicionar ao calendário" é o que faz
  // sentido nesse momento; lembrete/cancelamento não criam/alteram evento.
  const attachments = job.type === "confirmation"
    ? [{
        filename: "reserva.ics",
        content: buildBookingIcs({
          uid: `booking-${booking.id}@bladiq.com`,
          summary: `${booking.service.name} — ${booking.organization.name}`,
          description: t(`${key}.body`, vars),
          location: booking.organization.name,
          startAt: booking.startAt,
          endAt: booking.endAt,
        }),
        contentType: "text/calendar; charset=utf-8; method=PUBLISH",
      }]
    : undefined;

  return { to: booking.customer.email, subject: t(`${key}.subject`, vars), html, text, attachments };
}
