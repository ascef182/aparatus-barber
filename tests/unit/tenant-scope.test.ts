import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { CrossTenantWriteError } from "@/lib/tenant-context";
import { assertNoForeignOrgId, scopeArgs, TENANT_MODELS, UNIQUE_WHERE_OPS, WHERE_OPS } from "@/lib/tenant-scope";

/**
 * A camada de APLICAÇÃO do isolamento entre tenants: como cada operação do
 * Prisma é reescrita para só ler e só escrever dados do próprio tenant. No
 * banco existe um segundo muro (a RLS do Postgres), que esconderia a falta
 * deste primeiro; por isso é testado direto, sem banco. Cada operação do
 * Prisma que aceita filtro ou dado precisa estar numa das listas, senão
 * passaria SEM escopo.
 */

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const run = (operation: string, args: unknown, organizationId = ORG) => scopeArgs("Booking", operation, args, organizationId) as Record<string, unknown>;

describe("as listas de operações", () => {
  test("operações com filtro composto", () => {
    expect([...WHERE_OPS].sort()).toEqual(
      ["aggregate", "count", "deleteMany", "findFirst", "findFirstOrThrow", "findMany", "groupBy", "updateMany", "updateManyAndReturn"].sort(),
    );
  });
  test("operações com filtro único", () => {
    expect([...UNIQUE_WHERE_OPS].sort()).toEqual(["delete", "findUnique", "findUniqueOrThrow", "update", "upsert"].sort());
  });
  test("nenhuma operação está nas duas listas", () => {
    expect([...WHERE_OPS].filter((op) => UNIQUE_WHERE_OPS.has(op))).toEqual([]);
  });
});

describe("leituras e escritas em lote: o filtro vira (filtro original E organizationId)", () => {
  test.each([...WHERE_OPS])("%s sem filtro recebe só o filtro do tenant", (operation) => {
    expect(run(operation, {})).toEqual({ where: { AND: [{}, { organizationId: ORG }] } });
    expect(run(operation, undefined)).toEqual({ where: { AND: [{}, { organizationId: ORG }] } });
  });

  test.each([...WHERE_OPS])("%s preserva o filtro original do chamador dentro do AND", (operation) => {
    expect(run(operation, { where: { status: "CONFIRMED" } })).toEqual({ where: { AND: [{ status: "CONFIRMED" }, { organizationId: ORG }] } });
  });

  test("filtro do chamador com OUTRO organizationId não amplia o acesso: continua exigindo o do tenant", () => {
    expect(run("findMany", { where: { organizationId: OTHER } })).toEqual({
      where: { AND: [{ organizationId: OTHER }, { organizationId: ORG }] },
    });
  });

  test("os demais campos dos argumentos (select, orderBy, take) passam intactos", () => {
    expect(run("findMany", { where: { a: 1 }, orderBy: { startAt: "asc" }, take: 5, select: { id: true } })).toMatchObject({
      orderBy: { startAt: "asc" }, take: 5, select: { id: true },
    });
  });
});

