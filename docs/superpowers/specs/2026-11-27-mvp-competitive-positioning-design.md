# Bladiq MVP: posicionamento contra a Booksy e planos de preço

Data: 2026-11-27. Status: aguardando aprovação do dono do produto.

## Intenção e por quê

O Bladiq precisa entrar no mercado brasileiro de agendamento para barbearias e vencer a Booksy, que cobra R$ 99,99/mês + R$ 20 por agenda extra. A análise de 27/11 mostra que os donos da Booksy reclamam mais de cobrança, cancelamento e suporte do que de falta de recurso (35 de 138 reclamações no Reclame Aqui são "não consigo cancelar"). Então vencer não é igualar todos os recursos. É igualar o núcleo que o dono usa todo dia e ser claramente melhor em honestidade de cobrança, simplicidade e suporte, por um preço menor.

O dono do produto também percebeu que os planos atuais (Starter R$ 79, Growth R$ 149, Pro R$ 249) podem prometer mais do que dá para sustentar e não estão bem definidos para o mercado.

## Segmento escolhido

Entrar pelo **barbeiro solo e pela barbearia pequena (1 a 6 profissionais, 1 unidade)**.

Motivos:
- 94% das empresas de beleza abertas em 2025 são MEI (Sebrae). A maioria do mercado é pequena e compra rápido, sem reunião nem contrato.
- A Booksy é mais vulnerável aí: uma barbearia com 5 cadeiras paga R$ 179,99 na Booksy.
- Rede com várias unidades exige relatório consolidado, permissões por unidade e importação de dados, terreno de ERP (Belasis), com ciclo de venda longo.

A rede com várias unidades fica para depois da validação. O código já tem `Location` e membros, então a base existe, mas não se constrói mais nada para ela agora.

## Objetivos

- Plano de preço simples, por barbearia, sempre pelo menos R$ 40 abaixo da Booksy no mesmo número de profissionais.
- Remover as dores que a Booksy cria: cancelamento difícil, bloqueio por atraso, remarcação com cobrança, sinal sem reembolso claro.
- Cobrir o núcleo funcional (agenda, página pública, lembretes por e-mail, lista de espera, sinal via Pix/cartão, cupons, clientes) e adicionar o que falta para o dono sentir que controla o negócio: remarcação, caixa, financeiro com exportação, venda de produtos.
- Validar com barbearias reais pagando.

## Não objetivos

- Igualar todas as funcionalidades da Booksy (marketplace com app próprio, cartão-presente, pacotes, assinatura de cortes, flyers, SMS).
- WhatsApp, SMS e IA recepcionista (fora do MVP, decidido em 25/11).
- App nativo, integração com Reserve com o Google, maquininha/Tap to Pay.
- Qualquer funcionalidade para rede com várias unidades além do que já existe.

## Anti-objetivos (falhar mesmo que funcione tecnicamente)

- Prometer ao barbeiro solo que o sistema "traz clientes". O sistema traz página de agendamento, link para Instagram e Google, lista de espera e cupons. O diretório é superfície de descoberta, não fonte garantida (ver `PRODUCT.md`).
- Reproduzir a relação comercial ruim da Booksy: cancelamento escondido, bloqueio por 1 dia de atraso, cobrança por agenda não usada.
- Entregar mais do que o time sustenta, principalmente suporte. A promessa de suporte tem prazo e precisa ser cumprida.

## Restrições

- Next.js com mudanças incompatíveis: ler `node_modules/next/dist/docs/` antes de escrever código (ver `AGENTS.md`).
- Multi-tenant: toda nova tabela e consulta com `organizationId`, sem exceção (skill `idor-protection`).
- Stripe: cobrança da assinatura e Stripe Connect para o sinal já existem. Taxas de processamento seguem transparentes e separadas.
- Idiomas: português primário, inglês e alemão mantidos nas mensagens.
- Acessibilidade WCAG AA, conforme `PRODUCT.md`.
- O `PRODUCT.md` hoje coloca estoque e PDV fora do escopo de lançamento. Este documento muda isso para loja de produtos e caixa simples, e o `PRODUCT.md` precisa ser atualizado junto.

## Planos e preços (hipótese a validar)

| Plano | Para quem | Preço/mês |
|---|---|---|
| Solo | 1 profissional | R$ 59,90 |
| Equipe | até 3 profissionais | R$ 74,90 |
| Barbearia | até 6 profissionais, 1 unidade | R$ 99,90 |
| Rede | várias unidades | sob consulta (depois da validação) |

Comparação (preço mensal):

| Profissionais | Booksy | Trinks | Bladiq |
|---|---|---|---|
| 1 | 99,99 | 76 | 59,90 |
| 2 | 119,99 | 76 | 74,90 |
| 3 | 139,99 | 110 | 74,90 |
| 4 | 159,99 | 110 | 99,90 |
| 5 | 179,99 | sem dado | 99,90 |
| 6 | 199,99 | sem dado | 99,90 |

Pontos de atenção:
- Contra a Trinks, o ponto mais apertado é Equipe com 2 profissionais (R$ 1,10 abaixo). A disputa ali é por suporte e cobrança honesta.
- O preço da Trinks vem do `PRODUCT.md` (pesquisa de 24/09) e de agregadores. Confirmar nas páginas oficiais antes de publicar.
- A margem não foi validada. Antes de publicar, calcular custo por barbearia (Stripe, e-mail, infraestrutura).
- O Founder Plan (R$ 59, 12 meses, primeiros 20 parceiros) continua como oferta de lançamento com preço travado, separado da tabela pública.

