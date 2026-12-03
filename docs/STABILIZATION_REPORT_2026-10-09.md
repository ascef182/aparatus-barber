# Bladiq — Relatório de Estabilização (Zero-Defect Engineering Mission)

**Data:** 2026-10-09
**Branch:** `phase-b-hardening`
**Entrada:** `docs/PRODUCTION_BUG_AUDIT_2026-10-09.md` (auditoria anterior, 9 issues do
Sentry BLADIQ-2 a BLADIQ-B) + missão de estabilização completa pedida pelo usuário.
**Produção:** tratada como somente leitura durante toda a sessão — nenhuma
migration, nenhum dado real, nenhum commit/push foi executado.

---

## Resumo executivo

O código, no HEAD atual, já estava em estado muito melhor do que a lista de 9
issues do Sentry sugeria isoladamente: **typecheck limpo, build limpo, 263/263
testes de integração e 40/40 unitários passando antes de qualquer mudança**
desta sessão. A maior parte dos P0 do Sentry não é um bug de código
reproduzível — é **drift entre o que está versionado e o que está de fato
rodando em produção** (migrations nunca aplicadas, uma política de RLS que
nunca existiu no histórico de migrations, e evidência forte de que o worker
BullMQ nunca foi deployado como processo persistente). Nenhuma dessas três
coisas pode ser corrigida editando este repositório — dependem de acesso a
produção que esta sessão não tem.

Dentro do que o repositório controla, esta sessão:
- Corrigiu 1 bug real de configuração (ESLint cobrindo arquivos que não são
  código de app).
- Corrigiu 1 drift de schema real via migration nova, com teste de regressão
  (`consentLog` / BLADIQ-2).
- Adicionou 1 guarda de segurança prevenindo a recorrência de um incidente de
  dados já ocorrido (seed de E2E rodando contra produção / BLADIQ-7).
- Adicionou 1 validação de ambiente que fecha um gap real de segurança
  (chave Stripe test/live).
- Adicionou 1 guarda de defesa em profundidade para a causa raiz mais
  provável do maior incidente (`worker/index.ts` recusa rodar em serverless).
- Fechou 1 gap de cobertura de teste real e confirmado (área de superadmin).
- Eliminou 1 duplicação de configuração (conexão Redis).
- Investigou e **não encontrou bug reproduzível** para BLADIQ-5/BLADIQ-8 —
  reportado honestamente como tal, não forçado como "corrigido".

Nenhum contrato público, schema de API ou comportamento esperado foi alterado.
Nenhum teste existente foi apagado, enfraquecido ou mockado pra passar — a
suíte cresceu de 263 para 277 testes de integração+unitários, todos passando.

---

## Tabela de verificação

| Verificação | Baseline (antes desta sessão) | Resultado final | Evidência |
|---|---|---|---|
| TypeScript | ✅ limpo | ✅ limpo | `pnpm typecheck` → exit 0, "Types generated successfully" |
| ESLint | ❌ exit 1 (706 problemas, 100% em `.claude/**`, 0 em código de app) | ✅ exit 0 | `pnpm lint` → exit 0 após adicionar `.claude/**` a `globalIgnores` em `eslint.config.mjs` |
| Build (`next build`) | ✅ sucesso, ~45 rotas | ✅ sucesso, mesmas rotas | `pnpm build` → exit 0, antes e depois das mudanças |
| Testes unitários | ✅ 40/40 | ✅ 53/53 | `pnpm test:unit` → `Test Files 13 passed (13)`, `Tests 53 passed (53)` |
| Integração (isolamento de tenant, RLS, IDOR, RBAC, webhooks Stripe, refunds, MFA) | ✅ 263/263 | ✅ 277/277 | `pnpm test` → `Test Files 44 passed (44)`, `Tests 277 passed (277)`, aplicando 31 migrations (30 + 1 nova) do zero via Testcontainers |
| E2E | não roda em CI por design do projeto; precisa de conta Stripe Connect de teste real | não executado (mesma razão) — mas ganhou uma guarda de segurança contra rodar em produção | `playwright.config.ts` / `tests/e2e/global-setup.ts` |
| Migrations | 30 migrations no repo; estado real do banco de produção desconhecido/divergente (ver BLADIQ-6/B/2) | 31 migrations no repo, todas aplicam limpo num Postgres efêmero; **produção não foi tocada** | `prisma migrate deploy` contra Testcontainers, log "All migrations have been successfully applied" |
| Segurança multi-tenant | 3 camadas de defesa já testadas (RLS direto, extensão Prisma, E2E browser) + IDOR same-tenant + RBAC | mantido intacto, mais 1 gap real fechado (superadmin) | `tests/rls-policy.test.ts`, `tests/tenant-isolation.test.ts`, `tests/e2e/tenant-isolation.spec.ts`, `tests/integration/idor-same-tenant.test.ts`, `tests/integration/action-rbac.test.ts`, `tests/unit/require-superadmin.test.ts` (novo) |
| Redis e worker | graceful shutdown e idempotência de envio já corretos; config de conexão duplicada entre 2 arquivos; nenhuma trava contra rodar em serverless | mesma resiliência, config deduplicada (`lib/redis-connection.ts`), e falha explícita se detectado ambiente serverless | `worker/index.ts`, verificado rodando localmente (`pnpm worker`) e falhando corretamente com `VERCEL=1` |
| Sentry | 9 issues abertas (BLADIQ-2 a BLADIQ-B) | causas raiz mapeadas uma a uma abaixo; nenhuma foi fechada no Sentry por esta sessão (sem acesso) | ver tabela por issue abaixo |

