# Banco adicional de prospects — Vibe Prospecting (2026-08-25)

Complementa `prospects-list.md` (a lista original, 45 negócios verificados manualmente um a um). Este arquivo vem de uma fonte diferente: **Vibe Prospecting** (banco de dados firmográfico via Explorium, conector já disponível na conta — não é scraping, é dado licenciado). Serve pra escalar o volume, mas **os dois bancos não têm o mesmo nível de confiança por item** — ver diferença abaixo antes de usar.

**Custo real gasto:** 190 créditos (150 Portugal + 40 Alemanha), débito da conta do Vibe Prospecting. Restam **5 créditos**. Há um cupom de 20% off num novo pacote de créditos (`REFILL20`), válido até **2026-08-25 19:41 UTC** — expira poucas horas depois deste export, então só vale a pena se for comprar mais créditos ainda hoje.

## Arquivos

| Arquivo | Linhas | Critério |
|---|---|---|
| `vibeprospecting-portugal-150.csv` | 150 | NAICS 812111/812112/812113 (Barber Shops / Beauty Salons / Nail Salons), Portugal, 1-10 funcionários |
| `vibeprospecting-alemanha-40.csv` | 40 | Mesmo NAICS, Alemanha, filtrado pelos estados de Berlim/Hessen/Baviera/Hamburgo, 1-10 funcionários |

Abrir num Excel/Numbers/Google Sheets — colunas incluem nome, site/domínio, cidade, faixa de faturamento, NAICS.

## Portugal — como usar (150 linhas)

**Diferença importante vs. `prospects-list.md`:** aqui não teve triagem manual por linha — é o resultado bruto do filtro NAICS+tamanho. Cada negócio é real (nome/site verificáveis), mas eu não confirmei individualmente sinais de atividade recente ou ausência de agendamento online (o que a lista original faz). Como é Portugal, isso importa menos pro critério de "é lusófono" (é Portugal inteiro, então já é mercado direto por definição) — importa mais pro critério de "vale a pena contatar" (negócio ativo, tamanho certo).

- **110 de 150 linhas têm cidade preenchida** — as outras 40 vêm sem cidade no dado de origem (não confirmado onde ficam).
- **Subconjunto Lisboa/Porto (região metropolitana), pronto pra priorizar — 23 negócios:**

| Negócio | Cidade | Contato |
|---|---|---|
| Art et Beaute instituto | Porto | — |
| Xana Cabeleireiros e Estética | Porto | — |
| Jimmy's Men's Hair stylist | Oeiras | buk.pt/jimmybarber |
| K Beauty Saloon | Lisboa | instagram.com/kbeautysaloon_ |
| Nails Center & Estética | Lisboa | instagram.com/nails__center |
| E-Alta Estetic Lounge | Lisboa | — |
| Dany Cabelo E Estética | Lisboa | — |
| Jane Rodrigues Beauty Shalom | Amadora | — |
| Juliana Martins Estethic & Nails | Maia | — |
| Polyana Suarte | Amadora | — |
| Jmicropigmentation | Lisboa | — |
| JdsMakeup — Maquilhadora Profissional | Vila Nova de Gaia | facebook.com/jdsmakeup |
| Adriana Rodrigues Estética | Odivelas | — |
| Q'Corpo — Estética & Bem Estar | Lisboa | — |
| Salão 165 | Porto | — |
| Sara Santos Cabeleireiro & Estética | Lisboa | instagram.com/santosestetica |
| Studio Michelly Allves | Matosinhos | instagram.com/michellyallves.pmu |
| Sara Teixeira | Porto | — |
| joanaHNnails | Queluz | facebook.com/lojajoanahnnails |
| M'Style | Queluz | — |
| Glow Esthetic Center | Lisboa | — |
| Marlee Maria Hair | Loures | — |
| Atitude Light — Tratamentos De Beleza Lda | Porto | — |
| Kianna's Hair | Queluz | — |

Os "—" (sem Instagram/Facebook/site no dado) precisam de uma busca rápida pelo nome antes de contatar — não confirmados aqui, não inventei nenhum handle.

- **Restante (~87 negócios)**: espalhado por outras cidades portuguesas reais (Braga, Aveiro, Coimbra, Viseu, Guimarães, Chaves, Albufeira, Santarém, etc.) — fora do foco inicial Lisboa/Porto, mas ainda mercado lusófono direto. Vale como banco de reserva pra quando/se o plano expandir além das duas cidades-âncora.

## Alemanha — como usar (40 linhas, ATENÇÃO: não filtrado por dono lusófono)

Esse banco **não sabe quem é brasileiro/português** — é só a categoria do negócio (salão/barbearia/estúdio de unha) nos 4 estados-alvo. Olhei os 40 nomes um a um: **nenhum mostrou sinal óbvio de nome brasileiro/português** (a maioria é alemã/turca/italiana). Distribuição por cidade: München 7 (+1 "Munich") · Nürnberg 3 · Berlin 3 · Hamburg 2 · Frankfurt am Main 2 · resto espalhado por cidades menores da Baviera/Hessen fora do foco.

**Conclusão honesta: esse lote específico rendeu pouco pro ângulo lusófono da Alemanha** — confirma o padrão que o agente de prospecção manual já tinha encontrado (comunidade lusófona de beleza é rara nos dados abertos alemães; o canal mais forte lá continua sendo a comunidade/indicação pessoal, não busca fria por categoria). Não recomendo gastar mais crédito nesse filtro pra Alemanha sem mudar de estratégia (ex.: cruzar com um filtro de sobrenome ou usar `enrich-business`/`enrich-prospects` pra puxar nome do dono, se o Vibe Prospecting suportar isso pra empresas pequenas — não testei ainda, é um próximo passo possível, não gasto sem sua confirmação).

## Status do portão de validação, atualizado

Com este export, o total de negócios mapeados passa de 45 (lista manual) para **~218** (45 + 150 PT + 40 DE, com alguma sobreposição possível não deduplicada entre as duas fontes). Isso já ultrapassa a meta de 50 do portão de validação (`docs/marketing/plan.md` §1) — o gargalo agora é mesmo as 20 conversas, não achar mais negócio.
