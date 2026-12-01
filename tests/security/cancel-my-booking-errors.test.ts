import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * cancelMyBooking só repassa ao cliente final a mensagem de erros de negócio
 * (BookingCancelError). Qualquer outro erro (Prisma, rede, bug) cai no
 * handler genérico do safe-action, sem vazar texto cru.
 */

const mocks = vi.hoisted(() => ({
  host: "",
  sessionUserId: "",
  cancelBookingForCustomer: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => ({
        user: {
          id: mocks.sessionUserId,
          name: "Cliente",
          email: `${mocks.sessionUserId}@example.com`,
          emailVerified: true,
          twoFactorEnabled: true,
          role: "user",
        },
        session: { id: "s" },
      }),
    },
  },
}));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: async () => ({ allowed: true, remaining: 99 }),
}));
vi.mock("@/lib/services/booking-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/booking-service")>()),
  cancelBookingForCustomer: mocks.cancelBookingForCustomer,
}));

import { prisma } from "@/lib/prisma";
import { runWithPlatformScope } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { cancelMyBooking } from "@/app/_actions/cancel-my-booking";
import { BookingCancelError } from "@/lib/services/booking-errors";

const suffix = randomUUID().slice(0, 8);
const org = { id: randomUUID(), slug: `cme-${suffix}` };
const userId = randomUUID();

beforeAll(async () => {
  await prisma.organization.create({ data: { ...org, name: "Cancel Errors" } });
  await prisma.user.create({ data: { id: userId, name: "Cliente", email: `${userId}@example.com`, emailVerified: true } });
});

afterAll(async () => {
  await runWithPlatformScope(() => db.customer.deleteMany({ where: { organizationId: org.id } }));
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.organization.deleteMany({ where: { id: org.id } });
  await prisma.$disconnect();
});

beforeEach(() => {
  mocks.host = `${org.slug}.${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost:3000"}`;
  mocks.sessionUserId = userId;
  mocks.cancelBookingForCustomer.mockReset();
});

describe("cancelMyBooking: erros", () => {
  test("erro cru (estilo Prisma) não vaza para o cliente", async () => {
    mocks.cancelBookingForCustomer.mockRejectedValueOnce(
      Object.assign(
        new Error('Invalid `prisma.booking.updateMany()` invocation: connection to 10.0.0.5:5432 refused for user "app_runtime"'),
        { code: "P1001" },
      ),
    );
    const result = await cancelMyBooking({ bookingId: randomUUID() });
    expect(result?.serverError).toBe("Erro interno. Tente novamente.");
    expect(result?.serverError).not.toMatch(/prisma|5432|app_runtime/);
  });

  test("erro de negócio (BookingCancelError) mostra a mensagem segura", async () => {
    mocks.cancelBookingForCustomer.mockRejectedValueOnce(
      new BookingCancelError("Reserva já iniciada, não pode ser cancelada."),
    );
    const result = await cancelMyBooking({ bookingId: randomUUID() });
    expect(result?.serverError).toBe("Reserva já iniciada, não pode ser cancelada.");
  });
});
