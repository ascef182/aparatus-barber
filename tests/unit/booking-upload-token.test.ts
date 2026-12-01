import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createBookingUploadToken, verifyBookingUploadToken } from "@/lib/booking-upload-token";

/**
 * Autoriza o upload de foto para UMA reserva sem sessão (cliente anônimo do
 * wizard público). Sem este token, bastaria adivinhar um id de reserva para
 * anexar foto à reserva de outra pessoa (IDOR). Cada regra abaixo fecha uma
 * das formas de forjar ou reaproveitar o token.
 */

const SECRET = "segredo-de-teste-com-mais-de-32-caracteres-aaaa";
const NOW = new Date("2026-12-10T12:00:00.000Z");
const MINUTE = 60_000;
const BOOKING = "3f2b8c1e-aaaa-4bbb-8ccc-1234567890ab";

/** A assinatura calculada à mão, independente do código: HMAC-SHA256(segredo, "reserva:expiração") em hexadecimal. */
const hmac = (bookingId: string, expiresAt: number | string) => createHmac("sha256", SECRET).update(`${bookingId}:${expiresAt}`).digest("hex");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("BETTER_AUTH_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("createBookingUploadToken", () => {
  test("vale exatamente 15 minutos", () => {
    expect(createBookingUploadToken(BOOKING).expiresAt).toBe(NOW.getTime() + 15 * MINUTE);
  });

  test("o token é o HMAC-SHA256 em hexadecimal de 'reserva:expiração' (64 caracteres)", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(token).toBe(hmac(BOOKING, expiresAt));
  });

  test("é determinístico dentro do mesmo instante e muda de uma reserva para outra", () => {
    expect(createBookingUploadToken(BOOKING).token).toBe(createBookingUploadToken(BOOKING).token);
    expect(createBookingUploadToken("outra-reserva").token).not.toBe(createBookingUploadToken(BOOKING).token);
  });

  test("sem o segredo configurado lança erro, em vez de assinar com segredo vazio", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    expect(() => createBookingUploadToken(BOOKING)).toThrow("BETTER_AUTH_SECRET não configurado");
  });
});

describe("verifyBookingUploadToken", () => {
  test("aceita o token recém-criado para a mesma reserva", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(true);
  });

  test("recusa o token de outra reserva (não dá para reaproveitar em outro id)", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    expect(verifyBookingUploadToken("3f2b8c1e-aaaa-4bbb-8ccc-1234567890ac", expiresAt, token)).toBe(false);
  });

  test("recusa token adulterado em qualquer posição", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    for (const index of [0, 31, 63]) {
      const flipped = token.slice(0, index) + (token[index] === "a" ? "b" : "a") + token.slice(index + 1);
      expect(verifyBookingUploadToken(BOOKING, expiresAt, flipped), `posição ${index}`).toBe(false);
    }
  });

  test("recusa token de tamanho diferente (curto, longo ou vazio) sem lançar erro", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token.slice(0, 63))).toBe(false);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, `${token}0`)).toBe(false);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, "")).toBe(false);
  });

  test("a expiração faz parte da assinatura: estender o prazo à mão invalida o token", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    expect(verifyBookingUploadToken(BOOKING, expiresAt + 1, token)).toBe(false);
    expect(verifyBookingUploadToken(BOOKING, expiresAt + 24 * 60 * MINUTE, token)).toBe(false);
  });

  test("no instante exato da expiração ainda vale, e 1 ms depois não vale mais", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    vi.setSystemTime(expiresAt);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(true);
    vi.setSystemTime(expiresAt + 1);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(false);
  });

  test("vale durante os 15 minutos e já expirou depois", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    vi.setSystemTime(NOW.getTime() + 14 * MINUTE);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(true);
    vi.setSystemTime(NOW.getTime() + 16 * MINUTE);
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(false);
  });

  test("recusa expiração que não é um número finito, mesmo com assinatura correta para ela (NaN e Infinity)", () => {
    expect(verifyBookingUploadToken(BOOKING, Number.NaN, hmac(BOOKING, "NaN"))).toBe(false);
    expect(verifyBookingUploadToken(BOOKING, Number.POSITIVE_INFINITY, hmac(BOOKING, "Infinity"))).toBe(false);
    expect(verifyBookingUploadToken(BOOKING, Number.NEGATIVE_INFINITY, hmac(BOOKING, "-Infinity"))).toBe(false);
  });

  test("um token assinado com OUTRO segredo é recusado", () => {
    const { token, expiresAt } = createBookingUploadToken(BOOKING);
    vi.stubEnv("BETTER_AUTH_SECRET", "outro-segredo-completamente-diferente-bbbbbbbb");
    expect(verifyBookingUploadToken(BOOKING, expiresAt, token)).toBe(false);
  });
});