describe("operações de registro único: organizationId é imposto no filtro e não pode ser trocado pelo chamador", () => {
  test.each(["findUnique", "findUniqueOrThrow", "update", "delete"])("%s acrescenta organizationId ao filtro e nada mais (nenhum create ou data inventado)", (operation) => {
    expect(run(operation, { where: { id: "b1" } })).toStrictEqual({ where: { id: "b1", organizationId: ORG } });
  });

  test("um organizationId de OUTRO tenant no filtro é sobrescrito pelo do tenant atual", () => {
    expect(run("findUnique", { where: { id: "b1", organizationId: OTHER } })).toMatchObject({ where: { id: "b1", organizationId: ORG } });
    expect(run("delete", { where: { id: "b1", organizationId: OTHER } })).toMatchObject({ where: { id: "b1", organizationId: ORG } });
  });

  test("upsert impõe organizationId no filtro E no create", () => {
    expect(run("upsert", { where: { id: "b1" }, create: { name: "x" }, update: { name: "y" } })).toMatchObject({
      where: { id: "b1", organizationId: ORG },
      create: { name: "x", organizationId: ORG },
      update: { name: "y" },
    });
  });

  test("upsert cujo create aponta para OUTRO tenant é bloqueado", () => {
    expect(() => run("upsert", { where: { id: "b1" }, create: { organizationId: OTHER } })).toThrow(CrossTenantWriteError);
    expect(() => run("upsert", { where: { id: "b1" }, create: { organizationId: OTHER } })).toThrow("Booking.upsert");
  });

  test("upsert cujo UPDATE tenta mover o registro para OUTRO tenant é bloqueado", () => {
    const args = { where: { id: "b1" }, create: { name: "x" }, update: { organizationId: OTHER } };
    expect(() => run("upsert", args)).toThrow(CrossTenantWriteError);
    expect(() => run("upsert", args)).toThrow("Booking.upsert");
  });

  test("upsert cujo update traz o organizationId certo, ou nenhum, passa", () => {
    expect(() => run("upsert", { where: { id: "b1" }, create: {}, update: { organizationId: ORG } })).not.toThrow();
    expect(() => run("upsert", { where: { id: "b1" }, create: {}, update: { name: "y" } })).not.toThrow();
  });

  test("upsert cujo create já traz o organizationId certo passa", () => {
    expect(run("upsert", { where: { id: "b1" }, create: { organizationId: ORG } })).toMatchObject({ create: { organizationId: ORG } });
  });
});

describe("create e createMany: organizationId é imposto no dado", () => {
  test("create acrescenta organizationId, mesmo sem dado", () => {
    expect(run("create", { data: { name: "x" } })).toEqual({ data: { name: "x", organizationId: ORG } });
    expect(run("create", {})).toEqual({ data: { organizationId: ORG } });
  });

  test("create com organizationId de OUTRO tenant é bloqueado, com o nome da operação na mensagem", () => {
    expect(() => run("create", { data: { organizationId: OTHER } })).toThrow(CrossTenantWriteError);
    expect(() => run("create", { data: { organizationId: OTHER } })).toThrow("Tentativa de escrita cross-tenant bloqueada: Booking.create");
  });

  test("create com o organizationId do próprio tenant passa", () => {
    expect(run("create", { data: { organizationId: ORG, name: "x" } })).toEqual({ data: { organizationId: ORG, name: "x" } });
  });

  test.each(["createMany", "createManyAndReturn"])("%s acrescenta organizationId a CADA linha", (operation) => {
    expect(run(operation, { data: [{ name: "a" }, { name: "b" }] })).toEqual({
      data: [{ name: "a", organizationId: ORG }, { name: "b", organizationId: ORG }],
    });
  });

  test.each(["createMany", "createManyAndReturn"])("%s com UMA linha fora do tenant bloqueia o lote inteiro", (operation) => {
    expect(() => run(operation, { data: [{ name: "a" }, { name: "b", organizationId: OTHER }] })).toThrow(CrossTenantWriteError);
    expect(() => run(operation, { data: [{ organizationId: OTHER }, { name: "ok" }] })).toThrow(`Booking.${operation}`);
  });

  test.each(["createMany", "createManyAndReturn"])("%s aceita dado único (não lista) e sem dado nenhum", (operation) => {
    expect(run(operation, { data: { name: "a" } })).toEqual({ data: [{ name: "a", organizationId: ORG }] });
    expect(run(operation, {})).toEqual({ data: [] });
  });
});

