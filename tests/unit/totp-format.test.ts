import { describe, expect, test } from "vitest";
import { backupCodesToText, groupSecret, normalizeOtpInput } from "@/lib/totp-format";

describe("groupSecret", () => {
  test("separa o segredo em blocos de 4 para leitura e digitação à mão", () => {
    expect(groupSecret("ABCDEFGHIJKLMNOP")).toBe("ABCD EFGH IJKL MNOP");
  });

  test("mantém o último bloco incompleto", () => {
    expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
  });

  test("segredo vazio continua vazio", () => {
    expect(groupSecret("")).toBe("");
  });
});

describe("normalizeOtpInput", () => {
  test("mantém só dígitos", () => {
    expect(normalizeOtpInput("12a3-4 5")).toBe("12345");
  });

  test("limita a 6 dígitos (colar um código com espaço ou traço também funciona)", () => {
    expect(normalizeOtpInput("123 456")).toBe("123456");
    expect(normalizeOtpInput("1234567890")).toBe("123456");
  });

  test("vazio continua vazio", () => {
    expect(normalizeOtpInput("")).toBe("");
  });
});

describe("backupCodesToText", () => {
  const codes = ["AAAAA-11111", "BBBBB-22222"];
  const generatedAt = new Date("2026-12-01T12:00:00Z");

  test("numera um código por linha, na ordem recebida", () => {
    const text = backupCodesToText(codes, generatedAt);

    expect(text).toContain("1. AAAAA-11111");
    expect(text).toContain("2. BBBBB-22222");
    expect(text.indexOf("AAAAA-11111")).toBeLessThan(text.indexOf("BBBBB-22222"));
  });

  test("diz que cada código só funciona uma vez e traz a data de geração", () => {
    const text = backupCodesToText(codes, generatedAt);

    expect(text).toContain("Bladiq");
    expect(text).toContain("2026-12-01");
    expect(text.toLowerCase()).toContain("uma vez");
  });
});
