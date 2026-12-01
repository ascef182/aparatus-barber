# Auditoria de segurança pré-lançamento (2026-11-27)

Escopo: isolamento entre negócios (multi-tenant), autorização por papel, autenticação, rotas de API, webhooks, cabeçalhos, banco de dados, dependências e eliminação de dados (LGPD). Método: enumerar tudo que recebe id do cliente, classificar, e confirmar com teste de verdade, não por leitura. Toda correção tem teste que falha sem ela (mutação conferida).

Não é pentest externo. Não cobre infraestrutura de produção, que ainda não existe.

## O que foi corrigido

| # | Gravidade | Achado | Correção | Prova |
|---|---|---|---|---|
| 1 | Alta | **O app do cliente final estava quebrado para clientes de verdade.** `customerActionClient` era construído sobre `tenantActionClient`, que exige vínculo com a equipe, então todo cliente era recusado com "Sem acesso a esta organização" (cancelar, listar reservas, agendar logado, lista de espera, cupons, mensagens, perfil). Falhava fechado (nada vazava), mas bloqueava o lançamento, e nenhum teste executava esses middlewares. | `lib/safe-action.ts`: a resolução do tenant virou uma base sem exigência de equipe. | `tests/integration/safe-action-gates.test.ts` (executa a cadeia real) e `tests/e2e/customer-account.spec.ts` |
| 2 | Alta | **A migração cria a role `app_runtime` com a senha `app_runtime_change_me`, que está no repositório.** As políticas de RLS confiam no parâmetro de sessão `app.bypass_rls`, que qualquer conexão dessa role pode ligar. Quem soubesse a senha leria todos os tenants. | Guarda de boot em produção: recusa a senha padrão. | `tests/unit/runtime-db-guard.test.ts`, `tests/integration/runtime-db-guard.test.ts` |
| 3 | Média | Nada impedia o app de subir em produção como superusuário, role com `BYPASSRLS`, dono das tabelas, ou com `RUNTIME_DATABASE_URL` igual à URL do dono (RLS desligada em silêncio). | Mesma guarda (`lib/ops/runtime-db-guard.ts`, ligada em `instrumentation.ts` e no worker). Não roda em desenvolvimento nem durante o build. | Idem, com roles reais no Postgres |
| 4 | Média | `POST /api/gdpr/erase` apagava a conta de forma irreversível só com o cookie de sessão (sem confirmação nem checagem de origem). O cookie vale em todos os subdomínios. | Exige `Origin` do mesmo site (`lib/http-origin.ts`) e `{"confirm": true}`. | `tests/unit/http-origin.test.ts`, `tests/e2e/customer-account.spec.ts` |
| 5 | Alta (LGPD) | **A eliminação de dados era incompleta e não tinha tela.** Sobravam `userId`, `tags`, anotações e motivo de cancelamento das reservas, o conteúdo das mensagens e as fotos de referência (que podem mostrar o rosto) no banco e na Cloudinary. A migração revogava `DELETE` em `bookingAttachment`. A política de privacidade mandava o titular fazer um `POST` na API. | `eraseCustomersForUser` reescrito; migração devolve `DELETE`; `lib/cloudinary.ts` apaga as imagens; botões "Baixar meus dados" e "Apagar meus dados" no perfil do cliente. Se a Cloudinary falhar, a eliminação inteira aborta antes de anonimizar (o titular tenta de novo). | `tests/integration/customer-erasure.test.ts` (6 mutações), `tests/unit/cloudinary.test.ts`, E2E |
| 6 | Média | Cliente logado criava reserva em negócio com teste grátis vencido (o wizard público já bloqueava). | `customerBookingActionClient`, nas 3 ações que criam reserva. Cancelar e ler seguem liberados. | `safe-action-gates.test.ts` |
| 7 | Baixa | 7 vulnerabilidades moderadas em dependências e `@stripe/stripe-js` instalado sem uso. | `overrides` (moment, brace-expansion, glob, minimatch), vitest 4.1.12, dependência removida. `pnpm audit --prod`: nenhuma vulnerabilidade conhecida. Build de produção validado. | Build, 518 testes, 49 E2E |

