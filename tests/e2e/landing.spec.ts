import { test, expect, type Page } from "@playwright/test";

const pt_alt = () => pt.landing.hero.mockup.altDashboard;
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { getRootUrl } from "@/lib/tenant-host";
import { planFromSlug } from "@/lib/billing/plan-limits";
import { LANDING_SECTION_IDS } from "@/app/_components/marketing/site-nav";

/**
 * Landing pública no navegador de verdade. Não precisa de login nem de dados.
 * O Playwright abre em inglês (en-US); o texto esperado vem de messages/*.json,
 * então o teste confere o que REALMENTE aparece na tela, não uma cópia fixa.
 */

test.describe("Landing: estrutura de conversão", () => {
  test("tem um único h1 (título em duas cores) e os títulos de todas as seções", async ({ page }) => {
    await page.goto("/");
    const hero = en.landing.hero;
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${hero.titleAccent} ${hero.titleRest}`);

    for (const section of [en.landing.howItWorks, en.landing.features, en.landing.audience]) {
      await expect(page.getByRole("heading", { level: 2, name: `${section.titleLead} ${section.titleTail}` })).toBeVisible();
    }
    // Os 4 passos e os 5 recursos existem, na ordem da referência de design.
    await expect(page.getByRole("listitem").filter({ hasText: en.landing.howItWorks.s4.body })).toHaveCount(1);
    for (const key of ["page", "deposit", "calendar", "team", "retention"] as const) {
      await expect(page.getByRole("heading", { level: 3, name: en.landing.features[key].title })).toBeVisible();
    }
  });

  test("o hero mostra capturas reais do app e elas carregam, na língua da página", async ({ page, context, baseURL }) => {
    await page.goto("/");
    const dashboard = page.getByRole("img", { name: en.landing.hero.mockup.altDashboard });
    await expect(dashboard).toBeVisible();
    // naturalWidth > 0 só acontece se o arquivo existe e decodificou (um link quebrado daria 0).
    await expect.poll(() => dashboard.evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(1000);
    await expect(page.getByRole("img", { name: en.landing.hero.mockup.altBoard })).toBeVisible();
    await expect(page.getByText(en.landing.hero.mockup.badge)).toBeVisible();
    expect(decodeURIComponent((await dashboard.evaluate((img: HTMLImageElement) => img.currentSrc)) ?? "")).toContain("/landing/dashboard-en.png");

    await context.addCookies([{ name: "NEXT_LOCALE", value: "pt", url: baseURL! }]);
    await page.reload();
    const pt = page.getByRole("img", { name: pt_alt() });
    await expect(pt).toBeVisible();
    expect(decodeURIComponent(await pt.evaluate((img: HTMLImageElement) => img.currentSrc))).toContain("/landing/dashboard-pt.png");
  });

  test("toda pílula da navegação aponta para uma seção que existe, e clicar leva até ela", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: en.landing.nav.product });
    const links = nav.getByRole("link");
    await expect(links).toHaveCount(LANDING_SECTION_IDS.length);

    for (const id of LANDING_SECTION_IDS) {
      await expect(page.locator(`#${id}`), `a seção #${id} não existe na página`).toHaveCount(1);
      await expect(nav.locator(`a[href="#${id}"]`)).toHaveCount(1);
    }

    await nav.getByRole("link", { name: en.landing.nav.pricing }).click();
    await expect(page.locator("#pricing")).toBeInViewport();
    await expect(nav.getByRole("link", { name: en.landing.nav.pricing })).toHaveAttribute("aria-current", "location");
  });

  test("os botões de cadastro e de login levam ao domínio raiz, nunca a outro lugar", async ({ page }) => {
    await page.goto("/");
    const signUp = getRootUrl("/sign-up");
    const plans = new Set<string>();
    for (const name of [en.landing.hero.ctaPrimary, en.landing.nav.startFree, en.landing.finalCta.cta]) {
      const links = page.getByRole("link", { name, exact: true });
      expect(await links.count(), `nenhum link "${name}"`).toBeGreaterThan(0);
      for (const href of await links.evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""))) {
        // A seção de preços leva o plano escolhido (?plan=...); origem e caminho
        // têm de ser sempre os do cadastro no domínio raiz.
        const url = new URL(href);
        expect(url.origin + url.pathname, `"${name}"`).toBe(signUp);
        const plan = url.searchParams.get("plan");
        if (plan) plans.add(plan);
      }
    }
    // Só os três planos vendáveis aparecem no parâmetro, e cada slug é aceito pelo cadastro.
    expect([...plans].sort()).toEqual(["barbearia", "equipe", "solo"]);
    for (const plan of plans) expect(planFromSlug(plan), plan).toBeDefined();
    await expect(page.getByRole("link", { name: en.landing.nav.signIn, exact: true }).first()).toHaveAttribute("href", getRootUrl("/sign-in"));
  });

  test("a navegação fica visível depois de rolar a página", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => window.scrollTo(0, 1800));
    await expect(page.getByRole("link", { name: en.landing.nav.startFree, exact: true }).first()).toBeInViewport();
  });
});

