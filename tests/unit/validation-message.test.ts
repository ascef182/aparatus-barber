import { describe, expect, test } from "vitest";
import { firstValidationMessage } from "@/lib/validation-message";

describe("firstValidationMessage", () => {
  test("devolve o erro do objeto inteiro quando existe", () => {
    expect(firstValidationMessage({ _errors: ["Dados inválidos"], vatId: { _errors: ["CNPJ inválido"] } })).toBe("Dados inválidos");
  });
  test("devolve o erro de um campo quando só há erros de campo", () => {
    expect(firstValidationMessage({ _errors: [], vatId: { _errors: ["CNPJ inválido. Confira os 14 caracteres."] } })).toBe("CNPJ inválido. Confira os 14 caracteres.");
  });
  test("acha o primeiro erro mesmo em campo aninhado", () => {
    expect(firstValidationMessage({ _errors: [], a: { _errors: [], b: { _errors: ["fundo"] } } })).toBe("fundo");
  });
  test("sem erros ou com entrada que não é objeto devolve undefined", () => {
    expect(firstValidationMessage({ _errors: [] })).toBeUndefined();
    expect(firstValidationMessage(undefined)).toBeUndefined();
    expect(firstValidationMessage("texto")).toBeUndefined();
    expect(firstValidationMessage({ _errors: [""], x: { _errors: [] } })).toBeUndefined();
  });
});

describe("firstValidationMessage: casos de borda", () => {
  test("_errors que não é lista é ignorado, e lista sem texto também", () => {
    expect(firstValidationMessage({ _errors: "texto solto" })).toBeUndefined();
    expect(firstValidationMessage({ _errors: [1, null, { x: 1 }] })).toBeUndefined();
    expect(firstValidationMessage({ _errors: "texto solto", a: { _errors: ["do campo"] } })).toBe("do campo");
  });

  test("pula mensagens vazias e devolve a primeira com texto", () => {
    expect(firstValidationMessage({ _errors: ["", "segunda"] })).toBe("segunda");
    expect(firstValidationMessage({ _errors: [7, "primeira com texto"] })).toBe("primeira com texto");
  });

  test("o conteúdo da própria lista _errors não é varrido como se fosse um campo", () => {
    expect(firstValidationMessage({ _errors: [{ _errors: ["escondido"] }] })).toBeUndefined();
  });

  test("com vários campos, devolve o primeiro que tem erro, mesmo depois de campos sem erro", () => {
    expect(firstValidationMessage({ _errors: [], a: { _errors: [] }, b: { _errors: [] }, c: { _errors: ["do c"] }, d: { _errors: ["do d"] } })).toBe("do c");
  });

  test("o erro do objeto inteiro vem antes do erro de qualquer campo", () => {
    expect(firstValidationMessage({ a: { _errors: ["do campo"] }, _errors: ["geral"] })).toBe("geral");
  });
});
