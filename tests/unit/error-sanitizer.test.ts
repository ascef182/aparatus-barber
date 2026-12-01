import { describe, expect, test } from "vitest";
import type { ErrorEvent as SentryErrorEvent } from "@sentry/nextjs";
import {
  sanitizeError,
  sanitizeErrorContext,
  sanitizeErrorMessage,
  sanitizeSentryEvent,
} from "@/lib/error-sanitizer";

// beforeSend sempre recebe um ErrorEvent completo de verdade; aqui só
// fabricamos os campos relevantes pra cada teste — cast explícito em vez
// de forçar cada fixture a preencher o objeto inteiro.
function fakeEvent(partial: Partial<SentryErrorEvent>): SentryErrorEvent {
  return partial as SentryErrorEvent;
}

describe("sanitizeErrorMessage (cobertura pré-existente — sem teste antes da Sprint 5)", () => {
  test("redige e-mail", () => {
    expect(sanitizeErrorMessage("failed for cliente@example.com")).toBe(
      "failed for [EMAIL_REDACTED]",
    );
  });

  test("redige campo sensível nomeado (password/token/cookie/...)", () => {
    expect(sanitizeErrorMessage("invalid password provided")).toContain("[REDACTED]");
    expect(sanitizeErrorMessage("invalid password provided")).not.toContain("password");
  });
});