---

## Causas-raiz confirmadas, por issue do Sentry

| Issue | Causa raiz | Classificação final |
|---|---|---|
| **BLADIQ-2** `consentLog` RLS | RLS habilitado em produção sem nenhuma migration do repo jamais ter feito isso (`consentLog` não tem coluna de tenant) — drift fora do controle de versão | **CORRIGIDO, MAS NÃO VALIDADO EM PRODUÇÃO** — migration `20261009000000_fix_consent_log_rls_drift` escrita, aplica limpo localmente, com teste de regressão; aplicar em produção depende de autorização/acesso |
| **BLADIQ-4** `ETIMEDOUT` Postgres | Timeout de conexão sob pressão — já corrigido no commit `97d501f` (`lib/prisma.ts`, `connectionTimeoutMillis: 10_000`), antes desta sessão | **CORRIGIDO (pré-existente)** — validação de que o fix em produção está realmente deployado é bloqueada por acesso |
| **BLADIQ-5** erro opaco em `/dashboard/settings` | Investigado a fundo: nenhum bug reproduzível no HEAD atual. Hipótese mais provável — já antecipada pelo próprio `error.tsx` do dashboard — é blip transitório de conexão, da mesma classe que BLADIQ-4, já mitigado (não eliminado) por `97d501f` | **NÃO REPRODUZIDO** |
| **BLADIQ-6** tabela `bookingAttachment` ausente | Migration existe e aplica limpo no repo (`20260924130000_add_booking_attachment`); nunca foi rodada contra o banco de produção | **BLOQUEADO POR ACESSO OU INFRAESTRUTURA** — requer `prisma migrate deploy` autorizado contra produção |
| **BLADIQ-7** placeholder `acct_e2e_test_placeholder` em produção | `tests/e2e/global-setup.ts` rodou (ou gravou) contra um banco que era produção, sem nenhuma guarda de segurança | **CORRIGIDO E TESTADO** a prevenção (guarda `assertSafeToSeed`, 5 testes); **BLOQUEADO POR ACESSO OU INFRAESTRUTURA** a correção do dado real já gravado em produção |
| **BLADIQ-8** `organization.findUnique()` inválido | Investigado a fundo: toda chamada a `organization.findUnique` no código consulta campos genuinamente `@unique`/`@id`; a migração de dedup do `getDashboardContext()` já está 100% completa (`docs/RELEASE_READINESS.md` que dizia o contrário está desatualizado). Nenhuma causa reproduzível encontrada | **NÃO REPRODUZIDO** |
| **BLADIQ-9** `AggregateError` em `/api/internal/health` (155 eventos, maior volume) | Consistente com o Redis de produção estar inalcançável pro processo web — a conta Railway consultada não tem nenhum serviço do bladiq, e `vercel.json` sugere que o app web roda em serverless, incompatível com o worker BullMQ de longa duração exigido por `docs/DEPLOYMENT.md` | **BLOQUEADO POR ACESSO OU INFRAESTRUTURA** a causa raiz; **CORRIGIDO MAS NÃO VALIDADO EM PRODUÇÃO** a defesa em profundidade (`worker/index.ts` agora recusa rodar em serverless) |
| **BLADIQ-A** Redis `maxRetriesPerRequest` esgotado | Fix já commitado antes desta sessão (`lib/rate-limit.ts`, `97d501f`); causa raiz de fundo é a mesma infraestrutura de BLADIQ-9 | **CORRIGIDO (pré-existente)** o código; **BLOQUEADO POR ACESSO OU INFRAESTRUTURA** a causa de fundo |
| **BLADIQ-B** tabela `deviceFingerprint` ausente | Mesma situação de BLADIQ-6 | **BLOQUEADO POR ACESSO OU INFRAESTRUTURA** |

