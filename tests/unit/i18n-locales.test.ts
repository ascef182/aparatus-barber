import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const LOCALES = ["pt", "en", "de"] as const;
type Messages = { [key: string]: string | Messages };

function load(locale: string): Messages {
  return JSON.parse(readFileSync(path.join(process.cwd(), "messages", `${locale}.json`), "utf8"));
}

function flatten(node: Messages, prefix = ""): Record<string, string> {
  return Object.entries(node).reduce<Record<string, string>>((acc, [key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? { ...acc, [full]: value } : { ...acc, ...flatten(value, full) };
  }, {});
}

function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)/g)].map((match) => match[1]!))].sort();
}

const flat = Object.fromEntries(LOCALES.map((locale) => [locale, flatten(load(locale))])) as Record<
  (typeof LOCALES)[number],
  Record<string, string>
>;

describe("paridade dos arquivos de tradução", () => {
  test.each([
    ["en", "pt"],
    ["de", "pt"],
  ] as const)("%s tem exatamente as mesmas chaves de %s", (locale, reference) => {
    const a = new Set(Object.keys(flat[locale]));
    const b = new Set(Object.keys(flat[reference]));
    const onlyInLocale = [...a].filter((key) => !b.has(key));
    const onlyInReference = [...b].filter((key) => !a.has(key));
    expect({ [`só em ${locale}`]: onlyInLocale, [`só em ${reference}`]: onlyInReference }).toEqual({
      [`só em ${locale}`]: [],
      [`só em ${reference}`]: [],
    });
  });

  test("todo {placeholder} do pt aparece na mesma chave de en e de", () => {
    const mismatches = Object.entries(flat.pt).flatMap(([key, text]) =>
      (["en", "de"] as const)
        .filter((locale) => key in flat[locale])
        .map((locale) => ({ locale, key, expected: placeholders(text), actual: placeholders(flat[locale][key]!) }))
        .filter(({ expected, actual }) => expected.join() !== actual.join()),
    );
    expect(mismatches).toEqual([]);
  });

  test("regra de reembolso e selos de sinal existem nos três idiomas com os placeholders certos", () => {
    for (const locale of LOCALES) {
      expect(placeholders(flat[locale]["booking.refundPolicy"] ?? ""), locale).toEqual(["hours"]);
      expect(placeholders(flat[locale]["booking.refundPolicyFull"] ?? ""), locale).toEqual(["hours"]);
      expect(flat[locale]["booking.depositRetained"], locale).toBeTruthy();
      expect(flat[locale]["booking.refundPending"], locale).toBeTruthy();
    }
  });
});
