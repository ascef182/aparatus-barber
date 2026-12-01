import { describe, expect, it } from "vitest";
import {
  ALLOWED_IMAGE_UPLOAD_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  isAcceptedImageFile,
  isLocalPreviewUrl,
} from "@/lib/media-upload-policy";
import { CSP } from "@/lib/security-headers";

// Alerta CodeQL js/xss-through-dom (app/t/[slug]/service-item.tsx): o preview
// da foto de referência vai para <img src>. Estas regras garantem que só
// arquivo de imagem permitido vira preview e que o src é sempre um blob:
// gerado pelo navegador (nunca texto vindo do arquivo ou do usuário).
describe("política de upload de imagem", () => {
  it("aceita só JPEG, PNG e WebP de até 5 MB", () => {
    expect([...ALLOWED_IMAGE_UPLOAD_TYPES].sort()).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(MAX_IMAGE_UPLOAD_BYTES).toBe(5_242_880);
    expect(isAcceptedImageFile({ type: "image/png", size: 5_242_880 })).toBe(true);
    expect(isAcceptedImageFile({ type: "image/jpeg", size: 1 })).toBe(true);
  });

  it("recusa SVG, HTML, arquivo vazio e arquivo acima do limite", () => {
    expect(isAcceptedImageFile({ type: "image/svg+xml", size: 100 })).toBe(false);
    expect(isAcceptedImageFile({ type: "text/html", size: 100 })).toBe(false);
    expect(isAcceptedImageFile({ type: "", size: 100 })).toBe(false);
    expect(isAcceptedImageFile({ type: "image/png", size: 0 })).toBe(false);
    expect(isAcceptedImageFile({ type: "image/png", size: 5_242_881 })).toBe(false);
  });

  it("só considera preview local um blob: da própria origem", () => {
    const origin = "https://bladiq.com.br";
    expect(isLocalPreviewUrl("blob:https://bladiq.com.br/1b4e28ba-2fa1-11d2-883f-0016d3cca427", origin)).toBe(true);
    expect(isLocalPreviewUrl("blob:https://evil.example/1b4e28ba-2fa1-11d2-883f-0016d3cca427", origin)).toBe(false);
    expect(isLocalPreviewUrl("javascript:alert(1)", origin)).toBe(false);
    expect(isLocalPreviewUrl("data:text/html,<script>alert(1)</script>", origin)).toBe(false);
    expect(isLocalPreviewUrl("https://bladiq.com.br/x.png", origin)).toBe(false);
    expect(isLocalPreviewUrl("not a url", origin)).toBe(false);
  });

  it("a CSP de produção permite exibir o preview blob: (sem isso a miniatura quebra)", () => {
    const imgSrc = CSP.split(";").map((d) => d.trim()).find((d) => d.startsWith("img-src"));
    expect(imgSrc?.split(/\s+/)).toContain("blob:");
    const scriptSrc = CSP.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src"));
    expect(scriptSrc?.split(/\s+/)).not.toContain("blob:");
  });
});
