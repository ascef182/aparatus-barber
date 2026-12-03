import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Client } from "pg";
import {
  assertRuntimeDbSecurity,
  evaluateRuntimeRole,
  RUNTIME_ROLE_QUERY,
  type RuntimeRoleRow,
} from "@/lib/ops/runtime-db-guard";

/**
 * A guarda de boot contra um Postgres real, com três roles de verdade: a
 * `app_runtime` que a migração cria (a única aceitável), o dono do banco
 * (superusuário) e uma role com BYPASSRLS. Garante que a consulta de fato
 * distingue quem está sujeito à RLS de quem a contorna.
 */

const ownerUrl = process.env.DATABASE_URL!;
const BYPASS_ROLE = "guard_bypass_role";
const BYPASS_PASSWORD = "guard-bypass-pass";

function urlAs(username: string, password: string) {
  const url = new URL(ownerUrl);
  url.username = username;
  url.password = password;
  return url.toString();
}

async function describeRoleOf(connectionString: string): Promise<RuntimeRoleRow> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const { rows } = await client.query<RuntimeRoleRow>(RUNTIME_ROLE_QUERY);
    return rows[0]!;
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query(`DROP ROLE IF EXISTS ${BYPASS_ROLE}`);
  await owner.query(`CREATE ROLE ${BYPASS_ROLE} LOGIN PASSWORD '${BYPASS_PASSWORD}' BYPASSRLS`);
  await owner.query(`GRANT USAGE ON SCHEMA public TO ${BYPASS_ROLE}`);
  await owner.end();
});

afterAll(async () => {
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  await owner.query(`DROP OWNED BY ${BYPASS_ROLE}`);
  await owner.query(`DROP ROLE IF EXISTS ${BYPASS_ROLE}`);
  await owner.end();
});

describe("a consulta da guarda distingue as roles do Postgres", () => {
  test("app_runtime (a role da migração) não tem nenhum problema", async () => {
    const row = await describeRoleOf(process.env.RUNTIME_DATABASE_URL!);
    expect(row).toEqual({ rolsuper: false, rolbypassrls: false, owns_tenant_tables: false });
    expect(evaluateRuntimeRole(row)).toEqual([]);
  });

  test("o dono do banco é acusado como superusuário e dono das tabelas", async () => {
    const problems = evaluateRuntimeRole(await describeRoleOf(ownerUrl));
    expect(problems.join(" | ")).toMatch(/SUPERUSUÁRIO/);
    expect(problems.join(" | ")).toMatch(/DONA/);
  });

  test("uma role com BYPASSRLS é acusada", async () => {
    const row = await describeRoleOf(urlAs(BYPASS_ROLE, BYPASS_PASSWORD));
    expect(row).toMatchObject({ rolsuper: false, rolbypassrls: true, owns_tenant_tables: false });
    expect(evaluateRuntimeRole(row)).toHaveLength(1);
  });
});

describe("assertRuntimeDbSecurity de ponta a ponta", () => {
  const query = (connectionString: string) => async (sql: string) => {
    const client = new Client({ connectionString });
    await client.connect();
    try {
      return (await client.query<RuntimeRoleRow>(sql)).rows[0];
    } finally {
      await client.end();
    }
  };
  const strongRuntimeUrl = () => urlAs("app_runtime", "app_runtime_change_me"); // a senha do teste é a da migração: a guarda a recusaria em produção

  test("conectado como o dono, o boot é recusado", async () => {
    await expect(assertRuntimeDbSecurity({ runtimeUrl: urlAs("postgres", "x-other"), ownerUrl }, query(ownerUrl))).rejects.toThrow(/SUPERUSUÁRIO/);
  });

  test("conectado como role com BYPASSRLS, o boot é recusado", async () => {
    const url = urlAs(BYPASS_ROLE, BYPASS_PASSWORD);
    await expect(assertRuntimeDbSecurity({ runtimeUrl: url, ownerUrl }, query(url))).rejects.toThrow(/BYPASSRLS/);
  });

  test("a role certa com a senha padrão da migração também é recusada (a senha está no repositório)", async () => {
    await expect(assertRuntimeDbSecurity({ runtimeUrl: strongRuntimeUrl(), ownerUrl }, query(strongRuntimeUrl()))).rejects.toThrow(/senha de app_runtime é a padrão/);
  });
});
