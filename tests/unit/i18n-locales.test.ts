import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, toAppLocale } from "@/i18n/locales";
import { getEmailTranslator } from "@/lib/email-translations";

const MESSAGES_DIR = join(process.cwd(), "messages");

type Json = { [key: string]: Json } | string | number | boolean | null | Json[];

function load(locale: string): Json {
  return JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), "utf-8")) as Json;
}

/** Achata o JSON em { "a.b.c": "texto" } (só folhas de texto). */
function flatten(node: Json, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (node && typeof node === "object" && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node)) Object.assign(out, flatten(value, prefix ? `${prefix}.${key}` : key));
  } else if (typeof node === "string") {
    out[prefix] = node;
  }
  return out;
}

/** Nomes dos argumentos ICU de uma mensagem: "{count}" e "{date}" em
 *  "{date}, {count, plural, ...}". Ignora o conteúdo interno dos plurais. */
function placeholders(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  let buffer = "";
  for (const char of message) {
    if (char === "{") {
      depth++;
      buffer = "";
    } else if (char === "}") {
      if (depth === 1 && buffer) names.add(buffer.split(",")[0]!.trim());
      depth = Math.max(0, depth - 1);
      buffer = "";
    } else if (depth === 1) {
      buffer += char;
    }
  }
  return [...names].sort();
}

describe("idiomas suportados × arquivos de tradução", () => {
  test("há exatamente um arquivo messages/<idioma>.json por idioma suportado (nem a mais, nem a menos)", () => {
    const files = readdirSync(MESSAGES_DIR)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.replace(/\.json$/, ""))
      .sort();
    expect(files).toEqual([...SUPPORTED_LOCALES].sort());
  });

  test("o produto funciona em português e inglês, com português como padrão", () => {
    expect([...SUPPORTED_LOCALES].sort()).toEqual(["en", "pt"]);
    expect(DEFAULT_LOCALE).toBe("pt");
  });
});

describe("paridade das traduções", () => {
  const [reference, ...others] = SUPPORTED_LOCALES.map((locale) => ({ locale, flat: flatten(load(locale)) }));

  test.each(others)("$locale tem exatamente as mesmas chaves que a tradução-base", (other) => {
    const base = new Set(Object.keys(reference!.flat));
    const current = new Set(Object.keys(other.flat));
    const missing = [...base].filter((key) => !current.has(key));
    const extra = [...current].filter((key) => !base.has(key));
    expect({ missing, extra }).toEqual({ missing: [], extra: [] });
  });

  test.each(others)("$locale usa os mesmos placeholders ({nome}) que a base em toda mensagem", (other) => {
    const divergent = Object.keys(reference!.flat)
      .filter((key) => key in other.flat)
      .filter((key) => placeholders(reference!.flat[key]!).join("|") !== placeholders(other.flat[key]!).join("|"))
      .map((key) => ({ key, base: placeholders(reference!.flat[key]!), other: placeholders(other.flat[key]!) }));
    expect(divergent).toEqual([]);
  });

  test("regra de reembolso e selos de sinal existem em todos os idiomas com os placeholders certos", () => {
    for (const { locale, flat } of [reference!, ...others]) {
      expect(placeholders(flat["booking.refundPolicy"] ?? ""), locale).toEqual(["hours"]);
      expect(placeholders(flat["booking.refundPolicyFull"] ?? ""), locale).toEqual(["hours"]);
      expect(flat["booking.depositRetained"], locale).toBeTruthy();
      expect(flat["booking.refundPending"], locale).toBeTruthy();
    }
  });

  test("nenhuma tradução está vazia", () => {
    for (const { locale, flat } of [reference!, ...others]) {
      const empty = Object.entries(flat).filter(([, text]) => text.trim() === "").map(([key]) => key);
      expect(empty, `${locale} tem textos vazios`).toEqual([]);
    }
  });
});

describe("toAppLocale (valores vindos do banco, cookie ou API)", () => {
  test("mantém os idiomas suportados", () => {
    expect(toAppLocale("pt")).toBe("pt");
    expect(toAppLocale("en")).toBe("en");
  });

  test("um idioma que já existiu (alemão), vazio ou desconhecido cai no português em vez de quebrar", () => {
    expect(toAppLocale("de")).toBe("pt");
    expect(toAppLocale("")).toBe("pt");
    expect(toAppLocale(null)).toBe("pt");
    expect(toAppLocale(undefined)).toBe("pt");
    expect(toAppLocale("klingon")).toBe("pt");
  });
});

describe("e-mails de organizações com idioma antigo gravado", () => {
  const key = "booking.confirmation.heading";

  test("as duas línguas realmente diferem nessa chave (senão o teste abaixo não provaria nada)", () => {
    expect(getEmailTranslator("pt")(key)).toBe("Está tudo certo");
    expect(getEmailTranslator("en")(key)).toBe("You're all set");
  });

  test("defaultLocale = 'de' (dado antigo) gera e-mail em português, sem erro", () => {
    expect(getEmailTranslator("de")(key)).toBe(getEmailTranslator("pt")(key));
    expect(getEmailTranslator(null)(key)).toBe(getEmailTranslator("pt")(key));
  });
});
