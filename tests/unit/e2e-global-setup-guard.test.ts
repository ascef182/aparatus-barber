import { afterEach, describe, expect, test } from "vitest";
import { assertSafeToSeed } from "@/tests/e2e/global-setup";

/**
 * Regressão pro Sentry BLADIQ-7: um placeholder de fixture de E2E
 * ("acct_e2e_test_placeholder") apareceu numa Organization real de produção,
 * evidência de que tests/e2e/global-setup.ts rodou contra um banco que era
 * produção. assertSafeToSeed é a guarda que agora impede isso.
 */
describe("tests/e2e/global-setup assertSafeToSeed", () => {
  const original = {
    DATABASE_URL: process.env.DATABASE_URL,
    E2E_ALLOW_UNSAFE_DB: process.env.E2E_ALLOW_UNSAFE_DB,
  };

  afterEach(() => {
    if (original.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original.DATABASE_URL;
    if (original.E2E_ALLOW_UNSAFE_DB === undefined) delete process.env.E2E_ALLOW_UNSAFE_DB;
    else process.env.E2E_ALLOW_UNSAFE_DB = original.E2E_ALLOW_UNSAFE_DB;
  });

  test("permite DATABASE_URL apontando para localhost", () => {
    process.env.DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/aparatus";
    delete process.env.E2E_ALLOW_UNSAFE_DB;
    expect(() => assertSafeToSeed()).not.toThrow();
  });

  test("permite DATABASE_URL apontando para 127.0.0.1", () => {
    process.env.DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:5432/aparatus";
    delete process.env.E2E_ALLOW_UNSAFE_DB;
    expect(() => assertSafeToSeed()).not.toThrow();
  });

  test("recusa DATABASE_URL que não parece local, sem o escape hatch", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@prod-db.railway.app:5432/aparatus";
    delete process.env.E2E_ALLOW_UNSAFE_DB;
    expect(() => assertSafeToSeed()).toThrow(/não parece apontar para um banco local/);
  });

  test("a mensagem de erro nunca expõe a senha da connection string", () => {
    process.env.DATABASE_URL = "postgresql://user:super-secret-pw@prod-db.railway.app:5432/aparatus";
    delete process.env.E2E_ALLOW_UNSAFE_DB;
    try {
      assertSafeToSeed();
      throw new Error("deveria ter lançado");
    } catch (error) {
      expect((error as Error).message).not.toContain("super-secret-pw");
    }
  });

  test("permite um banco remoto só com o escape hatch explícito ligado", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@prod-db.railway.app:5432/aparatus";
    process.env.E2E_ALLOW_UNSAFE_DB = "1";
    expect(() => assertSafeToSeed()).not.toThrow();
  });
});
