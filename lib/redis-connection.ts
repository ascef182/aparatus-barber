/**
 * Config de conexão Redis compartilhada entre lib/notifications.ts (web,
 * enqueue) e worker/index.ts (consumo) -- as duas BullMQ Queue/Worker
 * precisam apontar pro mesmo Redis com as mesmas opções. Antes desta
 * extração, o mesmo literal `{ url: process.env.REDIS_URL ?? "redis://localhost:6379" }`
 * estava copiado nos dois arquivos: qualquer mudança futura em opções de
 * conexão (TLS, retry, etc.) precisava ser feita nos dois lugares, sem
 * garantia de ficarem em sincronia.
 */
export const redisConnection = {
  url: process.env.REDIS_URL ?? "redis://localhost:6379",
};
