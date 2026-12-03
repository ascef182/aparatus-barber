import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Regras de autorização que dependiam só de disciplina de quem escreve o
 * próximo código. Cada teste varre o código-fonte e falha se a regra for
 * quebrada, e confere a si mesmo com um exemplo ruim (um scanner que nunca
 * acha nada passaria sempre).
 */

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}
const files = ["app", "lib", "worker"].flatMap(sourceFiles);
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Modelos escopados por tenant (a lista de lib/tenant-scope.ts, usada por lib/db.ts), em camelCase como no client do Prisma. */
function tenantModelsFromDb(): string[] {
  const text = readFileSync("lib/tenant-scope.ts", "utf8");
  const start = text.indexOf("const TENANT_MODELS");
  const block = text.slice(start, text.indexOf("]);", start));
  return [...block.matchAll(/"(\w+)"/g)].map((m) => m[1]!).map((name) => name[0]!.toLowerCase() + name.slice(1));
}

function rawPrismaTenantUses(text: string, models: string[]): string[] {
  const pattern = new RegExp(`\\bprisma\\.(${models.join("|")})\\b`, "g");
  return [...stripComments(text).matchAll(pattern)].map((m) => m[0]);
}

function importsCancelBookingPrimitive(text: string): boolean {
  return [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']@\/lib\/services\/booking-service["']/g)].some((m) =>
    /\bcancelBooking\b/.test(m[1]!),
  );
}

describe("cliente de banco escopado por tenant", () => {
  const models = tenantModelsFromDb();

  test("a lista de modelos de tenant foi lida (não está vazia) e inclui os centrais", () => {
    expect(models.length).toBeGreaterThanOrEqual(20);
    for (const required of ["booking", "customer", "staff", "service", "auditLog"]) expect(models).toContain(required);
  });

  test("o scanner enxerga o uso cru de um modelo de tenant (autoverificação)", () => {
    expect(rawPrismaTenantUses("const x = await prisma.booking.findMany({});", models)).toEqual(["prisma.booking"]);
    expect(rawPrismaTenantUses("// prisma.booking.findMany\n/* prisma.customer */", models)).toEqual([]);
    expect(rawPrismaTenantUses("await db.booking.findMany({});", models)).toEqual([]);
  });

  test("nenhum código usa o client cru (prisma) em modelo de tenant: tudo passa por db, que escopa e falha fechado", () => {
    const offenders = files
      .filter((file) => file !== "lib/db.ts" && file !== "lib/prisma.ts" && !file.includes("/demo/"))
      .flatMap((file) => rawPrismaTenantUses(readFileSync(file, "utf8"), models).map((use) => `${file}: ${use}`));
    expect(offenders).toEqual([]);
  });
});

describe("cancelBooking é primitiva interna", () => {
  test("o scanner enxerga o import da primitiva e ignora cancelBookingForCustomer (autoverificação)", () => {
    expect(importsCancelBookingPrimitive('import { cancelBooking } from "@/lib/services/booking-service";')).toBe(true);
    expect(importsCancelBookingPrimitive('import { createBooking, cancelBooking } from "@/lib/services/booking-service";')).toBe(true);
    expect(importsCancelBookingPrimitive('import { cancelBookingForCustomer } from "@/lib/services/booking-service";')).toBe(false);
  });

  test("só o próprio serviço usa a primitiva: ela não checa posse, então action nova usa cancelBookingForCustomer ou checa posse antes", () => {
    // Exceções explícitas, cada uma checa posse antes de chamar a primitiva.
    const checksOwnershipFirst: Record<string, string> = {
      "app/_actions/cancel-booking-as-staff.ts": "staffWriteActionClient({ booking: [\"cancel\"] }) + assertOwnBookingAccess antes do cancelBooking",
    };
    const offenders = files.filter(
      (file) => file !== "lib/services/booking-service.ts" && !(file in checksOwnershipFirst) && importsCancelBookingPrimitive(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
