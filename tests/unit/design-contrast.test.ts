import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Regras de contraste do design system (docs/DESIGN-RULES.md), verificadas
 * contra os valores REAIS de app/globals.css, não contra uma cópia. Se alguém
 * clarear um cinza ou criar um token ilegível, o teste falha.
 */

const root = process.cwd();
const css = readFileSync(join(root, "app/globals.css"), "utf-8");

function block(selector: string): string {
  const match = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([\\s\\S]*?)^\\}`, "m").exec(css);
  if (!match) throw new Error(`bloco ${selector} não encontrado em globals.css`);
  return match[1]!;
}

/** Só tokens com valor hexadecimal literal (os derivados por color-mix não são verificáveis estaticamente). */
function hexTokens(body: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tokens[match[1]!] = match[2]!.toLowerCase();
  return tokens;
}

const light = hexTokens(block(":root"));
const darkOverrides = hexTokens(block(".dark"));
const dark = { ...light, ...darkOverrides };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Pisos de contraste por papel do texto (WCAG 2.x: 4.5 é AA para texto normal, 7 é AAA). */
const FLOORS: Record<string, number> = {
  foreground: 12,
  "fy-body": 7,
  "muted-foreground": 4.5,
  "fy-faint": 4.5,
  "fy-title-soft": 4.5,
};
const SURFACES = ["background", "muted", "card"] as const;

describe.each([
  ["claro", light, false],
  ["escuro", dark, true],
] as const)("contraste de texto no tema %s", (_name, tokens, isDark) => {
  for (const [token, floor] of Object.entries(FLOORS)) {
    test(`${token} tem pelo menos ${floor}:1 sobre background, muted e card`, () => {
      expect(tokens[token], `token --${token} sem valor hexadecimal`).toBeDefined();
      for (const surface of SURFACES) {
        const ratio = contrast(tokens[token]!, tokens[surface]!);
        expect(ratio, `--${token} sobre --${surface}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(floor);
      }
    });
  }

  if (isDark) {
    test("o tema escuro define explicitamente cada token de texto (não herda o valor do tema claro)", () => {
      for (const token of Object.keys(FLOORS)) {
        if (token === "foreground") continue;
        expect(darkOverrides[token], `--${token} não é redefinido em .dark com um valor hexadecimal`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });
  }
});

describe("o tom de hachura não é cor de texto", () => {
  test("--fy-hatch (2.9:1, só decorativo) nunca aparece como cor de texto em app/", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(tsx|ts)$/.test(entry) && /text-\[var\(--fy-hatch\)\]|text-fy-hatch/.test(readFileSync(path, "utf-8"))) offenders.push(path.replace(root, ""));
      }
    };
    walk(join(root, "app"));
    expect(offenders).toEqual([]);
  });

  test("o próprio tom de hachura realmente reprova como texto (a regra tem motivo)", () => {
    expect(contrast(light["fy-hatch"]!, light.card!)).toBeLessThan(3);
  });
});
