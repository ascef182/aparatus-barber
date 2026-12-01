# MVP Fase 1: planos, assinatura justa, remarcação e reembolso do sinal

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar a Fase 1 do design doc: planos Solo/Equipe/Barbearia, cancelamento de assinatura em 1 clique com carência, remarcação pelo cliente e pelo barbeiro, e reembolso automático do sinal.

**Architecture:** Regras de negócio em funções puras (`lib/rules/policies`, `lib/billing`) testadas em unidade. Efeitos (Prisma, Stripe, fila) em `lib/services/*`, sempre dentro do contexto de tenant (`db` com escopo, `requireTenantId`). Server actions finas sobre `staffActionClient` / `customerActionClient`, sem confiar em `organizationId` vindo do cliente.

**Tech Stack:** Next.js (versão com mudanças incompatíveis: ler `node_modules/next/dist/docs/` antes de tocar em rotas/actions), Prisma 6 + Postgres (exclusion constraint `booking_no_overlap`), next-safe-action, Stripe (assinatura + Connect), BullMQ/worker, Vitest (Testcontainers), Playwright, Zod.

**Spec:** `docs/superpowers/specs/2026-11-27-mvp-competitive-positioning-design.md`

## Global Constraints

- Preços/limites (spec): Solo R$ 59,90, 1 profissional; Equipe R$ 74,90, até 3; Barbearia R$ 99,90, até 6; todos com 1 unidade. Rede fora de escopo.
- Assinantes dos planos antigos (`STARTER`, `GROWTH`, `PRO`) continuam com preço e limites atuais (grandfathering). Nunca remover esses valores do enum.
- Toda tabela/consulta nova com `organizationId`; nenhuma action aceita `organizationId` do input; tenant sempre do host (padrão de `tenantActionClient`). Skill `idor-protection` vale para toda action nova.
- **Segurança, mínimo OWASP Top 10 (2021)**, aplicado por tarefa e checado na Task 11: A01 controle de acesso (RBAC + posse + tenant), A02 segredos só por env e nunca em log, A03 injeção (Prisma parametrizado, Zod em todo input), A04 design inseguro (limites de abuso: máximo de remarcações, rate limit), A05 configuração, A07 autenticação (reutilizar `authActionClient`, MFA gate de `staffActionClient`), A08 integridade (idempotência de refund/cancel, webhook com assinatura), A09 logging (audit event em toda mutação sensível, sem PII em log), A10 SSRF (nenhuma URL vinda do usuário em chamadas servidor).
- Mensagens de erro ao usuário em `ActionError`; erro inesperado nunca vaza detalhe (já tratado em `lib/safe-action.ts`).
- Textos de UI em `messages/pt.json`, `messages/en.json` e alemão (teste `tests/unit/i18n-locales.test.ts` deve continuar verde).
- TDD: teste falhando primeiro, depois implementação mínima. Cobertura de 80% ou mais nos arquivos novos/alterados.
- Dados nunca são apagados ao cancelar assinatura (spec: "sem bloquear dados").
- Sem `console.log`; usar `logger`. Sem mutação de objetos de entrada.
- Commits em português ou inglês convencional (`feat:`, `fix:`, `test:`), um por tarefa, terminando com a linha `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

Entradas e falhas que o spec implica mas nenhuma tarefa trata por padrão; cada uma tem teste na tarefa indicada.

1. Cliente A remarca ou cancela a reserva do cliente B, ou de outra barbearia, por `bookingId` (IDOR). Esperado: "Reserva não encontrada." (Task 9).
2. Duas remarcações simultâneas para o mesmo horário, ou o mesmo clique duas vezes. Esperado: uma vence, a outra recebe `SLOT_TAKEN_MESSAGE`; nunca duas reservas sobrepostas (Task 8).
3. Remarcar para um horário que sobrepõe o próprio horário antigo (ex.: 10:00 para 10:15). Esperado: permitido, a reserva não conflita consigo mesma (Task 8).
4. Reembolso chamado duas vezes (retry, duplo clique, webhook repetido). Esperado: um único reembolso no Stripe e total reembolsado nunca acima do valor pago (Task 6).
5. Dono troca para o plano Solo tendo 3 profissionais ativos. Esperado: checkout recusado com mensagem clara (Task 3).
6. Assinatura `past_due` dentro da carência. Esperado: agenda, página pública e dashboard seguem funcionando (Task 4).
7. Profissional (role `professional`) tenta cancelar a assinatura. Esperado: sem permissão (Task 5).

---

## Mapa de arquivos

| Arquivo | Ação | Responsabilidade |
|---|---|---|
| `prisma/schema.prisma` | Modificar | Enum `SubscriptionPlan` + `SOLO/EQUIPE/BARBEARIA`; `Organization.cancelAtPeriodEnd`; `Booking.rescheduleCount`, `Booking.originalStartAt` |
| `prisma/migrations/*` | Criar | Uma migração por mudança de schema |
| `lib/billing/plan-limits.ts` | Modificar | Limites e preços dos novos planos; `getPlanStaffLimit` |
| `lib/stripe.ts`, `lib/env.ts` | Modificar | `SaaSPlans` com novos price ids; envs novas, antigas opcionais |
| `app/_actions/create-subscription-checkout.ts` | Modificar | Aceitar novos planos; recusar downgrade abaixo do uso |
| `app/_actions/cancel-subscription.ts` | Criar | Cancelar/retomar no fim do período |
| `app/api/stripe/billing/webhook/route.ts` | Modificar | Espelhar `cancel_at_period_end` |
| `lib/rules/policies/reschedule.ts` | Criar | Política pura de remarcação |
| `lib/rules/policies/refund.ts` | Criar | Política pura de valor a reembolsar + texto da regra |
| `lib/scheduling/availability.ts` | Modificar | `excludeBookingId` na consulta |
| `lib/services/booking-service.ts` | Modificar | `rescheduleBooking`, `refundBookingPayment`, integração no cancelamento |
| `app/_actions/reschedule-booking.ts` | Criar | Actions de cliente e de staff |
| `lib/notifications.ts` | Modificar | Tipo `"rescheduled"` |
| `app/_components/marketing/pricing-section.tsx`, `app/(protected)/dashboard/billing/*` | Modificar | UI dos planos e do botão de cancelar |
| `PRODUCT.md` | Modificar | Preços e escopo novos |

---

### Task 1: Linha de base de verificação

**Files:**
- Create: `docs/superpowers/plans/baseline-2026-11-27.md` (resultado dos comandos, para distinguir falhas antigas de novas)

**Interfaces:** nenhuma.

- [ ] **Step 1: Criar branch** `feat/mvp-fase1` a partir da atual (`git switch -c feat/mvp-fase1`).
- [ ] **Step 2: Rodar a linha de base**: `pnpm typecheck && pnpm lint && pnpm test:unit && pnpm test`. Expected: registrar no arquivo de baseline cada falha pré-existente (nome do teste e causa). Docker precisa estar de pé (`pnpm db:up`) para os testes de integração.
- [ ] **Step 3: Confirmar** `node_modules/next/dist/docs/` lido para server actions e route handlers; anotar no baseline qualquer API que difira do que o código atual assume.
- [ ] **Step 4: Commit** `docs: baseline de verificação da fase 1`.

---

### Task 2: Novos planos no modelo e nos limites

**Files:**
- Modify: `prisma/schema.prisma` (enum `SubscriptionPlan`), `lib/billing/plan-limits.ts`
- Create: migração `add_subscription_plans_solo_equipe_barbearia`
- Test: `tests/plan-limits.test.ts`

**Interfaces:**
- Produces: `PLAN_LIMITS` com chaves `SOLO | EQUIPE | BARBEARIA | STARTER | GROWTH | PRO`; `isPlanLimitReached(plan, count, resource)` (assinatura inalterada); `getPlanStaffLimit(plan: SubscriptionPlan | null): number | null`.

- [ ] **Step 1: Write the failing tests** em `tests/plan-limits.test.ts` (manter os existentes e acrescentar):
  `isPlanLimitReached("SOLO", 1, "staff") === true`; `("SOLO", 0, "staff") === false`; `("EQUIPE", 3, "staff") === true`; `("EQUIPE", 2, "staff") === false`; `("BARBEARIA", 6, "staff") === true`; `("BARBEARIA", 5, "staff") === false`; `("SOLO", 1, "locations") === true`; `PLAN_LIMITS.SOLO.priceInCents === 5990`, `EQUIPE === 7490`, `BARBEARIA === 9990`; `getPlanStaffLimit("EQUIPE") === 3`; `getPlanStaffLimit(null) === 6` (trial usa o teto da Barbearia, decisão: o trial não deve limitar a avaliação). O teste antigo `uses Starter limits during trial` muda para esse novo comportamento; planos antigos mantêm seus testes.
- [ ] **Step 2: Run** `pnpm vitest run tests/plan-limits.test.ts`. Expected: FAIL (planos inexistentes).
- [ ] **Step 3: Adicionar** os três valores ao enum `SubscriptionPlan`, rodar `pnpm db:migrate --name add_subscription_plans_solo_equipe_barbearia`, e implementar em `lib/billing/plan-limits.ts` as entradas `SOLO {locations:1, staff:1, 5990}`, `EQUIPE {1,3,7490}`, `BARBEARIA {1,6,9990}`; `isPlanLimitReached` usa `getPlanStaffLimit`/limite de locations com fallback de trial = `BARBEARIA`.
- [ ] **Step 4: Run** `pnpm vitest run tests/plan-limits.test.ts && pnpm typecheck`. Expected: PASS. Typecheck vai apontar os `Record<SubscriptionPlan, ...>` que faltam (ex.: `pricing-section.tsx`, `SaaSPlans`); corrigir só o necessário para compilar, o resto é Task 3 e 7.
- [ ] **Step 5: Commit** `feat(billing): planos Solo, Equipe e Barbearia`.

---

### Task 3: Checkout com novos planos e trava de downgrade

**Files:**
- Modify: `lib/stripe.ts` (`SaaSPlans`), `lib/env.ts`, `app/_actions/create-subscription-checkout.ts`, `.env.example` (se existir), `docs/ENVIRONMENT.md`
- Test: `tests/integration/subscription-checkout.test.ts` (criar), `tests/unit/assert-runtime-env.test.ts` (ajustar)

**Interfaces:**
- Consumes: `getPlanStaffLimit` (Task 2).
- Produces: `SaaSPlans` com `SOLO/EQUIPE/BARBEARIA` lendo `STRIPE_PRICE_SOLO_MONTHLY`, `STRIPE_PRICE_EQUIPE_MONTHLY`, `STRIPE_PRICE_BARBEARIA_MONTHLY`; `assertPlanFitsCurrentUsage(plan, activeStaffCount): void` (lança `ActionError`), exportada de `create-subscription-checkout.ts` ou de `lib/billing/plan-limits.ts` (preferir esta).

- [ ] **Step 1: Write the failing tests.** Unidade: `assertPlanFitsCurrentUsage("SOLO", 2)` lança com mensagem contendo "2 profissionais" e "Solo"; `("EQUIPE", 3)` não lança; `("PRO", 99)` não lança. Integração (action com sessão de owner mockada como nos testes `action-rbac.test.ts`): checkout para `SOLO` com 3 staff ativos retorna erro e não chama `stripe.checkout.sessions.create` (espiar); para `EQUIPE` com 3 staff chama com o `priceId` de `STRIPE_PRICE_EQUIPE_MONTHLY`; plano fora do enum é rejeitado pelo Zod; `role: manager` sem `billing:manage` recebe "Sem permissão para esta ação.".
- [ ] **Step 2: Run** `pnpm vitest run tests/integration/subscription-checkout.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `lib/env.ts`: três variáveis novas obrigatórias, as três antigas (`STARTER/GROWTH/PRO`) passam a opcionais (assinantes legados). `SaaSPlans` ganha as novas chaves. A action aceita `z.enum([...seis])`, conta `staff` ativos do tenant (via `db`, escopo automático) e chama `assertPlanFitsCurrentUsage` antes de criar a sessão. `docs/ENVIRONMENT.md` lista as envs novas.
- [ ] **Step 4: Run** testes da tarefa + `pnpm vitest run tests/unit/assert-runtime-env.test.ts tests/plan-limits.test.ts`. Expected: PASS.
- [ ] **Step 5: Passo manual (registrar no PR, não automatizável):** criar no Stripe (modo teste e produção) os 3 preços mensais em BRL e colocar os ids nas envs. Sem isso a Task 3 só passa em teste.
- [ ] **Step 6: Commit** `feat(billing): checkout dos novos planos com trava de downgrade`.

---

### Task 4: Carência: provar que `PAST_DUE` não bloqueia e que cancelar não apaga dados

**Files:**
- Modify (somente se o teste falhar): `lib/safe-action.ts`, `app/(protected)/dashboard/layout.tsx`
- Test: `tests/integration/billing-grace.test.ts` (criar)

**Interfaces:**
- Consumes: `updateSubscriptionFromStripe` (`lib/services/organization-service.ts`), `tenantActionClient`, `publicTenantActionClient`.
- Produces: constante `GRACE_PERIOD_DAYS = 7` exportada de `lib/services/organization-service.ts`, usada pelo webhook em vez do literal `7 * 86400000`.

- [ ] **Step 1: Write the failing/characterization tests.** (a) Org com `subscriptionStatus: "PAST_DUE"`, `gracePeriodEndsAt` no futuro e `status` `ACTIVE`: uma action de tenant (ex.: `createManualBooking`) e a página pública `getOrganizationBySlug` + `publicTenantActionClient` seguem funcionando. (b) `updateSubscriptionFromStripe(org, {status: "CANCELED", ...})` move `status` para `CHURNED` e **não** apaga `booking`, `customer`, `service` (contar antes e depois). (c) `gracePeriodEndsAt` gravado pelo webhook é `now + GRACE_PERIOD_DAYS` (tolerância de 1 minuto). Expected hoje: (a) e (b) provavelmente já passam; (c) falha por falta da constante.
- [ ] **Step 2: Run** `pnpm vitest run tests/integration/billing-grace.test.ts`. Expected: (c) FAIL; se (a) falhar, corrigir o bloqueio indevido no menor ponto (gate de status), pois é o bug que a Booksy comete.
- [ ] **Step 3: Implement** `GRACE_PERIOD_DAYS`, usar no webhook. Documentar no comentário de `updateSubscriptionFromStripe` que `CHURNED` bloqueia ações mas retém dados (retenção em `docs/data-retention-policy.md`).
- [ ] **Step 4: Run** a suíte da tarefa e `pnpm vitest run tests/integration/stripe-webhooks.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `test(billing): carência de 7 dias e retenção de dados no cancelamento`.

---

### Task 5: Cancelar e retomar assinatura em um clique

**Files:**
- Modify: `prisma/schema.prisma` (`Organization.cancelAtPeriodEnd Boolean @default(false)`), `app/api/stripe/billing/webhook/route.ts`, `lib/services/organization-service.ts` (`SubscriptionUpdate.cancelAtPeriodEnd?: boolean`), `app/(protected)/dashboard/billing/billing-controls.tsx`, `app/(protected)/dashboard/billing/page.tsx`, `messages/{pt,en,de}.json`
- Create: `app/_actions/cancel-subscription.ts`, migração `add_organization_cancel_at_period_end`
- Test: `tests/integration/cancel-subscription.test.ts`

**Interfaces:**
- Produces: `cancelSubscription` e `resumeSubscription`, ambas `staffActionClient({ billing: ["manage"] })`, sem input, retornando `{ cancelAtPeriodEnd: boolean }`.

- [ ] **Step 1: Write the failing tests** (Stripe mockado, espiar `subscriptions.update`): `cancelSubscription` chama `stripe.subscriptions.update(org.stripeSubscriptionId, { cancel_at_period_end: true })` com a `stripeSubscriptionId` **da organização do host**, nunca de input; sem assinatura → `ActionError("Nenhuma assinatura encontrada.")`; role `manager`, `reception` e `professional` → "Sem permissão para esta ação."; owner de outro tenant com sessão válida → "Sem acesso a esta organização." (cobre Review Focus 7); chamada repetida é idempotente (segunda não gera erro e `update` pode ser chamado de novo sem efeito); `resumeSubscription` envia `cancel_at_period_end: false`; ambas gravam audit event `SUBSCRIPTION_CANCEL_REQUESTED` / `SUBSCRIPTION_RESUMED` com `organizationId`. Webhook: evento `customer.subscription.updated` com `cancel_at_period_end: true` grava `cancelAtPeriodEnd = true` na org.
- [ ] **Step 2: Run** `pnpm vitest run tests/integration/cancel-subscription.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** schema + migração, actions (rate limit via `checkRateLimit` com chave `cancel-subscription:{orgId}`, 5 por hora), espelhamento no webhook (fonte da verdade é o Stripe; a action não grava `cancelAtPeriodEnd`, só o webhook grava, evitando divergência). UI em `billing-controls.tsx`: botão "Cancelar assinatura" visível quando `hasSubscription`, abre `AlertDialog` (Radix já instalado) com texto "Você mantém acesso até {data}. Seus dados não são apagados."; se `cancelAtPeriodEnd`, mostrar "Cancelamento agendado para {data}" com botão "Manter assinatura". Texto acessível, foco gerenciado pelo AlertDialog, estado não só por cor.
- [ ] **Step 4: Run** testes da tarefa + `pnpm typecheck && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): cancelar e retomar assinatura em um clique`.

---

### Task 6: Política de reembolso e reembolso automático do sinal

**Files:**
- Create: `lib/rules/policies/refund.ts`, `tests/unit/refund-policy.test.ts`, `tests/integration/booking-refund.test.ts`
- Modify: `lib/services/booking-service.ts` (`refundBookingPayment`, chamada dentro de `cancelBooking`), `lib/services/audit-service.ts` (ações `REFUND_REQUESTED`, `REFUND_FAILED`, se for união tipada)

**Interfaces:**
- Produces: `calculateRefundInCents(booking: { onlinePaymentAmountInCents: number; refundedAmountInCents: number; paymentStatus: PaymentStatus }, cancellation: { cancelledByStaff: boolean; lateCancellation: boolean }): number` em `lib/rules/policies/refund.ts` (devolve o saldo reembolsável automático: 0 quando o cliente cancela com `lateCancellation`); `refundBookingPayment(bookingId: string, amountInCents: number): Promise<{ refunded: boolean }>` em `booking-service.ts`; `settleLateCancelledDeposit(bookingId: string, decision: "refund" | "keep"): Promise<{ refundedInCents: number }>` em `booking-service.ts`; action `settleLateCancelledDeposit` em `app/_actions/settle-deposit.ts` (`staffActionClient({ booking: ["cancel"] })`, input `{ bookingId: uuid, decision: "refund" | "keep" }`, com `assertOwnBookingAccess`, aceita só reserva `CANCELLED` com `cancelledBy` do cliente e cancelamento tardio).

Regra (definida pelo dono do produto em 27/11; o padrão "reter" é decisão minha): 
- Cancelamento feito pela barbearia: devolve 100% do que foi pago online e ainda não reembolsado, em qualquer horário.
- Cancelamento do cliente **fora** da janela (`freeUntilHoursBefore`, hoje 24h): devolve 100% automaticamente.
- Cancelamento do cliente **dentro** da janela: o sinal fica **retido** por padrão (a barbearia segurou a vaga). O dono pode escolher devolver, com um clique, via `settleLateCancelledDeposit`. Escolher "ficar" apenas registra a decisão; escolher "devolver" reembolsa o saldo. O dono pode mudar de ideia depois (devolver mesmo após ter ficado).
- Só reserva com `paymentStatus` `PAID` ou `PARTIALLY_REFUNDED` reembolsa. `cancellationFeeInCents` continua sendo calculado como hoje e é independente do sinal retido.
- Modificar `lib/rules/policies/cancellation.ts`: a variante `allowed: true` de `CancellationCheck` ganha `lateCancellation: boolean` (verdadeiro quando `now > freeUntil`), para a regra do sinal não depender de a taxa ser maior que zero.

- [ ] **Step 1: Write the failing tests.** Unidade (`calculateRefundInCents`): staff cancela, pago 3000, reembolsado 0 → 3000; staff cancela mesmo com `lateCancellation: true` → 3000; cliente cancela fora da janela (`lateCancellation: false`) → 3000; cliente cancela dentro da janela (`lateCancellation: true`) → 0 (sinal retido); `paymentStatus: "NONE"` ou `"PENDING"` → 0; já reembolsado 3000 de 3000 → 0; reembolsado parcial 1000 de 3000 por staff → 2000; valores nunca negativos. Unidade (`checkCancellation`): cancelar 25h antes → `lateCancellation: false`; 23h antes → `true`; exatamente no limite (24h) → `false`. Integração de `settleLateCancelledDeposit`: `"refund"` em cancelamento tardio de cliente chama `refunds.create` com `idempotencyKey: "refund-booking-<id>"` e valor igual ao saldo; `"keep"` não chama o Stripe e grava audit `DEPOSIT_RETAINED`; chamar `"refund"` duas vezes não duplica; reserva cancelada pelo staff, reserva não cancelada, reserva de outra org e `professional` de outro profissional são recusadas ("Reserva não encontrada." ou "Sem permissão para esta ação."). Integração (Stripe mockado, espiar `refunds.create`): cancelar reserva `PAID` por staff chama `refunds.create({ payment_intent, amount }, { stripeAccount: org.stripeConnectAccountId, idempotencyKey: "refund-booking-<id>" })`; chamar `cancelBooking` duas vezes não gera segundo refund (Review Focus 4); falha do Stripe (rejeitar a promise) mantém a reserva `CANCELLED`, registra audit `REFUND_FAILED`, chama `Sentry.captureException` e **não** lança para o cliente; reserva sem pagamento online não chama o Stripe; booking de outra org nunca é lido (tenant isolation).
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/refund-policy.test.ts tests/integration/booking-refund.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** a função pura e `refundBookingPayment` (usa `stripePaymentIntentId` e `stripeConnectAccountId` da própria org via `db` com escopo; valor sempre recalculado no servidor, nunca de input). Chamar de `cancelBooking` depois do `update` de status e antes das notificações; `cancelledByStaff` = `cancelledBy` presente e diferente do `customer.userId` da reserva. O total reembolsado continua sendo gravado só pelo webhook existente (`applyRefundToBooking`), evitando contagem dupla.
- [ ] **Step 4: Run** os dois arquivos + `pnpm vitest run tests/integration/booking-flow.test.ts tests/integration/stripe-webhooks.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(booking): reembolso automático do sinal no cancelamento`.

---

### Task 7: Regra de reembolso visível antes do pagamento e aviso de reembolso pendente

**Files:**
- Modify: `lib/rules/policies/refund.ts` (acrescentar `describeRefundPolicy`), `app/t/[slug]/service-item.tsx` (ou o componente que abre o pagamento; localizar com `grep -rn "createBookingPaymentCheckout" app`), `app/t/[slug]/account/(protected)/bookings/new-booking-sheet.tsx`, `messages/{pt,en,de}.json`, agenda do dashboard (selo "reembolso pendente")
- Test: `tests/unit/refund-policy.test.ts` (estender), `tests/unit/i18n-locales.test.ts` (já cobre paridade)

**Interfaces:**
- Produces: `describeRefundPolicy(rules: ResolvedRules): { freeUntilHoursBefore: number }` (dado para a UI formatar com i18n; sem strings na função pura).

- [ ] **Step 1: Write the failing tests:** `describeRefundPolicy` devolve exatamente os campos de `rules.cancellation`; um teste de componente/unidade garante que a chave i18n `booking.refundPolicy` existe nos três idiomas com os placeholders `{hours}` e `{fee}`.
- [ ] **Step 2: Run** `pnpm vitest run tests/unit/refund-policy.test.ts tests/unit/i18n-locales.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** a função e exibir, no passo anterior ao botão de pagar, o texto "Cancele até {hours}h antes e o sinal volta para você. Depois disso, a barbearia pode ficar com o sinal pela vaga reservada. Se a barbearia cancelar, você recebe o sinal de volta." Na agenda do dashboard, dois selos derivados (sem coluna nova), com texto e ícone, não só cor: "Reembolso pendente" para `status === "CANCELLED" && paymentStatus === "PAID"` cancelada pela barbearia (falha de reembolso); e "Sinal retido: decidir" para cancelamento tardio do cliente com `paymentStatus === "PAID"`, com botões "Devolver sinal" e "Ficar com o sinal" que chamam `settleLateCancelledDeposit`. Adicionar teste de unidade que a chave i18n `booking.depositRetained` existe nos três idiomas.
- [ ] **Step 4: Run** testes da tarefa + `pnpm typecheck && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(booking): regra de reembolso visível antes de pagar`.

---

### Task 8: Remarcação: política pura e consulta de disponibilidade

**Files:**
- Modify: `prisma/schema.prisma` (`Booking.rescheduleCount Int @default(0)`, `Booking.originalStartAt DateTime? @db.Timestamptz`), `lib/scheduling/availability.ts` (`AvailabilityQuery.excludeBookingId?: string`)
- Create: `lib/rules/policies/reschedule.ts`, migração `add_booking_reschedule_fields`
- Test: `tests/unit/reschedule-policy.test.ts`, `tests/unit/availability.test.ts` (estender; excluído da config de unidade, rodar pela suíte completa)

**Interfaces:**
- Produces: `MAX_RESCHEDULES = 2`; `checkReschedule(booking: { startAt: Date; status: BookingStatus; rescheduleCount: number }, rules: ResolvedRules, now: Date, actor: "customer" | "staff"): { allowed: true } | { allowed: false; reason: "already_started" | "invalid_status" | "limit_reached" | "outside_window" }`.

Regras (decisão minha): só `CONFIRMED` ou `PENDING`; reserva já iniciada nunca; cliente só dentro da janela grátis de cancelamento (`freeUntilHoursBefore`) para não existir remarcação como fuga de taxa; no máximo `MAX_RESCHEDULES` remarcações pelo cliente; staff ignora janela e limite (mas não ignora status/iniciada).

- [ ] **Step 1: Write the failing tests.** Política: cliente dentro da janela e count 0 → allowed; cliente fora da janela → `outside_window`; cliente com `rescheduleCount: 2` → `limit_reached`; staff com count 5 fora da janela → allowed; `now >= startAt` → `already_started`; status `COMPLETED`, `CANCELLED`, `NO_SHOW`, `PENDING_PAYMENT` → `invalid_status`. Disponibilidade: com uma reserva `CONFIRMED` das 10:00 às 10:30, `getAvailableSlots` sem `excludeBookingId` não oferece 10:15; com `excludeBookingId` da própria reserva, oferece 10:15 (Review Focus 3).
- [ ] **Step 2: Run** testes. Expected: FAIL.
- [ ] **Step 3: Implement** política pura, migração e o filtro `id: { not: excludeBookingId }` na busca de reservas conflitantes de `availability.ts`.
- [ ] **Step 4: Run** `pnpm vitest run tests/unit/reschedule-policy.test.ts` e a suíte completa `pnpm test` (inclui `availability.test.ts`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(booking): política de remarcação e disponibilidade ignorando a própria reserva`.

---

### Task 9: Serviço de remarcação, notificações e actions

**Files:**
- Modify: `lib/services/booking-service.ts` (`rescheduleBooking`, `rescheduleBookingForCustomer`), `lib/notifications.ts` (tipo `"rescheduled"`, template e-mail pt/en/de, regra de envio só para `CONFIRMED`), `lib/email-translations.ts`
- Create: `app/_actions/reschedule-booking.ts`
- Test: `tests/integration/booking-reschedule.test.ts`, `tests/security/reschedule-idor.test.ts`

**Interfaces:**
- Consumes: `checkReschedule`, `getAvailableSlots({ excludeBookingId })` (Task 8), `assertOwned`, `assertOwnBookingAccess`, `notifyMatchingWaitlistEntries`, `enqueueBookingNotification`, `logAuditEvent`.
- Produces: `rescheduleBooking(input: { bookingId: string; newStartAt: Date; actor: "customer" | "staff"; actorUserId: string }): Promise<Booking>` (primitiva interna, assume autorização feita); `rescheduleBookingForCustomer(bookingId: string, expectedCustomerId: string, newStartAt: Date, actorUserId: string): Promise<Booking>` (checa posse); actions `rescheduleMyBooking` (`customerActionClient`, input `{ bookingId: uuid, newStartAt: ISO datetime }`) e `rescheduleBookingAsStaff` (`staffActionClient({ booking: ["update"] })`, mesmo input, com `assertOwnBookingAccess`).

Comportamento de `rescheduleBooking`: mesmo serviço e profissional; valida política e slot (via `getAvailableSlots`, `excludeBookingId`); atualiza `startAt`, `endAt` (preservando buffers do serviço), `originalStartAt` (só se nulo), `rescheduleCount + 1` com `updateMany` guardado por `id`, `status` e `startAt` antigo (se `count === 0`, outra mudança venceu: `SLOT_TAKEN_MESSAGE`); exclusion constraint do banco é a autoridade contra sobreposição (capturar como em `createBooking`); reenvia lembrete (novo job com delay recalculado; o job antigo vira no-op porque o worker confere `startAt`); enfileira `"rescheduled"`; avisa lista de espera sobre o horário liberado; audit `BOOKING_RESCHEDULED` com `{ from, to }`; sem taxa nem novo pagamento (o sinal continua ligado à reserva).

- [ ] **Step 1: Write the failing tests.** Integração: remarcar reserva própria para slot livre muda `startAt/endAt`, soma 1 em `rescheduleCount`, grava `originalStartAt`, enfileira `rescheduled` e audita; remarcar para 10:15 uma reserva de 10:00 funciona (Review Focus 3); duas remarcações concorrentes (`Promise.allSettled`) para o mesmo slot: exatamente uma resolve e a outra rejeita com `SLOT_TAKEN_MESSAGE` (Review Focus 2); terceira remarcação do cliente → erro "limite"; staff remarca fora da janela → ok; slot fora do expediente ou ocupado → `SLOT_TAKEN_MESSAGE`; reserva `COMPLETED`/`CANCELLED` → recusada; `newStartAt` no passado → recusada. Segurança (`tests/security/reschedule-idor.test.ts`): cliente A com `bookingId` do cliente B (mesma org) → "Reserva não encontrada."; cliente de org X com `bookingId` de org Y → "Reserva não encontrada." e nenhuma linha alterada; `professional` remarcando reserva de outro profissional → negado por `assertOwnBookingAccess`; input inválido (`bookingId` não-uuid, `newStartAt` não-ISO, `newStartAt` com string de 10 mil caracteres) → erro de validação Zod sem tocar o banco; rate limit: a 11ª tentativa em 1 minuto por usuário é recusada (`checkRateLimit`, chave `reschedule:{userId}`).
- [ ] **Step 2: Run** `pnpm vitest run tests/integration/booking-reschedule.test.ts tests/security/reschedule-idor.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** conforme o comportamento acima. Mensagens de erro de negócio em português via `ActionError`.
- [ ] **Step 4: Run** testes da tarefa + `pnpm vitest run tests/integration/booking-flow.test.ts tests/integration/waitlist-service.test.ts tests/security`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(booking): remarcação pelo cliente e pelo barbeiro`.

---

### Task 10: Interface de remarcação e página de planos

**Files:**
- Modify: `app/t/[slug]/account/(protected)/bookings/my-bookings.tsx`, `app/app/bookings/page.tsx` (botão "Remarcar" ao lado de "Cancelar"), agenda do dashboard (ação "Remarcar" para staff), `app/_components/marketing/pricing-section.tsx` (renderizar os 3 planos novos com preço de `PLAN_LIMITS`; planos antigos não aparecem), `app/(protected)/dashboard/billing/billing-controls.tsx` (botões dos novos planos), `messages/{pt,en,de}.json`, `PRODUCT.md`
- Test: `tests/e2e/reschedule.spec.ts` (Playwright), `tests/unit/offer.test.ts` (se checar preços), `tests/unit/i18n-locales.test.ts`

**Interfaces:**
- Consumes: `rescheduleMyBooking`, `rescheduleBookingAsStaff` (Task 9); `getPublicAvailability` existente para escolher o novo horário.

- [ ] **Step 1: Write the failing e2e** `tests/e2e/reschedule.spec.ts`: cliente logado abre "Minhas reservas", clica "Remarcar", escolhe outro horário, vê confirmação; a lista mostra o novo horário; reserva fora da janela mostra o botão desabilitado com explicação em texto; fluxo navegável só por teclado.
- [ ] **Step 2: Run** `pnpm test:e2e -g reschedule`. Expected: FAIL.
- [ ] **Step 3: Implement** a UI reaproveitando o seletor de horários existente; tela de planos com Solo, Equipe, Barbearia e a frase "preço fixo por barbearia, sem cobrança por cadeira extra dentro do plano"; atualizar `PRODUCT.md` (preços novos, loja de produtos e caixa passam a estar no escopo, Rede depois). Não prometer captação de clientes na copy (anti-objetivo do spec).
- [ ] **Step 4: Run** `pnpm test:e2e -g reschedule && pnpm vitest run tests/unit && pnpm typecheck && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): remarcação e página de planos novos`.

---

### Task 11: Revisão de segurança e verificação final

**Files:**
- Create: `docs/superpowers/plans/security-review-fase1-2026-11-27.md`
- Test: suíte completa

- [ ] **Step 1: Rodar** `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`. Expected: tudo verde, ou apenas as falhas já registradas no baseline (Task 1), sem nenhuma nova.
- [ ] **Step 2: Cobertura:** `pnpm vitest run --coverage` e conferir 80% ou mais em `lib/rules/policies/reschedule.ts`, `lib/rules/policies/refund.ts`, `lib/billing/plan-limits.ts`, `app/_actions/cancel-subscription.ts`, `app/_actions/reschedule-booking.ts` e nas funções novas de `booking-service.ts`. Expected: relatório anexado ao arquivo de revisão; adicionar testes onde faltar.
- [ ] **Step 3: Revisão de segurança** com a skill `security-review` e o agente `ecc:security-reviewer` sobre `git diff main...HEAD`, conferindo item a item OWASP A01 a A10 contra as Global Constraints. Cada achado CRITICAL/HIGH é corrigido com teste antes de seguir; MEDIUM e LOW ficam listados no arquivo de revisão.
- [ ] **Step 4: Revisão de código** com `ecc:code-reviewer`; tratar CRITICAL e HIGH.
- [ ] **Step 5: `pnpm audit --prod`** e registrar vulnerabilidades altas ou críticas; nenhuma dependência nova foi adicionada neste plano.
- [ ] **Step 6: Commit** `docs: revisão de segurança da fase 1`.

---

## Autoavaliação

- **Cobertura do spec:** planos e preços (Tasks 2, 3, 10); P5 cancelar em 1 clique e carência (4, 5); P4 remarcação (8, 9, 10); P6 sinal e reembolso, regra visível (6, 7); segurança e testes como requisito fixo (Global Constraints, 11). P7, P1, P2, P3 e P8 ficam para as Fases 2 e 3, fora deste plano por decisão do spec.
- **Pontos que dependem de você:** (a) criar os 3 preços no Stripe (Task 3, Step 5); (b) confirmar a regra de reembolso e de remarcação marcadas como "decisão minha" nas Tasks 6 e 8; (c) trial usando o teto de 6 profissionais (Task 2).
- **Risco conhecido:** o dono troca para um plano menor depois de assinar. A trava existe só no checkout; reduzir plano pelo portal do Stripe não passa por ela. Tratar na Fase 2 ou desligar troca de plano no portal.
