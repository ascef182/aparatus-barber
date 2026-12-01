"use client";

import { QRCodeSVG } from "qrcode.react";

/**
 * QR code do segredo TOTP (otpauth://...) para o app autenticador. É gerado
 * AQUI, no navegador: o segredo nunca vai para um serviço externo de QR.
 *
 * Preto sobre branco fixos (não seguem o tema escuro) e zona de silêncio de
 * 4 módulos, como a especificação do QR pede, senão alguns leitores não
 * escaneiam. Correção de erro "M" (15%): equilíbrio entre tamanho e robustez.
 */
export function TotpQr({ uri, label }: { uri: string; label: string }) {
  return (
    <div role="img" aria-label={label} className="mx-auto w-fit rounded-xl bg-white p-2 shadow-[inset_0_0_0_1px_var(--border)]">
      <QRCodeSVG value={uri} size={192} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" aria-hidden="true" />
    </div>
  );
}
