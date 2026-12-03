import { describe, expect, test } from "vitest";
import { base32Decode, totp } from "../helpers/totp";

/**
 * O gerador de código dos testes E2E do 2FA tem de bater com um app autenticador
 * de verdade. Vetores oficiais da RFC 6238 (Apêndice B): segredo ASCII
 * "12345678901234567890" (em base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ), SHA-1.
 * A RFC lista 8 dígitos; com 6 dígitos valem os 6 últimos.
 */
const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("totp (RFC 6238)", () => {
  test.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ])("t = %i s gera %s (8 dígitos) e os 6 últimos com 6 dígitos", (seconds, expected8) => {
    expect(totp(SECRET, seconds * 1000, 8)).toBe(expected8);
    expect(totp(SECRET, seconds * 1000, 6)).toBe(expected8.slice(2));
  });

  test("o código muda a cada 30 segundos e não muda dentro da janela", () => {
    const base = 1_700_000_010_000; // início de uma janela de 30 s + 10 s
    expect(totp(SECRET, base)).toBe(totp(SECRET, base + 10_000));
    expect(totp(SECRET, base)).not.toBe(totp(SECRET, base + 30_000));
  });

  test("base32 decodifica o segredo de exemplo para os bytes ASCII esperados", () => {
    expect(base32Decode(SECRET).toString("ascii")).toBe("12345678901234567890");
  });

  test("base32 recusa caractere inválido em vez de gerar código errado", () => {
    expect(() => base32Decode("GEZD1")).toThrow(/inválido/);
  });
});