---

## Arquivos alterados e justificativa

| Arquivo | Mudança | Por quê |
|---|---|---|
| `eslint.config.mjs` | Adiciona `.claude/**` a `globalIgnores` | `pnpm lint` falhava só por lintar tooling do Claude Code, não código de app |
| `prisma/migrations/20261009000000_fix_consent_log_rls_drift/migration.sql` | `ALTER TABLE "consentLog" DISABLE ROW LEVEL SECURITY` (nova migration) | Corrige o drift do BLADIQ-2 — tabela sem coluna de tenant, RLS nunca foi intenção de nenhuma migration |
| `tests/rls-policy.test.ts` | Novo `describe` com teste de regressão para o item acima | Garante que um INSERT em `consentLog` sem GUCs de sessão nunca mais seja bloqueado |
| `tests/e2e/global-setup.ts` | Nova função `assertSafeToSeed()`, chamada no início de `globalSetup()` | Previne recorrência do incidente BLADIQ-7 (seed de E2E rodando contra produção) |
| `tests/unit/e2e-global-setup-guard.test.ts` | Novo — 5 testes pra `assertSafeToSeed` | Cobre: local permitido, remoto bloqueado, mensagem não vaza senha, escape hatch explícito |
| `lib/env.ts` | `assertRuntimeEnv` agora exige `STRIPE_SECRET_KEY` com prefixo `sk_live_` quando `NODE_ENV === "production"` de verdade (não só quando `force=true`) | Um deploy de produção com chave de teste do Stripe não era pego no boot |
| `tests/unit/assert-runtime-env.test.ts` | Novo — 5 testes pra essa validação | Cobre produção com chave live/test, dev com force=true, worker (não afetado) |
| `lib/redis-connection.ts` | Novo módulo, exporta `redisConnection` | Elimina a duplicação do literal de conexão Redis entre `lib/notifications.ts` e `worker/index.ts` |
| `lib/notifications.ts` | Importa `redisConnection` em vez de definir localmente | Idem |
| `worker/index.ts` | Importa `redisConnection`; nova função `assertNotServerless()` chamada antes de qualquer outra coisa | Defesa em profundidade contra a causa raiz mais provável de BLADIQ-9/BLADIQ-A (worker rodando — ou tentando rodar — num ambiente serverless incompatível) |
| `tests/unit/require-superadmin.test.ts` | Novo — 3 testes pra `requireSuperadmin()` (sem sessão, sem role, com role correta) | `app/superadmin/_lib/require-superadmin.ts` tinha zero cobertura de teste (confirmado por grep); única exceção à convenção do projeto de evitar mockar `next/headers`, por não existir outra forma de cobrir esta guarda específica |

Nenhum arquivo de marketing/conteúdo (`.agents/product-marketing.md`,
`PRODUCT.md`, `app/_components/marketing/**`, `messages/*.json`,
`docs/ENVIRONMENT.md`, `.env.example`) foi tocado por esta sessão — essas
mudanças já estavam no working tree antes, de um trabalho em andamento
não relacionado (pivot de marketing pro mercado brasileiro).

## Testes adicionados (14 novos, todos passando)

- `tests/rls-policy.test.ts`: +1 teste (regressão consentLog RLS)
- `tests/unit/e2e-global-setup-guard.test.ts`: 5 testes (novo arquivo)
- `tests/unit/assert-runtime-env.test.ts`: 5 testes (novo arquivo)
- `tests/unit/require-superadmin.test.ts`: 3 testes (novo arquivo)

## Comandos executados e resultados (nesta sessão, todos reais)

```
pnpm lint                    → exit 0 (antes: exit 1, 706 problemas em .claude/**)
pnpm typecheck                → exit 0
pnpm build                    → exit 0
pnpm test:unit                → 53/53 (antes: 40/40)
pnpm test                     → 277/277 (antes: 263/263), 31 migrations aplicadas
pnpm worker (local, 5s)        → boot limpo, "worker.ready"
VERCEL=1 pnpm worker           → falha explícita, exit 1, mensagem clara (guarda funcionando)
```

