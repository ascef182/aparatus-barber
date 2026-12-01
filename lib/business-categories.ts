/**
 * Categorias que um negócio NOVO pode escolher no cadastro (PRODUCT.md,
 * "Boundaries"): os quatro segmentos suportados no lançamento, mais "Outro"
 * para quem vive de horário marcado fora desses. Fluxos médicos regulados
 * ficam fora do escopo (dado de saúde é dado pessoal sensível na LGPD e
 * exige controles que o produto ainda não tem).
 *
 * O enum do banco continua com MEDICAL, DENTAL, ELECTRICIAN e CONSTRUCTION
 * porque negócios já criados podem ter essas categorias; só não dá mais para
 * escolhê-las ao criar um negócio novo.
 */
export const ONBOARDING_CATEGORIES = ["BARBERSHOP", "HAIR_SALON", "NAIL_SALON", "BEAUTY_SALON", "OTHER"] as const;
export type OnboardingCategory = (typeof ONBOARDING_CATEGORIES)[number];
