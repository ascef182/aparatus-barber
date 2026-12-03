/**
 * Quando duas reservas disputam o mesmo horário, a pré-checagem de
 * disponibilidade não é atômica com o insert, e quem decide é o banco. O
 * Postgres recusa a perdedora de UMA destas formas, conforme o tempo da corrida:
 *  - violação da restrição de exclusão `booking_no_overlap` (23P01);
 *  - deadlock detectado entre as duas inserções (40P01);
 *  - falha de serialização (40001).
 * As três significam a mesma coisa para o cliente: o horário foi tomado. Tratar
 * só a primeira deixava a mensagem crua do Postgres ("deadlock detected")
 * chegar ao cliente final quando a corrida terminava de outro jeito.
 */
const CONFLICT_MESSAGE = /exclusion constraint|deadlock detected|could not serialize access/i;
const CONFLICT_CODES = new Set(["23P01", "40P01", "40001"]);

export function isSlotConflictError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // O Set só tem textos: um código que não seja texto (número, undefined) nunca casa, sem checagem de tipo à parte.
  const code = (error as { code?: string }).code;
  // O adapter do Prisma embrulha o erro do driver: o código do Postgres pode
  // vir só em `cause.originalCode` ou `cause.code`.
  const cause = (error as { cause?: { originalCode?: string; code?: string } }).cause;
  return (
    CONFLICT_MESSAGE.test(error.message) ||
    CONFLICT_CODES.has(code as string) ||
    CONFLICT_CODES.has(cause?.originalCode as string) ||
    CONFLICT_CODES.has(cause?.code as string)
  );
}
