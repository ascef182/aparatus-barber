# Regras de design do BladIQ

Valem para a landing, o painel e as telas públicas. Cada regra diz **onde é verificada**: o que não tem teste é só intenção, e intenção não impede regressão.

## 1. Cor de texto (papéis, não gosto)

| Papel | Token | Uso | Contraste mínimo |
|---|---|---|---|
| Título e destaque | `--foreground` | títulos, valores, rótulos de ação | 12:1 |
| Texto corrido | `--fy-body` | parágrafos, descrições de card, textos de lista | 7:1 |
| Secundário | `--muted-foreground` | subtítulo da seção, legendas, metadados | 4.5:1 (WCAG AA) |
| Rótulo pequeno | `--fy-faint` | datas, contadores, microcopy | 4.5:1 |
| Segunda parte do título | `--fy-title-soft` | cauda dos títulos em duas cores | 4.5:1 |

- Medidos sobre `--background`, `--muted` e `--card`, no tema claro **e** no escuro.
- `--fy-hatch` (2.9:1) é **só decorativo** (hachuras, barras). Nunca como cor de texto.
- Em cada seção, no máximo **um** parágrafo em tom secundário (o subtítulo). O resto do texto corrido usa `--fy-body`.
- Verificado em: `tests/unit/design-contrast.test.ts` (valores reais de `app/globals.css`).

## 2. Tipografia (Plus Jakarta Sans)

- Título da página (h1): 40 / 48 / 58 px, `tracking -0.04em`, `text-balance`.
- Título de seção (h2): 30 / 42 px. Título de card (h3): 17 a 19 px.
- Texto corrido: **mínimo 15 px** (16 a 18 px na landing). Legenda: mínimo 13 px. Rótulo/selo: mínimo 12 px.
- Abaixo de 12 px só dentro de ilustração decorativa (`aria-hidden`), nunca em texto que alguém precise ler.
- Títulos de seção em duas cores: primeira parte `--foreground`, segunda `--fy-title-soft`. No hero, a primeira parte usa o acento.

## 3. Layout

- Seções ocupam **toda a largura** da tela. O conteúdo fica num contêiner de até 1280 px, com 16 / 24 / 32 px de margem lateral.
- Espaço vertical entre seções: 80 px (96 px em telas grandes). Padding de card: 24 px. Espaço entre cards: 16 px.
- Raios: cards 24 px, botões em pílula, campos 12 px.
- **Nada pode ser cortado nem causar rolagem horizontal** em 390, 768, 1024 e 1440 px. Verificado em: `tests/e2e/landing.spec.ts`.

## 4. Selos e sobreposições

- Um selo ou elemento posicionado fora do fluxo (`absolute`) **nunca** fica dentro de um contêiner com `overflow` diferente de visível, a menos que o contêiner reserve o espaço (padding). Contêiner com `overflow-x: auto` também corta o eixo vertical.
- Verificado em: teste "nada fica cortado" de `tests/e2e/landing.spec.ts`.

## 5. Imagens do produto

- Capturas de tela do produto são **reais**, tiradas do app com dados de exemplo identificados como tal. Nunca ilustração que finge ser a interface.
- Números e depoimentos de clientes só se forem reais e verificáveis.

## 6. Ritmo do hero (espaçamento em grade de 8 px)

| Entre | Espaço | Por quê |
|---|---|---|
| Topo da seção e título | 80 px (112 px desde 640 px, 128 px desde 1024 px) | respiro abaixo da navegação flutuante |
| Título (h1) e subtítulo | 24 px | o subtítulo pertence ao título |
| Subtítulo e botões | 32 px | separa a leitura da ação |
| Botões entre si | 12 px | lado a lado desde 640 px, empilhados abaixo disso |
| Botões e nota | 20 px | a nota explica os botões: fica **abaixo**, nunca ao lado |
| Texto e imagem do produto | 64 px (80 px em telas grandes) | |

- Tudo alinhado à **esquerda**, na mesma margem (título, subtítulo, botões e nota começam no mesmo x).
- Subtítulo com **medida de leitura** de até 36 rem (cerca de 62 caracteres por linha). Linha mais longa cansa.
- Título em no máximo 2 linhas em telas largas; botões com 48 px de altura.
- Verificado em: teste "ritmo e espaçamento do hero" de `tests/e2e/landing.spec.ts`, que mede esses valores na tela.