describe("escritas não podem mover um registro para outro tenant", () => {
  test.each(["update", "updateMany", "updateManyAndReturn"])("%s com organizationId de outro tenant no dado é bloqueado", (operation) => {
    const args = { where: { id: "b1" }, data: { organizationId: OTHER } };
    expect(() => run(operation, args)).toThrow(CrossTenantWriteError);
    expect(() => run(operation, args)).toThrow(`Booking.${operation}`);
  });

  test.each(["update", "updateMany", "updateManyAndReturn"])("%s com o organizationId do próprio tenant, ou sem ele, passa e não injeta o campo no dado", (operation) => {
    expect(run(operation, { where: { id: "b1" }, data: { organizationId: ORG, name: "x" } })).toMatchObject({ data: { organizationId: ORG, name: "x" } });
    expect(run(operation, { where: { id: "b1" }, data: { name: "x" } })).toMatchObject({ data: { name: "x" } });
    expect((run(operation, { where: { id: "b1" }, data: { name: "x" } }).data as Record<string, unknown>).organizationId).toBeUndefined();
  });

  test("updateMany continua escopado pelo filtro do tenant", () => {
    expect(run("updateMany", { where: { status: "PENDING" }, data: { status: "CANCELLED" } })).toMatchObject({
      where: { AND: [{ status: "PENDING" }, { organizationId: ORG }] },
    });
  });
});

describe("operação desconhecida", () => {
  test("não é reescrita nem ganha dado ou filtro inventado (cada operação nova do Prisma precisa entrar numa das listas)", () => {
    expect(run("operacaoNova", { foo: 1 })).toStrictEqual({ foo: 1 });
    expect(run("operacaoNova", undefined)).toStrictEqual({});
  });

  test("mas uma operação nova que traga dado de OUTRO tenant é bloqueada mesmo assim (na dúvida, bloqueia)", () => {
    expect(() => run("operacaoNova", { data: { organizationId: OTHER } })).toThrow(CrossTenantWriteError);
    expect(() => run("operacaoNova", { data: { organizationId: OTHER } })).toThrow("Booking.operacaoNova");
    expect(run("operacaoNova", { data: { organizationId: ORG, x: 1 } })).toStrictEqual({ data: { organizationId: ORG, x: 1 } });
  });
});

describe("assertNoForeignOrgId", () => {
  test("só recusa quando o dado traz um organizationId diferente do do tenant", () => {
    expect(() => assertNoForeignOrgId(undefined, ORG, "x")).not.toThrow();
    expect(() => assertNoForeignOrgId({}, ORG, "x")).not.toThrow();
    expect(() => assertNoForeignOrgId({ organizationId: ORG }, ORG, "x")).not.toThrow();
    expect(() => assertNoForeignOrgId({ organizationId: OTHER }, ORG, "x")).toThrow(CrossTenantWriteError);
    expect(() => assertNoForeignOrgId({ organizationId: undefined }, ORG, "Booking.create")).toThrow("Booking.create");
  });
});

describe("a lista de models de tenant bate com o schema do banco", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const modelsWithOrg = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].filter((m) => /^\s+organizationId\s/m.test(m[2]!)).map((m) => m[1]!);
  /** Tabelas com organizationId que NÃO passam pelo escopo, cada uma com o motivo. */
  const OUT_OF_SCOPE: Record<string, string> = {
    Member: "gerenciada pelo plugin de organização do better-auth, com escopo no código (tests/integration/safe-action-gates.test.ts)",
    Invitation: "gerenciada pelo plugin de organização do better-auth",
    DeviceFingerprint: "dado de plataforma, lido entre tenants de propósito (sinal de reuso de dispositivo)",
  };

  test("todo model com organizationId é de tenant, ou está na lista de exceções com motivo", () => {
    const missing = modelsWithOrg.filter((model) => !TENANT_MODELS.has(model) && !(model in OUT_OF_SCOPE));
    expect(missing, "model novo com organizationId? entre em TENANT_MODELS (lib/tenant-scope.ts), com RLS e teste de isolamento").toEqual([]);
  });

  test("todo model de tenant existe no schema e tem organizationId (a lista não tem lixo)", () => {
    for (const model of TENANT_MODELS) expect(modelsWithOrg, model).toContain(model);
  });

  test("a lista de exceções não cita model que deixou de existir", () => {
    for (const model of Object.keys(OUT_OF_SCOPE)) expect(modelsWithOrg, model).toContain(model);
  });
});
