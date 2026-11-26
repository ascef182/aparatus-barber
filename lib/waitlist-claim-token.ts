import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Autoriza um cliente CONVIDADO (sem conta/sessão) a reivindicar uma vaga
 * de waitlist a partir do link no e-mail de notificação — mesmo padrão de
 * createBookingUploadToken/verifyBookingUploadToken em
 * lib/booking-upload-token.ts: token assinado com BETTER_AUTH_SECRET,
 * amarrado ao waitlistEntryId. Sem ele, dá pra reivindicar a vaga de outra
 * pessoa só adivinhando o id (IDOR). Expira no mesmo instante que
 * notifyExpiresAt da entrada — não tem sentido ter uma validade própria
 * mais longa que a janela de reivindicação em si.
 */
function sign(waitlistEntryId: string, expiresAt: number): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET não configurado");
  return createHmac("sha256", secret)
    .update(`waitlist-claim:${waitlistEntryId}:${expiresAt}`)
    .digest("hex");
}

export function createWaitlistClaimToken(
  waitlistEntryId: string,
  expiresAt: number,
): string {
  return sign(waitlistEntryId, expiresAt);
}

export function verifyWaitlistClaimToken(
  waitlistEntryId: string,
  expiresAt: number,
  token: string,
): boolean {
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const expected = Buffer.from(sign(waitlistEntryId, expiresAt));
  const provided = Buffer.from(token);
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}
