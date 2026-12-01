import { afterEach, describe, expect, test } from "vitest";
import { assertRuntimeEnv } from "@/lib/env";

/**
 * Cobre a checagem de prefixo sk_live_/sk_test_ adicionada em lib/env.ts:
 * um deploy de produção mal configurado com chave de teste do Stripe não
 * era pego no boot por assertRuntimeEnv, que é exatamente o mecanismo feito
 * pra isso. A checagem só deve valer quando NODE_ENV realmente é
 * "production" -- nunca só por causa do parâmetro `force` (usado por
 * scripts/check-runtime-env.ts em todo `pnpm build`/`pnpm start` local, onde
 * NODE_ENV normalmente não é "production").
 */
const validWebEnv: Record<string, string> = {
  RUNTIME_DATABASE_URL: "postgresql://app_runtime:pw@localhost:5432/aparatus",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://lvh.me:3000",
  NEXT_PUBLIC_APP_URL: "http://lvh.me:3000",
  NEXT_PUBLIC_ROOT_DOMAIN: "lvh.me:3000",
  GOOGLE_CLIENT_ID: "client-id",
  GOOGLE_CLIENT_SECRET: "client-secret",
  STRIPE_SECRET_KEY: "sk_live_abc",
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_abc",
  STRIPE_BILLING_WEBHOOK_SECRET: "whsec_billing",
  STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_connect",
  STRIPE_PRICE_SOLO_MONTHLY: "price_solo",
  STRIPE_PRICE_EQUIPE_MONTHLY: "price_equipe",
  STRIPE_PRICE_BARBEARIA_MONTHLY: "price_barbearia",
  RESEND_API_KEY: "re_abc",
  EMAIL_FROM: "no-reply@bladiq.com",
  CLOUDINARY_CLOUD_NAME: "cloud",
  CLOUDINARY_API_KEY: "cloud-key",
  CLOUDINARY_API_SECRET: "cloud-secret",
  HEALTHCHECK_SECRET: "b".repeat(32),
  CONSENT_IP_HASH_SECRET: "c".repeat(32),
  TRUSTED_PROXY_IP_HEADER: "x-forwarded-for",
};

const ENV_KEYS = [...Object.keys(validWebEnv), "NODE_ENV"] as const;

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

function applyEnv(overrides: Record<string, string | undefined> = {}) {
  for (const [key, value] of Object.entries({ ...validWebEnv, ...overrides })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("assertRuntimeEnv — validação de chave Stripe live/test por ambiente", () => {
  const before = snapshotEnv();
  afterEach(() => restoreEnv(before));

  test("aceita sk_live_ quando NODE_ENV=production", () => {
    applyEnv({ NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_live_real" });
    expect(() => assertRuntimeEnv("web", true)).not.toThrow();
  });

  test("rejeita sk_test_ quando NODE_ENV=production", () => {
    applyEnv({ NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_test_oops" });
    expect(() => assertRuntimeEnv("web", true)).toThrow(/must be a live key/);
  });

  test("não exige sk_live_ fora de produção, mesmo com force=true (pnpm build local)", () => {
    applyEnv({ NODE_ENV: "development", STRIPE_SECRET_KEY: "sk_test_local" });
    expect(() => assertRuntimeEnv("web", true)).not.toThrow();
  });

  test("não exige sk_live_ quando NODE_ENV não está definido, mesmo com force=true", () => {
    applyEnv({ NODE_ENV: undefined, STRIPE_SECRET_KEY: "sk_test_local" });
    expect(() => assertRuntimeEnv("web", true)).not.toThrow();
  });

  test("worker não é afetado pela checagem de chave Stripe (não usa Stripe)", () => {
    applyEnv({ NODE_ENV: "production" });
    expect(() => assertRuntimeEnv("worker", true)).not.toThrow();
  });
});
