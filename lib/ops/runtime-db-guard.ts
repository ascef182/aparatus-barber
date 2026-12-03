/**
 * Guarda de boot da conexão de runtime com o banco.
 *
 * O isolamento entre tenants depende de a aplicação conectar como a role
 * restrita `app_runtime`: a RLS vale para ela, e não para o dono das tabelas,
 * para superusuários nem para roles com BYPASSRLS. As políticas também confiam
 * em um parâmetro de sessão (`app.bypass_rls`) que qualquer conexão dessa role
 * pode ligar, então a SENHA de `app_runtime` equivale à chave de todos os
 * tenants. Esta guarda impede o deploy de produção nas três configurações que
 * desligam essa defesa em silêncio:
 *   1. runtime conectado como superusuário, role com BYPASSRLS ou dono das tabelas;
 *   2. RUNTIME_DATABASE_URL igual à URL do dono (DATABASE_URL);
 *   3. senha da role ainda é a padrão que a migração cria (e que está no repositório).
 */

/** Senha com que a migração 20260720120000_add_rls_policies cria `app_runtime`. Um teste confere que bate com o SQL. */
export const APP_RUNTIME_DEFAULT_PASSWORD = "app_runtime_change_me";

export type RuntimeRoleRow = {
  rolsuper: boolean;
  rolbypassrls: boolean;
  owns_tenant_tables: boolean;
};

/** Consulta que descreve a role da conexão atual. `booking` é uma tabela de tenant que sempre existe. */
export const RUNTIME_ROLE_QUERY = `
  select r.rolsuper, r.rolbypassrls,
         exists (
           select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname = 'booking' and pg_get_userbyid(c.relowner) = current_user
         ) as owns_tenant_tables
    from pg_roles r where r.rolname = current_user`;

/** Problemas da role de runtime. Lista vazia = a RLS vale para esta conexão. */
export function evaluateRuntimeRole(row: RuntimeRoleRow): string[] {
  const problems: string[] = [];
  if (row.rolsuper) problems.push("a conexão de runtime é de um SUPERUSUÁRIO: a RLS não vale para ele");
  if (row.rolbypassrls) problems.push("a role de runtime tem BYPASSRLS: a RLS não vale para ela");
  if (row.owns_tenant_tables) problems.push("a role de runtime é DONA das tabelas de tenant: o dono contorna a RLS");
  return problems;
}

function passwordOf(url: string): string | null | undefined {
  if (!URL.canParse(url)) return null;
  const { password } = new URL(url);
  return password ? safeDecode(password) : null;
}

/** Decodifica %XX; texto malformado (um "%" solto) NÃO lança erro: a guarda roda no boot e não pode derrubá-lo por isso. */
// Stryker disable BlockStatement: equivalente. Sem o `return undefined` o resultado é o mesmo, e texto malformado nunca decodifica para a senha padrão.
function safeDecode(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}
// Stryker restore BlockStatement

/** Problemas da configuração (sem tocar no banco). */
export function evaluateRuntimeDbConfig(config: { runtimeUrl: string; ownerUrl?: string }): string[] {
  const problems: string[] = [];
  if (config.ownerUrl && config.runtimeUrl === config.ownerUrl) {
    problems.push("RUNTIME_DATABASE_URL é igual a DATABASE_URL: o app estaria conectado como o dono do banco");
  }
  if (passwordOf(config.runtimeUrl) === APP_RUNTIME_DEFAULT_PASSWORD) {
    problems.push(
      "a senha de app_runtime é a padrão da migração (está no repositório): troque com ALTER ROLE app_runtime PASSWORD '...' e atualize RUNTIME_DATABASE_URL",
    );
  }
  return problems;
}

export type RuntimeQuery = (sql: string) => Promise<RuntimeRoleRow | undefined>;

/**
 * Recusa o boot (lança) só diante de um achado DEFINITIVO. Falha de conexão
 * não derruba o boot: a checagem de saúde já cobre banco fora do ar, e
 * derrubar o app por isso trocaria um problema por outro.
 */
export async function assertRuntimeDbSecurity(
  config: { runtimeUrl: string; ownerUrl?: string },
  query: RuntimeQuery,
  onSkip: (reason: string) => void = () => {},
): Promise<void> {
  const problems = evaluateRuntimeDbConfig(config);
  try {
    const row = await query(RUNTIME_ROLE_QUERY);
    if (row) problems.push(...evaluateRuntimeRole(row));
    else onSkip("role da conexão não encontrada em pg_roles");
  } catch (error) {
    onSkip(error instanceof Error ? error.message : String(error));
  }
  if (problems.length > 0) {
    throw new Error(`Configuração de banco insegura para produção:\n- ${problems.join("\n- ")}`);
  }
}
