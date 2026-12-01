import { Client } from "pg";
import { assertRuntimeDbSecurity, type RuntimeRoleRow } from "./runtime-db-guard";

/**
 * Roda a guarda de banco no boot (web e worker) quando o processo está de fato
 * em produção. Ver lib/ops/runtime-db-guard.ts para o porquê.
 *
 * Fora de produção não faz nada: o desenvolvimento local usa a senha padrão da
 * migração de propósito. Durante `next build` também não, porque o build roda
 * com NODE_ENV=production em CI sem o banco de produção.
 */
export async function enforceRuntimeDbSecurity(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const runtimeUrl = process.env.RUNTIME_DATABASE_URL;
  if (!runtimeUrl) return; // assertRuntimeEnv já reclama da variável ausente

  await assertRuntimeDbSecurity(
    { runtimeUrl, ownerUrl: process.env.DATABASE_URL },
    async (sql) => {
      const client = new Client({ connectionString: runtimeUrl, connectionTimeoutMillis: 5000 });
      await client.connect();
      try {
        return (await client.query<RuntimeRoleRow>(sql)).rows[0];
      } finally {
        await client.end();
      }
    },
    (reason) => console.warn(`[security] checagem da role do banco ignorada: ${reason}`),
  );
}
