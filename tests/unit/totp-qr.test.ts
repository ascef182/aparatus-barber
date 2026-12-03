import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import jsQR from "jsqr";
import { describe, expect, test } from "vitest";
import { TotpQr } from "@/app/(protected)/dashboard/settings/totp-qr";

/**
 * Prova que o QR desenhado na tela de segurança realmente ESCANEIA e leva o
 * segredo certo: renderiza o componente real, reconstrói a imagem a partir do
 * SVG e a decodifica com um leitor de QR (jsQR), como um celular faria.
 */

const URI = "otpauth://totp/Bladiq:dono%40exemplo.com.br?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Bladiq";

/** Rasteriza o SVG do QR (quadrado branco + trechos pretos "M x y h w v1 H x z", com ou sem vírgula) em pixels RGBA. */
function rasterize(svg: string, scale = 8) {
  const size = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)![1]);
  const cells = new Uint8Array(size * size).fill(1); // 1 = branco
  const declared = (svg.match(/v1H\d+z/g) ?? []).length;
  const runs = [...svg.matchAll(/M(\d+)[ ,](\d+)\s?h(\d+)v1H\d+z/g)];
  if (runs.length !== declared) throw new Error(`parser leu ${runs.length} de ${declared} trechos do SVG`);
  for (const m of runs) {
    const [x, y, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let i = 0; i < w; i++) cells[y * size + x + i] = 0;
  }
  const px = size * scale;
  const data = new Uint8ClampedArray(px * px * 4);
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const v = cells[Math.floor(y / scale) * size + Math.floor(x / scale)] ? 255 : 0;
      data.set([v, v, v, 255], (y * px + x) * 4);
    }
  }
  return { data, px, size, cells };
}

const render = (uri: string) => renderToStaticMarkup(createElement(TotpQr, { uri, label: "QR code para configurar o autenticador" }));

describe("TotpQr", () => {
  test("o QR desenhado decodifica exatamente para a URI otpauth (segredo, emissor e conta)", () => {
    const { data, px } = rasterize(render(URI));
    const decoded = jsQR(data, px, px);
    expect(decoded?.data).toBe(URI);
  });

  test("funciona com segredos e contas de tamanhos diferentes, inclusive caracteres especiais", () => {
    for (const uri of [
      "otpauth://totp/Bladiq:a%40b.co?secret=GEZDGNBVGY3TQOJQ&issuer=Bladiq",
      "otpauth://totp/Bladiq:joao.da.silva%2Bteste%40empresa-exemplo.com.br?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Bladiq&algorithm=SHA1&digits=6&period=30",
    ]) {
      const { data, px } = rasterize(render(uri));
      expect(jsQR(data, px, px)?.data, uri).toBe(uri);
    }
  });

  test("tem a zona de silêncio de 4 módulos em volta (sem ela muitos leitores não escaneiam)", () => {
    const { cells, size } = rasterize(render(URI));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const inQuietZone = x < 4 || y < 4 || x >= size - 4 || y >= size - 4;
        if (inQuietZone) expect(cells[y * size + x], `módulo escuro na zona de silêncio em ${x},${y}`).toBe(1);
      }
    }
  });

  test("é preto sobre branco fixo, independente do tema escuro, e fica rotulado para leitores de tela", () => {
    const html = render(URI);
    expect(html).toContain('fill="#ffffff"');
    expect(html).toContain('fill="#000000"');
    expect(html).toContain('aria-label="QR code para configurar o autenticador"');
    expect(html).toContain('role="img"');
  });

  test("uma URI diferente gera um QR diferente (não é uma imagem fixa)", () => {
    expect(render(URI)).not.toBe(render(URI.replace("JBSWY3DP", "GEZDGNBV")));
  });
});
