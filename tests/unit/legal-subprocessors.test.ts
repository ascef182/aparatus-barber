import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  DPA_EFFECTIVE_DATE,
  DPA_VERSION,
  DPO_EMAIL,
  INCIDENT_NOTICE_HOURS,
  POST_TERMINATION_DELETION_DAYS,
  SUBPROCESSOR_NOTICE_DAYS,
  SUBPROCESSORS,
} from "@/lib/legal/data-processing";

/**
 * O DPA e a Política de Privacidade listam os subprocessadores a partir de
 * lib/legal/data-processing.ts. Estes testes garantem que essa lista descreve o
 * projeto de verdade: nem esquece um serviço que ele usa, nem cita um que ele
 * não usa mais.
 */

const envKeys = readFileSync(".env.example", "utf8")
  .split("\n")
  .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
  .filter((key): key is string => Boolean(key));
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string>; devDependencies?: Record<string, string> };
const allPackages = { ...pkg.dependencies, ...pkg.devDependencies };

/** Variáveis que NÃO indicam serviço externo que trate dados pessoais, cada uma com o motivo. Variável nova tem de ser classificada. */
const NOT_A_SUBPROCESSOR: Record<string, string> = {
  BETTER_AUTH_SECRET: "segredo local de assinatura de sessão",
  BETTER_AUTH_URL: "URL da própria aplicação",
  NEXT_PUBLIC_APP_URL: "URL da própria aplicação",
  NEXT_PUBLIC_ROOT_DOMAIN: "domínio da própria aplicação",
  NEXT_PUBLIC_FOUNDER_CONTACT_URL: "link de contato público",
  TRUSTED_PROXY_IP_HEADER: "configuração de leitura do IP",
  HEALTHCHECK_SECRET: "segredo local do healthcheck",
  CONSENT_IP_HASH_SECRET: "segredo local para o hash do IP",
  EMAIL_FROM: "endereço remetente (o envio é do Resend)",
  E2E_STRIPE_CONNECT_ACCOUNT_ID: "usada só nos testes E2E, com conta Stripe de teste (a Stripe já está declarada)",
  LOG_LEVEL: "nível de log local",
  STRIPE_TAX_ENABLED: "liga ou desliga o imposto automático; não envia dado (a Stripe já está declarada)",
  GOOGLE_CLIENT_ID: "login com Google: o Google é controlador independente (DPA, cláusula 9)",
  GOOGLE_CLIENT_SECRET: "login com Google: o Google é controlador independente (DPA, cláusula 9)",
};

const covers = (entry: string, key: string) => (entry.endsWith("_") ? key.startsWith(entry) : key === entry);

describe("subprocessadores x código", () => {
  test("toda variável de ambiente do projeto é de um subprocessador declarado ou foi classificada como não-subprocessador", () => {
    const unclassified = envKeys.filter(
      (key) => !SUBPROCESSORS.some((s) => s.env.some((entry) => covers(entry, key))) && !(key in NOT_A_SUBPROCESSOR),
    );
    expect(unclassified, "serviço novo? declare em lib/legal/data-processing.ts (e suba DPA_VERSION) ou classifique aqui").toEqual([]);
  });

  test("toda variável declarada num subprocessador existe no .env.example (a lista não cita serviço que saiu)", () => {
    for (const s of SUBPROCESSORS) {
      for (const entry of s.env) {
        expect(envKeys.some((key) => covers(entry, key)), `${s.name}: ${entry}`).toBe(true);
      }
    }
  });

  test("todo pacote declarado num subprocessador está instalado", () => {
    for (const s of SUBPROCESSORS) {
      for (const name of s.packages) expect(allPackages[name], `${s.name}: ${name} não está instalado`).toMatch(/^[\^~]?\d+\.\d+/);
    }
  });

  test("todo subprocessador é identificado por pelo menos um sinal no projeto (variável ou pacote)", () => {
    for (const s of SUBPROCESSORS) expect(s.env.length + s.packages.length, s.name).toBeGreaterThan(0);
  });

  test("a classificação de exceções não aponta para variável inexistente", () => {
    for (const key of Object.keys(NOT_A_SUBPROCESSOR)) expect(envKeys, key).toContain(key);
  });
});

describe("consistência da lista", () => {
  test("ids e nomes são únicos e todo texto existe nos dois idiomas", () => {
    expect(new Set(SUBPROCESSORS.map((s) => s.id)).size).toBe(SUBPROCESSORS.length);
    expect(new Set(SUBPROCESSORS.map((s) => s.name)).size).toBe(SUBPROCESSORS.length);
    for (const s of SUBPROCESSORS) {
      for (const field of [s.purpose, s.data, s.location]) {
        expect(field.pt.trim().length, `${s.name} pt`).toBeGreaterThan(10);
        expect(field.en.trim().length, `${s.name} en`).toBeGreaterThan(10);
      }
    }
  });

  test("o campo de transferência internacional bate com o local descrito", () => {
    for (const s of SUBPROCESSORS) {
      const inBrazilOnly = /^Região de São Paulo, Brasil\.$/.test(s.location.pt);
      expect(s.transferAbroad, `${s.name}: ${s.location.pt}`).toBe(!inBrazilOnly);
      expect(/^São Paulo region, Brazil\.$/.test(s.location.en), `${s.name} (en)`).toBe(inBrazilOnly);
    }
  });

  test("banco e Redis ficam no Brasil e há ao menos um subprocessador fora (a cláusula 10 faz sentido)", () => {
    expect(SUBPROCESSORS.find((s) => s.id === "neon")?.transferAbroad).toBe(false);
    expect(SUBPROCESSORS.find((s) => s.id === "upstash")?.transferAbroad).toBe(false);
    expect(SUBPROCESSORS.some((s) => s.transferAbroad)).toBe(true);
  });
});

describe("prazos e versão do acordo", () => {
  test("o aviso de incidente é bem mais curto que os 3 dias úteis do Controlador perante a ANPD", () => {
    expect(INCIDENT_NOTICE_HOURS).toBeGreaterThan(0);
    expect(INCIDENT_NOTICE_HOURS).toBeLessThanOrEqual(72);
  });
  test("prazos são inteiros positivos", () => {
    for (const n of [INCIDENT_NOTICE_HOURS, SUBPROCESSOR_NOTICE_DAYS, POST_TERMINATION_DELETION_DAYS]) {
      expect(Number.isInteger(n) && n > 0).toBe(true);
    }
  });
  test("versão e data seguem o formato esperado e o Encarregado tem e-mail", () => {
    expect(DPA_VERSION).toMatch(/^\d+\.\d+$/);
    expect(DPA_EFFECTIVE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(DPO_EMAIL).toMatch(/^[^@\s]+@[^@\s]+\.[^@\s]+$/);
  });
  test("o cadastro grava a versão do acordo aceita (DPA_VERSION), não um número fixo no código", () => {
    const source = readFileSync("app/_actions/create-organization.ts", "utf8");
    expect(source).toContain("DPA_VERSION");
    expect(source).not.toMatch(/version:\s*"\d/);
  });
});
