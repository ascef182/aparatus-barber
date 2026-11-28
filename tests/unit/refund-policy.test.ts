import { describe, expect, test } from "vitest";
import {
  calculateRefundInCents,
  deriveDepositNotice,
  describeRefundPolicy,
} from "@/lib/rules/policies/refund";
import { checkCancellation } from "@/lib/rules/policies/cancellation";
import { defaultRules } from "@/lib/rules/schemas";

const paid = (overrides: Partial<Parameters<typeof calculateRefundInCents>[0]> = {}) => ({
  onlinePaymentAmountInCents: 3000,
  refundedAmountInCents: 0,
  paymentStatus: "PAID" as const,
  ...overrides,
});

describe("calculateRefundInCents", () => {
  test("staff cancela reserva paga: devolve 100% do pago", () => {
    expect(calculateRefundInCents(paid(), { cancelledByStaff: true, lateCancellation: false })).toBe(3000);
  });

  test("staff cancela mesmo dentro da janela: devolve 100%", () => {
    expect(calculateRefundInCents(paid(), { cancelledByStaff: true, lateCancellation: true })).toBe(3000);
  });

  test("cliente cancela fora da janela: devolve 100%", () => {
    expect(calculateRefundInCents(paid(), { cancelledByStaff: false, lateCancellation: false })).toBe(3000);
  });

  test("cliente cancela dentro da janela: sinal retido (0)", () => {
    expect(calculateRefundInCents(paid(), { cancelledByStaff: false, lateCancellation: true })).toBe(0);
  });

  test.each(["NONE", "PENDING", "FAILED", "REFUNDED"] as const)(
    "paymentStatus %s não reembolsa",
    (paymentStatus) => {
      expect(
        calculateRefundInCents(paid({ paymentStatus }), { cancelledByStaff: true, lateCancellation: false }),
      ).toBe(0);
    },
  );

  test("já reembolsado 3000 de 3000: 0", () => {
    expect(
      calculateRefundInCents(
        paid({ refundedAmountInCents: 3000, paymentStatus: "PARTIALLY_REFUNDED" }),
        { cancelledByStaff: true, lateCancellation: false },
      ),
    ).toBe(0);
  });

  test("reembolsado parcial 1000 de 3000 por staff: devolve o saldo 2000", () => {
    expect(
      calculateRefundInCents(
        paid({ refundedAmountInCents: 1000, paymentStatus: "PARTIALLY_REFUNDED" }),
        { cancelledByStaff: true, lateCancellation: false },
      ),
    ).toBe(2000);
  });

  test("nunca negativo, mesmo com dado inconsistente", () => {
    expect(
      calculateRefundInCents(
        paid({ refundedAmountInCents: 5000, paymentStatus: "PARTIALLY_REFUNDED" }),
        { cancelledByStaff: true, lateCancellation: false },
      ),
    ).toBe(0);
    expect(
      calculateRefundInCents(paid({ onlinePaymentAmountInCents: -10 }), {
        cancelledByStaff: true,
        lateCancellation: false,
      }),
    ).toBe(0);
  });

  test("não muta o input", () => {
    const booking = Object.freeze(paid());
    const cancellation = Object.freeze({ cancelledByStaff: true, lateCancellation: false });
    expect(() => calculateRefundInCents(booking, cancellation)).not.toThrow();
  });
});

describe("checkCancellation.lateCancellation", () => {
  const rules = defaultRules(); // freeUntilHoursBefore = 24
  const now = new Date("2026-12-01T12:00:00Z");
  const booking = (hoursAhead: number) => ({
    startAt: new Date(now.getTime() + hoursAhead * 3_600_000),
    priceInCents: 3000,
    discountInCents: 0,
  });

  test("25h antes: lateCancellation false", () => {
    const check = checkCancellation(booking(25), rules, now);
    expect(check).toMatchObject({ allowed: true, lateCancellation: false });
  });

  test("23h antes: lateCancellation true", () => {
    const check = checkCancellation(booking(23), rules, now);
    expect(check).toMatchObject({ allowed: true, lateCancellation: true });
  });

  test("exatamente no limite (24h): lateCancellation false", () => {
    expect(rules.cancellation.freeUntilHoursBefore).toBe(24);
    const check = checkCancellation(booking(24), rules, now);
    expect(check).toMatchObject({ allowed: true, lateCancellation: false, feeInCents: 0 });
  });

  test("já iniciado continua bloqueado", () => {
    expect(checkCancellation(booking(0), rules, now)).toEqual({ allowed: false, reason: "already_started" });
  });
});

