// CSP pragmática: 'unsafe-inline' em script/style ainda é necessário (Next
// injeta scripts de hidratação inline; não há infra de nonce por request
// ainda — ver proxy.ts). Reforça defesa em profundidade mesmo sem CSP
// estrita; frame-ancestors/X-Frame-Options cobrem clickjacking de verdade.
// Só em produção: Turbopack/Fast Refresh em dev usa eval() e injeta
// estilos de um jeito que uma CSP estrita quebra sem necessidade — não há
// benefício de segurança em CSP no localhost.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  // blob:: miniatura local da foto de referência (URL.createObjectURL em
  // app/t/[slug]/service-item.tsx). Só em img-src, nunca em script-src.
  "img-src 'self' data: blob: https://res.cloudinary.com",
  "font-src 'self' data:",
  // *.ingest.us.sentry.io: sem isso o instrumentation-client.ts manda os
  // erros do navegador pro Sentry, mas a própria CSP de produção bloqueia
  // a requisição (connect-src 'self' não cobre origem cross-site) — mesmo
  // tipo de bloqueio visto no CSP report de terceiros do Stripe Checkout.
  "connect-src 'self' https://*.ingest.us.sentry.io",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
