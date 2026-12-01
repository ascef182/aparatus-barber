import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  APP_RUNTIME_DEFAULT_PASSWORD,
  assertRuntimeDbSecurity,
  evaluateRuntimeDbConfig,
  evaluateRuntimeRole,
} from "@/lib/ops/runtime-db-guard";

const SAFE_ROW = { rolsuper: false, rolbypassrls: false, owns_tenant_tables: false };
const OWNER = "postgresql://owner:Xk9-strong-owner-secret@db.example.com/app";
const RUNTIME = "postgresql://app_runtime:Zq7-strong-runtime-secret@db.example.com/app";

describe("evaluateRuntimeRole", () => {
  test("role restrita (sem superuser, sem bypass, sem ser dona) não tem problemas", () => {
    expect(evaluateRuntimeRole(SAFE_ROW)).toEqual([]);
  });
  test.each([
    ["superusuário", { ...SAFE_ROW, rolsuper: true }, /SUPERUSUÁRIO/],
    ["BYPASSRLS", { ...SAFE_ROW, rolbypassrls: true }, /BYPASSRLS/],
    ["dona das tabelas", { ...SAFE_ROW, owns_tenant_tables: true }, /DONA/],
  ])("acusa role %s", (_name, row, pattern) => {
    const problems = evaluateRuntimeRole(row);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(pattern);
  });
  test("acusa todos os problemas juntos, sem esconder nenhum", () => {
    expect(evaluateRuntimeRole({ rolsuper: true, rolbypassrls: true, owns_tenant_tables: true })).toHaveLength(3);
  });
});

describe("evaluateRuntimeDbConfig", () => {
  test("URLs distintas e senha própria: sem problemas", () => {
    expect(evaluateRuntimeDbConfig({ runtimeUrl: RUNTIME, ownerUrl: OWNER })).toEqual([]);
  });
  test("runtime igual ao dono é recusado", () => {
    expect(evaluateRuntimeDbConfig({ runtimeUrl: OWNER, ownerUrl: OWNER })[0]).toMatch(/igual a DATABASE_URL/);
  });
  test("senha padrão da migração é recusada, mesmo com caracteres escapados na URL", () => {
    const withDefault = `postgresql://app_runtime:${APP_RUNTIME_DEFAULT_PASSWORD}@db.example.com/app`;
    expect(evaluateRuntimeDbConfig({ runtimeUrl: withDefault, ownerUrl: OWNER })[0]).toMatch(/senha de app_runtime é a padrão/);
    const encoded = `postgresql://app_runtime:${encodeURIComponent(APP_RUNTIME_DEFAULT_PASSWORD)}@db.example.com/app`;
    expect(evaluateRuntimeDbConfig({ runtimeUrl: encoded })).toHaveLength(1);
  });
  test("senha com a senha padrão escrita com %XX também é reconhecida (app_runtime%5Fchange_me)", () => {
    expect(evaluateRuntimeDbConfig({ runtimeUrl: "postgresql://app_runtime:app_runtime%5Fchange_me@db.example.com/app" })).toHaveLength(1);
  });
  test("senha com % malformado NÃO derruba a avaliação (a guarda roda no boot) e não é a senha padrão", () => {
    expect(() => evaluateRuntimeDbConfig({ runtimeUrl: "postgresql://app_runtime:abc%E0%A4%A@db.example.com/app" })).not.toThrow();
    expect(evaluateRuntimeDbConfig({ runtimeUrl: "postgresql://app_runtime:abc%E0%A4%A@db.example.com/app" })).toEqual([]);
  });
  test("URL sem senha ou inválida não quebra a avaliação", () => {
    expect(evaluateRuntimeDbConfig({ runtimeUrl: "postgresql://app_runtime@db.example.com/app" })).toEqual([]);
    expect(evaluateRuntimeDbConfig({ runtimeUrl: "isto-nao-e-url" })).toEqual([]);
  });
});

describe("a senha padrão da guarda é a que a migração realmente cria", () => {
  test("bate com o SQL da migração de RLS (a constante não pode ficar para trás)", () => {
    const dir = readdirSync("prisma/migrations").find((name) => name.endsWith("_add_rls_policies"))!;
    const sql = readFileSync(`prisma/migrations/${dir}/migration.sql`, "utf8");
    expect(/CREATE ROLE app_runtime LOGIN PASSWORD '([^']+)'/.exec(sql)?.[1]).toBe(APP_RUNTIME_DEFAULT_PASSWORD);
  });
});