describe("describeRefundPolicy", () => {
  test("expõe a janela grátis das regras, sem strings", () => {
    const rules = defaultRules();
    expect(describeRefundPolicy(rules)).toEqual({
      freeUntilHoursBefore: rules.cancellation.freeUntilHoursBefore,
    });
    const custom = { ...rules, cancellation: { ...rules.cancellation, freeUntilHoursBefore: 48 } };
    expect(describeRefundPolicy(custom)).toEqual({ freeUntilHoursBefore: 48 });
  });
});

describe("deriveDepositNotice", () => {
  const rules = defaultRules(); // janela grátis: 24h
  const startAt = new Date("2026-12-10T15:00:00Z");
  const base = {
    status: "CANCELLED" as const,
    paymentStatus: "PAID" as const,
    onlinePaymentAmountInCents: 3000,
    refundedAmountInCents: 0,
    startAt,
    cancelledAt: new Date("2026-12-10T10:00:00Z"), // 5h antes: tardio
    cancelledBy: "customer-user",
    customerUserId: "customer-user",
    depositDecided: false,
  };

  test("cliente cancelou tarde e segue PAID: sinal retido, decidir", () => {
    expect(deriveDepositNotice(base, rules)).toBe("retained_decision");
  });

  test("cliente cancelou dentro da janela grátis e já foi reembolsado: sem aviso", () => {
    const early = { ...base, cancelledAt: new Date("2026-12-08T10:00:00Z"), paymentStatus: "REFUNDED" as const, refundedAmountInCents: 3000 };
    expect(deriveDepositNotice(early, rules)).toBeNull();
  });

  test("cliente cancelou cedo e o reembolso automático falhou (segue PAID): reembolso devido", () => {
    const early = { ...base, cancelledAt: new Date("2026-12-08T10:00:00Z") };
    expect(deriveDepositNotice(early, rules)).toBe("refund_pending");
  });

  test("barbearia cancelou com reembolso parcial: saldo ainda devido", () => {
    const partial = { ...base, cancelledBy: "staff-user", paymentStatus: "PARTIALLY_REFUNDED" as const, refundedAmountInCents: 1000 };
    expect(deriveDepositNotice(partial, rules)).toBe("refund_pending");
  });

  test("cliente cancelou tarde com reembolso parcial: sinal retido, decidir", () => {
    const partial = { ...base, paymentStatus: "PARTIALLY_REFUNDED" as const, refundedAmountInCents: 1000 };
    expect(deriveDepositNotice(partial, rules)).toBe("retained_decision");
  });

  test("PARTIALLY_REFUNDED sem saldo (inconsistente): sem aviso", () => {
    const none = { ...base, cancelledBy: "staff-user", paymentStatus: "PARTIALLY_REFUNDED" as const, refundedAmountInCents: 3000 };
    expect(deriveDepositNotice(none, rules)).toBeNull();
  });

  test("cancelada com dinheiro e sem cancelledAt: não quebra, conta como devido", () => {
    expect(deriveDepositNotice({ ...base, cancelledAt: null }, rules)).toBe("refund_pending");
  });

  test("dono já decidiu ficar com o sinal: some o aviso", () => {
    expect(deriveDepositNotice({ ...base, depositDecided: true }, rules)).toBeNull();
  });

  test("barbearia cancelou e o dinheiro ainda está PAID: reembolso pendente", () => {
    expect(deriveDepositNotice({ ...base, cancelledBy: "staff-user" }, rules)).toBe("refund_pending");
  });

  test("barbearia cancelou e já reembolsou: sem aviso", () => {
    expect(
      deriveDepositNotice({ ...base, cancelledBy: "staff-user", paymentStatus: "REFUNDED" }, rules),
    ).toBeNull();
  });

  test("sem pagamento online ou não cancelada: sem aviso", () => {
    expect(deriveDepositNotice({ ...base, onlinePaymentAmountInCents: 0 }, rules)).toBeNull();
    expect(deriveDepositNotice({ ...base, status: "CONFIRMED" as const }, rules)).toBeNull();
    expect(deriveDepositNotice({ ...base, paymentStatus: "NONE" as const }, rules)).toBeNull();
  });
});
