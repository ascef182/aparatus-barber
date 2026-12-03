import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Testes que o Stryker (teste de mutação) roda: só os que NÃO precisam de
 * banco, de qualquer pasta. Sem globalSetup (nada de Testcontainers), para cada
 * mutante custar milissegundos. Os módulos que só têm teste de integração com
 * Postgres (lib/db.ts, lib/safe-action.ts, lib/authz.ts, serviços) ficam de
 * fora daqui e são verificados por mutação manual, ver docs/TESTING.md.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: [
      "tests/unit/**/*.test.ts",
      "tests/dev-hosts.test.ts",
      "tests/permissions.test.ts",
      "tests/plan-limits.test.ts",
      "tests/proxy.test.ts",
      "tests/tenant-host.test.ts",
      "tests/security/auth-bypass.test.ts",
      "tests/integration/worker.test.ts",
      "tests/integration/dashboard-context-service.test.ts",
    ],
    exclude: ["tests/unit/availability.test.ts"],
    setupFiles: ["tests/setup/env.ts"],
    pool: "forks",
  },
});
