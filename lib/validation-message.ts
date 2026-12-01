/**
 * Primeira mensagem de erro de validação de uma resposta do next-safe-action.
 * O formato padrão é `{ _errors: [...], campo: { _errors: [...] } }`: erros do
 * objeto inteiro ficam em `_errors` e os de cada campo dentro do próprio campo.
 * Devolve a primeira mensagem encontrada (raiz primeiro) ou undefined.
 */
export function firstValidationMessage(errors: unknown): string | undefined {
  if (!errors || typeof errors !== "object") return undefined;
  const node = errors as { _errors?: unknown } & Record<string, unknown>;
  if (Array.isArray(node._errors)) {
    const own = node._errors.find((message): message is string => typeof message === "string" && message !== "");
    if (own) return own;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "_errors") continue;
    const nested = firstValidationMessage(value);
    if (nested) return nested;
  }
  return undefined;
}
