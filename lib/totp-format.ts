/**
 * Formatação do fluxo de 2FA (TOTP), sem dependência de React: o que a tela
 * mostra do segredo, o que aceita no campo do código e o arquivo de códigos de
 * backup que a pessoa baixa.
 */

const OTP_LENGTH = 6;
const SECRET_GROUP_SIZE = 4;

/** "ABCDEFGH" -> "ABCD EFGH": mais fácil de ler e digitar à mão no app. */
export function groupSecret(secret: string): string {
  const groups: string[] = [];
  for (let index = 0; index < secret.length; index += SECRET_GROUP_SIZE) {
    groups.push(secret.slice(index, index + SECRET_GROUP_SIZE));
  }
  return groups.join(" ");
}

/** Só dígitos, no máximo 6: colar "123 456" ou "123-456" também funciona. */
export function normalizeOtpInput(value: string): string {
  return value.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

/** Conteúdo do .txt de códigos de backup (um por linha, na ordem recebida). */
export function backupCodesToText(codes: readonly string[], generatedAt: Date): string {
  const lines = codes.map((code, index) => `${index + 1}. ${code}`);
  return [
    "Bladiq - códigos de backup da autenticação de dois fatores",
    `Gerados em: ${generatedAt.toISOString().slice(0, 10)}`,
    "",
    "Cada código só funciona uma vez. Guarde este arquivo em local seguro.",
    "",
    ...lines,
    "",
  ].join("\n");
}
