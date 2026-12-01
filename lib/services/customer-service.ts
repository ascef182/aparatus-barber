import { db, runInTenantTransaction } from "@/lib/db";
import { requireTenantId, runWithPlatformScope } from "@/lib/tenant-context";
import { assertOwned } from "@/lib/authz";
import { destroyCloudinaryImages } from "@/lib/cloudinary";

export function getCustomerById(id: string) {
  return db.customer.findUnique({ where: { id } });
}

export type CustomerStatusFilter = "all" | "active" | "blocked";

export function listCustomers(
  search?: string,
  statusFilter: CustomerStatusFilter = "all",
) {
  return db.customer.findMany({
    where: {
      ...(search?.trim()
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" as const } },
              { email: { contains: search, mode: "insensitive" as const } },
              { phone: { contains: search } },
            ],
          }
        : {}),
      ...(statusFilter === "active" ? { isBlocked: false } : {}),
      ...(statusFilter === "blocked" ? { isBlocked: true } : {}),
    },
    orderBy: { createdAt: "desc" },
  });
}

export type CustomerStats = {
  totalSpentInCents: number;
  lastVisitAt: Date | null;
  nextAppointmentAt: Date | null;
};

/**
 * Total gasto, última visita e próximo horário por cliente — três `groupBy`
 * em vez de N+1 (uma query de agregação por cliente). Total gasto é sobre
 * TODAS as reservas (não só concluídas): pagamento recebido menos
 * reembolsado já reflete o que o cliente pagou de fato, independente do
 * status atual da reserva.
 */
export async function getCustomerStats(
  customerIds: string[],
): Promise<Map<string, CustomerStats>> {
  const stats = new Map<string, CustomerStats>();
  for (const id of customerIds)
    stats.set(id, {
      totalSpentInCents: 0,
      lastVisitAt: null,
      nextAppointmentAt: null,
    });
  if (!customerIds.length) return stats;

  const now = new Date();
  const [spend, lastVisit, nextAppointment] = await Promise.all([
    db.booking.groupBy({
      by: ["customerId"],
      where: { customerId: { in: customerIds } },
      _sum: { paymentReceivedInCents: true, refundedAmountInCents: true },
    }),
    db.booking.groupBy({
      by: ["customerId"],
      where: { customerId: { in: customerIds }, status: "COMPLETED" },
      _max: { endAt: true },
    }),
    db.booking.groupBy({
      by: ["customerId"],
      where: {
        customerId: { in: customerIds },
        status: "CONFIRMED",
        startAt: { gt: now },
      },
      _min: { startAt: true },
    }),
  ]);
  for (const row of spend) {
    stats.get(row.customerId)!.totalSpentInCents = Math.max(
      0,
      (row._sum.paymentReceivedInCents ?? 0) -
        (row._sum.refundedAmountInCents ?? 0),
    );
  }
  for (const row of lastVisit)
    stats.get(row.customerId)!.lastVisitAt = row._max.endAt;
  for (const row of nextAppointment)
    stats.get(row.customerId)!.nextAppointmentAt = row._min.startAt;
  return stats;
}

/**
 * Guest booking (sem conta): reusa o Customer pelo email quando houver,
 * senão cria um novo — o perfil é POR TENANT (white-label).
 *
 * Match por e-mail NÃO é prova de identidade — este caminho é público e
 * não autenticado (wizard de agendamento). Por isso nunca sobrescreve
 * nome/telefone já preenchidos de um cliente existente; só completa
 * campos vazios. Sem essa guarda, qualquer pessoa que soubesse o e-mail
 * de um cliente já cadastrado no tenant poderia reescrever seu nome e
 * telefone reais só criando uma nova reserva com esse e-mail.
 */
export async function findOrCreateGuestCustomer(data: {
  name: string;
  email?: string;
  phone?: string;
  locale?: string;
}) {
  if (data.email) {
    const existing = await db.customer.findFirst({
      where: {
        email: { equals: data.email, mode: "insensitive" },
        userId: null,
      },
    });
    if (existing) {
      const backfill: { name?: string; phone?: string } = {};
      if (!existing.phone && data.phone) backfill.phone = data.phone;
      if (!Object.keys(backfill).length) return existing;
      return db.customer.update({ where: { id: existing.id }, data: backfill });
    }
  }
  return db.customer.create({
    data: { ...data, organizationId: requireTenantId() },
  });
}

/** Texto que substitui o conteúdo das mensagens do titular eliminado (a conversa e os horários ficam, o conteúdo não). */
export const ERASED_MESSAGE_BODY = "[mensagem removida]";
/** Marca no lugar do id do usuário eliminado em mensagens e cancelamentos. */
export const ERASED_USER_MARKER = "ERASED";

/**
 * Direito à eliminação (LGPD, Art. 18, VI): remove ou anonimiza o que
 * identifica o usuário em TODOS os tenants onde ele é cliente (cross-tenant
 * por natureza, a solicitação é do usuário e não de um tenant, daí o platform
 * scope).
 *
 * - Cadastro (Customer): nome, e-mail, telefone, notas e tags viram vazio e o
 *   vínculo com o usuário (userId) é cortado.
 * - Reservas: continuam existindo (histórico e pagamento, retenção por
 *   obrigação legal, Art. 16, I; o prazo exato segue em revisão jurídica, ver
 *   docs/legal/revisao-lgpd-pendente.md), mas sem as anotações e o motivo de
 *   cancelamento, que são texto livre e podem identificar a pessoa.
 * - Mensagens com a equipe: o conteúdo é substituído, a estrutura fica.
 * - Fotos de referência das reservas: apagadas do banco E da Cloudinary
 *   (podem mostrar o rosto). Se a Cloudinary falhar, a eliminação INTEIRA é
 *   abortada antes de anonimizar qualquer coisa: o titular pode tentar de novo,
 *   em vez de ficar meio apagado sem como achar o resto (o vínculo userId é o
 *   que permite achar os registros).
 */
