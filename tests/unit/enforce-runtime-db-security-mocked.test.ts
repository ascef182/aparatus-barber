import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * A ligação da guarda ao boot, com o cliente `pg` simulado (biblioteca externa,
 * não a regra testada): confirma como a conexão é aberta, que ela é SEMPRE
 * fechada, e o que acontece com cada resposta do banco.
 */

const pg = vi.hoisted(() => ({
  constructed: [] as Array<{ connectionString: string; connectionTimeoutMillis: number }>,
  calls: [] as string[],
  row: undefined as undefined | { rolsuper: boolean; rolbypassrls: boolean; owns_tenant_tables: boolean },
  failWith: undefined as undefined | Error,
}));

vi.mock("pg", () => ({
  Client: class {
    constructor(options: { connectionString: string; connectionTimeoutMillis: number }) {
      pg.constructed.push(options);
    }
    async connect() {
      pg.calls.push("connect");
    }
    async query(sql: string) {
      pg.calls.push(`query:${sql.includes("pg_roles") ? "role" : "outra"}`);
      if (pg.failWith) throw pg.failWith;
      return { rows: pg.row ? [pg.row] : [] };
    }
    async end() {
      pg.calls.push("end");
    }
  },
}));

const { enforceRuntimeDbSecurity } = await import("@/lib/ops/enforce-runtime-db-security");

const env = process.env as Record<string, string | undefined>;
const KEYS = ["NODE_ENV", "NEXT_PHASE", "RUNTIME_DATABASE_URL", "DATABASE_URL"] as const;
const saved: Record<string, string | undefined> = {};
const SAFE = { rolsuper: false, rolbypassrls: false, owns_tenant_tables: false };
const RUNTIME_URL = "postgresql://app_runtime:senha-forte-de-runtime@db.exemplo.com/app";

beforeEach(() => {
  KEYS.forEach((key) => (saved[key] = env[key]));
  env.NODE_ENV = "production";
  delete env.NEXT_PHASE;
  env.RUNTIME_DATABASE_URL = RUNTIME_URL;
  env.DATABASE_URL = "postgresql://owner:senha-do-dono@db.exemplo.com/app";
  pg.constructed.length = 0;
  pg.calls.length = 0;
  pg.row = SAFE;
  pg.failWith = undefined;
});
afterEach(() => {
  KEYS.forEach((key) => (saved[key] === undefined ? delete env[key] : (env[key] = saved[key])));
  vi.restoreAllMocks();
});

describe("enforceRuntimeDbSecurity com o banco simulado", () => {
  test("em produção abre uma conexão com a URL de runtime e timeout de 5 s, consulta a role e fecha a conexão", async () => {
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
    expect(pg.constructed).toEqual([{ connectionString: RUNTIME_URL, connectionTimeoutMillis: 5000 }]);
    expect(pg.calls).toEqual(["connect", "query:role", "end"]);
  });

  test("sem RUNTIME_DATABASE_URL não tenta conectar (o validador do ambiente é quem reclama)", async () => {
    delete env.RUNTIME_DATABASE_URL;
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
    expect(pg.constructed).toEqual([]);
  });

  test("fora de produção e durante o build não conecta em nada", async () => {
    env.NODE_ENV = "development";
    await enforceRuntimeDbSecurity();
    env.NODE_ENV = "production";
    env.NEXT_PHASE = "phase-production-build";
    await enforceRuntimeDbSecurity();
    expect(pg.constructed).toEqual([]);
  });

  test("role com BYPASSRLS derruba o boot, e a conexão é fechada mesmo assim", async () => {
    pg.row = { ...SAFE, rolbypassrls: true };
    await expect(enforceRuntimeDbSecurity()).rejects.toThrow(/BYPASSRLS/);
    expect(pg.calls.at(-1)).toBe("end");
  });

  test("falha na consulta não derruba o boot: avisa no console com o motivo, e a conexão é fechada", async () => {
    pg.failWith = new Error("connection terminated");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[security] checagem da role do banco ignorada: connection terminated");
    expect(pg.calls).toEqual(["connect", "query:role", "end"]);
  });

  test("banco que não devolve a role também só avisa", async () => {
    pg.row = undefined;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[security] checagem da role do banco ignorada: role da conexão não encontrada em pg_roles");
  });
});
