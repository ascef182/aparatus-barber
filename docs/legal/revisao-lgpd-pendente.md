# Revisão jurídica pendente — pivô LGPD

**Preparado por:** Claude Code, sessão de execução do plano pós-pivô Brasil
**Data:** 2026-09-24
**Status:** Rascunho estrutural, não é aconselhamento jurídico. Feito pra economizar tempo de advogado — reúne exatamente o que mudou e exatamente onde ainda falta confirmação, em vez do advogado ter que ler o código pra achar isso sozinho.

## Contexto

Até 2026-09-24, a Bladiq era um produto DACH-first: compliance legal modelada em cima da lei alemã (Impressum sob §5 TMG/§18 MStV, DPA/AVV Art. 28 GDPR, retenção fiscal GoBD §147 AO de 10 anos). Com o pivô de mercado pra Brasil, toda essa camada foi reescrita estruturalmente pra referenciar a LGPD (Lei 13.709/2018) em vez da lei alemã — mas é um rascunho técnico, não uma adequação validada por advogado. Este documento existe pra você levar pra quem for contratado, sem precisar garimpar o código.

## O que mudou (revisão técnica, não jurídica)

| Página/arquivo | Antes | Depois |
|---|---|---|
| `app/(marketing)/impressum/page.tsx` | Impressum nos termos do §5 TMG/§18 MStV | Página de transparência "Dados da Empresa" (CNPJ, endereço, contato) — sem citar exigência legal específica, porque não encontrei equivalente brasileiro direto a um Impressum |
| `app/(marketing)/privacy/page.tsx` | Base legal GDPR Art. 6, retenção "10 anos GoBD", seção de representante Art. 27 GDPR na UE | Base legal LGPD Art. 7 (tratamento) e Art. 18 (direitos do titular), retenção marcada como "em revisão jurídica" (não afirma mais um prazo específico), seção de representante removida (não se aplica — CazaTech é estabelecida no Brasil) |
| `app/(marketing)/dpa/page.tsx` | "Data Processing Agreement" citando Art. 28 GDPR (controller/processor) | Mesmo documento citando LGPD Art. 39 (controlador/operador) |
| `app/t/[slug]/legal/impressum/page.tsx`, `.../legal/privacy/page.tsx` | Mesma lógica alemã, por-tenant | Mesma adaptação — "Dados da Empresa" em vez de Impressum, gate de bloqueio do agendamento público mantido mas escopado só a `Location.countryCode === "DE"` (filiais alemãs legadas, não o caminho padrão brasileiro) |
| `docs/data-retention-policy.md`, `lib/services/customer-service.ts`, `prisma/schema.prisma` (comentários) | Citavam GoBD §147 AO / GDPR como base pro prazo de retenção de `Booking` (reserva/pagamento) | Citam LGPD Art. 16/18, mas **sem afirmar um prazo específico** — o comportamento de não apagar `Booking` foi mantido (conservador), só o número "10 anos" foi removido por não ter mais base legal nenhuma |
| Copy pública (`messages/pt.json` e outros locales) | "Conforme GDPR", "conformidade legal alemã" (hero, FAQ, seção de features da landing) | "Conforme LGPD" |

## Perguntas específicas pra quem revisar (economiza tempo de descoberta)

1. **Prazo de retenção de `Booking` (reserva + pagamento).** Hoje o produto nunca apaga esses registros, mesmo quando o cliente pede eliminação de dados (só anonimiza `Customer`, não `Booking`). Isso era justificado por lei fiscal alemã (10 anos). Qual é o prazo/base legal brasileira correta aqui — obrigação fiscal (nota fiscal, Receita Federal), consumerista (CDC), ou outra? É seguro manter o comportamento atual (nunca apagar) até ter a resposta, ou isso já é um risco?
2. **Enquadramento como "agente de pequeno porte" (Resolução CD/ANPD nº 2).** A Bladiq está pré-receita, é uma micro/pequena empresa (CazaTech). Essa resolução da ANPD dá flexibilizações de conformidade pra agentes de pequeno porte — a Bladiq se qualifica? Se sim, isso muda o escopo/custo da adequação?
3. **"Dados da Empresa" no lugar do Impressum.** Não existe exigência legal brasileira equivalente ao Impressum alemão que eu tenha encontrado — a página virou só transparência voluntária (CNPJ, endereço, contato). Isso está correto, ou existe alguma exigência de identificação de fornecedor/prestador de serviço no Brasil (ex.: Marco Civil da Internet, CDC) que a página devesse atender explicitamente?
4. **Modelo controlador/operador (LGPD Art. 39) no DPA.** O documento `/dpa` foi adaptado de "Art. 28 GDPR" pra "LGPD Art. 39" trocando só a citação — vale uma revisão de conteúdo pra confirmar que a estrutura do documento (objeto, subprocessadores, medidas de segurança, direitos do titular, eliminação) cobre o que a LGPD exige nesse tipo de contrato entre controlador (o dono do salão) e operador (a Bladiq).
5. **Retenção de `AuditLog`/`ConsentLog`/`NotificationLog`.** Ver `docs/data-retention-policy.md` — política-alvo documentada (90 dias/3 anos/3 anos) mas nunca teve base legal brasileira confirmada, só um comentário genérico "GDPR + operacional" no schema (já trocado pra "LGPD", mas sem validação de conteúdo).

