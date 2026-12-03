import "dotenv/config";
import * as Sentry from "@sentry/node";
import { Worker } from "bullmq";
import { Resend } from "resend";
import {
  getBookingForNotification,
  expireStaleHolds,
} from "@/lib/services/booking-service";
import { getQuoteRequestForNotification } from "@/lib/services/quote-request-service";
import {
  getOwnerEmail,
  listMembersNeedingMfaReminder,
  markMfaReminderSent,
} from "@/lib/services/member-service";
import {
  getCustomerForWinbackNotification,
  markWinbackNudgeSent,
  sweepWinbackCandidates,
} from "@/lib/services/winback-service";
import {
  expireStaleWaitlistNotifications,
  getWaitlistEntryForNotification,
} from "@/lib/services/waitlist-service";
import {
  bookingNotificationEntityId,
  buildNotificationEmail,
  buildNotificationIdempotencyKey,
  enqueueBookingNotification,
  enqueueWinbackNotification,
  scheduleStaleHoldSweep,
  scheduleMfaReminderSweep,
  scheduleWinbackSweep,
  scheduleWaitlistMaintenanceSweep,
} from "@/lib/notifications";
import type {
  BookingNotificationJob,
  InvitationNotificationJob,
  QuoteRequestNotificationJob,
  WinbackNotificationJob,
  WaitlistNotificationJob,
} from "@/lib/notifications";
import { createWaitlistClaimToken } from "@/lib/waitlist-claim-token";
import { getTenantUrl } from "@/lib/tenant-host";
import { getEmailTranslator } from "@/lib/email-translations";
import { renderBrandedEmail } from "@/lib/email-template";
import { recordNotificationLog } from "@/lib/services/notification-log-service";
import { logger } from "@/lib/logger";
import { assertRuntimeEnv } from "@/lib/env";
import { enforceRuntimeDbSecurity } from "@/lib/ops/enforce-runtime-db-security";
import { sanitizeSentryEvent } from "@/lib/error-sanitizer";
import { classifyError } from "@/lib/error-taxonomy";
import { redisConnection as connection } from "@/lib/redis-connection";

/**
 * docs/DEPLOYMENT.md é explícito: web e worker são dois processos de longa
 * duração separados, nunca compartilhando runtime -- o worker mantém uma
 * conexão Redis/BullMQ persistente que uma function serverless (sem
 * long-running process, recicla o runtime entre invocações) não consegue
 * sustentar. A suspeita de causa raiz mais provável por trás dos sintomas de
 * produção (BLADIQ-9/BLADIQ-A, confirmações/lembretes nunca enviados) é
 * justamente o worker nunca ter sido deployado como processo persistente.
 * Essa checagem não resolve a infraestrutura real (fora do alcance desta
 * sessão), mas transforma um deploy serverless silenciosamente quebrado em
 * uma falha imediata e explícita, em vez de um processo que "sobe" e nunca
 * processa nada.
 */
function assertNotServerless() {
  const serverlessMarker = process.env.VERCEL ?? process.env.AWS_LAMBDA_FUNCTION_NAME;
  if (serverlessMarker) {
    throw new Error(
      "worker/index.ts não pode rodar num runtime serverless (detectado via " +
        `${process.env.VERCEL ? "VERCEL" : "AWS_LAMBDA_FUNCTION_NAME"}). ` +
        "O worker precisa de um processo persistente de longa duração com conexão Redis/BullMQ " +
        "mantida entre jobs -- ver docs/DEPLOYMENT.md, seção 'Process model: web vs worker'.",
    );
  }
}

assertNotServerless();
assertRuntimeEnv("worker");
await enforceRuntimeDbSecurity();

