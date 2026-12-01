import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { db, runInTenantTransaction } from "@/lib/db";
import { CrossTenantWriteError, MissingTenantContextError, runWithPlatformScope, runWithTenant } from "@/lib/tenant-context";

/**
 * O client `db` e a transação com escopo contra um Postgres real, nos três
 * modos de contexto: sem contexto, de tenant e de plataforma. As regras de
 * reescrita de cada operação estão em tests/unit/tenant-scope.test.ts.
 */

const uid = () => randomUUID().slice(0, 8);
const orgA = { id: randomUUID(), slug: `scope-a-${uid()}` };
const orgB = { id: randomUUID(), slug: `scope-b-${uid()}` };

beforeAll(async () => {
  await prisma.organization.createMany({
    data: [
      { id: orgA.id, name: "Scope A", slug: orgA.slug },
      { id: orgB.id, name: "Scope B", slug: orgB.slug },
    ],
  });
  await runWithPlatformScope(async () => {
    await db.customer.create({ data: { organizationId: orgA.id, name: "Cliente de A" } });
    await db.customer.create({ data: { organizationId: orgB.id, name: "Cliente de B" } });
  });
});

afterAll(async () => {
  await runWithPlatformScope(() => db.customer.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } }));
  await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } });
  await prisma.$disconnect();
});

describe("sem contexto de tenant, model de tenant falha fechado", () => {
  test("a consulta é recusada e o erro diz qual model e operação foram tentados", async () => {
    await expect(db.customer.findMany()).rejects.toThrow(MissingTenantContextError);
    await expect(db.customer.findMany()).rejects.toThrow("Customer.findMany");
    await expect(db.booking.count()).rejects.toThrow("Booking.count");
  });

  test("a transação com escopo também recusa, citando o nome dela", async () => {
    await expect(runInTenantTransaction(async () => "nunca executa")).rejects.toThrow(MissingTenantContextError);
    await expect(runInTenantTransaction(async () => "nunca executa")).rejects.toThrow("runInTenantTransaction");
  });

  test("model que NÃO é de tenant (a própria organização) funciona sem contexto", async () => {
    expect(await db.organization.count({ where: { id: { in: [orgA.id, orgB.id] } } })).toBe(2);
  });
});

describe("runInTenantTransaction no contexto de um tenant", () => {
  test("enxerga só os dados do tenant, mesmo pedindo tudo", async () => {
    const names = await runWithTenant(orgA.id, () => runInTenantTransaction((tx) => tx.customer.findMany({ select: { name: true } })));
    expect(names.map((c) => c.name)).toEqual(["Cliente de A"]);
  });

  test("tentar gravar para outro tenant é bloqueado antes de chegar ao banco", async () => {
    await expect(
      runWithTenant(orgA.id, () => runInTenantTransaction((tx) => tx.customer.create({ data: { organizationId: orgB.id, name: "intruso" } }))),
    ).rejects.toThrow(CrossTenantWriteError);
    const intruders = await runWithPlatformScope(() => db.customer.count({ where: { name: "intruso" } }));
    expect(intruders).toBe(0);
  });

  test("gravar sem informar o negócio grava no tenant atual", async () => {
    // O tipo do Prisma exige organizationId; o escopo o injeta em tempo de execução, e é isso que se testa aqui (por isso o cast).
    const created = await runWithTenant(orgA.id, () => runInTenantTransaction((tx) => tx.customer.create({ data: { name: "Novo em A" } as never })));
    expect(created.organizationId).toBe(orgA.id);
    await runWithPlatformScope(() => db.customer.deleteMany({ where: { id: created.id } }));
  });
});

describe("o contexto que a transação ativa NO BANCO (a RLS lê estes dois parâmetros)", () => {
  const settingsInside = (run: <T>(work: () => Promise<T>) => Promise<T>) =>
    run(() =>
      runInTenantTransaction(async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ tenant: string | null; bypass: string | null }>>`
          select current_setting('app.tenant_id', true) as tenant, current_setting('app.bypass_rls', true) as bypass`;
        return row!;
      }),
    );

  test("no contexto de tenant: o banco recebe o id do tenant e o bypass DESLIGADO (a RLS vale)", async () => {
    expect(await settingsInside((work) => runWithTenant(orgA.id, work))).toEqual({ tenant: orgA.id, bypass: "off" });
    expect(await settingsInside((work) => runWithTenant(orgB.id, work))).toEqual({ tenant: orgB.id, bypass: "off" });
  });

  test("no escopo de plataforma: o bypass fica LIGADO, e só aí", async () => {
    const platform = await settingsInside((work) => runWithPlatformScope(work));
    expect(platform.bypass).toBe("on");
  });

  test("o contexto de um tenant não vaza para a transação seguinte (o parâmetro vale só dentro da transação)", async () => {
    await settingsInside((work) => runWithTenant(orgA.id, work));
    const [row] = await prisma.$queryRaw<Array<{ tenant: string | null; bypass: string | null }>>`
      select nullif(current_setting('app.tenant_id', true), '') as tenant, nullif(current_setting('app.bypass_rls', true), '') as bypass`;
    expect(row).toEqual({ tenant: null, bypass: null });
  });
});

describe("runInTenantTransaction no escopo de plataforma", () => {
  test("enxerga os dados de TODOS os tenants (é o modo explícito do superadmin e dos jobs)", async () => {
    const names = await runWithPlatformScope(() =>
      runInTenantTransaction((tx) => tx.customer.findMany({ where: { organizationId: { in: [orgA.id, orgB.id] } }, select: { name: true } })),
    );
    expect(names.map((c) => c.name).sort()).toEqual(["Cliente de A", "Cliente de B"]);
  });
});

describe("o client db no contexto de um tenant", () => {
  test("lê só o próprio tenant", async () => {
    expect((await runWithTenant(orgB.id, () => db.customer.findMany())).map((c) => c.name)).toEqual(["Cliente de B"]);
  });

  test("não consegue ler pelo id um registro de outro tenant (parece que não existe)", async () => {
    const [ofA] = await runWithTenant(orgA.id, () => db.customer.findMany());
    expect(await runWithTenant(orgB.id, () => db.customer.findUnique({ where: { id: ofA!.id } }))).toBeNull();
  });

  test("não consegue alterar nem apagar registros de outro tenant (afeta 0 linhas)", async () => {
    const [ofA] = await runWithTenant(orgA.id, () => db.customer.findMany());
    const updated = await runWithTenant(orgB.id, () => db.customer.updateMany({ where: { id: ofA!.id }, data: { name: "sequestrado" } }));
    const deleted = await runWithTenant(orgB.id, () => db.customer.deleteMany({ where: { id: ofA!.id } }));
    expect([updated.count, deleted.count]).toEqual([0, 0]);
    expect((await runWithTenant(orgA.id, () => db.customer.findUniqueOrThrow({ where: { id: ofA!.id } }))).name).toBe("Cliente de A");
  });
});
