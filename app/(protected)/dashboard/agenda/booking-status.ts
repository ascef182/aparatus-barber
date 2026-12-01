import type { DepositNotice } from "@/lib/rules/policies/refund";
import type { PaymentMode } from "@/generated/prisma/client";
export type BookingStatus = "PENDING_PAYMENT" | "PENDING" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "NO_SHOW";
export type BoardColumnId = "pending" | "confirmed" | "completed" | "noShow";
/** Ações de servidor que existem hoje para mudar o status pelo quadro. */
export type MoveTarget = "COMPLETED" | "NO_SHOW";

export type AgendaItem = {
  id: string;
  startAt: string;
  customer: string;
  service: string;
  staff: string;
  status: string;
  priceInCents: number;
  discountInCents: number;
  paymentReceivedInCents: number;
  referencePhotoUrls: string[];
  depositNotice: DepositNotice | null;
  hasOnlinePayment: boolean;
  paymentMode: PaymentMode;
};

export const BOARD_COLUMNS: { id: BoardColumnId; labelKey: string; statuses: BookingStatus[]; dot: string }[] = [
  { id: "pending", labelKey: "colPending", statuses: ["PENDING_PAYMENT", "PENDING"], dot: "var(--fy-amber)" },
  { id: "confirmed", labelKey: "colConfirmed", statuses: ["CONFIRMED"], dot: "var(--fy-600)" },
  { id: "completed", labelKey: "colCompleted", statuses: ["COMPLETED"], dot: "var(--fy-700)" },
  { id: "noShow", labelKey: "colNoShow", statuses: ["NO_SHOW"], dot: "var(--fy-rose)" },
];

const OPERATING_ROLES = ["owner", "manager", "professional", "receptionist"];

export function canOperate(role: string): boolean {
  return OPERATING_ROLES.includes(role);
}

/** Só PENDING e CONFIRMED podem ser concluídos ou marcados como falta.
 *  Mesma regra do BookingActions (completeBooking / markBookingNoShow). */
const OPERABLE: BookingStatus[] = ["PENDING", "CONFIRMED"];

export function isOperable(status: string): boolean {
  return OPERABLE.includes(status as BookingStatus);
}

/** Para onde soltar uma reserva: devolve a ação correspondente ou null. */
export function moveTargetFor(status: string, column: BoardColumnId): MoveTarget | null {
  if (!isOperable(status)) return null;
  if (column === "completed") return "COMPLETED";
  if (column === "noShow") return "NO_SHOW";
  return null;
}

export const STATUS_CHIP: Record<BookingStatus, string> = {
  PENDING_PAYMENT: "bg-[var(--fy-amber-bg)] text-[var(--fy-amber)]",
  PENDING: "bg-[var(--fy-amber-bg)] text-[var(--fy-amber)]",
  CONFIRMED: "bg-[var(--fy-soft)] text-[var(--fy-text)]",
  COMPLETED: "bg-muted text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
  CANCELLED: "bg-muted text-muted-foreground line-through shadow-[inset_0_0_0_1px_var(--border)]",
  NO_SHOW: "bg-[var(--fy-rose-bg)] text-[var(--fy-rose)]",
};
