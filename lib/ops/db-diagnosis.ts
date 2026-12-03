import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "pg";

/**
 * Diagnóstico SOMENTE LEITURA do banco. Existe para responder, sem alterar
 * nada, "o banco de produção está em dia com o repositório?": migrations
 * pendentes ou travadas, tabelas ausentes, RLS ligada sem política (o erro do
 * consentLog), tabelas de tenant sem RLS, permissões da role de runtime e
 * contas de teste gravadas por engano.
 *
 * Garantia de segurança: tudo roda dentro de uma transação READ ONLY, então
 * o próprio Postgres recusa qualquer escrita, mesmo que um bug futuro tente.
 * Só devolve nomes e contagens, nunca dados de clientes.
 */

export type MigrationState = {
  /** A tabela _prisma_migrations existe? Se não, nenhuma migration foi aplicada por esta ferramenta. */
  tableExists: boolean;
  applied: string[];
  /** Existem no repositório e não foram aplicadas. */
  pending: string[];
  /** Começaram e não terminaram (falharam no meio): exigem atenção manual. */
  unfinished: string[];
  /** Aplicadas no banco mas ausentes deste repositório (banco à frente do código). */
  unknown: string[];
};

export type DbDiagnosis = {
  migrations: MigrationState;
  missingTables: string[];
  /** RLS ligada e nenhuma política: bloqueia TODA escrita e leitura da role de runtime. */
  rlsEnabledWithoutPolicy: string[];
  /** Tabelas com coluna organizationId sem RLS: sem a defesa em profundidade do tenant. */
  tenantTablesWithoutRls: string[];
  runtimeRole: { exists: boolean; tablesWithoutSelect: string[] };
  placeholderStripeOrganizations: string[];
};

export function maskConnectionString(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname}`;
  } catch {
    return "(URL inválida)";
  }
}

export function listMigrationFolders(migrationsDir: string): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Nomes das tabelas esperadas, lidos do schema do Prisma: o `@@map("x")` do
 *  model, ou o nome do model quando não há mapeamento. */
export function expectedTablesFromSchema(schemaText: string): string[] {
  const tables: string[] = [];
  for (const match of schemaText.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const mapped = /@@map\("([^"]+)"\)/.exec(match[2]!);
    tables.push(mapped ? mapped[1]! : match[1]!);
  }
  return tables.sort();
}

export function loadExpected(repoRoot: string) {
  return {
    migrations: listMigrationFolders(join(repoRoot, "prisma", "migrations")),
    tables: expectedTablesFromSchema(readFileSync(join(repoRoot, "prisma", "schema.prisma"), "utf-8")),
  };
}

export function classifyMigrations(
  expected: string[],
  rows: { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[],
  tableExists: boolean,
): MigrationState {
  const applied = rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
  const unfinished = rows.filter((r) => !r.finished_at && !r.rolled_back_at).map((r) => r.migration_name);
  const appliedSet = new Set(applied);
  const expectedSet = new Set(expected);
  return {
    tableExists,
    applied: applied.sort(),
    pending: expected.filter((name) => !appliedSet.has(name)),
    unfinished: unfinished.sort(),
    unknown: applied.filter((name) => !expectedSet.has(name)).sort(),
  };
}

/** Executa dentro de uma transação READ ONLY: o Postgres recusa qualquer escrita. */
export async function runReadOnly<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query("BEGIN READ ONLY");
  try {
    return await work();
  } finally {
    await client.query("ROLLBACK");
  }
}

export async function diagnoseDatabase(
  client: Client,
  expected: { migrations: string[]; tables: string[] },
): Promise<DbDiagnosis> {
  return runReadOnly(client, async () => {
    const hasMigrationsTable = (await client.query<{ present: boolean }>(`select to_regclass('public._prisma_migrations') is not null as present`)).rows[0]!.present;
    const migrationRows = hasMigrationsTable
      ? (await client.query(`select migration_name, finished_at, rolled_back_at from public._prisma_migrations`)).rows
      : [];

    const present = new Set((await client.query<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public'`)).rows.map((r) => r.tablename));
    const missingTables = expected.tables.filter((table) => !present.has(table));

    const rls = (
      await client.query<{ relname: string; enabled: boolean; policies: number }>(
        `select c.relname, c.relrowsecurity as enabled,
                (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r'`,
      )
    ).rows;
    const tenantColumns = new Set(
      (await client.query<{ table_name: string }>(`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'organizationId'`)).rows.map((r) => r.table_name),
    );

    const roleExists = (await client.query<{ present: boolean }>(`select exists(select 1 from pg_roles where rolname = 'app_runtime') as present`)).rows[0]!.present;
    const tablesWithoutSelect = roleExists
      ? (
          await client.query<{ tablename: string }>(
            `select tablename from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations'
                and not has_table_privilege('app_runtime', format('public.%I', tablename), 'SELECT')`,
          )
        ).rows.map((r) => r.tablename)
      : [];

    let placeholders: string[] = [];
    if (present.has("organization")) {
      const hasColumn = (await client.query(`select 1 from information_schema.columns where table_schema = 'public' and table_name = 'organization' and column_name = 'stripeConnectAccountId'`)).rowCount;
      if (hasColumn) {
        placeholders = (
          await client.query<{ slug: string }>(`select slug from public.organization where "stripeConnectAccountId" ilike 'acct\\_e2e%' or "stripeConnectAccountId" ilike '%placeholder%'`)
        ).rows.map((r) => r.slug);
      }
    }

    return {
      migrations: classifyMigrations(expected.migrations, migrationRows, hasMigrationsTable),
      missingTables,
      rlsEnabledWithoutPolicy: rls.filter((r) => r.enabled && r.policies === 0).map((r) => r.relname).sort(),
      tenantTablesWithoutRls: rls.filter((r) => !r.enabled && tenantColumns.has(r.relname)).map((r) => r.relname).sort(),
      runtimeRole: { exists: roleExists, tablesWithoutSelect: tablesWithoutSelect.sort() },
      placeholderStripeOrganizations: placeholders.sort(),
    };
  });
}