// Processo separado do web — precisa do próprio Sentry.init (não passa
// pela instrumentação do Next.js). dsn ausente = no-op seguro. Mesmo
// beforeSend do server/edge/client (sentry.*.config.ts) — sem isso, os 7
// call sites de Sentry.captureException deste arquivo mandavam o erro cru
// (nenhum dos 13 do projeto no total sanitizava antes da Sprint 5, exceto
// lib/safe-action.ts).
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 0.1,
  beforeSend: (event, hint) => {
    event.tags = { ...event.tags, errorCategory: classifyError(hint.originalException) };
    return sanitizeSentryEvent(event);
  },
});

logger({}).info(
  { queues: ["booking-notifications", "booking-maintenance", "invitation-notifications", "quote-request-notifications", "mfa-reminder-maintenance", "winback-maintenance", "winback-notifications", "waitlist-maintenance", "waitlist-notifications"] },
  "worker.starting",
);

const from = process.env.EMAIL_FROM ?? "Bladiq <bookings@bladiq.com>";

// Sem listener de 'error', um evento 'error' emitido pela conexão Redis
// subjacente (ex.: blip de rede num Redis gerenciado) derruba o processo
// inteiro -- EventEmitter relança 'error' sem handler registrado. Um
// handler aqui vira só log+Sentry, deixando o worker de pé.
function logWorkerError(queueName: string) {
  return (err: Error) => {
    logger({ queue: queueName }).error({ err }, "worker.connection_error");
    Sentry.captureException(err, { extra: { queue: queueName } });
  };
}
// Construído sob demanda: o Resend SDK lança no construtor se a API key
// estiver ausente/vazia, o que derrubaria o worker inteiro no boot.
function getResend() {
  return new Resend(process.env.RESEND_API_KEY);
}

// Resend v3+ retorna `{ data, error }` em vez de lançar em erro de API
// (domínio não verificado, remetente inválido, etc.) — sem checar `error`
// aqui, o job do BullMQ é marcado `completed` mesmo quando o e-mail nunca
// saiu de verdade. `recordNotificationLog` grava o resultado (sucesso ou
// falha) pra auditoria, e o `errorMessage` fica visível pra debug.
async function sendAndLog(params: {
  organizationId: string;
  type: string;
  recipient: string;
  idempotencyKey: string;
  email: Parameters<ReturnType<typeof getResend>["emails"]["send"]>[0];
}) {
  const { organizationId, type, recipient, idempotencyKey, email } = params;
  const { error } = await getResend().emails.send(email, { idempotencyKey });
  await recordNotificationLog({
    organizationId,
    type,
    recipient,
    status: error ? "FAILED" : "ACCEPTED",
    errorMessage: error?.message,
  });
  if (error) throw new Error(`Resend rejected notification: ${error.message}`);
}

const notificationsWorker = new Worker<BookingNotificationJob>(
  "booking-notifications",
  async (job) => {
    const booking = await getBookingForNotification(job.data.bookingId);
    if (!booking) return;
    const email = buildNotificationEmail(job.data, booking);
    if (!email) return;
    await sendAndLog({
      organizationId: booking.organizationId,
      type: `booking.${job.data.type}`,
      recipient: email.to,
      idempotencyKey: buildNotificationIdempotencyKey(`booking.${job.data.type}`, bookingNotificationEntityId(job.data)),
      email: { from, ...email },
    });
  },
  { connection, concurrency: 10 },
);

notificationsWorker.on("completed", (job) => {
  logger({
    jobId: job.id,
    queue: "booking-notifications",
    attemptNumber: job.attemptsMade,
  }).info({}, "job.completed");
});
notificationsWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "booking-notifications",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
notificationsWorker.on("error", logWorkerError("booking-notifications"));

const maintenanceWorker = new Worker(
  "booking-maintenance",
  async () => {
    const expiredIds = await expireStaleHolds();
    for (const bookingId of expiredIds) {
      await enqueueBookingNotification({ bookingId, type: "expired" });
    }
  },
  { connection, concurrency: 1 },
);

maintenanceWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "booking-maintenance",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
maintenanceWorker.on("error", logWorkerError("booking-maintenance"));

