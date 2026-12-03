import { z } from "zod";
import { SELLABLE_PLANS } from "@/lib/billing/plan-limits";
import { validateCompanyTaxId } from "@/lib/br/company-tax-id";
import { ONBOARDING_CATEGORIES } from "@/lib/business-categories";
import { RESERVED_SUBDOMAINS } from "@/lib/tenant-host";

const baseInputSchema = z.object({
  name: z.string().min(2).max(80),
  category: z.enum(ONBOARDING_CATEGORIES),
  slug: z
    .string()
    .min(3)
    .max(40)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Use apenas letras minúsculas, números e hífens.",
    )
    .refine(
      (slug) => !(RESERVED_SUBDOMAINS as readonly string[]).includes(slug),
      "Esse nome é reservado, escolha outro.",
    ),
  addressLine1: z.string().min(3).max(120),
  postalCode: z.string().min(3).max(12),
  city: z.string().min(2).max(80),
  phone: z.string().max(40).optional(),
  description: z.string().max(500).optional(),
  // Dados da empresa: coletados aqui, não só depois no dashboard. `vatId` é o CNPJ no Brasil.
  legalName: z.string().min(2).max(160),
  representedBy: z.string().max(160).optional(),
  contactEmail: z.email().optional(),
  country: z.string().length(2).default("BR"),
  registerCourt: z.string().max(120).optional(),
  registerNumber: z.string().max(60).optional(),
  vatId: z.string().max(40).optional(),
  // Legado: Checkout Session de um funil pay-first hoje desativado (os
  // botões de preço vão direto para /sign-up). Mantido só para não quebrar
  // uma claim em andamento; nunca mais é gerado por código novo.
  sessionId: z.string().min(1).optional(),
  // Plano escolhido antes do cadastro grátis (query string ?plan= vinda da
  // landing) — sem Checkout Stripe nenhum ainda, só para a Organization já
  // nascer com o plano "pretendido" e a tela de billing lembrar a escolha
  // quando o teste de 7 dias acabar (ver isFreeTrialExpired).
  intendedPlan: z.enum(SELLABLE_PLANS).optional(),
  dpaAccepted: z.literal(
    true,
    "É necessário aceitar o Acordo de Tratamento de Dados Pessoais (DPA, LGPD).",
  ),
  // Device fingerprint (FingerprintJS open source, best-effort) — usado só
  // para sinalizar reuso de dispositivo entre trials, nunca para bloquear
  // o cadastro (ver SIGNUP_DEVICE_REUSE_DETECTED abaixo).
  visitorId: z.string().max(64).optional(),
  // Indicação "Early-Access" (idea #79, docs/marketing/plan.md §7) —
  // `?ref=` capturado no onboarding (ver onboarding-wizard-form.tsx).
  // Código desconhecido/expirado nunca bloqueia o cadastro, só não grava
  // a indicação (ver recordReferralIfPresent).
  referralCode: z.string().trim().max(20).optional(),
});

/**
 * Para negócios do Brasil o `vatId` é o CNPJ: validado pelos dígitos
 * verificadores e gravado com a máscara oficial (lib/br/company-tax-id.ts).
 */
export const createOrganizationInputSchema = baseInputSchema
  .superRefine((input, ctx) => {
    const result = validateCompanyTaxId(input.country, input.vatId);
    if (!result.valid) ctx.addIssue({ code: "custom", path: ["vatId"], message: result.message });
  })
  .transform((input) => {
    const result = validateCompanyTaxId(input.country, input.vatId);
    return { ...input, vatId: result.valid ? result.value : input.vatId };
  });
