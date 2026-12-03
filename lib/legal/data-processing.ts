/**
 * Fonte única do que os documentos legais afirmam sobre tratamento de dados
 * (DPA, Política de Privacidade). Está em código, e não repetida nas páginas,
 * para que o contrato nunca descreva uma infraestrutura que não existe:
 * tests/unit/legal-subprocessors.test.ts falha quando o projeto passa a usar
 * um serviço externo (variável de ambiente nova) que não foi classificado aqui.
 *
 * Conteúdo jurídico: rascunho técnico, revisar com advogado antes de tratar como
 * definitivo (docs/legal/revisao-lgpd-pendente.md).
 */

/** Versão do Acordo de Tratamento de Dados. Gravada no aceite (AuditLog DPA_ACCEPTED). Suba ao mudar o texto. */
export const DPA_VERSION = "2.0";
export const DPA_EFFECTIVE_DATE = "2026-11-27";

/** Canal do Encarregado pelo Tratamento de Dados Pessoais (LGPD, Art. 41). */
export const DPO_EMAIL = "privacy@bladiq.com";
export const COMPANY_NAME = "CazaTech";
export const COMPANY_CNPJ = "34.496.827/0001-50";

/** Prazo máximo para a Bladiq avisar o Controlador de um incidente de segurança (cláusula 7 do DPA). */
export const INCIDENT_NOTICE_HOURS = 48;
/** Antecedência do aviso de troca ou entrada de subprocessador (cláusula 9 do DPA). */
export const SUBPROCESSOR_NOTICE_DAYS = 30;
/** Prazo máximo para eliminar/anonimizar os dados após o fim do contrato (cláusula 11 do DPA). */
export const POST_TERMINATION_DELETION_DAYS = 90;

type Localized = { pt: string; en: string };

export type Subprocessor = {
  id: string;
  name: string;
  purpose: Localized;
  data: Localized;
  location: Localized;
  /** Trata dados fora do Brasil: transferência internacional (LGPD, Arts. 33 a 36). */
  transferAbroad: boolean;
  /** Variáveis de ambiente que indicam que o projeto usa este serviço. */
  env: readonly string[];
  /** Pacotes npm que indicam o uso, quando existem. */
  packages: readonly string[];
};

export const SUBPROCESSORS: readonly Subprocessor[] = [
  {
    id: "neon",
    name: "Neon",
    purpose: { pt: "Banco de dados PostgreSQL, que guarda todos os dados do Tenant e de seus clientes.", en: "PostgreSQL database holding all data of the Tenant and its customers." },
    data: { pt: "Todas as categorias descritas na cláusula 2.", en: "All categories described in clause 2." },
    location: { pt: "Região de São Paulo, Brasil.", en: "São Paulo region, Brazil." },
    transferAbroad: false,
    env: ["DATABASE_URL", "RUNTIME_DATABASE_URL"],
    packages: [],
  },
  {
    id: "upstash",
    name: "Upstash",
    purpose: { pt: "Redis para a fila de lembretes e notificações, a limitação de taxa e o cache de sessões.", en: "Redis for the reminder and notification queue, rate limiting and session cache." },
    data: { pt: "Identificadores de reservas e de sessão e o mínimo necessário ao envio das notificações, de forma temporária.", en: "Booking and session identifiers and the minimum needed to send notifications, kept temporarily." },
    location: { pt: "Região de São Paulo, Brasil.", en: "São Paulo region, Brazil." },
    transferAbroad: false,
    env: ["REDIS_URL"],
    packages: ["ioredis", "bullmq"],
  },
  {
    id: "vercel",
    name: "Vercel",
    purpose: { pt: "Hospedagem e execução da aplicação, e métricas de uso do site (Vercel Analytics).", en: "Application hosting and execution, and site usage metrics (Vercel Analytics)." },
    data: { pt: "Dados que trafegam pela aplicação durante o processamento, endereço IP e agente de usuário das requisições.", en: "Data passing through the application while it is processed, and the IP address and user agent of requests." },
    location: { pt: "Rede global, com infraestrutura nos Estados Unidos.", en: "Global network, with infrastructure in the United States." },
    transferAbroad: true,
    env: [],
    packages: ["@vercel/analytics"],
  },
  {
    id: "stripe",
    name: "Stripe",
    purpose: { pt: "Cobrança das assinaturas da Bladiq e dos sinais e pagamentos dos clientes finais do Tenant (Stripe Connect).", en: "Billing for Bladiq subscriptions and for deposits and payments of the Tenant's end customers (Stripe Connect)." },
    data: { pt: "Nome, e-mail, valor e situação do pagamento. Os dados do cartão são coletados diretamente pela Stripe e não passam pela Bladiq.", en: "Name, email, amount and payment status. Card data is collected directly by Stripe and never passes through Bladiq." },
    location: { pt: "Estados Unidos e outros países em que a Stripe opera.", en: "United States and other countries where Stripe operates." },
    transferAbroad: true,
    env: ["STRIPE_SECRET_KEY", "STRIPE_BILLING_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "STRIPE_PRICE_"],
    packages: ["stripe"],
  },
  {
    id: "resend",
    name: "Resend",
    purpose: { pt: "Envio de e-mails transacionais (confirmações, lembretes e avisos).", en: "Sending of transactional emails (confirmations, reminders and notices)." },
    data: { pt: "Nome e e-mail do destinatário e o conteúdo da mensagem.", en: "Recipient name and email and the message content." },
    location: { pt: "Estados Unidos.", en: "United States." },
    transferAbroad: true,
    env: ["RESEND_API_KEY"],
    packages: ["resend"],
  },
  {
    id: "cloudinary",
    name: "Cloudinary",
    purpose: { pt: "Armazenamento e entrega de imagens enviadas pelo Tenant (fotos da equipe, logotipo e imagens do negócio).", en: "Storage and delivery of images uploaded by the Tenant (staff photos, logo and business images)." },
    data: { pt: "Imagens enviadas, que podem conter a imagem de pessoas.", en: "Uploaded images, which may show people." },
    location: { pt: "Estados Unidos e rede global de entrega.", en: "United States and a global delivery network." },
    transferAbroad: true,
    env: ["CLOUDINARY_"],
    packages: [],
  },
  {
    id: "sentry",
    name: "Sentry",
    purpose: { pt: "Monitoramento de erros para diagnóstico e correção de falhas.", en: "Error monitoring for diagnosing and fixing failures." },
    data: { pt: "Dados técnicos do erro (endereço da página, versão e rastro de execução). Campos sensíveis são removidos antes do envio.", en: "Technical error data (page address, version and stack trace). Sensitive fields are stripped before sending." },
    location: { pt: "Estados Unidos.", en: "United States." },
    transferAbroad: true,
    env: ["SENTRY_DSN", "NEXT_PUBLIC_SENTRY_DSN"],
    packages: ["@sentry/nextjs"],
  },
  {
    id: "betterstack",
    name: "Better Stack",
    purpose: { pt: "Armazenamento e pesquisa de logs técnicos da aplicação.", en: "Storage and search of the application's technical logs." },
    data: { pt: "Eventos técnicos com identificadores. Por política do sistema de logs, não se registram nome, e-mail nem telefone.", en: "Technical events with identifiers. By logging policy, names, emails and phone numbers are not recorded." },
    location: { pt: "Fora do Brasil (União Europeia ou Estados Unidos).", en: "Outside Brazil (European Union or United States)." },
    transferAbroad: true,
    env: ["LOGTAIL_"],
    packages: ["@logtail/pino"],
  },
];

export const subprocessorsAbroad = SUBPROCESSORS.filter((s) => s.transferAbroad);
