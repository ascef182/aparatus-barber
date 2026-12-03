/**
 * Utility para sanitizar erros antes de serem logados em Sentry.
 * Remove dados sensíveis (PII, queries, headers) que não devem aparecer
 * em relatórios de erro.
 */
import type { ErrorEvent as SentryErrorEvent } from "@sentry/nextjs";

// Padrões de campos sensíveis que devem ser redatados
const SENSITIVE_FIELDS = [
  "password",
  "passwd",
  "senha",
  "secret",
  "email",
  "phone",
  "creditCard",
  "cardNumber",
  "cvv",
  "ssn",
  "apiKey",
  "apiSecret",
  "token",
  "authorization",
  "cookie",
  "notes",
  "bio",
  "address",
];

const SENSITIVE_PATTERN = new RegExp(
  `\\b(${SENSITIVE_FIELDS.join("|")})\\b`,
  "gi",
);

/**
 * Valor que vem logo depois de um campo sensível ("password=hunter2",
 * 'token: "abc"', '"senha":"x"'): troca só o VALOR. Sem isto, o padrão acima
 * trocava o nome do campo e deixava a senha à mostra.
 */
const SENSITIVE_VALUE_PATTERN = new RegExp(
  `(\\b(?:${SENSITIVE_FIELDS.join("|")})\\b["']?\\s*[:=]\\s*)("[^"]*"|'[^']*'|(?:(?:Bearer|Basic)\\s+)?[^\\s,;&)}\\]]+)`,
  "gi",
);

export function sanitizeErrorMessage(message: string): string {
  // Ordem importa: o cartão (16 dígitos) tem de sair ANTES do telefone, que
  // casa qualquer sequência de 2 ou mais dígitos e consumiria os dígitos do cartão.
  return message
    .replace(SENSITIVE_VALUE_PATTERN, "$1[REDACTED]")
    .replace(EMAIL_PATTERN, "[EMAIL_REDACTED]")
    .replace(/\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}/g, "[CARD_REDACTED]")
    .replace(/\+?[1-9]\d{1,14}/g, "[PHONE_REDACTED]")
    .replace(SENSITIVE_PATTERN, "[REDACTED]");
}

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Linha de frame de stack ("    at fn (/app/x.ts:123:45)"): é código, não dado
 * de pessoa. Só o e-mail é redigido; o padrão de telefone apagaria os números
 * de linha e coluna e deixaria o rastro inútil para depurar.
 */
function sanitizeStackFrame(line: string): string {
  return line.replace(EMAIL_PATTERN, "[EMAIL_REDACTED]");
}

export function sanitizeErrorContext(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  if (!obj || typeof obj !== "object") {
    return obj;
  }

  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    // Skip sensitive fields entirely
    // Minúsculas dos dois lados: campos como "cardNumber" e "apiKey" têm maiúscula e nunca casariam com a chave já em minúsculas.
    if (SENSITIVE_FIELDS.some((field) => key.toLowerCase().includes(field.toLowerCase()))) {
      sanitized[key] = "[REDACTED]";
      continue;
    }
    sanitized[key] = sanitizeValue(value);
  }

  return sanitized;
}

/** Percorre qualquer valor: texto é sanitizado, lista e objeto são percorridos (inclusive listas dentro de listas). */
function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return sanitizeErrorMessage(value);
  if (Array.isArray(value)) return value.map(sanitizeValue);
  // Stryker disable next-line ConditionalExpression,LogicalOperator: equivalente. null (e qualquer valor que não seja objeto) entra aqui e sanitizeErrorContext(null) devolve null, o mesmo que o `return value` abaixo.
  if (typeof value === "object" && value !== null) return sanitizeErrorContext(value as Record<string, unknown>);
  return value;
}

export function sanitizeError(error: Error): Error {
  const sanitized = new Error(sanitizeErrorMessage(error.message));
  sanitized.stack = error.stack
    ?.split("\n")
    .map((line) => (/^\s+at\s/.test(line) ? sanitizeStackFrame(line) : sanitizeErrorMessage(line)))
    .join("\n");
  return sanitized;
}

/**
 * beforeSend global (sentry.server.config.ts / sentry.edge.config.ts /
 * instrumentation-client.ts) — cobre TODO call site de
 * Sentry.captureException/captureRequestError do projeto de uma vez, em
 * vez de depender de cada um chamar sanitizeError manualmente (só
 * lib/safe-action.ts fazia isso antes da Sprint 5; os outros 12 call
 * sites mandavam o erro cru). Headers/cookies HTTP (Authorization,
 * Set-Cookie, sessão) já são filtrados pelo próprio SDK por padrão sem
 * `sendDefaultPii: true` — isto cobre o que esse filtro não cobre:
 * texto de mensagem de erro/stack, extra/contexts e breadcrumbs (dados
 * de aplicação, não de request HTTP).
 */
export function sanitizeSentryEvent(
  event: SentryErrorEvent,
): SentryErrorEvent {
  return {
    ...event,
    ...(event.message !== undefined && {
      message: sanitizeErrorMessage(event.message),
    }),
    ...(event.exception?.values && {
      exception: {
        ...event.exception,
        values: event.exception.values.map((value) => ({
          ...value,
          ...(value.value !== undefined && {
            value: sanitizeErrorMessage(value.value),
          }),
        })),
      },
    }),
    ...(event.extra && { extra: sanitizeErrorContext(event.extra) }),
    ...(event.contexts && {
      contexts: sanitizeErrorContext(
        event.contexts,
      ) as SentryErrorEvent["contexts"],
    }),
    ...(event.breadcrumbs && {
      breadcrumbs: event.breadcrumbs.map((crumb) => ({
        ...crumb,
        ...(crumb.message !== undefined && {
          message: sanitizeErrorMessage(crumb.message),
        }),
      })),
    }),
  };
}
