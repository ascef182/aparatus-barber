# Bladiq — Grand Slam Offer (framework Hormozi, *$100M Offers*)

**Data:** 2026-09-29
**Status:** v1 implementada na landing. **A garantia está desligada** (`GUARANTEE_ENABLED = false` em `lib/marketing/offer.ts`) até a revisão jurídica da cláusula nos Termos.
**Regras que esta oferta obedece:** `.agents/product-marketing.md` (Words to avoid) e `docs/marketing/plan.md` §2. Isso quer dizer nada de IA, nada de urgência falsa, nada de depoimento ou métrica inventada, e nenhuma promessa de "trazer clientes".

---

## Fase 1: Extração

As respostas foram rascunhadas a partir do repo. **Precisam ser validadas com as primeiras conversas reais de prospecção**, porque ainda não existe nenhum verbatim de cliente.

| # | Pergunta | Resposta |
|---|---|---|
| P1 | O que vende e por quanto | Assinatura SaaS de agendamento e pagamentos. Piloto assistido: 30 dias grátis e depois Founder Plan a R$59/mês por 12 meses (20 vagas). GA: trial de 7 dias e depois Starter R$79 / Growth R$149 / Pro R$249 |
| P2 | Quem compra e qual a dor mais cara | Dono-operador de barbearia, salão ou estúdio de unha com 1–5 profissionais. A dor mais cara é o **no-show**: a cadeira vazia custa o valor cheio do serviço. Depois vem o dia gasto marcando horário por DM/WhatsApp |
| P3 | Resultado dos sonhos | Agenda cheia e previsível, falta que já chega paga, parar de ser "secretária do próprio WhatsApp" e ser dono da própria clientela |
| P4 | O que já tentou / por que duvida | Caderno e DM, que funcionam "mais ou menos". Marketplace (Fresha, ~8% de comissão), onde o cliente vira do app. Duvida por três motivos: "cliente não vai usar", "vou perder cliente na troca", "mais uma assinatura que não vou usar" |
| P5 | Tempo e esforço até o resultado | Hoje não há resultado nenhum: a falta não é cobrada. O esforço de hoje é configurar serviços, equipe, horários e Stripe Connect sozinho |
| P6 | Top 3 motivos pra não comprar | (1) "Não tenho tempo pra configurar". (2) "Meus clientes não vão usar / vou perder cliente". (3) "Quem é você? E se não funcionar, perdi dinheiro" |

## Fase 2: Diagnóstico

### Bloco A: por que a oferta anterior era fraca

> Isso ainda é um produto, não uma oferta.

- **Lista de funcionalidades em vez de resultado.** Os itens eram "Plataforma multi-tenant", "Pagamentos com Stripe" e "Suporte por e-mail".
- **Cabia na mesma planilha do concorrente.** Starter a R$79 contra Trinks a R$76, para o mesmo porte de negócio.
- **Risco 100% com o cliente.** Os Termos dizem "valores já cobrados não são reembolsáveis".
- **Nome genérico.** Starter, Growth e Pro não dizem para quem é nem o que entrega. "Para redes em expansão" contradizia o ICP de 1–5 profissionais.
- **Selo "Mais popular" sem nenhum cliente.** Era prova inventada, e foi trocado por "Recomendado".

### Bloco B: mapa de valor [EQUAÇÃO DE VALOR]

| Alavanca | Antes | Depois |
|---|---|---|
| Sonho (↑) | "Agendamento online" | "Cliente faltou? O horário já está pago." |
| Probabilidade percebida (↑) | Nenhuma prova | Calculadora com os números do próprio dono, mais a garantia (quando liberada) |
| Tempo até o resultado (↓) | Indefinido | Meta de primeira reserva com sinal pago em até 7 dias |
| Esforço (↓) | Configurar tudo sozinho | Setup feito com você numa chamada de 30 min, mais o Kit de Migração |

### Bloco C: objeção → componente

| Objeção | Componente | Instrumento |
|---|---|---|
| "Não tenho tempo pra configurar" | Setup feito com você (chamada de 30 min) | [STACK DE BÔNUS] |
| "Cliente não vai usar / vou perder cliente" | Kit de Migração (textos prontos + cartaz QR) e reserva manual pelo painel para quem preferir DM | [STACK DE BÔNUS] |
| "E se não funcionar?" | Garantia Cadeira Protegida | [GARANTIA GOD-MODE] |
| "Sou pequeno demais" | Calculadora de no-show | [EQUAÇÃO DE VALOR] |
| "Qual a diferença pra Fresha?" | Âncora "0% de comissão" e "8% cobra R$59 a cada R$738" | [TRIM & STACK] |
| "Quem é você?" | Suporte direto com a fundadora durante o piloto | [STACK DE BÔNUS] |

## Fase 3: Grand Slam Offer

