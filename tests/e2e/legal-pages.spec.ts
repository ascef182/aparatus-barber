import { test, expect, type Page } from "@playwright/test";
import { DPA_VERSION, INCIDENT_NOTICE_HOURS, POST_TERMINATION_DELETION_DAYS, SUBPROCESSORS } from "@/lib/legal/data-processing";

/**
 * Páginas legais renderizadas de verdade (DPA, Política de Privacidade e
 * Termos), nos dois idiomas: a estrutura da LGPD está lá, a lista de
 * subprocessadores é a do código e não sobrou nada de GDPR, de Railway nem de
 * alemão.
 */

const LOCALES = ["pt", "en"] as const;
const FORBIDDEN = /GDPR|DSGVO|Art\.? ?28|Auftragsverarbeit|Datenschutz|Railway|Impressum/;

async function open(page: Page, baseURL: string | undefined, path: string, locale: (typeof LOCALES)[number]) {
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
  await page.goto(path);
}

for (const locale of LOCALES) {
  test.describe(`DPA (${locale})`, () => {
    test("traz as 14 cláusulas, a base da LGPD e os números do código", async ({ page, baseURL }) => {
      await open(page, baseURL, "/dpa", locale);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        locale === "pt" ? "Acordo de Tratamento de Dados Pessoais (DPA)" : "Personal Data Processing Agreement (DPA)",
      );

      const clauses = await page.getByRole("heading", { level: 2 }).allInnerTexts();
      expect(clauses).toHaveLength(14);
      clauses.forEach((title, index) => expect(title.startsWith(`${index + 1}. `), title).toBe(true));

      const text = await page.locator("main").innerText();
      expect(text).toContain("13.709/2018");
      expect(text).toContain(`${DPA_VERSION}`);
      // Cada base legal da LGPD que o contrato invoca aparece citada, uma a uma.
      const articles: Array<[string, RegExp]> = [
        ["operador, instruções do controlador", /Art\.? ?39/],
        ["registro das operações", /Art\.? ?37/],
        ["encarregado", /Art\.? ?41/],
        ["comunicação de incidente", /Art\.? ?48/],
        ["transferência internacional", /Arts?\.? ?33/],
        ["responsabilidade e ressarcimento", /Arts?\.? ?42/],
        ["direitos do titular", /Arts?\.? ?18/],
        ["término do tratamento", /Arts?\.? ?15/],
        ["crianças e adolescentes", /Art\.? ?14/],
        ["segurança", /Arts?\.? ?46/],
      ];
      for (const [label, pattern] of articles) expect(text, label).toMatch(pattern);
      expect(text).toMatch(/CD\/ANPD (nº|No\.) 15\/2024/);
      expect(text).toMatch(/CD\/ANPD (nº|No\.) 19\/2024/);
      expect(text).toContain(`${INCIDENT_NOTICE_HOURS} ${locale === "pt" ? "horas" : "hours"}`);
      expect(text).toContain(`${POST_TERMINATION_DELETION_DAYS} ${locale === "pt" ? "dias" : "days"}`);
      expect(text).toContain("privacy@bladiq.com");
      expect(text).not.toMatch(FORBIDDEN);
    });

    test("lista exatamente os subprocessadores do código e marca os que ficam fora do Brasil", async ({ page, baseURL }) => {
      await open(page, baseURL, "/dpa", locale);
      const shown = await page.locator("[data-subprocessor]").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-subprocessor")));
      expect(shown).toEqual(SUBPROCESSORS.map((s) => s.id));

      const marker = locale === "pt" ? "(Fora do Brasil)" : "(Outside Brazil)";
      for (const s of SUBPROCESSORS) {
        const item = page.locator(`[data-subprocessor="${s.id}"]`);
        await expect(item).toContainText(s.name);
        await expect(item).toContainText(s.purpose[locale]);
        if (s.transferAbroad) await expect(item).toContainText(marker);
        else await expect(item).not.toContainText(marker);
      }
    });
  });

  test.describe(`Política de Privacidade e Termos (${locale})`, () => {
    test("a privacidade lista os mesmos subprocessadores, sem Railway, e diz onde ficam os dados", async ({ page, baseURL }) => {
      await open(page, baseURL, "/privacy", locale);
      const shown = await page.locator("[data-subprocessor]").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-subprocessor")));
      expect(shown).toEqual(SUBPROCESSORS.map((s) => s.id));
      const text = await page.locator("main").innerText();
      expect(text).toContain("São Paulo");
      expect(text).not.toMatch(FORBIDDEN);
      await expect(page.getByRole("link", { name: locale === "pt" ? "Acordo de Tratamento de Dados Pessoais" : "Data Processing Agreement" })).toHaveAttribute("href", "/dpa");
    });

    test("os termos têm a cláusula de LGPD com controlador/operador e levam ao DPA", async ({ page, baseURL }) => {
      await open(page, baseURL, "/terms", locale);
      const text = await page.locator("main").innerText();
      expect(text).toContain("LGPD");
      expect(text).toContain(locale === "pt" ? "controlador" : "controller");
      expect(text).toContain(locale === "pt" ? "operadora" : "operator");
      expect(text).not.toMatch(FORBIDDEN);
      await page.getByRole("link", { name: /\(DPA\)$/ }).click();
      await expect(page).toHaveURL(/\/dpa$/);
    });
  });
}

test("o rodapé da landing leva ao DPA", async ({ page, baseURL }) => {
  await open(page, baseURL, "/", "pt");
  await expect(page.getByRole("link", { name: "Tratamento de dados (DPA)" })).toHaveAttribute("href", "/dpa");
});