const invitationsWorker = new Worker<InvitationNotificationJob>(
  "invitation-notifications",
  async (job) => {
    const t = getEmailTranslator(job.data.locale);
    const vars = { organization: job.data.organizationName };
    const { html, text } = renderBrandedEmail({
      preheader: t("invitation.heading"),
      heading: t("invitation.heading"),
      paragraphs: [t("invitation.body", vars)],
      ctaLabel: t("invitation.cta"),
      ctaUrl: job.data.inviteUrl,
      footerNote: t("footer", vars),
    });
    await sendAndLog({
      organizationId: job.data.organizationId,
      type: "invitation.invite",
      recipient: job.data.email,
      idempotencyKey: buildNotificationIdempotencyKey("invitation.invite", job.data.invitationId),
      email: {
        from,
        to: job.data.email,
        subject: t("invitation.subject", vars),
        html,
        text,
      },
    });
  },
  { connection, concurrency: 10 },
);

invitationsWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "invitation-notifications",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
invitationsWorker.on("error", logWorkerError("invitation-notifications"));

const quoteRequestsWorker = new Worker<QuoteRequestNotificationJob>(
  "quote-request-notifications",
  async (job) => {
    const quoteRequest = await getQuoteRequestForNotification(
      job.data.quoteRequestId,
    );
    if (!quoteRequest) return;
    const ownerEmail = await getOwnerEmail(quoteRequest.organizationId);
    if (!ownerEmail) return;

    const t = getEmailTranslator(quoteRequest.organization.defaultLocale);
    const contact = [quoteRequest.customerEmail, quoteRequest.customerPhone]
      .filter(Boolean)
      .join(" · ");
    const vars = {
      name: quoteRequest.customerName,
      organization: quoteRequest.organization.name,
      message: quoteRequest.message,
      contact,
    };
    const { html, text } = renderBrandedEmail({
      preheader: t("quoteRequest.heading"),
      heading: t("quoteRequest.heading"),
      paragraphs: [t("quoteRequest.body", vars)],
      footerNote: t("footer", { organization: quoteRequest.organization.name }),
    });
    await sendAndLog({
      organizationId: quoteRequest.organizationId,
      type: "quoteRequest.notify",
      recipient: ownerEmail,
      idempotencyKey: buildNotificationIdempotencyKey("quoteRequest.notify", job.data.quoteRequestId),
      email: {
        from,
        to: ownerEmail,
        subject: t("quoteRequest.subject", vars),
        html,
        text,
      },
    });
  },
  { connection, concurrency: 10 },
);

quoteRequestsWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "quote-request-notifications",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
quoteRequestsWorker.on("error", logWorkerError("quote-request-notifications"));

// Lembrete de 2FA: 1x por hora, checa quem entrou na janela de 24h antes do
// prazo de graça expirar (ver lib/services/member-service.ts) e nunca
// recebeu o lembrete. Envio inline (não via fila própria de e-mail) — baixo
// volume esperado (só owners sem 2FA perto do prazo), e markMfaReminderSent
// já garante idempotência mesmo se o job repetir num crash a meio caminho.
const mfaReminderWorker = new Worker(
  "mfa-reminder-maintenance",
  async () => {
    const members = await listMembersNeedingMfaReminder();
    for (const member of members) {
      const t = getEmailTranslator(member.user.locale);
      const deadline = member.mfaGracePeriodEndsAt!;
      const date = new Intl.DateTimeFormat(member.user.locale ?? "pt", {
        dateStyle: "full",
        timeStyle: "short",
      }).format(deadline);
      const vars = { organization: member.organization.name, date };
      const { html, text } = renderBrandedEmail({
        preheader: t("mfaGracePeriodReminder.heading"),
        heading: t("mfaGracePeriodReminder.heading"),
        paragraphs: [t("mfaGracePeriodReminder.body", vars)],
        footerNote: t("footer", vars),
      });
      try {
        await sendAndLog({
          organizationId: member.organizationId,
          type: "mfaReminder",
          recipient: member.user.email,
          idempotencyKey: buildNotificationIdempotencyKey("mfaReminder", member.id),
          email: {
            from,
            to: member.user.email,
            subject: t("mfaGracePeriodReminder.subject", vars),
            html,
            text,
          },
        });
        // Só marca como enviado se o Resend confirmou — senão a próxima
        // varredura tenta de novo em vez de suprimir o lembrete pra sempre.
        await markMfaReminderSent(member.id);
      } catch (err) {
        logger({ memberId: member.id }).error(
          { err },
          "mfa_reminder.send_failed",
        );
        Sentry.captureException(err, { extra: { memberId: member.id } });
      }
    }
  },
  { connection, concurrency: 1 },
);

mfaReminderWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "mfa-reminder-maintenance",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
mfaReminderWorker.on("error", logWorkerError("mfa-reminder-maintenance"));

// Varredura diária de win-back: por tenant com winback.enabled, enfileira
// um job de notificação por candidato (a decisão de quem é candidato fica
// em lib/services/winback-service.ts). Concurrency 1 — mesma razão do
// booking-maintenance, é uma varredura de manutenção, não um pico de carga.
const winbackMaintenanceWorker = new Worker(
  "winback-maintenance",
  async () => {
    const candidates = await sweepWinbackCandidates();
    for (const candidate of candidates) {
      await enqueueWinbackNotification({ customerId: candidate.customerId });
    }
  },
  { connection, concurrency: 1 },
);

winbackMaintenanceWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "winback-maintenance",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
winbackMaintenanceWorker.on("error", logWorkerError("winback-maintenance"));

// Envio do lembrete de win-back — só marca markWinbackNudgeSent após o
// Resend confirmar (mesmo padrão do mfaReminderWorker): se o processo
// crashar entre o envio e a marcação, a PRÓXIMA varredura tenta de novo em
// vez de suprimir o lembrete pra sempre (o jobId determinístico por dia em
// enqueueWinbackNotification evita duplicar o ENFILEIRAMENTO no mesmo dia).
const winbackNotificationsWorker = new Worker<WinbackNotificationJob>(
  "winback-notifications",
  async (job) => {
    const customer = await getCustomerForWinbackNotification(
      job.data.customerId,
    );
    if (!customer?.email) return;

    const locale = customer.locale ?? customer.organization.defaultLocale;
    const t = getEmailTranslator(locale);
    const vars = { organization: customer.organization.name };
    const { html, text } = renderBrandedEmail({
      preheader: t("customerWinback.heading"),
      heading: t("customerWinback.heading"),
      paragraphs: [t("customerWinback.body", vars)],
      footerNote: t("footer", vars),
    });
    await sendAndLog({
      organizationId: customer.organizationId,
      type: "customer.winback",
      recipient: customer.email,
      idempotencyKey: buildNotificationIdempotencyKey(
        "customer.winback",
        `${customer.id}-${new Date().toISOString().slice(0, 10)}`,
      ),
      email: {
        from,
        to: customer.email,
        subject: t("customerWinback.subject", vars),
        html,
        text,
      },
    });
    await markWinbackNudgeSent(customer.id);
  },
  { connection, concurrency: 10 },
);

winbackNotificationsWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "winback-notifications",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
winbackNotificationsWorker.on("error", logWorkerError("winback-notifications"));

// Varredura de manutenção: NOTIFIED cuja janela passou volta pra ACTIVE
// (a decisão de quais fica em lib/services/waitlist-service.ts).
const waitlistMaintenanceWorker = new Worker(
  "waitlist-maintenance",
  async () => {
    await expireStaleWaitlistNotifications();
  },
  { connection, concurrency: 1 },
);

waitlistMaintenanceWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "waitlist-maintenance",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
waitlistMaintenanceWorker.on("error", logWorkerError("waitlist-maintenance"));