1. **Resultado dos sonhos:** "Cliente faltou? O horário já está pago. E você para de marcar horário pelo WhatsApp."
2. **Stack [TRIM & STACK]:**
   - Página de agendamento própria 24/7 com sinal anti-falta cobrado na reserva
   - Setup feito com você (chamada de 30 min)
   - Kit de Migração (ver abaixo)
   - Política de cancelamento pronta (`lib/rules/policies/cancellation.ts`)
   - Suporte direto com a fundadora durante o piloto
   - Preço travado por 12 meses e 0% de comissão

   *Cortado:* "multi-tenant", "3 idiomas" e "LGPD" saíram da mensagem principal. Continuam no FAQ e nos trust items, mas não são o motivo da compra.

   *Sem valor em R$ por item:* decisão deliberada. Um "vale R$X" inventado seria prova fabricada. A âncora de valor é a calculadora, com os números do próprio dono.
3. **Preço ancorado:** R$59/mês contra o prejuízo mensal calculado pelo próprio dono, e contra os 8% de comissão de marketplace (R$59 equivale a 8% de R$738 faturados).
4. **Garantia [GARANTIA GOD-MODE] "Cadeira Protegida":** se, em 30 dias de plano pago, com o link publicado e o sinal ativado em pelo menos um serviço, o negócio não receber nenhuma reserva online com sinal pago, a Bladiq devolve a mensalidade do mês e refaz o setup. Vale uma vez por tenant. A execução é manual, com reembolso no Stripe Dashboard.
5. **Escassez honesta:** Founder Plan limitado aos 20 primeiros parceiros. É real e já estava documentado em `PRODUCT.md`. Não há contador, porque não existe fonte de dados confiável para ele.
6. **Nome [NOME MÁGICO]:** **Protocolo Agenda Blindada**.
   - Ímã: "Blindada".
   - Avatar: barbearias e salões.
   - Objetivo: zero falta de graça.
   - Prazo: 30 dias de piloto.
   - Container: Protocolo.
   - Alternativas: "Método Cadeira Cheia 30 Dias", "Desafio Zero No-Show".

### Teste Hormozi

| Pergunta | Resposta |
|---|---|
| Dá pra comparar com o concorrente? | Não linha a linha. Setup feito com você, Kit de Migração e garantia por resultado não aparecem na página de planos da Trinks nem da Fresha (checar de novo antes de afirmar isso em página comparativa) |
| Valor percebido >> preço? | Sim para quem tem ≥1 falta por semana. Com R$50 × 2 faltas/semana, são R$433/mês perdidos, 7x a mensalidade |
| Risco com quem? | Com a Bladiq, **depois que a garantia for liberada**. Até lá, o risco é reduzido pelo piloto grátis de 30 dias, mas não revertido |
| Burrice recusar? | No Founder Plan, sim: 30 dias grátis, setup feito junto e preço travado |

**Ponto fraco que ainda falta:** prova. Só existe calculadora e garantia. Depoimento real e taxa real de no-show antes/depois só aparecem com os primeiros pilotos, e entram aqui quando existirem, nunca antes.

---

## Kit de Migração (entregue no setup assistido)

**Bio do Instagram**
> ✂️ Agende em 30 segundos, sem baixar app: {link}

**Mensagem de WhatsApp para clientes atuais**
> Oi, {nome}! Agora dá pra marcar seu horário direto por aqui, a qualquer hora: {link}. Você escolhe o dia, o horário e o profissional. Se preferir, pode continuar me chamando por aqui normalmente 😉

**Story (3 telas)**
1. "Novidade: agenda online 📅"
2. "Escolha dia, horário e profissional, sem esperar resposta"
3. "Link na bio 👆"

**Cartaz do balcão (A5)**
> Agende seu próximo horário agora
> [QR code → {link}]
> Sem app, sem cadastro complicado.

O QR é gerado na chamada de setup a partir do link do tenant. Uma feature de QR no dashboard fica fora do escopo por enquanto.

---

## Onde isso vive no código

| O quê | Onde |
|---|---|
| Preço, vagas e duração do Founder Plan, flag da garantia, cálculo de perda | `lib/marketing/offer.ts` |
| Calculadora | `app/_components/marketing/no-show-calculator.tsx` |
| Card Founder, garantia, planos GA | `app/_components/marketing/pricing-section.tsx` |
| FAQ (setup, adoção, garantia) | `app/_components/marketing/faq-section.tsx` |
| Cláusula da garantia (gated) | `app/(marketing)/terms/page.tsx` |
| Copy pt/en/de | `messages/{pt,en,de}.json` → `landing.hero`, `landing.calculator`, `landing.faq`, `landing.finalCta`, `pricing` |
| Contato do CTA Founder | `NEXT_PUBLIC_FOUNDER_CONTACT_URL` (vazio → cadastro normal) |

## Para ligar a garantia

1. Revisão jurídica do texto em `app/(marketing)/terms/page.tsx`, incluindo o CDC e a interação com o direito de arrependimento.
2. Atualizar a data "Last updated" dos Termos.
3. `GUARANTEE_ENABLED = true` em `lib/marketing/offer.ts`. Isso liga o bloco no pricing, a pergunta do FAQ e a cláusula nos Termos de uma vez só.
4. Definir o processo interno: quem verifica a condição (reservas com `paymentStatus` pago no período) e quem emite o reembolso no Stripe.
