import { describe, expect, test } from "vitest";
import { isSlotConflictError } from "@/lib/services/slot-conflict";

/**
 * As mensagens são as que o Postgres realmente devolve (aparecem assim nos
 * erros do Prisma). Cliente final nunca pode ver nenhuma delas: vira "horário
 * não está mais disponível".
 */
describe("isSlotConflictError", () => {
  test.each([
    ['conflicting key value violates exclusion constraint "booking_no_overlap"', "violação da restrição de exclusão"],
    ["deadlock detected", "deadlock entre duas inserções"],
    ["ERROR: deadlock detected\nDETAIL: Process 1 waits for ShareLock on transaction 99", "deadlock com detalhe"],
    ["could not serialize access due to concurrent update", "falha de serialização"],
    ["DEADLOCK DETECTED", "sem diferenciar maiúsculas"],
    ["Invalid `prisma.booking.create()` invocation: conflicting key value violates exclusion constraint", "embrulhado pelo Prisma"],
  ])("%j é conflito de horário (%s)", (message) => {
    expect(isSlotConflictError(new Error(message))).toBe(true);
  });

  test.each(["23P01", "40P01", "40001"])("o código %s é conflito, mesmo com mensagem desconhecida", (code) => {
    expect(isSlotConflictError(Object.assign(new Error("mensagem qualquer"), { code }))).toBe(true);
  });

  test.each([
    ["duplicate key value violates unique constraint", "outra restrição (unicidade)"],
    ["connection terminated unexpectedly", "queda de conexão"],
    ["Foreign key constraint violated", "chave estrangeira"],
    ["permission denied for table booking", "permissão"],
    ["", "mensagem vazia"],
  ])("%j NÃO é conflito de horário (%s): o erro real precisa aparecer", (message) => {
    expect(isSlotConflictError(new Error(message))).toBe(false);
  });

  test("código de outro erro não é conflito (23505 é unicidade)", () => {
    expect(isSlotConflictError(Object.assign(new Error("x"), { code: "23505" }))).toBe(false);
  });

  test("o que não é Error nunca é conflito", () => {
    for (const value of [null, undefined, "deadlock detected", { message: "deadlock detected" }, 40001, { code: "40P01" }]) {
      expect(isSlotConflictError(value), JSON.stringify(value)).toBe(false);
    }
  });

  test("código que não é texto é ignorado", () => {
    expect(isSlotConflictError(Object.assign(new Error("x"), { code: 40001 }))).toBe(false);
  });
});
