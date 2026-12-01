// Regras de upload de imagem compartilhadas pelo navegador (preview da foto de
// referência) e pelo servidor (app/api/media/upload/route.ts). Sem dependência
// de servidor: pode ser importado em componente client.

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;

export const ALLOWED_IMAGE_UPLOAD_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

interface FileLike {
  type: string;
  size: number;
}

export function isAcceptedImageFile(file: FileLike): boolean {
  return ALLOWED_IMAGE_UPLOAD_TYPES.has(file.type) && file.size > 0 && file.size <= MAX_IMAGE_UPLOAD_BYTES;
}

// URL.createObjectURL sempre devolve "blob:<origem da página>/<uuid>". Conferir
// isso antes de pôr o valor em <img src> garante que nenhum texto vindo do
// arquivo ou do usuário chega ao DOM (alerta CodeQL js/xss-through-dom).
export function isLocalPreviewUrl(value: string, pageOrigin: string): boolean {
  if (!value.startsWith("blob:")) return false;
  try {
    return new URL(value.slice("blob:".length)).origin === pageOrigin;
  } catch {
    return false;
  }
}