## Abordagens consideradas

1. **Solo + Barbearia pequena agora, Rede depois, com 3 degraus de preço (escolhida).** Maior volume, venda rápida, comparação direta com a Booksy. Custo: três planos para configurar no Stripe e na página de preços.
2. **Paridade total de funcionalidades com a Booksy.** Rejeitada: a análise mostra que a dor dos donos é a relação comercial, não a falta de recurso, e o dono do produto teme prometer mais do que entrega.
3. **Focar em redes e multiunidade.** Rejeitada: exige relatório consolidado e permissões por unidade, ciclo de venda longo, e compete com ERP como a Belasis.
4. **Preço por profissional (R$ 59,90 + R$ 10 por extra).** Mais suave, mas repete o modelo "pague por cadeira" que irrita os donos da Booksy. Rejeitada em favor de degraus com teto claro.

## Escopo e ordem de entrega

Cada item abaixo é um ciclo próprio de design, plano e implementação.

**Fase 1: confiança na cobrança e no cliente final (pequeno)**
- **P5, assinatura justa.** Botão visível "Cancelar assinatura" em `/dashboard/billing`, sem multa e sem bloquear dados. Carência antes de qualquer bloqueio, com a agenda do dono e dos clientes nunca desaparecendo. Hoje o webhook de billing já grava `gracePeriodEndsAt` (7 dias após `past_due`) e o portal Stripe é aberto por `create-billing-portal.ts`, mas é preciso verificar o que acontece ao fim da carência e se `PAST_DUE` bloqueia alguma ação (`lib/safe-action.ts` hoje só checa `SUSPENDED`).
- **P4, remarcação.** Cliente e barbeiro remarcam em poucos toques, sem taxa dentro do prazo da regra de cancelamento. Hoje só existe cancelamento (`cancel-my-booking.ts`) e o `audit-service` cita remarcação sem fluxo.
- **P6, sinal e reembolso claros.** Mostrar a regra antes de pagar e devolver o sinal automaticamente quando a barbearia cancela. O `Booking` já tem `refundedAmountInCents`, `cancellationFeeInCents` e `cancelledBy`.

**Fase 2: portabilidade**
- **P7.** Importar clientes por planilha e exportar clientes e financeiro em CSV (hoje só há exportação LGPD por pessoa).

**Fase 3: gestão do dinheiro (grande)**
- **P2, caixa do dia.** Fechar atendimento com serviço + produtos + forma de pagamento (Pix, cartão, dinheiro).
- **P3, financeiro claro.** Entradas por serviço, produto e profissional, comissão a pagar, despesas simples, exportação CSV.
- **P1, loja de produtos.** Categoria, produto, foto, preço, estoque simples; cliente reserva pela página e retira na barbearia.

**Processo, não código**
- **P8, suporte humano** com prazo prometido (ex.: resposta em até 4 horas úteis).

**Preço e planos** (Solo, Equipe, Barbearia) entram junto da Fase 1, porque a promessa de venda depende deles. Isso substitui `PLAN_LIMITS` em `lib/billing/plan-limits.ts` e os `STRIPE_PRICE_*`.

## Argumento de venda que sai disso

"A partir de R$ 59,90 por barbearia, sem cobrar por cadeira extra até o limite do plano. Cancela em um clique. Sua agenda nunca é bloqueada por atraso. Você vende seus produtos pelo app. Atendimento humano com prazo."

## Validação

- Meta: 10 a 20 barbearias pagando em 60 dias.
- Medidas: ativação (página publicada em menos de 15 minutos e primeira reserva em até 7 dias), retenção em 4 e 12 semanas, incidentes de suporte por 100 reservas, no-show por barbearia.
- Antes de publicar preços: confirmar preços oficiais de Trinks, Avec, Belasis e AppBarber e calcular margem.

## Decisões deixadas para quem constrói

- Nomes internos dos planos no enum `SubscriptionPlan` (renomear `STARTER/GROWTH/PRO` ou adicionar valores) e a migração de qualquer assinante existente. Manter o preço e os limites de quem já assina até decisão contrária do dono do produto.
- Quanto tempo de carência exato (a base atual é 7 dias) e o texto das mensagens de aviso.
- Estrutura das tabelas de produto, caixa e despesa, desde que respeitem `organizationId` em tudo.
- Formato exato do CSV de exportação e do modelo de importação.

## Riscos

- A margem dos planos baixos pode não fechar.
- A Fase 3 é grande e aumenta a superfície de segurança (pagamento, dados financeiros). Passar por revisão de segurança antes de liberar.
- Um número de barbearias por porte não foi encontrado na pesquisa. A escolha do segmento se apoia na proporção de MEI no setor de beleza, não em contagem de barbearias.

## Fontes

- Sebrae: [27 negócios de beleza abertos por hora, 94% MEI](https://agenciasebrae.com.br/cultura-empreendedora/a-cada-hora-27-negocios-de-beleza-sao-abertos-no-pais-crescimento-foi-de-185-em-2025/)
- GetApp: [Trinks, preço inicial](https://www.getapp.com/all-software/a/trinks/)
- Análise Booksy vs Bladiq de 27/11/2026 (texto fornecido pelo dono do produto)
- `PRODUCT.md`, `docs/marketing/pesquisa-concorrencia-2026-10.md`
