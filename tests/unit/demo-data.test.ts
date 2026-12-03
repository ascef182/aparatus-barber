import { describe, expect, test } from "vitest";
import { dayKeyInTimezone, keyToUtcMs } from "@/lib/agenda/month-grid";
import { CLOSE_HOUR, DEMO_CUSTOMERS, DEMO_SERVICES, DEMO_STAFF, OPEN_HOUR, generateDemoBookings } from "@/lib/demo/demo-data";

const TZ = "America/Sao_Paulo";
const NOW = new Date("2026-11-27T20:30:00.000Z"); // sexta, 17:30 em São Paulo
const bookings = generateDemoBookings({ now: NOW, timezone: TZ });

const localMinutes = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
};

describe("gerador de dados de exemplo (capturas da landing)", () => {
  test("é determinístico: mesma semente, mesmo resultado; outra semente, resultado diferente", () => {
    expect(generateDemoBookings({ now: NOW, timezone: TZ })).toEqual(bookings);
    expect(generateDemoBookings({ now: NOW, timezone: TZ, seed: 7 })).not.toEqual(bookings);
  });

  test("nenhum profissional tem duas reservas sobrepostas (o banco recusaria: booking_no_overlap)", () => {
    for (let staff = 0; staff < DEMO_STAFF.length; staff++) {
      const mine = bookings.filter((b) => b.staffIndex === staff).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
      for (let i = 1; i < mine.length; i++) {
        expect(mine[i]!.startAt.getTime(), `${DEMO_STAFF[staff]} #${i}`).toBeGreaterThanOrEqual(mine[i - 1]!.endAt.getTime());
      }
    }
  });

  test("tudo dentro do horário de atendimento e nunca no domingo (no fuso do negócio)", () => {
    for (const b of bookings) {
      expect(localMinutes(b.startAt)).toBeGreaterThanOrEqual(OPEN_HOUR * 60);
      expect(localMinutes(b.endAt)).toBeLessThanOrEqual(CLOSE_HOUR * 60);
      expect(new Date(keyToUtcMs(dayKeyInTimezone(b.startAt, TZ))).getUTCDay()).not.toBe(0);
    }
  });

  test("duração bate com o serviço e o início vem antes do fim", () => {
    for (const b of bookings) {
      const service = DEMO_SERVICES[b.serviceIndex]!;
      expect((b.endAt.getTime() - b.startAt.getTime()) / 60_000).toBe(service.durationMinutes);
    }
  });

  test("status coerentes com a data: o passado já aconteceu, o futuro ainda não", () => {
    for (const b of bookings) {
      if (b.endAt <= NOW) expect(["COMPLETED", "NO_SHOW", "CANCELLED"]).toContain(b.status);
      else expect(["CONFIRMED", "PENDING", "PENDING_PAYMENT"]).toContain(b.status);
    }
  });

  test("volume e mistura realistas: centenas de reservas, maioria concluída, poucas faltas", () => {
    const past = bookings.filter((b) => b.endAt <= NOW);
    const completed = past.filter((b) => b.status === "COMPLETED").length;
    const noShows = past.filter((b) => b.status === "NO_SHOW").length;
    expect(bookings.length).toBeGreaterThan(200);
    expect(bookings.length).toBeLessThan(900);
    expect(completed / past.length).toBeGreaterThan(0.85);
    expect(noShows / past.length).toBeLessThan(0.08);
    expect(bookings.some((b) => b.status === "CONFIRMED" && b.startAt > NOW)).toBe(true);
  });

  test("há reservas em todos os profissionais e usa clientes e serviços válidos", () => {
    for (let staff = 0; staff < DEMO_STAFF.length; staff++) expect(bookings.some((b) => b.staffIndex === staff)).toBe(true);
    for (const b of bookings) {
      expect(b.customerIndex).toBeLessThan(DEMO_CUSTOMERS.length);
      expect(b.serviceIndex).toBeLessThan(DEMO_SERVICES.length);
    }
  });
});