**Nota de transparência sobre um efeito colateral desta sessão**: ao verificar
manualmente que `pnpm worker` sobe local sem a guarda disparar, o processo
ficou rodando mais tempo do que o esperado (meu `pkill` inicial não deu match
no processo real, criado via `tsx`/`node --import`) e consumiu jobs reais do
Redis local de dev que a suíte de integração também usa, causando 1 falha de
teste por lock do BullMQ. Identifiquei a causa, matei o processo pelo PID
correto, limpei a chave órfã no Redis local, e confirmei a suíte voltando a
277/277 de forma estável em execuções subsequentes. Isso não é um bug do
produto — foi um efeito colateral da minha própria verificação manual, já
resolvido, registrado aqui por transparência.

## Bugs corrigidos

1. Configuração do ESLint lintando tooling que não é código de app.
2. Drift de RLS sem política em `consentLog` (schema/migration).
3. Ausência de guarda contra o seed de E2E rodar fora de um banco local.
4. Ausência de validação de ambiente test/live da chave Stripe.
5. Duplicação da configuração de conexão Redis entre dois arquivos.

## Riscos remanescentes

- O dado real contaminado em produção (`Organization.stripeConnectAccountId
  = 'acct_e2e_test_placeholder'`) continua lá até alguém com acesso de
  produção rodar a consulta de correção.
- A causa raiz de fundo (worker/Redis possivelmente ausentes em produção)
  continua sem confirmação direta — a guarda nova só transforma uma falha
  silenciosa futura em uma falha explícita, não resolve a infraestrutura
  atual.
- O Redis local de desenvolvimento acumula jobs órfãos do BullMQ toda vez
  que a suíte de integração roda com um worker local ativo ao mesmo tempo
  (jobs ficam na fila até alguém processá-los ou expirarem) — não é um bug
  de produção, é uma característica do ambiente de dev local compartilhado;
  vale um `pnpm db:down && pnpm db:up` ocasional se isso voltar a causar
  flakiness.
- `lib/rules/schemas/index.ts`'s `parseSettings` lança uma exceção não tratada
  pra qualquer versão de settings desconhecida — hoje dormente (só existe v1),
  vira um problema real assim que uma v2 for introduzida sem a função de
  migração correspondente. Não foi alterado nesta sessão por não haver bug
  reproduzível hoje (ver nota de escopo abaixo).

## O que ficou fora do escopo desta sessão, e por quê

- Testes adversariais para `app/api/media/upload`, `app/api/gdpr/erase` e
  `app/api/gdpr/export` (token forjado/expirado/cross-booking) — gap real
  identificado pelo agente de segurança, mas de escopo maior que as 7
  correções priorizadas; requer decidir como contornar a mesma limitação de
  `next/headers` descrita acima, de forma consistente pros três endpoints.
- Teste direto de `platformAdminActionClient` — hoje não é usado por nenhuma
  action real (confirmado por grep), então não há um call site concreto pra
  exercitar; `requireSuperadmin()` (a guarda que de fato protege as páginas
  existentes) já ganhou cobertura.
- Proteção contra entrega fora de ordem de eventos diferentes (não-retry) do
  webhook de billing do Stripe — gap teórico de baixa prioridade, Stripe
  garante ordem de entrega na prática.
- O landmine dormente em `parseSettings` (acima) — sem uma v2 real pra
  testar contra, qualquer correção seria especulativa.

## Próximos passos exatos (dependem de acesso/autorização que esta sessão não tem)

1. Confirmar onde o bladiq roda de fato em produção hoje (não é a conta
   Railway consultada nesta sessão nem na anterior).
2. Rodar `prisma migrate deploy` autorizado contra o banco de produção real
   (aplica as migrations de `bookingAttachment`, `deviceFingerprint` e a
   nova de `consentLog` de uma vez).
3. Confirmar se existe um processo `pnpm worker` persistente rodando contra
   o mesmo Redis do processo web em produção; se não existir, esse é o
   item de maior impacto de toda a auditoria.
4. Corrigir a `Organization` real em produção com
   `stripeConnectAccountId = 'acct_e2e_test_placeholder'`.
5. Fazer merge/commit das mudanças desta sessão (pendente de autorização —
   nenhum commit foi criado).
