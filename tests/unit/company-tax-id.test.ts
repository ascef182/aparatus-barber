import { describe, expect, test } from "vitest";
import { INVALID_CNPJ_MESSAGE, validateCompanyTaxId } from "@/lib/br/company-tax-id";
import { impressumSchema } from "@/app/_actions/manage-operations.schemas";
import { createOrganizationInputSchema } from "@/app/_actions/create-organization.schema";

describe("validateCompanyTaxId", () => {
  test("no Brasil, CNPJ válido é aceito e gravado com a máscara", () => {
    expect(validateCompanyTaxId("BR", "34496827000150")).toEqual({ valid: true, value: "34.496.827/0001-50" });
    expect(validateCompanyTaxId("br", " 12abc34501de35 ")).toEqual({ valid: true, value: "12.ABC.345/01DE-35" });
  });
  test("no Brasil, CNPJ com dígito errado é recusado com mensagem em português", () => {
    expect(validateCompanyTaxId("BR", "34.496.827/0001-51")).toEqual({ valid: false, message: INVALID_CNPJ_MESSAGE });
  });
  test("vazio ou só espaços significa não informado e é aceito (MEI pode não ter CNPJ ainda)", () => {
    expect(validateCompanyTaxId("BR", undefined)).toEqual({ valid: true, value: undefined });
    expect(validateCompanyTaxId("BR", "   ")).toEqual({ valid: true, value: undefined });
  });
  test("fora do Brasil o texto é livre (negócios legados)", () => {
    expect(validateCompanyTaxId("DE", "DE123456789")).toEqual({ valid: true, value: "DE123456789" });
  });
});

const baseImpressum = { legalName: "Barbearia Exemplo LTDA", addressLine1: "Rua A, 10", postalCode: "01310-100", city: "São Paulo" };

describe("impressumSchema (Configurações > Dados da empresa)", () => {
  test("o país padrão é BR, não DE", () => {
    expect(impressumSchema.parse(baseImpressum).country).toBe("BR");
  });
  test("CNPJ válido é gravado formatado em vatId", () => {
    expect(impressumSchema.parse({ ...baseImpressum, vatId: "34496827000150" }).vatId).toBe("34.496.827/0001-50");
  });
  test("CNPJ inválido é recusado no campo vatId", () => {
    const result = impressumSchema.safeParse({ ...baseImpressum, vatId: "34.496.827/0001-51" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ["vatId"], message: INVALID_CNPJ_MESSAGE });
  });
  test("país DE continua aceitando texto livre", () => {
    expect(impressumSchema.parse({ ...baseImpressum, country: "DE", vatId: "DE123" }).vatId).toBe("DE123");
  });
});

const baseOrg = {
  name: "Barbearia Exemplo", category: "BARBERSHOP", slug: "barbearia-exemplo", addressLine1: "Rua A, 10", postalCode: "01310-100",
  city: "São Paulo", legalName: "Barbearia Exemplo LTDA", dpaAccepted: true,
};

describe("schema de criação da organização (onboarding)", () => {
  test("CNPJ válido é aceito e formatado; inválido é recusado", () => {
    expect(createOrganizationInputSchema.parse({ ...baseOrg, vatId: "34496827000150" }).vatId).toBe("34.496.827/0001-50");
    const bad = createOrganizationInputSchema.safeParse({ ...baseOrg, vatId: "11111111111111" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]).toMatchObject({ path: ["vatId"], message: INVALID_CNPJ_MESSAGE });
  });
  test("sem CNPJ o cadastro segue normalmente", () => {
    expect(createOrganizationInputSchema.parse(baseOrg).vatId).toBeUndefined();
  });
});
