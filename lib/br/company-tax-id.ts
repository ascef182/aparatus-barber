import { formatCnpj, isValidCnpj } from "./cnpj";

export const INVALID_CNPJ_MESSAGE = "CNPJ inválido. Confira os 14 caracteres.";

export type CompanyTaxIdResult = { valid: true; value: string | undefined } | { valid: false; message: string };

/**
 * Identificador fiscal da empresa (coluna `vatId` de TenantImpressum).
 * Para negócios do Brasil é o CNPJ: validado pelos dígitos verificadores e
 * gravado com a máscara oficial. Para outros países o texto é livre (negócios
 * legados). Vazio significa "não informado" e é sempre aceito: MEI e
 * autônomos podem ainda não ter CNPJ.
 */
export function validateCompanyTaxId(country: string, taxId: string | undefined): CompanyTaxIdResult {
  const trimmed = taxId?.trim();
  if (!trimmed) return { valid: true, value: undefined };
  if (country.toUpperCase() !== "BR") return { valid: true, value: trimmed };
  if (!isValidCnpj(trimmed)) return { valid: false, message: INVALID_CNPJ_MESSAGE };
  return { valid: true, value: formatCnpj(trimmed) };
}