test.describe("Landing: sem erros", () => {
  for (const locale of ["en", "pt"] as const) {
    test(`carrega e rola a página inteira sem nenhum erro no console (${locale}), nem texto de tradução faltando`, async ({ page, context, baseURL }) => {
      const errors: string[] = [];
      page.on("console", (message) => message.type() === "error" && errors.push(message.text().slice(0, 300)));
      page.on("pageerror", (error) => errors.push(`pageerror: ${error.message.slice(0, 300)}`));

      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
      await page.goto("/");
      // Rola até o fim, para disparar também as seções que só carregam ao aparecer.
      for (let y = 0; y < 7000; y += 900) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        // Dois quadros de animação: tempo para as seções que aparecem ao rolar (IntersectionObserver) montarem, sem espera fixa.
        await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      }
      expect(errors).toEqual([]);
      // Chave de tradução ausente vira texto "landing.algo.chave" na tela (no console do servidor).
      expect(await page.locator("body").innerText()).not.toMatch(/\b(landing|pricing|common)\.[a-z]+\.[A-Za-z.]+/);
    });
  }
});

test.describe("Landing: ritmo e espaçamento do hero", () => {
  async function measure(page: Page) {
    return page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const h1 = document.querySelector("h1")!;
      const subtitle = document.querySelector("[data-hero='subtitle']")!;
      const actions = document.querySelector("[data-hero='actions']")!;
      const note = document.querySelector("[data-hero='note']")!;
      const lineHeight = parseFloat(getComputedStyle(h1).lineHeight);
      return {
        titleToSubtitle: box(subtitle).top - box(h1).bottom,
        subtitleToActions: box(actions).top - box(subtitle).bottom,
        actionsToNote: box(note).top - box(actions).bottom,
        left: [h1, subtitle, actions, note].map((el) => Math.round(box(el).left)),
        subtitleWidth: box(subtitle).width,
        titleLines: Math.round(box(h1).height / lineHeight),
        buttonHeights: [...actions.querySelectorAll("a")].map((a) => Math.round(box(a).height)),
        buttonWidths: [...actions.querySelectorAll("a")].map((a) => Math.round(box(a).width)),
        actionsDirection: getComputedStyle(actions).flexDirection,
      };
    });
  }

  for (const width of [1440, 1024, 390]) {
    test(`espaçamento em grade de 8px, alinhamento à esquerda e medida de leitura em ${width}px`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const m = await measure(page);

      expect(m.titleToSubtitle).toBeCloseTo(24, 0);
      expect(m.subtitleToActions).toBeCloseTo(32, 0);
      expect(m.actionsToNote).toBeCloseTo(20, 0);
      // Título, subtítulo, botões e nota começam no mesmo x.
      expect(new Set(m.left).size).toBe(1);
      // Medida de leitura: no máximo 36rem (576px) de largura no subtítulo.
      expect(m.subtitleWidth).toBeLessThanOrEqual(577);
      // Botões com 48px de altura.
      expect(m.buttonHeights).toEqual([48, 48]);
      // Título: até 2 linhas em tela larga; no celular, até 5.
      expect(m.titleLines).toBeLessThanOrEqual(width >= 1280 ? 2 : 5);
      // Botões lado a lado a partir de 640px, empilhados abaixo disso.
      expect(m.actionsDirection).toBe(width >= 640 ? "row" : "column");
      // Empilhados (celular): os dois botões têm a mesma largura, a da coluna.
      if (width < 640) expect(new Set(m.buttonWidths).size).toBe(1);
    });
  }

  test("a nota fica abaixo dos botões, nunca ao lado", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const actions = (await page.locator("[data-hero='actions']").boundingBox())!;
    const note = (await page.locator("[data-hero='note']").boundingBox())!;
    expect(note.y).toBeGreaterThanOrEqual(actions.y + actions.height);
  });
});