describe("assertRuntimeDbSecurity", () => {
  const ok = async () => SAFE_ROW;

  test("configuração segura passa", async () => {
    await expect(assertRuntimeDbSecurity({ runtimeUrl: RUNTIME, ownerUrl: OWNER }, ok)).resolves.toBeUndefined();
  });
  test("role com BYPASSRLS derruba o boot com a lista de motivos", async () => {
    await expect(assertRuntimeDbSecurity({ runtimeUrl: RUNTIME, ownerUrl: OWNER }, async () => ({ ...SAFE_ROW, rolbypassrls: true }))).rejects.toThrow(/BYPASSRLS/);
  });
  test("junta o problema de configuração com o da role", async () => {
    await expect(assertRuntimeDbSecurity({ runtimeUrl: OWNER, ownerUrl: OWNER }, async () => ({ ...SAFE_ROW, rolsuper: true }))).rejects.toThrow(/SUPERUSUÁRIO[\s\S]*igual a DATABASE_URL|igual a DATABASE_URL[\s\S]*SUPERUSUÁRIO/);
  });
  test("banco inacessível NÃO derruba o boot (a checagem de saúde cobre isso), mas avisa", async () => {
    const skipped: string[] = [];
    await expect(
      assertRuntimeDbSecurity({ runtimeUrl: RUNTIME, ownerUrl: OWNER }, async () => { throw new Error("connect ETIMEDOUT"); }, (r) => skipped.push(r)),
    ).resolves.toBeUndefined();
    expect(skipped).toEqual(["connect ETIMEDOUT"]);
  });
  test("mesmo com o banco inacessível, um problema de configuração ainda derruba o boot", async () => {
    await expect(
      assertRuntimeDbSecurity({ runtimeUrl: OWNER, ownerUrl: OWNER }, async () => { throw new Error("connect ETIMEDOUT"); }),
    ).rejects.toThrow(/igual a DATABASE_URL/);
  });
});

describe("assertRuntimeDbSecurity: detalhes que o deploy depende", () => {
  const config = { runtimeUrl: RUNTIME, ownerUrl: OWNER };

  test("a consulta enviada ao banco descreve a role atual (superusuário, BYPASSRLS e dono da tabela de tenant)", async () => {
    let sent = "";
    await assertRuntimeDbSecurity(config, async (sql) => { sent = sql; return SAFE_ROW; });
    for (const part of ["pg_roles", "rolsuper", "rolbypassrls", "owns_tenant_tables", "current_user", "booking"]) expect(sent, part).toContain(part);
  });

  test("role não encontrada no banco não derruba o boot, mas avisa o motivo", async () => {
    const skipped: string[] = [];
    await expect(assertRuntimeDbSecurity(config, async () => undefined, (reason) => skipped.push(reason))).resolves.toBeUndefined();
    expect(skipped).toEqual(["role da conexão não encontrada em pg_roles"]);
  });

  test("erro lançado que não é Error também vira o motivo do aviso", async () => {
    const skipped: string[] = [];
    await assertRuntimeDbSecurity(config, async () => { throw "falha em texto puro"; }, (reason) => skipped.push(reason));
    expect(skipped).toEqual(["falha em texto puro"]);
  });

  test("a mensagem do erro tem o título e cada problema em sua própria linha", async () => {
    const unsafe = { rolsuper: true, rolbypassrls: true, owns_tenant_tables: false };
    await expect(assertRuntimeDbSecurity(config, async () => unsafe)).rejects.toThrow(
      "Configuração de banco insegura para produção:\n- a conexão de runtime é de um SUPERUSUÁRIO: a RLS não vale para ele\n- a role de runtime tem BYPASSRLS: a RLS não vale para ela",
    );
  });

  test("a guarda não avisa nada quando está tudo certo", async () => {
    const skipped: string[] = [];
    await assertRuntimeDbSecurity(config, async () => SAFE_ROW, (reason) => skipped.push(reason));
    expect(skipped).toEqual([]);
  });
});
