/**
 * CNPJ (Cadastro Nacional da Pessoa Jurídica).
 *
 * Desde julho de 2026 a Receita emite CNPJ ALFANUMÉRICO: as 12 primeiras
 * posições (8 da raiz + 4 da ordem) aceitam 0-9 e A-Z; os 2 dígitos
 * verificadores continuam numéricos. O cálculo é o mesmo módulo 11 de sempre,
 * só que cada caractere vale `código ASCII - 48` (0-9 => 0-9, A => 17, B => 18...).
 * Os CNPJs numéricos já existentes seguem válidos pela mesma regra.
 */

const BODY_LENGTH = 12;
const FIRST_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const SECOND_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

/** Tira máscara (pontos, barra, hífen, espaços) e põe em maiúsculas. */
export function stripCnpj(input: string): string {
  return input.replace(/[.\-/\s]/g, "").toUpperCase();
}

function checkDigit(chars: string, weights: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += (chars.charCodeAt(i) - 48) * weights[i]!;
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

const FORMAT = /^[0-9A-Z]{12}[0-9]{2}$/;

export function isValidCnpj(input: string): boolean {
  const cnpj = stripCnpj(input);
  if (!FORMAT.test(cnpj)) return false;
  // 00000000000000, 11111111111111... passam na conta mas não existem.
  if (new Set(cnpj).size === 1) return false;
  const first = checkDigit(cnpj, FIRST_WEIGHTS);
  // Stryker disable next-line MethodExpression: equivalente. Usar `cnpj` inteiro faria o 2º dígito depender do 1º dígito DIGITADO em vez do calculado, mas a comparação abaixo já exige que os dois sejam iguais.
  const second = checkDigit(cnpj.slice(0, BODY_LENGTH) + first, SECOND_WEIGHTS);
  return cnpj[BODY_LENGTH] === String(first) && cnpj[BODY_LENGTH + 1] === String(second);
}

/** XX.XXX.XXX/XXXX-XX. Devolve a entrada como veio se não tiver 14 caracteres. */
export function formatCnpj(input: string): string {
  const c = stripCnpj(input);
  if (c.length !== 14) return input;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}