// Avisa o cliente que um horário compatível abriu. Link de reivindicação:
// cliente com conta vai pra área de conta (/account/waitlist); convidado
// (sem userId no Customer) recebe um link com token assinado
// (lib/waitlist-claim-token.ts) que não exige login — a prova de posse é
// o token, não uma sessão.
const waitlistNotificationsWorker = new Worker<WaitlistNotificationJob>(
  "waitlist-notifications",
  async (job) => {
    const entry = await getWaitlistEntryForNotification(
      job.data.waitlistEntryId,
    );
    if (!entry || entry.status !== "NOTIFIED" || !entry.customer.email) return;

    const locale = entry.customer.locale ?? entry.organization.defaultLocale;
    const t = getEmailTranslator(locale);
    const date = new Intl.DateTimeFormat(locale, {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: entry.organization.timezone,
    }).format(entry.offeredStartAt ?? new Date());
    const expiresAtMs = entry.notifyExpiresAt?.getTime() ?? Date.now();

    const claimUrl = entry.customer.userId
      ? getTenantUrl(entry.organization.slug, "/account/waitlist")
      : getTenantUrl(
          entry.organization.slug,
          `/waitlist/claim?entry=${entry.id}&expires=${expiresAtMs}&token=${createWaitlistClaimToken(entry.id, expiresAtMs)}`,
        );

    const vars = {
      service: entry.service.name,
      organization: entry.organization.name,
      date,
    };
    const { html, text } = renderBrandedEmail({
      preheader: t("waitlist.notified.heading"),
      heading: t("waitlist.notified.heading"),
      paragraphs: [t("waitlist.notified.body", vars)],
      ctaLabel: t("waitlist.notified.cta"),
      ctaUrl: claimUrl,
      footerNote: t("footer", { organization: entry.organization.name }),
    });
    await sendAndLog({
      organizationId: entry.organizationId,
      type: "waitlist.notified",
      recipient: entry.customer.email,
      idempotencyKey: buildNotificationIdempotencyKey(
        "waitlist.notified",
        `${entry.id}-${entry.notifiedAt?.getTime() ?? 0}`,
      ),
      email: {
        from,
        to: entry.customer.email,
        subject: t("waitlist.notified.subject", vars),
        html,
        text,
      },
    });
  },
  { connection, concurrency: 10 },
);

waitlistNotificationsWorker.on("failed", (job, err) => {
  logger({
    jobId: job?.id,
    queue: "waitlist-notifications",
    attemptNumber: job?.attemptsMade,
  }).error({ err }, "job.failed");
  Sentry.captureException(err);
});
waitlistNotificationsWorker.on("error", logWorkerError("waitlist-notifications"));

scheduleStaleHoldSweep();
scheduleMfaReminderSweep();
scheduleWinbackSweep();
scheduleWaitlistMaintenanceSweep();

logger({}).info({}, "worker.ready");

/**
 * Sem isso, um deploy/restart (SIGTERM do orquestrador — Railway, Docker,
 * k8s todos mandam SIGTERM antes de um SIGKILL forçado) mata o processo
 * NO MEIO de um job em andamento (ex.: já chamou resend.emails.send() mas
 * ainda não voltou) em vez de esperar terminar. Worker.close() do BullMQ
 * para de puxar job novo e aguarda o(s) em andamento até o timeout antes
 * de fechar a conexão — reduz (não substitui, ver buildNotificationIdempotencyKey)
 * quantas vezes um job fica "active" órfão no Redis até o stalled-job
 * detection do BullMQ liberar ele pra um retry.
 */
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger({ signal }).info({}, "worker.shutting_down");
  await Promise.allSettled([
    notificationsWorker.close(),
    maintenanceWorker.close(),
    invitationsWorker.close(),
    quoteRequestsWorker.close(),
    mfaReminderWorker.close(),
    winbackMaintenanceWorker.close(),
    winbackNotificationsWorker.close(),
    waitlistMaintenanceWorker.close(),
    waitlistNotificationsWorker.close(),
  ]);
  logger({ signal }).info({}, "worker.shutdown_complete");
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