test.describe("Landing: decisões de produto", () => {
  test("não promete IA nem fala de Alemanha em nenhum dos dois idiomas", async ({ page, context, baseURL }) => {
    const forbidden = /\bAI\b|\bIA\b|German|Deutsch|Alem[aã]o|Alemanha|Germany/;

    await page.goto("/");
    expect(await page.locator("body").innerText()).not.toMatch(forbidden);

    await context.addCookies([{ name: "NEXT_LOCALE", value: "pt", url: baseURL! }]);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${pt.landing.hero.titleAccent} ${pt.landing.hero.titleRest}`);
    expect(await page.locator("body").innerText()).not.toMatch(forbidden);
  });

  test("não anuncia clínicas nem consultórios (fluxos médicos regulados estão fora do escopo, PRODUCT.md)", async ({ page }) => {
    for (const locale of ["pt", "en"] as const) {
      await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url: "http://lvh.me:3000" }]);
      await page.goto("/");
      const text = await page.locator("body").innerText();
      expect(text, `landing em ${locale}`).not.toMatch(/cl[ií]nic|consult[óo]ri|\bclinics?\b|\bpractices\b|m[eé]dic|dental|odonto|medical/i);
    }
  });

  test("o seletor de idioma oferece só português e inglês", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "English" }).click();
    const options = page.getByRole("menuitemradio");
    await expect(options).toHaveCount(2);
    await expect(options).toHaveText([/English/, /Português/]);
  });
});

/**
 * Procura texto cortado ou fora de alcance: o tipo de erro que só aparece olhando
 * a tela (ex.: um selo `absolute -top-3` dentro de um contêiner com
 * `overflow-x: auto`, que também corta o eixo vertical). Ignora o que é
 * decorativo (`aria-hidden`) e truncamento intencional com reticências.
 */
async function findClippedText(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const found: string[] = [];
    const describe = (el: Element) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50)}"`;
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (el.closest("[aria-hidden='true'], .sr-only")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
      if (!ownText) continue;

      // 1) O próprio elemento corta o próprio texto (sem reticências intencionais).
      const clipsSelf = ["hidden", "clip"].includes(style.overflowX) && style.textOverflow !== "ellipsis";
      if (clipsSelf && el.scrollWidth > el.clientWidth + 1) found.push(`${describe(el)} corta o próprio texto`);

      // 2) Um ancestral corta o elemento (ou o deixa onde a rolagem não alcança).
      for (let anc = el.parentElement; anc && anc !== document.body; anc = anc.parentElement) {
        const a = getComputedStyle(anc);
        const clipsX = a.overflowX !== "visible";
        const clipsY = a.overflowY !== "visible";
        if (!clipsX && !clipsY) continue;
        const box = anc.getBoundingClientRect();
        const scrollsX = a.overflowX === "auto" || a.overflowX === "scroll";
        const scrollsY = a.overflowY === "auto" || a.overflowY === "scroll";
        const tol = 1;
        // Para cima/esquerda a rolagem nunca alcança; para baixo/direita só se o eixo rola.
        if (clipsY && rect.top < box.top - tol) found.push(`${describe(el)} cortado em cima por <${anc.tagName.toLowerCase()}>`);
        else if (clipsY && !scrollsY && rect.bottom > box.bottom + tol) found.push(`${describe(el)} cortado embaixo por <${anc.tagName.toLowerCase()}>`);
        if (clipsX && rect.left < box.left - tol) found.push(`${describe(el)} cortado à esquerda por <${anc.tagName.toLowerCase()}>`);
        else if (clipsX && !scrollsX && rect.right > box.right + tol) found.push(`${describe(el)} cortado à direita por <${anc.tagName.toLowerCase()}>`);
        // O primeiro ancestral que recorta é quem decide o que se vê: os de fora
        // só enxergam a caixa dele (que a rolagem horizontal da página cobre).
        break;
      }
    }
    return [...new Set(found)];
  });
}

/**
 * Mede o contraste REAL de cada texto visível (cor computada contra o fundo
 * computado), sem confiar nos valores dos tokens. Pula o que não dá para medir
 * com honestidade: ilustrações decorativas (aria-hidden) e textos sobre
 * gradiente ou imagem. Limite WCAG AA: 4.5:1 (3:1 para texto grande).
 */
async function findLowContrastText(page: Page) {
  return page.evaluate(() => {
    type Rgba = [number, number, number, number];
    // Resolve QUALQUER cor CSS (oklab, color-mix, rgb...) pelo próprio navegador.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const toRgba = (css: string): Rgba => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const lum = ([r, g, b]: Rgba) => {
      const [x, y, z] = [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!;
    };
    const over = (top: Rgba, below: Rgba): Rgba => {
      const a = top[3] + below[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      return [0, 1, 2].map((i) => (top[i]! * top[3] + below[i]! * below[3] * (1 - top[3])) / a).concat(a) as Rgba;
    };

    const failures: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      if (el.closest("[aria-hidden='true'], .sr-only, img, svg")) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
      if (!hasText) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 1) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      // O que está de fato pintado atrás do texto, na ordem de empilhamento (inclui irmãos
      // posicionados, como o gradiente da pílula ativa). Gradiente ou imagem: não dá para medir.
      const stack = document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const at = stack.indexOf(el);
      if (at < 0) continue;
      let bg: Rgba = [0, 0, 0, 0];
      let measurable = true;
      // slice(at): o fundo do PRÓPRIO elemento (ex.: o gradiente de um botão) também pinta atrás do texto.
      for (const layerEl of stack.slice(at)) {
        const s = getComputedStyle(layerEl);
        if (s.backgroundImage !== "none") { measurable = false; break; }
        const layer = toRgba(s.backgroundColor);
        if (layer[3] > 0) bg = bg[3] === 0 ? layer : over(bg, layer);
        if (bg[3] >= 0.999) break;
      }
      if (!measurable) continue;
      if (bg[3] < 0.999) bg = over(bg, [255, 255, 255, 1]);
      const fg = over(toRgba(style.color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) {
        failures.push(`${ratio.toFixed(2)}:1 "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}" (${size}px, <${el.tagName.toLowerCase()}>)`);
      }
    }
    return [...new Set(failures)];
  });
}

test.describe("Landing: layout e acessibilidade", () => {
  for (const width of [390, 768, 1440]) {
    test(`sem rolagem horizontal em ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });
  }

  for (const width of [390, 768, 1024, 1440]) {
    test(`nada fica cortado nem fora de alcance em ${width}px`, async ({ page }) => {
      // Sem animações de entrada (o Reveal desloca os blocos durante a animação).
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      expect(await findClippedText(page)).toEqual([]);
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`todo texto visível tem contraste AA medido na tela (tema ${theme})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 9000 }); // página inteira na janela
      await page.addInitScript((value) => localStorage.setItem("aparatus-theme", value), theme);
      await page.goto("/");
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      expect(await findLowContrastText(page)).toEqual([]);
    });
  }

  test("todo link e botão tem nome acessível", async ({ page }) => {
    await page.goto("/");
    const unnamed = await page.evaluate(() =>
      [...document.querySelectorAll("a, button")]
        .filter((el) => {
          const label = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.textContent?.trim();
          return !label;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(unnamed).toEqual([]);
  });
});