describe("sanitizeErrorContext (cobertura pré-existente)", () => {
  test("redige valor de chave sensível mesmo aninhada", () => {
    const result = sanitizeErrorContext({ user: { password: "hunter2", name: "ok" } });
    expect((result.user as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((result.user as Record<string, unknown>).name).toBe("ok");
  });
});

/**
 * Sprint 5 (hardening), Seção 25 — nunca enviar password/session
 * cookie/API key/Stripe secret/Authorization header/dado pessoal sensível
 * pro Sentry. sanitizeErrorMessage/sanitizeErrorContext já existiam mas só
 * eram chamadas em 1 dos 13 call sites de Sentry.captureException do
 * projeto (lib/safe-action.ts) — os outros 12 (worker/index.ts,
 * app/(protected)/dashboard/error.tsx, webhooks Stripe, lib/notifications.ts)
 * mandavam o erro cru. sanitizeSentryEvent centraliza isso num beforeSend
 * global (sentry.server.config.ts/sentry.edge.config.ts/
 * instrumentation-client.ts) — cobre todo call site, presente e futuro,
 * em vez de depender de cada um lembrar de sanitizar antes de capturar.
 *
 * NOTA: headers/cookies HTTP (Authorization, Set-Cookie, sessão) já são
 * filtrados por padrão pelo próprio SDK do Sentry (v10, sem
 * `sendDefaultPii: true` — nenhum dos 3 configs do projeto seta isso),
 * confirmado lendo node_modules/@sentry/core...defaultPiiToCollectionOptions.js
 * (cookies/httpHeaders com deny-list quando sendDefaultPii !== true).
 * sanitizeSentryEvent cobre a lacuna que esse filtro NÃO cobre: texto de
 * mensagem de erro, stack, extra/contexts e breadcrumbs — dados de
 * aplicação, não dados de request HTTP.
 */
describe("sanitizeSentryEvent", () => {
  test("sanitiza a mensagem de cada exception.values[]", () => {
    const event = fakeEvent({
      exception: { values: [{ value: "failed to notify cliente@example.com" }] },
    });
    const result = sanitizeSentryEvent(event);
    expect(result.exception!.values![0]!.value).toBe(
      "failed to notify [EMAIL_REDACTED]",
    );
  });

  test("sanitiza event.message", () => {
    const event = fakeEvent({ message: "duplicate key for phone +5511999998888" });
    const result = sanitizeSentryEvent(event);
    expect(result.message).toContain("[PHONE_REDACTED]");
  });

  test("sanitiza event.extra recursivamente", () => {
    const event = fakeEvent({ extra: { context: { email: "a@b.com", bookingId: "b1" } } });
    const result = sanitizeSentryEvent(event);
    const extra = result.extra as { context: { email: string; bookingId: string } };
    expect(extra.context.email).not.toContain("@");
    expect(extra.context.bookingId).toBe("b1"); // preserva dado não sensível
  });

  test("sanitiza mensagem de cada breadcrumb", () => {
    const event = fakeEvent({
      breadcrumbs: [{ message: "sent to cliente@example.com", category: "resend" }],
    });
    const result = sanitizeSentryEvent(event);
    expect(result.breadcrumbs![0]!.message).not.toContain("@");
    expect(result.breadcrumbs![0]!.category).toBe("resend"); // não mexe em campos não sensíveis
  });

  test("nunca lança e nunca derruba o pipeline de envio quando faltam campos (exception/extra/breadcrumbs ausentes)", () => {
    expect(() => sanitizeSentryEvent(fakeEvent({}))).not.toThrow();
    expect(sanitizeSentryEvent(fakeEvent({}))).toEqual({});
  });

  test("preserva event_id, timestamp e outros campos estruturais intactos", () => {
    const event = fakeEvent({ event_id: "abc123", timestamp: 1700000000, level: "error" });
    const result = sanitizeSentryEvent(event);
    expect(result.event_id).toBe("abc123");
    expect(result.timestamp).toBe(1700000000);
    expect(result.level).toBe("error");
  });
});

describe("sanitizeErrorMessage: o VALOR depois de um campo sensível some, não só o nome do campo", () => {
  const sanitize = (message: string) => sanitizeErrorMessage(message);

  test.each([
    ["password=hunter2", "hunter2"],
    ["falha em password: hunter2", "hunter2"],
    ["senha=minhaSenha123", "minhaSenha123"],
    ["token=abc123XYZ", "abc123XYZ"],
    ['{"password":"hunter2","user":"ana"}', "hunter2"],
    ["{'senha': 'segredo de verdade'}", "segredo de verdade"],
    ['apiKey="chave com espaço"', "chave com espaço"],
    ["Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig", "eyJhbGciOiJIUzI1NiJ9.payload.sig"],
    ["authorization=Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["cookie: session=abcdef", "abcdef"],
    ["PASSWORD=Hunter2", "Hunter2"],
  ])("%j não deixa o valor %j à mostra", (message, secret) => {
    expect(sanitize(message)).not.toContain(secret);
  });

  test("a parte que não é sensível continua legível para quem for depurar", () => {
    expect(sanitize('{"password":"hunter2","user":"ana"}')).toContain('"user":"ana"');
    expect(sanitize("Reserva não encontrada")).toBe("Reserva não encontrada");
    expect(sanitize("")).toBe("");
  });

  test("e-mail, telefone e cartão continuam sendo redigidos", () => {
    expect(sanitize("erro para ana@exemplo.com.br")).toBe("erro para [EMAIL_REDACTED]");
    expect(sanitize("ligar para +5511936205799")).toContain("[PHONE_REDACTED]");
    expect(sanitize("cartão 4242 4242 4242 4242")).not.toContain("4242 4242");
  });
});

describe("sanitizeErrorMessage: cartão e telefone", () => {
  test.each([
    ["4242 4242 4242 4242", "[CARD_REDACTED]"],
    ["4242-4242-4242-4242", "[CARD_REDACTED]"],
    ["4242424242424242", "[CARD_REDACTED]"],
    ["cartão 5555 5555 5555 4444 recusado", "cartão [CARD_REDACTED] recusado"],
  ])("cartão %j vira um único marcador (os dígitos não são consumidos pelo padrão de telefone)", (input, expected) => {
    expect(sanitizeErrorMessage(input)).toBe(expected);
  });

  test.each([
    ["+5511936205799", "[PHONE_REDACTED]"],
    ["11936205799", "[PHONE_REDACTED]"],
    ["ligar 11936205799 hoje", "ligar [PHONE_REDACTED] hoje"],
    ["tel +14155550123", "tel [PHONE_REDACTED]"],
  ])("telefone %j vira um único marcador, com ou sem +", (input, expected) => {
    expect(sanitizeErrorMessage(input)).toBe(expected);
  });

  test("um algarismo sozinho não é telefone", () => {
    expect(sanitizeErrorMessage("tentativa 5 de 9")).toBe("tentativa 5 de 9");
  });

  test("várias ocorrências na mesma mensagem são todas redigidas, em qualquer caixa (global e sem diferenciar maiúsculas)", () => {
    const result = sanitizeErrorMessage("password=a1b2 e depois Token=c3d4, senha: e5f6 ana@x.com bia@y.org");
    for (const secret of ["a1b2", "c3d4", "e5f6", "ana@x.com", "bia@y.org"]) expect(result).not.toContain(secret);
    expect(result.match(/\[EMAIL_REDACTED\]/g)).toHaveLength(2);
  });

  test("o nome do campo sensível, sozinho no texto, é redigido em todas as ocorrências e em qualquer caixa", () => {
    expect(sanitizeErrorMessage("PASSWORD inválida, password errada e Token vencido")).toBe("[REDACTED] inválida, [REDACTED] errada e [REDACTED] vencido");
  });

  test("o marcador fica no lugar do valor (não some a pista de que havia um campo)", () => {
    expect(sanitizeErrorMessage("password=hunter2")).toContain("[REDACTED]");
    expect(sanitizeErrorMessage("token: 'abc'")).toContain("[REDACTED]");
    expect(sanitizeErrorMessage("")).toBe("");
  });
});

describe("sanitizeErrorContext", () => {
  test("campo sensível pelo nome (inclusive dentro de outro nome) vira [REDACTED], sem olhar o valor", () => {
    expect(sanitizeErrorContext({ password: "x", userEmail: "ana@x.com", phoneNumber: 11936205799, cardNumber: "4242", note: "ok" })).toEqual({
      password: "[REDACTED]", userEmail: "[REDACTED]", phoneNumber: "[REDACTED]", cardNumber: "[REDACTED]", note: "ok",
    });
  });

  test.each(["password", "passwd", "senha", "secret", "email", "phone", "creditCard", "cardNumber", "cvv", "ssn", "apiKey", "apiSecret", "token", "authorization", "cookie", "notes", "bio", "address"])(
    "o campo %s é redigido pelo nome, em qualquer caixa e dentro de outro nome",
    (field) => {
      expect(sanitizeErrorContext({ [field]: "valor" })).toEqual({ [field]: "[REDACTED]" });
      expect(sanitizeErrorContext({ [field.toUpperCase()]: "valor" })).toEqual({ [field.toUpperCase()]: "[REDACTED]" });
      expect(sanitizeErrorContext({ [`meu_${field}_x`]: "valor" })).toEqual({ [`meu_${field}_x`]: "[REDACTED]" });
    },
  );

  test("texto de campo não sensível é sanitizado pelo conteúdo", () => {
    expect(sanitizeErrorContext({ detail: "falha para ana@x.com" })).toEqual({ detail: "falha para [EMAIL_REDACTED]" });
  });

  test("objetos aninhados e listas são percorridos: objetos, textos e valores simples", () => {
    expect(
      sanitizeErrorContext({
        a: { b: { email: "x@y.com", ok: "texto" } },
        lista: [{ token: "t" }, "contato ana@x.com", 7, null, true],
        vazio: [],
      }),
    ).toEqual({
      a: { b: { email: "[REDACTED]", ok: "texto" } },
      lista: [{ token: "[REDACTED]" }, "contato [EMAIL_REDACTED]", 7, null, true],
      vazio: [],
    });
  });

  test("null, número e booleano passam como estão", () => {
    expect(sanitizeErrorContext({ a: null, b: 5, c: false, d: undefined })).toEqual({ a: null, b: 5, c: false, d: undefined });
  });

  test("lista dentro de lista também é percorrida e continua sendo lista", () => {
    expect(sanitizeErrorContext({ m: [["ana@x.com"], [{ token: "t" }], []] })).toEqual({ m: [["[EMAIL_REDACTED]"], [{ token: "[REDACTED]" }], []] });
    expect(Array.isArray((sanitizeErrorContext({ m: [["a"]] }).m as unknown[])[0])).toBe(true);
  });

  test("entrada que não é objeto volta intacta", () => {
    expect(sanitizeErrorContext(null as unknown as Record<string, unknown>)).toBeNull();
    expect(sanitizeErrorContext("texto" as unknown as Record<string, unknown>)).toBe("texto");
  });
});

describe("sanitizeError", () => {
  test("a mensagem é sanitizada e a pilha mantém a mensagem sanitizada", () => {
    const error = new Error("falha para ana@x.com com password=hunter2");
    const result = sanitizeError(error);
    expect(result.message).not.toContain("ana@x.com");
    expect(result.message).not.toContain("hunter2");
    expect(result.stack).not.toContain("ana@x.com");
    expect(result.stack).not.toContain("hunter2");
  });

  test("os frames da pilha mantêm os números de linha e coluna (senão ninguém consegue depurar) e a quebra de linha", () => {
    const error = new Error("x");
    error.stack = "Error: contato ana@x.com\n    at fazer (/app/lib/servico.ts:123:45)\n    at rodar (/app/app/page.tsx:7:12)";
    expect(sanitizeError(error).stack).toBe(
      "Error: contato [EMAIL_REDACTED]\n    at fazer (/app/lib/servico.ts:123:45)\n    at rodar (/app/app/page.tsx:7:12)",
    );
  });

  test("um e-mail dentro de um frame também é redigido", () => {
    const error = new Error("x");
    error.stack = "Error: x\n    at /app/dados/ana@exemplo.com.br/arquivo.ts:10:2";
    expect(sanitizeError(error).stack).toContain("[EMAIL_REDACTED]");
    expect(sanitizeError(error).stack).toContain("arquivo.ts:10:2");
  });

  test("uma linha da mensagem que só CONTÉM ' at ' (sem ser frame) recebe a redação completa, inclusive telefone", () => {
    const error = new Error("x");
    error.stack = "Error: falha at 11936205799 para o cliente\n    at fazer (/app/x.ts:1:1)";
    const stack = sanitizeError(error).stack!;
    expect(stack.split("\n")[0]).toBe("Error: falha at [PHONE_REDACTED] para o cliente");
    expect(stack.split("\n")[1]).toBe("    at fazer (/app/x.ts:1:1)");
  });

  test("erro sem pilha não quebra", () => {
    const error = new Error("x");
    error.stack = undefined;
    expect(sanitizeError(error).stack).toBeUndefined();
  });
});

describe("sanitizeSentryEvent: cada campo só aparece se existia, e sempre sanitizado", () => {
  test("evento vazio continua vazio (nenhum campo é inventado)", () => {
    expect(sanitizeSentryEvent(fakeEvent({}))).toStrictEqual(fakeEvent({}));
  });

  test("mensagem, exceções, extras, contexts e breadcrumbs são sanitizados", () => {
    const result = sanitizeSentryEvent(
      fakeEvent({
        message: "erro para ana@x.com",
        exception: { values: [{ type: "Error", value: "senha=segredo123" }, { type: "Error" }] },
        extra: { password: "p", detalhe: "bia@y.org" },
        contexts: { cliente: { email: "c@d.com", plano: "PRO" } } as SentryErrorEvent["contexts"],
        breadcrumbs: [{ message: "login de dani@z.net" }, { category: "ui" }],
      }),
    );
    expect(result.message).toBe("erro para [EMAIL_REDACTED]");
    expect(result.exception?.values?.[0]?.value).not.toContain("segredo123");
    expect(result.exception?.values?.[1]).toStrictEqual({ type: "Error" });
    expect(result.extra).toEqual({ password: "[REDACTED]", detalhe: "[EMAIL_REDACTED]" });
    expect(result.contexts).toEqual({ cliente: { email: "[REDACTED]", plano: "PRO" } });
    expect(result.breadcrumbs?.[0]?.message).toBe("login de [EMAIL_REDACTED]");
    expect(result.breadcrumbs?.[1]).toStrictEqual({ category: "ui" });
  });

  test("campos ausentes NÃO aparecem como chave com valor undefined", () => {
    const result = sanitizeSentryEvent(fakeEvent({ message: "x" }));
    expect(Object.keys(result).sort()).toEqual(["message"]);
  });
});
