import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Teste dos testes. Varre tests/ atrás dos padrões que fazem uma suíte passar
 * sem provar nada, e se autoverifica com exemplos ruins (um scanner que nunca
 * acha nada passaria sempre). Complementa duas outras camadas:
 *  - tests/setup/env.ts exige pelo menos uma asserção por teste;
 *  - o teste de mutação (pnpm test:mutation) mede se os testes REALMENTE pegam bugs.
 */

const SELF = "tests/unit/test-quality.test.ts";

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : filesIn(path);
    return /\.(test|spec)\.ts$/.test(name) ? [path] : [];
  });
}

type Finding = { rule: string; line: number; text: string };

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** expect(X).toBe(X): compara uma coisa com ela mesma. */
const TAUTOLOGY = /expect\(\s*([^()\n]+?)\s*\)\s*\.(?:toBe|toEqual|toStrictEqual)\(\s*\1\s*\)/g;
/** expect(true), expect("texto"): não depende do código testado. */
const CONSTANT = /expect\(\s*(?:true|false|null|undefined|-?\d+(?:\.\d+)?|"[^"\n]*"|'[^'\n]*')\s*\)\s*\./g;
/** Teste focado ou pulado: some da suíte sem avisar. */
const FOCUS_OR_SKIP = /\b(?:test|it|describe)\.(?:only|skip|todo|fixme)\b|\bx(?:it|test|describe)\(|\bf(?:it|describe)\(/g;
/** Espera fixa: o teste passa por sorte de tempo e quebra em máquina lenta. */
const FIXED_WAIT = /waitForTimeout\(/g;

function scan(text: string): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: string, regex: RegExp) => {
    for (const match of text.matchAll(regex)) {
      findings.push({ rule, line: lineOf(text, match.index!), text: match[0].slice(0, 80) });
    }
  };
  add("tautologia", TAUTOLOGY);
  add("constante", CONSTANT);
  add("focado-ou-pulado", FOCUS_OR_SKIP);
  add("espera-fixa", FIXED_WAIT);
  for (const block of testBlocks(text)) {
    const matchers = expectMatchers(block.body);
    const weak = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "not.toBeNull", "not.toBeUndefined", "not.toBeNaN"]);
    if (matchers.length > 0 && matchers.every((m) => weak.has(m))) {
      findings.push({ rule: "só-asserções-fracas", line: block.line, text: block.title });
    }
  }
  return findings;
}

/**
 * Lista o matcher de cada expect(...) do trecho (ex.: "toBe", "rejects.toThrow", "not.toBeNull"),
 * casando os parênteses para funcionar também com expect( em várias linhas.
 */
