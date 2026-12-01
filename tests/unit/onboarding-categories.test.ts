import { describe, expect, test } from "vitest";
import { ONBOARDING_CATEGORIES } from "@/lib/business-categories";
import { createOrganizationInputSchema } from "@/app/_actions/create-organization.schema";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

const base = {
  name: "Negócio Exemplo", slug: "negocio-exemplo", addressLine1: "Rua A, 10", postalCode: "01310-100", city: "São Paulo",
  legalName: "Negócio Exemplo LTDA", dpaAccepted: true,
};

describe("categorias do cadastro de negócio novo", () => {
  test.each(["BARBERSHOP", "HAIR_SALON", "NAIL_SALON", "BEAUTY_SALON", "OTHER"])("aceita %s", (category) => {
    expect(createOrganizationInputSchema.safeParse({ ...base, category }).success).toBe(true);
  });

  test.each(["MEDICAL", "DENTAL", "ELECTRICIAN", "CONSTRUCTION", "QUALQUER_COISA"])(
    "recusa %s no servidor (fluxos médicos regulados e outros segmentos estão fora do escopo do lançamento)",
    (category) => {
      const result = createOrganizationInputSchema.safeParse({ ...base, category });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["category"]);
    },
  );

  test("toda categoria oferecida no cadastro tem nome nos dois idiomas", () => {
    for (const category of ONBOARDING_CATEGORIES) {
      for (const [lang, labels] of [["pt", pt.businessCategories], ["en", en.businessCategories]] as const) {
        const label = (labels as Record<string, string>)[category];
        expect(label, `${lang} ${category}: sem nome`).toMatch(/\S{3,}/);
        expect(label, `${lang} ${category}: o nome é a própria chave, sem tradução`).not.toBe(category);
      }
    }
  });
});