## Opções de consultoria levantadas (não é indicação, é ponto de partida pra pesquisar)

Pesquisa rápida (2026-09-24) por consultorias/escritórios especializados em LGPD para startups/PMEs no Brasil — nenhuma foi avaliada em profundidade, é só uma lista pra você pesquisar:

- **BL Consultoria Digital** ([blconsultoriadigital.com.br](https://blconsultoriadigital.com.br/)) — consultoria jurídica LGPD/ISO 27001/ISO 42001 pra PMEs/startups, mesmo advogado do início ao fim.
- **Legrow Law** ([legrowlaw.com](https://legrowlaw.com/)) — advocacia focada em empresas de tecnologia, LGPD e contratos de SaaS.
- **Macher Tecnologia** — pacote de consultoria inicial de 5h remota, time multidisciplinar (privacidade/proteção de dados/cibersegurança), voltado a startups/PMEs em estágio inicial de adequação.
- **AdequarLGPD** ([adequarlgpd.com.br](https://adequarlgpd.com.br/)) — estruturação de políticas/processos/governança de dados.

## Próximo passo

Levar este documento (ou as 5 perguntas da seção acima) pra primeira conversa com quem for contratado — deve reduzir bastante o tempo de descoberta inicial, já que o levantamento técnico de "o que mudou e onde" já está feito.

## Atualização 2026-11-27: DPA reescrito sob a LGPD

O `/dpa` deixou de ser o texto curto adaptado do GDPR e virou o **Acordo de Tratamento de Dados Pessoais** (versão 2.0, 14 cláusulas), a pedido da responsável pelo produto. Os Termos de Serviço ganharam a cláusula 5 (LGPD, controlador/operador) e a Política de Privacidade passou a usar a mesma lista de subprocessadores. As versões em alemão foram removidas (o app só funciona em português e inglês).

**Fonte única:** `lib/legal/data-processing.ts` (versão, prazos, Encarregado e subprocessadores). O teste `tests/unit/legal-subprocessors.test.ts` falha se o projeto passar a usar um serviço externo novo (variável de ambiente nova) sem declará-lo ali, então o contrato não descreve infraestrutura que não existe. O aceite grava `DPA_VERSION` no `AuditLog` (`DPA_ACCEPTED`).

**Subprocessadores declarados:** Neon (banco, São Paulo), Upstash (Redis, São Paulo), Vercel (hospedagem e Analytics), Stripe, Resend, Cloudinary, Sentry e Better Stack. Google (login) é tratado como controlador independente.

### Para o advogado confirmar (compromissos novos assumidos pelo texto)

| Item | O que o texto diz | Por que confirmar |
|---|---|---|
| Aviso de incidente | Bladiq avisa o Tenant em até 48 horas (`INCIDENT_NOTICE_HOURS`) | Número escolhido por mim, menor que os 3 dias úteis do controlador perante a ANPD. Precisa ser algo que a operação consiga cumprir. |
| Eliminação após o contrato | Em até 90 dias (`POST_TERMINATION_DELETION_DAYS`) | Hoje só existe o job manual `pnpm retention:apply`. Falta processo operacional que cumpra o prazo. |
| Aviso de mudança de subprocessador | 30 dias de antecedência, com direito de objeção e rescisão sem multa | Compromisso comercial, confirmar. |
| Transferência internacional | Só sob o Art. 33, incluindo as cláusulas-padrão da Resolução CD/ANPD nº 19/2024 | O texto afirma o compromisso, mas a documentação (cláusulas assinadas com Vercel, Stripe, Resend, Cloudinary, Sentry e Better Stack) ainda não foi reunida. |
| Citações de normas | Resoluções CD/ANPD nº 15/2024 (incidentes) e nº 19/2024 (transferência) | Conferir número e texto vigentes. |
| Retenção de reserva e pagamento | "Prazo exigido pela legislação fiscal, contábil e consumerista", sem número | Continua sem prazo brasileiro confirmado (pergunta 1 acima). |
| IA | Bladiq não usa os dados para treinar modelos de IA | Verdadeiro hoje (o produto não tem IA), mas é uma promessa contratual futura. |
| Encarregado | Canal `privacy@bladiq.com`, sem nome | Decidir se indica pessoa nominal. |
| Pendências de infraestrutura | O host do worker de lembretes ainda não foi definido e não está na lista | Ao definir, incluir em `SUBPROCESSORS` e subir `DPA_VERSION`. |
