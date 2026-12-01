import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { enforceRuntimeDbSecurity } from "@/lib/ops/enforce-runtime-db-security";

const KEYS = ["NODE_ENV", "NEXT_PHASE", "RUNTIME_DATABASE_URL", "DATABASE_URL"] as const;
const saved: Record<string, string | undefined> = {};
const env = process.env as Record<string, string | undefined>;

beforeEach(() => KEYS.forEach((key) => (saved[key] = env[key])));
afterEach(() => KEYS.forEach((key) => (saved[key] === undefined ? delete env[key] : (env[key] = saved[key]))));

const DEFAULT_PASSWORD_URL = "postgresql://app_runtime:app_runtime_change_me@127.0.0.1:1/app";

describe("enforceRuntimeDbSecurity (ligação ao boot)", () => {
  test("em produção, recusa a senha padrão de app_runtime mesmo sem conseguir conectar", async () => {
    env.NODE_ENV = "production";
    delete env.NEXT_PHASE;
    env.RUNTIME_DATABASE_URL = DEFAULT_PASSWORD_URL;
    env.DATABASE_URL = "postgresql://owner:outra-senha@127.0.0.1:1/app";
    await expect(enforceRuntimeDbSecurity()).rejects.toThrow(/senha de app_runtime é a padrão/);
  });

  test("fora de produção (desenvolvimento local) não faz nada", async () => {
    env.NODE_ENV = "development";
    env.RUNTIME_DATABASE_URL = DEFAULT_PASSWORD_URL;
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
  });

  test("durante o build de produção não faz nada (o build de CI não tem o banco de produção)", async () => {
    env.NODE_ENV = "production";
    env.NEXT_PHASE = "phase-production-build";
    env.RUNTIME_DATABASE_URL = DEFAULT_PASSWORD_URL;
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
  });

  test("em produção, URL segura com banco inacessível não derruba o boot", async () => {
    env.NODE_ENV = "production";
    delete env.NEXT_PHASE;
    env.RUNTIME_DATABASE_URL = "postgresql://app_runtime:senha-forte-de-verdade@127.0.0.1:1/app";
    env.DATABASE_URL = "postgresql://owner:outra-senha@127.0.0.1:1/app";
    await expect(enforceRuntimeDbSecurity()).resolves.toBeUndefined();
  });
});