Dois guardas de arquitetura passaram a rodar nos testes (`tests/unit/authz-architecture.test.ts`): o cliente cru `prisma` nunca toca um modelo de tenant, e a primitiva `cancelBooking` (que não checa posse) só é usada dentro do serviço.

## O que foi verificado e está correto

- Nenhum schema de action aceita `organizationId` ou `userId` do cliente.
- 22 das 25 tabelas com `organizationId` têm RLS e política. As 3 sem RLS são `member` e `invitation` (gerenciadas pelo better-auth, escopo no código, testado) e `deviceFingerprint` (dado de plataforma).
- `app_runtime` não é superusuária nem tem `BYPASSRLS`.
- Os portões reais (sessão, tenant do host, membership, papel, MFA do dono após o prazo, teste grátis, organização suspensa) executam e são recusados como esperado (13 casos).
- Acesso "só às próprias reservas" do profissional: `assertOwnBookingAccess` e `resolveOwnStaffBookingFilter` falham fechado.
- Webhooks do Stripe verificam assinatura e são idempotentes.
- Upload de imagem: tenant do host, limite de taxa, token assinado por reserva, assinatura do arquivo, só JPEG/PNG/WebP.
- SQL cru só com `set_config` parametrizado. Os dois `dangerouslySetInnerHTML` são seguros. Nenhum redirecionamento usa dado do usuário. Imagem de capa validada como Cloudinary.
- Leitura do IP do cliente não é forjável (e o boot exige `TRUSTED_PROXY_IP_HEADER`).
- CSP coerente: o checkout é por redirecionamento para a página da Stripe.

## Riscos que continuam abertos

1. **A chamada de apagar na Cloudinary não foi validada contra a API real** (sem credenciais aqui). Os testes cobrem a assinatura e o tratamento das respostas, com `fetch` simulado. Testar uma vez com uma conta de verdade antes do lançamento.
2. **Pedidos de orçamento de visitantes (`QuoteRequest`) não entram na eliminação**: guardam nome, e-mail e telefone sem vínculo com usuário. Precisa de eliminação por e-mail.
3. **Pré-sequestro de conta:** o cadastro não exige e-mail verificado. Alguém pode criar conta com o e-mail de outra pessoa antes dela. Avaliar exigir verificação antes de ações sensíveis (cobrança, convites).
4. **A senha de `app_runtime` equivale à chave de todos os tenants** (o parâmetro `app.bypass_rls` é confiado pelas políticas). A guarda impede a senha padrão, mas a senha real precisa ser forte, guardada como segredo e rotacionada. Melhoria futura: tirar essa confiança do parâmetro de sessão.
5. CSP ainda permite `'unsafe-inline'` em scripts (o Next injeta scripts de hidratação). Um nonce por requisição fecharia isso.
6. O limite de upload é 5 MB, e a Vercel limita o corpo de requisição de funções a cerca de 4,5 MB (não verificado aqui): fotos entre os dois tamanhos devem falhar em produção.
7. Vulnerabilidades altas só em ferramentas de desenvolvimento (`testcontainers`, `eslint`): não vão para produção.
8. Detalhe de interface: o logotipo do menu do cliente aponta para `/dashboard`.

## Checklist de implantação (segurança)

- [ ] Trocar a senha de `app_runtime` (`ALTER ROLE app_runtime PASSWORD '...'`) e usar a nova em `RUNTIME_DATABASE_URL`. O app em produção se recusa a subir com a senha padrão.
- [ ] `RUNTIME_DATABASE_URL` diferente de `DATABASE_URL` (a de migração fica só no pipeline).
- [ ] `TRUSTED_PROXY_IP_HEADER=x-forwarded-for` na Vercel.
- [ ] `STRIPE_SECRET_KEY` live (o boot já exige) e os dois segredos de webhook.
- [ ] Todos os donos com 2FA ativo (o QR agora funciona).
- [ ] Rodar `pnpm audit --prod` antes de cada deploy.
- [ ] Testar a eliminação de dados com uma conta real da Cloudinary.
