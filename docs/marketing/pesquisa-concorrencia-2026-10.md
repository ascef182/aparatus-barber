# Pesquisa de concorrência — Brasil (2026-10)

Documento novo, separado do rascunho de página de comparação (`comparison-page-draft.md`,
que segue com seus próprios avisos "verificar antes de publicar" intactos). Este
documento existe pra consolidar o que foi **verificado agora** contra fontes externas,
cruzado com o que o repo já tinha registrado — não pra substituir o rascunho de página.

Cada competidor tem um status de confiança explícito. Nenhum número aqui deve virar
copy pública sem checar a fonte primária de novo na data da publicação.

## Booksy — **Confirmado**

- **Preço**: R$99,99/mês + impostos, plano único, todos os recursos inclusos.
- Usuário adicional: R$20,00/mês + impostos.
- Trial gratuito: 14 dias. Sem fidelidade — cancela quando quiser.
- Modelo: gestão + marketplace de descoberta (cliente encontra profissional, agenda,
  avalia).
- Fonte: [koalendar.com/pt-br/blog/precos-booksy](https://koalendar.com/pt-br/blog/precos-booksy),
  corroborado por `biz.booksy.com/pt-br/precos` (busca externa, 2026-10-09).

## Trinks — **Já verificado no repo, não precisou reverificar**

- **Preço**: R$76/mês (1-2 profissionais) a R$110/mês (3-4 profissionais), assinatura
  fixa mensal, **sem comissão**.
- Esse dado já foi corrigido dentro do próprio projeto em 2026-09-24 (ver changelog v4
  de `.agents/product-marketing.md` e `PRODUCT.md`), contra a fonte primária
  `negocios.trinks.com/planos` — versões anteriores do material de marketing tratavam a
  Trinks como cobrando comissão, o que está errado.
- Modelo: gestão + descoberta por serviço/localização. Mesmo modelo de cobrança do
  Bladiq (assinatura fixa) — a diferença real é preço/features, não ausência de
  comissão.

## Fresha — **Corroborado externamente, não Brasil-específico**

- **Comissão**: ~20% sobre a primeira reserva de um cliente novo vindo do marketplace
  (mínimo ~US$6). Sem comissão sobre clientes que já eram seus.
- **Assinatura** (desde 2025, mudança recente): plano individual e plano por membro de
  equipe, cobrados além da comissão de marketplace.
- Fonte: busca externa (pabau.com/blog/fresha-pricing, costbench.com — 2026-10-09). A
  busca não confirmou se essa estrutura já está em vigor especificamente no Brasil
  (Fresha abriu posição de gerente geral Brasil em 2026, presença ainda recente).
- **Divergência a reconciliar**: `grand-slam-offer.md` cita Fresha como "~8% de
  comissão" (fonte: estimativa de blog de terceiros/SEO, não a política oficial da
  Fresha). O número confirmado agora pela própria Fresha é **20% sobre cliente novo de
  marketplace**, não 8% geral. Esses não são a mesma coisa: o doc antigo pode ter
  confundido "comissão sobre faturamento total" com "taxa só sobre aquisição via
  marketplace". **Não usar o 8% como comparação até confirmar qual dos dois a Fresha
  realmente aplica hoje no Brasil** — a tabela "Teste Hormozi" em `grand-slam-offer.md`
  precisa de nota de revisão antes de qualquer copy pública usar esse número.

## Salão 365 — **Preço não confirmado, pendente checagem direta**

- Produto existe e tem avaliação pública (4.8/5, ~2.3K avaliações na App Store).
- Recursos confirmados: link de agendamento próprio compartilhável (autoagendamento do
  cliente), gestão de agenda, CRM básico com histórico de serviço por cliente.
- **Preço/planos**: busca externa não encontrou valores — nenhuma fonte confiável
  retornou mensalidade ou existência de plano gratuito. **Não apresentar nenhum preço
  do Salão 365 como fato até alguém checar `salao365.com.br` direto.** Esse é o único
  dos 4 competidores sem preço verificável nesta rodada.
- Por que importa: é o competidor mais parecido com o Bladiq em um ponto específico —
  já oferece página de agendamento própria por profissional/estabelecimento, a mesma
  ideia que o Bladiq já implementa via subdomínio `{slug}.bladiq.com`.

## Leitura geral

Nenhum dos quatro compete só no preço — Booksy e Fresha competem em
descoberta/marketplace, Trinks em operação simples, Salão 365 em CRM leve. O Bladiq já
tem o que Booksy/Fresha cobram caro por (página pública própria, sem comissão como a
Trinks). O ponto fraco real não é feature — é densidade de profissionais numa região
pra o lado de marketplace funcionar, e isso é um problema de GO-TO-MARKET, não de
produto (ver `docs/marketing/plan.md`, portão 50→20→5 pilotos).
