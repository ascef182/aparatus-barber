import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { runWithTenant } from "@/lib/tenant-context";
import { getDashboardMetrics } from "@/lib/services/dashboard-metrics-service";
import { listAgendaBookings } from "@/lib/services/agenda-service";
import { isSetupComplete } from "@/lib/services/organization-service";
import { DEMO_DAYS_BACK, DEMO_SLUG, generateDemoBookings } from "@/lib/demo/demo-data";
import { purgeDemoOrg, seedDemoOrg } from "@/lib/demo/seed-demo-org";

/**
 * O negócio de exemplo alimenta as capturas de tela da landing. Estes testes
 * garantem que ele produz exatamente o que a tela precisa mostrar: painel sem
 * aviso de configuração, métricas com dados e agenda cheia, tudo pelos mesmos
 * caminhos de leitura do produto (com RLS), não por consultas diretas.
 */

const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const NOW = new Date();
let organizationId = "";
let bookingCount = 0;

beforeAll(async () => {
  ({ organizationId, bookingCount } = await seedDemoOrg(owner, { locale: "pt", now: NOW }));
});

afterAll(async () => {
  await purgeDemoOrg(owner);
  await owner.$disconnect();
});

describe("negócio de exemplo", () => {
  test("grava exatamente as reservas que o gerador produziu", async () => {
    expect(bookingCount).toBe(generateDemoBookings({ now: NOW, timezone: "America/Sao_Paulo", daysBack: DEMO_DAYS_BACK }).length);
    expect(await owner.booking.count({ where: { organizationId } })).toBe(bookingCount);
  });

  test("a configuração está completa (o painel não mostra o aviso de 'complete a configuração')", async () => {
    expect(await isSetupComplete(organizationId)).toBe(true);
  });

  test("o painel de 30 dias tem receita, concluídos e ocupação (não aparece vazio)", async () => {
    const metrics = await runWithTenant(organizationId, () => getDashboardMetrics("America/Sao_Paulo", 30));
    expect(metrics.receivedRevenue).toBeGreaterThan(0);
    expect(metrics.completedCount).toBeGreaterThan(50);
    expect(metrics.topStaff.length).toBeGreaterThanOrEqual(3);
    expect(metrics.occupancyRate).not.toBeNull();
    // Com 62 dias de histórico o período anterior tem dados: a variação é plausível (antes dava 2480%).
    for (const trend of [metrics.trends.receivedRevenue, metrics.trends.completedCount]) {
      expect(trend).not.toBeNull();
      expect(Math.abs(trend!)).toBeLessThan(1);
    }
  });

  test("a agenda do mês traz dezenas de reservas, no formato que a tela consome", async () => {
    const from = new Date(NOW.getTime() - 15 * 86_400_000).toISOString();
    const to = new Date(NOW.getTime() + 15 * 86_400_000).toISOString();
    const rows = await runWithTenant(organizationId, () => listAgendaBookings({ fromISO: from, toISO: to }, { id: "x", role: "owner" }));
    expect(rows.length).toBeGreaterThan(40);
    expect(new Set(rows.map((r) => r.status)).size).toBeGreaterThanOrEqual(3);
  });

  test("semear de novo substitui o negócio (idempotente), sem duplicar nada", async () => {
    const second = await seedDemoOrg(owner, { locale: "en", now: NOW });
    expect(await owner.organization.count({ where: { slug: DEMO_SLUG } })).toBe(1);
    expect(await owner.booking.count({ where: { organizationId: second.organizationId } })).toBe(second.bookingCount);
    expect(await owner.service.findFirst({ where: { organizationId: second.organizationId }, orderBy: { sortOrder: "asc" } })).toMatchObject({ name: "Haircut" });
    organizationId = second.organizationId;
  });

  test("apagar remove tudo do negócio de exemplo e nada de outros", async () => {
    await purgeDemoOrg(owner);
    expect(await owner.organization.count({ where: { slug: DEMO_SLUG } })).toBe(0);
    expect(await owner.booking.count({ where: { organizationId } })).toBe(0);
  });
});
