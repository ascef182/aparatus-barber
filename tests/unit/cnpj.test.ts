import { describe, expect, test } from "vitest";
import { formatCnpj, isValidCnpj, stripCnpj } from "@/lib/br/cnpj";

describe("isValidCnpj", () => {
  test.each([
    ["34.496.827/0001-50", "CNPJ da CazaTech (publicado em /empresa)"],
    ["11.222.333/0001-81", "numérico com máscara"],
    ["11222333000181", "numérico sem máscara"],
    ["33.000.167/0001-01", "Petrobras (CNPJ real e público)"],
    ["12.ABC.345/01DE-35", "exemplo oficial da Receita para o CNPJ alfanumérico"],
    ["12abc34501de35", "alfanumérico em minúsculas e sem máscara"],
    // Fixtures calculadas por uma implementação INDEPENDENTE (Python, módulo 11 pela especificação), cobrindo as bordas do resto:
    ["36671276842697", "1º dígito com resto 2 (dígito 9, não 0)"],
    ["52601815908369", "2º dígito com resto 2 (dígito 9, não 0)"],
    ["74137484777199", "os dois dígitos com resto 2"],
    ["83417047187401", "1º dígito com resto 1 (dígito 0)"],
    ["62819482199300", "1º dígito com resto 0 (dígito 0)"],
    ["76018955597940", "2º dígito com resto 0 (dígito 0)"],
    ["S4LYS9DSJ0IW97", "alfanumérico com resto 2"],
  ])("aceita %s (%s)", (value) => {
    expect(isValidCnpj(value)).toBe(true);
  });

  test.each([
    ["34.496.827/0001-51", "dígito verificador errado (último)"],
    ["34.496.827/0001-40", "dígito verificador errado (penúltimo)"],
    ["44.496.827/0001-50", "um dígito do corpo trocado"],
    ["12.ABC.345/01DE-36", "alfanumérico com dígito errado"],
    ["12.ABC.345/01DF-35", "alfanumérico com letra trocada"],
    ["11.111.111/1111-11", "todos os dígitos iguais"],
    ["00.000.000/0000-00", "zeros"],
    ["1122233300018", "13 caracteres"],
    ["112223330001811", "15 caracteres"],
    ["12.ABC.345/01DE-3A", "letra nos dígitos verificadores"],
    // Entradas com dígitos verificadores CONSISTENTES que mesmo assim têm de ser recusadas (o formato é validado antes da conta):
    ["344968270001507", "válido seguido de 1 caractere (15 no total)"],
    ["3449682700015050", "válido seguido dos 2 últimos dígitos repetidos (16 no total)"],
    ["734496827000924", "15 caracteres com prefixo e dígitos que batem nas posições 12 e 13"],
    ["1122233:000101", "caractere ':' (vale 10 na conta) fora do alfabeto 0-9A-Z"],
    ["11222333000@05", "caractere '@' (logo antes do A) fora do alfabeto"],
    ["11222333000[10", "caractere '[' (logo depois do Z) fora do alfabeto"],
    ["", "vazio"],
    ["abc", "lixo"],
  ])("recusa %s (%s)", (value) => {
    expect(isValidCnpj(value)).toBe(false);
  });

  test("os dois dígitos verificadores importam de forma independente", () => {
    const valid = "34496827000150";
    for (let i = 0; i < 14; i++) {
      const digit = Number(valid[i]);
      const altered = valid.slice(0, i) + ((digit + 1) % 10) + valid.slice(i + 1);
      expect(isValidCnpj(altered), `trocar a posição ${i} deveria invalidar`).toBe(false);
    }
  });
});

describe("stripCnpj / formatCnpj", () => {
  test("tira pontuação e espaços e põe em maiúsculas", () => {
    expect(stripCnpj(" 12.abc.345/01de-35 ")).toBe("12ABC34501DE35");
  });
  test("formata com a máscara oficial, também o alfanumérico", () => {
    expect(formatCnpj("34496827000150")).toBe("34.496.827/0001-50");
    expect(formatCnpj("12abc34501de35")).toBe("12.ABC.345/01DE-35");
  });
  test("não inventa máscara para entrada de tamanho errado", () => {
    expect(formatCnpj("123")).toBe("123");
  });
});
