import { describe, expect, test } from "vitest";
import { checkCancellation } from "@/lib/rules/policies/cancellation";
import { checkCoupon } from "@/lib/rules/policies/coupon";
import { defaultRules } from "@/lib/rules/schemas";
import type { Coupon } from "@/generated/prisma/client";

/**
 * Regras que movem dinheiro: taxa de cancelamento e desconto de cupom. Os
 * valores esperados são contas feitas à mão, e os limites (a hora exata, o
 * último uso, o centavo) são testados nos dois lados, porque é neles que um
 * `<` trocado por `<=` cobraria ou deixaria de cobrar de verdade.
 */

const HOUR = 3_600_000;
const START = new Date("2026-12-10T15:00:00.000Z");
const at = (offsetHours: number) => new Date(START.getTime() + offsetHours * HOUR);

function rules(cancellation: { freeUntilHoursBefore: number; feeType: "PERCENT" | "FIXED"; feeValue: number }) {
  return { ...defaultRules(), cancellation };
}

describe("checkCancellation", () => {
  const percent50 = rules({ freeUntilHoursBefore: 24, feeType: "PERCENT", feeValue: 50 });
  const booking = { startAt: START, priceInCents: 10_000, discountInCents: 0 };

  test("cancelar com mais de 24h de antecedência é grátis", () => {
    expect(checkCancellation(booking, percent50, at(-48))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: false });
  });

  test("na hora exata do limite (24h antes) ainda é grátis, e 1 ms depois cobra", () => {
    expect(checkCancellation(booking, percent50, at(-24))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: false });
    expect(checkCancellation(booking, percent50, new Date(at(-24).getTime() + 1))).toEqual({ allowed: true, feeInCents: 5_000, lateCancellation: true });
  });

  test("dentro das 24h cobra a porcentagem do preço (50% de R$ 100,00 = R$ 50,00)", () => {
    expect(checkCancellation(booking, percent50, at(-2))).toEqual({ allowed: true, feeInCents: 5_000, lateCancellation: true });
  });

  test("a porcentagem incide sobre o que o cliente paga, depois do desconto (50% de R$ 80,00 = R$ 40,00)", () => {
    expect(checkCancellation({ ...booking, discountInCents: 2_000 }, percent50, at(-2))).toEqual({ allowed: true, feeInCents: 4_000, lateCancellation: true });
  });

  test("porcentagem arredonda ao centavo mais próximo (33% de R$ 0,05 = 1,65 centavo, vira 2)", () => {
    const r = rules({ freeUntilHoursBefore: 24, feeType: "PERCENT", feeValue: 33 });
    expect(checkCancellation({ ...booking, priceInCents: 5 }, r, at(-1))).toEqual({ allowed: true, feeInCents: 2, lateCancellation: true });
  });

  test("porcentagem acima de 100 vale 100: nunca cobra mais que o preço", () => {
    const r = rules({ freeUntilHoursBefore: 24, feeType: "PERCENT", feeValue: 250 });
    expect(checkCancellation(booking, r, at(-1))).toEqual({ allowed: true, feeInCents: 10_000, lateCancellation: true });
  });

  test("taxa fixa cobra o valor combinado (R$ 7,00)", () => {
    const r = rules({ freeUntilHoursBefore: 24, feeType: "FIXED", feeValue: 700 });
    expect(checkCancellation(booking, r, at(-1))).toEqual({ allowed: true, feeInCents: 700, lateCancellation: true });
  });

  test("taxa fixa nunca passa do que o cliente paga (taxa de R$ 999,00 sobre R$ 80,00 cobra R$ 80,00)", () => {
    const r = rules({ freeUntilHoursBefore: 24, feeType: "FIXED", feeValue: 99_900 });
    expect(checkCancellation({ ...booking, discountInCents: 2_000 }, r, at(-1))).toEqual({ allowed: true, feeInCents: 8_000, lateCancellation: true });
  });

  test("desconto maior que o preço não gera valor negativo: a taxa é zero", () => {
    expect(checkCancellation({ ...booking, discountInCents: 15_000 }, percent50, at(-1))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: true });
    const fixed = rules({ freeUntilHoursBefore: 24, feeType: "FIXED", feeValue: 700 });
    expect(checkCancellation({ ...booking, discountInCents: 15_000 }, fixed, at(-1))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: true });
  });

  test("com a regra padrão (taxa 0) cancelar dentro do prazo não cobra nada", () => {
    expect(checkCancellation(booking, defaultRules(), at(-1))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: true });
  });

  test("janela de 0 horas: só é grátis até o instante do início, e a partir dele é recusado", () => {
    const r = rules({ freeUntilHoursBefore: 0, feeType: "PERCENT", feeValue: 100 });
    expect(checkCancellation(booking, r, at(-0.001))).toEqual({ allowed: true, feeInCents: 0, lateCancellation: false }); // 3,6 s antes: ainda dentro da janela grátis
    expect(checkCancellation(booking, r, at(0))).toEqual({ allowed: false, reason: "already_started" });
  });

  test("reserva já iniciada é recusada, no instante exato do início e depois", () => {
    expect(checkCancellation(booking, percent50, at(0))).toEqual({ allowed: false, reason: "already_started" });
    expect(checkCancellation(booking, percent50, at(3))).toEqual({ allowed: false, reason: "already_started" });
    expect(checkCancellation(booking, percent50, new Date(START.getTime() - 1)).allowed).toBe(true);
  });
});