function expectMatchers(code: string): string[] {
  const matchers: string[] = [];
  for (const match of code.matchAll(/\bexpect\(/g)) {
    let depth = 1;
    let i = match.index! + match[0].length;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    const chain = /^\s*\.((?:\w+\.)*\w+)\(/.exec(code.slice(i));
    if (chain) matchers.push(chain[1]!);
  }
  return matchers;
}

/** Extrai o corpo de cada test("...", () => { ... }) por casamento de chaves (não cobre test.each, que tem outra forma). */
function testBlocks(text: string): Array<{ title: string; line: number; body: string }> {
  const blocks: Array<{ title: string; line: number; body: string }> = [];
  for (const match of text.matchAll(/\b(?:test|it)\(\s*(["'`])((?:\\.|(?!\1).)*)\1\s*,\s*(?:async\s*)?\(/g)) {
    const open = text.indexOf("{", match.index! + match[0].length);
    if (open < 0) continue;
    let depth = 0;
    let end = open;
    for (; end < text.length; end++) {
      if (text[end] === "{") depth++;
      else if (text[end] === "}" && --depth === 0) break;
    }
    blocks.push({ title: match[2]!, line: lineOf(text, match.index!), body: text.slice(open, end) });
  }
  return blocks;
}

describe("o scanner enxerga os padrões ruins (autoverificação)", () => {
  const rules = (code: string) => scan(code).map((f) => f.rule);

  test("tautologia", () => expect(rules("expect(total).toBe(total);")).toEqual(["tautologia"]));
  test("constante", () => {
    expect(rules("expect(true).toBe(true);")).toContain("constante");
    expect(rules('expect("ok").toBe("ok");')).toContain("constante");
  });
  test("teste focado ou pulado", () => {
    for (const code of ["test.only('a', () => {})", "describe.skip('a', () => {})", "it.todo('a')", "xit('a', () => {})"]) {
      expect(rules(code), code).toContain("focado-ou-pulado");
    }
  });
  test("espera fixa", () => expect(rules("await page.waitForTimeout(500);")).toEqual(["espera-fixa"]));
  test("teste que só tem asserção fraca", () => {
    const weak = `test("cria", async () => {\n  const r = await create();\n  expect(r).toBeDefined();\n});`;
    expect(rules(weak)).toEqual(["só-asserções-fracas"]);
    const strong = `test("cria", async () => {\n  const r = await create();\n  expect(r).toBeDefined();\n  expect(r.id).toBe("x");\n});`;
    expect(rules(strong)).toEqual([]);
  });
  test("asserção em várias linhas conta (rejects.toThrow não é fraca)", () => {
    const multiline = `test("rejeita", async () => {\n  await expect(\n    run(1, 2),\n  ).rejects.toThrow("nope");\n  expect(state).not.toBeNull();\n});`;
    expect(rules(multiline)).toEqual([]);
  });
  test("não acusa código correto", () => {
    expect(rules("expect(result.total).toBe(expected.total);")).toEqual([]);
    expect(rules("expect(await run()).toEqual({ ok: true });")).toEqual([]);
    expect(rules('expect(page.url()).toBe("http://x/");')).toEqual([]);
  });
});

describe("a suíte real", () => {
  const files = filesIn("tests").filter((file) => file !== SELF);

  test("encontrou os arquivos de teste (o scanner não está olhando para o vazio)", () => {
    expect(files.length).toBeGreaterThan(60);
  });

  test("nenhum teste tem tautologia, constante, está focado/pulado, usa espera fixa ou só tem asserção fraca", () => {
    const problems = files.flatMap((file) => scan(readFileSync(file, "utf8")).map((f) => `${file}:${f.line} [${f.rule}] ${f.text}`));
    expect(problems).toEqual([]);
  });

  /**
   * vi.mock de módulo interno esconde a lógica real. Só vale com motivo
   * escrito aqui; um mock novo precisa entrar nesta lista de propósito.
   */
  const ALLOWED_INTERNAL_MOCKS: Record<string, string> = {
    "tests/integration/safe-action-gates.test.ts": "simula só a sessão do Better Auth; a cadeia de middlewares, o banco e a RLS rodam de verdade",
    "tests/integration/dashboard-context-service.test.ts": "isola a composição e o cache de getDashboardContext; sessão, organização e membership são E/S",
    "tests/unit/require-superadmin.test.ts": "simula só a sessão para exercitar a regra de superadmin",
    "tests/security/rate-limit.test.ts": "silencia o logger; a lógica de limite roda de verdade",
    "tests/integration/billing-grace.test.ts": "simula só a sessão do Better Auth; billing e banco rodam de verdade",
    "tests/integration/booking-refund.test.ts": "Stripe e fila de notificações são E/S externa; o fluxo de reembolso e o banco rodam de verdade",
    "tests/integration/booking-reschedule.test.ts": "fixa a disponibilidade e silencia auditoria e lista de espera para isolar a regra de remarcação",
    "tests/integration/cancel-booking-as-staff.test.ts": "simula sessão, rate limit (Redis) e notificações; a action, o RBAC e o banco rodam de verdade",
    "tests/integration/cancel-subscription.test.ts": "simula sessão e rate limit (Redis); a action e o banco rodam de verdade",
    "tests/integration/hold-cancel-payment.test.ts": "silencia a fila de notificações; pagamento e banco rodam de verdade",
    "tests/integration/reschedule-availability.test.ts": "simula sessão e rate limit (Redis); disponibilidade e banco rodam de verdade",
    "tests/integration/settle-deposit.test.ts": "simula só a sessão do Better Auth; a decisão do sinal e o banco rodam de verdade",
    "tests/integration/staff-plan-limit.test.ts": "simula só a sessão do Better Auth; a trava de plano e o banco rodam de verdade",
    "tests/integration/subscription-checkout.test.ts": "simula só a sessão do Better Auth; o checkout e o banco rodam de verdade",
    "tests/integration/trial-to-paid.test.ts": "simula só a sessão do Better Auth; webhook assinado, cadeia de autorização e banco rodam de verdade",
    "tests/security/cancel-my-booking-errors.test.ts": "força erros do booking-service para provar que a action nunca vaza erro cru ao cliente",
    "tests/security/customer-action-client.test.ts": "simula sessão, rate limit (Redis) e notificações; a cadeia de middlewares roda de verdade",
    "tests/security/reschedule-idor.test.ts": "simula sessão, rate limit (Redis) e notificações; a checagem de posse roda de verdade",
  };

  test("todo vi.mock de módulo interno está na lista de exceções com motivo", () => {
    const offenders = files.filter((file) => /vi\.mock\(\s*["']@\//.test(readFileSync(file, "utf8")) && !(file in ALLOWED_INTERNAL_MOCKS));
    expect(offenders).toEqual([]);
  });

  test("a lista de exceções não aponta para arquivo que deixou de mockar (não acumula lixo)", () => {
    for (const file of Object.keys(ALLOWED_INTERNAL_MOCKS)) {
      expect(/vi\.mock\(\s*["']@\//.test(readFileSync(file, "utf8")), file).toBe(true);
    }
  });
});
