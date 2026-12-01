import { inject } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * PrismaClient apontando para o Postgres efêmero do Testcontainers
 * (migrations já aplicadas pelo global setup).
 */
export function createTestPrismaClient() {
  const adapter = new PrismaPg({ connectionString: inject("databaseUrl") });
  return new PrismaClient({ adapter });
}

/**
 * Apaga só os claims de reembolso (`refund-request:refund-booking-<bookingId>-<valor>`,
 * ver requestRefund em lib/services/booking-refund-service.ts) das reservas das orgs
 * deste arquivo. Chamar ANTES de apagar as reservas.
 *
 * Nunca `startsWith: "refund-request:"` sozinho: os arquivos de teste rodam
 * em paralelo (pool forks) no mesmo Postgres, e o afterAll de um arquivo
 * apagava o claim PROCESSED de um teste ainda rodando em outro. O segundo
 * pedido de reembolso então conseguia um claim novo e chamava o Stripe de
 * novo (flake "refund duas vezes" / "dois refund simultâneos").
 */
export async function deleteRefundClaimsForOrgs(
  owner: PrismaClient,
  organizationIds: string[],
) {
  const bookings = await owner.booking.findMany({
    where: { organizationId: { in: organizationIds } },
    select: { id: true },
  });
  if (!bookings.length) return;
  await owner.stripeEvent.deleteMany({
    where: {
      OR: bookings.map(({ id }) => ({
        id: { startsWith: `refund-request:refund-booking-${id}-` },
      })),
    },
  });
}
