import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import jsQR from "jsqr";
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { getTenantUrl } from "@/lib/tenant-host";
import { assertSafeToSeed } from "./global-setup";
import { totp } from "../helpers/totp";
import { groupSecret } from "@/lib/totp-format";

/**
 * Ativação do 2FA (TOTP) pelo caminho real: o dono abre Configurações >
 * Segurança, vê o QR code, o QR é LIDO (como o celular faria) e o código gerado
 * a partir do segredo que veio no QR é aceito pelo servidor. Só passa se o QR
 * aparece, escaneia e leva o segredo certo.
 */

const PASSWORD = "e2e-twofactor-password-1";
const slug = `tfa-${randomUUID().slice(0, 6)}`;
const orgId = randomUUID();
const email = `owner-tfa-${randomUUID().slice(0, 6)}@example.com`;
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

/** Desenha o SVG do QR num canvas do navegador e devolve os pixels, para um leitor de QR decodificar. */
async function readQrFromScreen(page: Page) {
  const pixels = await page.evaluate(async () => {
    const svg = document.querySelector<SVGSVGElement>('[role="img"] svg')!;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, 480, 480);
    return { data: Array.from(ctx.getImageData(0, 0, 480, 480).data) };
  });
  return jsQR(Uint8ClampedArray.from(pixels.data), 480, 480)?.data ?? null;
}

test.describe("2FA com QR code", () => {
  test.beforeAll(async () => {
    assertSafeToSeed();
    await prisma.organization.create({ data: { id: orgId, name: `TFA ${slug}`, slug, timezone: "America/Sao_Paulo", defaultLocale: "en" } });
  });

  test.afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email } });
    const ids = users.map((u) => u.id);
    await prisma.member.deleteMany({ where: { organizationId: orgId } });
    await prisma.twoFactor.deleteMany({ where: { userId: { in: ids } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.account.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.$disconnect();
  });

  test("mostra o QR, o QR escaneia e o código gerado a partir dele ativa o 2FA", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("aparatus:tour-dismissed", "1"));
    await page.goto(getTenantUrl(slug, "/sign-up"));
    await page.getByLabel("Name").fill("Owner TFA");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.member.create({ data: { id: randomUUID(), organizationId: orgId, userId: user.id, role: "owner" } });
    expect(user.twoFactorEnabled).toBeFalsy();

    await page.goto(getTenantUrl(slug, "/dashboard/settings"));
    await page.getByRole("tab", { name: "Security" }).click();
    await page.getByRole("button", { name: "Enable 2FA" }).click();
    await page.getByPlaceholder("Your password").fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();

    // 1) O QR aparece, com nome acessível.
    const qr = page.getByRole("img", { name: "QR code to set up your authenticator" });
    await expect(qr).toBeVisible();
    const box = (await qr.boundingBox())!;
    expect(box.width).toBeGreaterThan(150);

    // 2) O QR escaneia e traz uma URI otpauth do Bladiq com o segredo.
    const uri = await readQrFromScreen(page);
    expect(uri, "o QR não foi decodificado").not.toBeNull();
    const parsed = new URL(uri!);
    expect(parsed.protocol).toBe("otpauth:");
    expect(parsed.host).toBe("totp");
    expect(parsed.searchParams.get("issuer")).toBe("Bladiq");
    const secret = parsed.searchParams.get("secret")!;
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);

    // 3) O segredo digitável mostrado como alternativa é o MESMO do QR.
    // (mostrado em blocos de 4 para facilitar a digitação à mão no app)
    await expect(page.getByTestId("totp-secret")).toHaveText(groupSecret(secret));

    // Os códigos de backup NÃO aparecem antes de o código de 6 dígitos ser confirmado.
    await expect(page.getByTestId("backup-codes")).toHaveCount(0);

    // O campo do código só aceita dígitos e o botão só habilita com 6.
    const codeInput = page.getByPlaceholder("6-digit code");
    await codeInput.fill("12ab 34");
    await expect(codeInput).toHaveValue("1234");
    await expect(page.getByRole("button", { name: "Confirm" })).toBeDisabled();

    // 4) Um código errado é recusado e o 2FA continua desativado no banco.
    await codeInput.fill("000000");
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Invalid code. Please try again.")).toBeVisible();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorEnabled).toBeFalsy();

    // 5) O código calculado a partir do segredo do QR é aceito pelo servidor.
    await codeInput.fill(totp(secret));
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("active", { exact: true })).toBeVisible();
    await expect.poll(async () => (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorEnabled).toBe(true);

    // 6) Só agora aparecem os 10 códigos de backup, todos diferentes.
    const backupItems = page.getByTestId("backup-codes").getByRole("listitem");
    await expect(backupItems).toHaveCount(10);
    const shown = await backupItems.allInnerTexts();
    expect(new Set(shown).size, "códigos de backup repetidos").toBe(10);

    // 7) O arquivo baixado tem exatamente esses códigos.
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download .txt" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("bladiq-codigos-de-backup.txt");
    const fileText = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
    for (const backupCode of shown) expect(fileText).toContain(backupCode);

    // 8) Não dá para concluir sem confirmar que guardou os códigos.
    const finish = page.getByRole("button", { name: "Done" });
    await expect(finish).toBeDisabled();
    await page.getByRole("checkbox").check();
    await expect(finish).toBeEnabled();
    await finish.click();
    await expect(page.getByTestId("backup-codes")).toHaveCount(0);

    // 9) Desativar pede a senha num campo mascarado (não window.prompt) e a senha errada é recusada.
    await page.getByRole("button", { name: "Disable 2FA" }).click();
    const passwordField = page.getByPlaceholder("Your password");
    await expect(passwordField).toHaveAttribute("type", "password");
    await passwordField.fill("senha-errada-123");
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("active", { exact: true })).toBeVisible();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).twoFactorEnabled).toBe(true);
  });
});