function coupon(overrides: Partial<Coupon> = {}): Coupon {
  return {
    id: "c1", organizationId: "o1", code: "VOLTA10", type: "PERCENT", value: 10, isActive: true,
    validFrom: null, validUntil: null, maxRedemptions: null, createdAt: new Date(0), updatedAt: new Date(0),
    ...overrides,
  } as Coupon;
}
const NOW = new Date("2026-12-10T12:00:00.000Z");

describe("checkCoupon", () => {
  test("cupom de 10% sobre R$ 100,00 dá R$ 10,00", () => {
    expect(checkCoupon(coupon(), 10_000, 0, NOW)).toEqual({ valid: true, discountInCents: 1_000 });
  });

  test("cupom de valor fixo dá o valor combinado (R$ 15,00)", () => {
    expect(checkCoupon(coupon({ type: "FIXED", value: 1_500 }), 10_000, 0, NOW)).toEqual({ valid: true, discountInCents: 1_500 });
  });

  test("desconto nunca passa do preço: 150% vale 100%, e valor fixo maior que o preço vale o preço", () => {
    expect(checkCoupon(coupon({ value: 150 }), 10_000, 0, NOW)).toEqual({ valid: true, discountInCents: 10_000 });
    expect(checkCoupon(coupon({ type: "FIXED", value: 99_999 }), 10_000, 0, NOW)).toEqual({ valid: true, discountInCents: 10_000 });
  });

  test("porcentagem arredonda ao centavo mais próximo (15% de R$ 0,03 = 0,45 centavo, vira 0; 50% de R$ 0,03 = 1,5, vira 2)", () => {
    expect(checkCoupon(coupon({ value: 15 }), 3, 0, NOW)).toEqual({ valid: true, discountInCents: 0 });
    expect(checkCoupon(coupon({ value: 50 }), 3, 0, NOW)).toEqual({ valid: true, discountInCents: 2 });
  });

  test("cupom inativo é recusado", () => {
    expect(checkCoupon(coupon({ isActive: false }), 10_000, 0, NOW)).toEqual({ valid: false, reason: "inactive" });
  });

  test("início da validade: antes é recusado, e no instante exato já vale", () => {
    const c = coupon({ validFrom: NOW });
    expect(checkCoupon(c, 10_000, 0, new Date(NOW.getTime() - 1))).toEqual({ valid: false, reason: "not_started" });
    expect(checkCoupon(c, 10_000, 0, NOW).valid).toBe(true);
  });

  test("fim da validade: no instante exato ainda vale, e 1 ms depois expirou", () => {
    const c = coupon({ validUntil: NOW });
    expect(checkCoupon(c, 10_000, 0, NOW).valid).toBe(true);
    expect(checkCoupon(c, 10_000, 0, new Date(NOW.getTime() + 1))).toEqual({ valid: false, reason: "expired" });
  });

  test("limite de usos: o último uso ainda vale, e o seguinte é recusado", () => {
    const c = coupon({ maxRedemptions: 5 });
    expect(checkCoupon(c, 10_000, 4, NOW).valid).toBe(true);
    expect(checkCoupon(c, 10_000, 5, NOW)).toEqual({ valid: false, reason: "exhausted" });
    expect(checkCoupon(c, 10_000, 6, NOW)).toEqual({ valid: false, reason: "exhausted" });
  });

  test("limite de 0 usos esgota de imediato, e sem limite (null) nunca esgota", () => {
    expect(checkCoupon(coupon({ maxRedemptions: 0 }), 10_000, 0, NOW)).toEqual({ valid: false, reason: "exhausted" });
    expect(checkCoupon(coupon({ maxRedemptions: null }), 10_000, 1_000_000, NOW).valid).toBe(true);
  });

  test("a ordem das recusas é inativo, depois ainda não começou, depois expirado, depois esgotado", () => {
    const all = coupon({ isActive: false, validFrom: new Date(NOW.getTime() + 1), validUntil: new Date(NOW.getTime() - 1), maxRedemptions: 0 });
    expect(checkCoupon(all, 100, 0, NOW)).toEqual({ valid: false, reason: "inactive" });
    expect(checkCoupon({ ...all, isActive: true }, 100, 0, NOW)).toEqual({ valid: false, reason: "not_started" });
    expect(checkCoupon({ ...all, isActive: true, validFrom: null }, 100, 0, NOW)).toEqual({ valid: false, reason: "expired" });
    expect(checkCoupon({ ...all, isActive: true, validFrom: null, validUntil: null }, 100, 0, NOW)).toEqual({ valid: false, reason: "exhausted" });
  });
});