export async function eraseCustomersForUser(
  userId: string,
  deps: { destroyImages?: (publicIds: string[]) => Promise<void> } = {},
): Promise<{ organizationIds: string[] }> {
  const destroyImages = deps.destroyImages ?? destroyCloudinaryImages;
  return runWithPlatformScope(async () => {
    const customers = await db.customer.findMany({
      where: { userId },
      select: { id: true, organizationId: true },
    });
    if (!customers.length) return { organizationIds: [] };
    const customerIds = customers.map((c) => c.id);

    const attachments = await db.bookingAttachment.findMany({
      where: { booking: { customerId: { in: customerIds } } },
      select: { id: true, publicId: true },
    });
    await destroyImages(attachments.map((a) => a.publicId));

    await db.$transaction([
      db.bookingAttachment.deleteMany({ where: { id: { in: attachments.map((a) => a.id) } } }),
      db.booking.updateMany({
        where: { customerId: { in: customerIds } },
        data: { notes: null, cancellationReason: null },
      }),
      db.booking.updateMany({
        where: { customerId: { in: customerIds }, cancelledBy: userId },
        data: { cancelledBy: ERASED_USER_MARKER },
      }),
      db.message.updateMany({
        where: { conversation: { customerId: { in: customerIds } } },
        data: { body: ERASED_MESSAGE_BODY },
      }),
      db.message.updateMany({
        where: { conversation: { customerId: { in: customerIds } }, senderUserId: userId },
        data: { senderUserId: ERASED_USER_MARKER },
      }),
      db.customer.updateMany({
        where: { id: { in: customerIds } },
        data: {
          name: "ANONYMIZED",
          email: null,
          phone: null,
          notes: null,
          tags: [],
          userId: null,
          gdprErasedAt: new Date(),
        },
      }),
    ]);
    return {
      organizationIds: [...new Set(customers.map((c) => c.organizationId))],
    };
  });
}

/** Exportação de dados (GDPR): perfil + histórico de reservas em todos os tenants. */
export async function exportCustomerDataForUser(userId: string) {
  return runWithPlatformScope(() =>
    db.customer.findMany({
      where: { userId },
      include: {
        bookings: {
          select: {
            id: true,
            startAt: true,
            endAt: true,
            status: true,
            priceInCents: true,
            currency: true,
            paymentStatus: true,
            cancellationFeeInCents: true,
            createdAt: true,
            service: { select: { name: true } },
          },
        },
      },
    }),
  );
}

/** Cliente logado: um Customer por (organização, usuário). */
export async function findOrCreateCustomerForUser(user: {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
}) {
  const organizationId = requireTenantId();
  return runInTenantTransaction(async (tx) => {
    let primary = await tx.customer.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: user.id },
      },
    });

    const guests = user.emailVerified
      ? await tx.customer.findMany({
          where: {
            userId: null,
            email: { equals: user.email, mode: "insensitive" },
            gdprErasedAt: null,
          },
          orderBy: { createdAt: "asc" },
        })
      : [];

    if (!primary && guests.length) {
      primary = await tx.customer.update({
        where: { id: guests[0]!.id },
        data: { userId: user.id, name: user.name, email: user.email },
      });
      guests.shift();
    }
    if (!primary) {
      primary = await tx.customer.create({
        data: {
          organizationId,
          userId: user.id,
          name: user.name,
          email: user.email,
        },
      });
    }

    for (const duplicate of guests) {
      await tx.booking.updateMany({
        where: { customerId: duplicate.id },
        data: { customerId: primary.id },
      });

      const [primaryConversation, duplicateConversation] = await Promise.all([
        tx.conversation.findFirst({ where: { customerId: primary.id } }),
        tx.conversation.findFirst({ where: { customerId: duplicate.id } }),
      ]);
      if (duplicateConversation && primaryConversation) {
        await tx.message.updateMany({
          where: { conversationId: duplicateConversation.id },
          data: { conversationId: primaryConversation.id },
        });
        await tx.conversation.delete({
          where: { id: duplicateConversation.id },
        });
      } else if (duplicateConversation) {
        await tx.conversation.update({
          where: { id: duplicateConversation.id },
          data: { customerId: primary.id },
        });
      }

      const existingClaims = await tx.customerCoupon.findMany({
        where: { customerId: primary.id },
        select: { couponId: true },
      });
      const claimedCouponIds = existingClaims.map((claim) => claim.couponId);
      if (claimedCouponIds.length) {
        await tx.customerCoupon.deleteMany({
          where: {
            customerId: duplicate.id,
            couponId: { in: claimedCouponIds },
          },
        });
      }
      await tx.customerCoupon.updateMany({
        where: { customerId: duplicate.id },
        data: { customerId: primary.id },
      });
      await tx.customer.delete({ where: { id: duplicate.id } });
    }

    return primary;
  });
}

/** Update customer profile (contact info for this organization) — SÓ para o
 * próprio cliente (área de conta): a posse é revalidada aqui contra
 * expectedUserId, nunca assumida do caller. Edição de CRM pelo staff (RBAC
 * org-wide) é um caminho separado, ver manage-operations.ts's updateCustomer. */
export async function updateCustomerProfile(
  customerId: string,
  expectedUserId: string,
  data: { name?: string; email?: string | null; phone?: string | null },
) {
  const existing = await db.customer.findUnique({ where: { id: customerId } });
  assertOwned(existing, "userId", expectedUserId, "Cliente não encontrado.");
  return db.customer.update({
    where: { id: customerId },
    data,
  });
}
