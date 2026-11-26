import { db } from "@/lib/db";

/**
 * Métricas de waitlist via Prisma puro — não existe SDK de analytics neste
 * projeto (ver dashboard-metrics-service.ts), então "vagas recuperadas" e
 * "taxa de conversão" são sempre calculadas on-demand, nunca armazenadas
 * num contador separado que poderia dessincronizar da fonte real
 * (WaitlistEntry/Booking).
 */
export async function getWaitlistMetrics(range: { from: Date; to: Date }) {
  const [slotsRecovered, statusCounts] = await Promise.all([
    db.booking.count({
      where: {
        source: "WAITLIST",
        status: { not: "CANCELLED" },
        createdAt: { gte: range.from, lt: range.to },
      },
    }),
    db.waitlistEntry.groupBy({
      by: ["status"],
      where: { createdAt: { gte: range.from, lt: range.to } },
      _count: { _all: true },
    }),
  ]);

  const notified = statusCounts
    .filter((row) => row.status === "NOTIFIED" || row.status === "CLAIMED" || row.status === "EXPIRED")
    .reduce((sum, row) => sum + row._count._all, 0);
  const claimed = statusCounts.find((row) => row.status === "CLAIMED")?._count._all ?? 0;

  return {
    slotsRecovered,
    notified,
    claimed,
    conversionRate: notified > 0 ? claimed / notified : null,
  };
}
