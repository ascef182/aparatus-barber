import { dayKeyInTimezone, keyToUtcMs, DAY_MS } from "@/lib/agenda/month-grid";
import { tenantTimeToUtc } from "@/lib/dates";

/**
 * Dados de exemplo para o negócio fictício das capturas de tela da landing.
 * O gerador é puro e determinístico (mesma semente, mesmo resultado), para que
 * as capturas sejam reproduzíveis e para poder testar suas regras: nenhuma
 * reserva sobreposta por profissional, só em horário de atendimento, e status
 * coerentes com a data. Nada aqui toca o banco.
 */

export const DEMO_SLUG = "studio-nova";
export const DEMO_NAME = "Studio Nova";
/** 62 dias: cobre o período de 30 dias e o anterior a ele, que o painel compara. */
export const DEMO_DAYS_BACK = 62;
export const OPEN_HOUR = 9;
export const CLOSE_HOUR = 19;

export const DEMO_SERVICES = [
  { name: "Corte", nameEn: "Haircut", durationMinutes: 40, priceInCents: 6000 },
  { name: "Barba", nameEn: "Beard trim", durationMinutes: 30, priceInCents: 4000 },
  { name: "Corte e barba", nameEn: "Haircut and beard", durationMinutes: 60, priceInCents: 9000 },
  { name: "Coloração", nameEn: "Hair color", durationMinutes: 90, priceInCents: 18000 },
  { name: "Hidratação", nameEn: "Hair treatment", durationMinutes: 45, priceInCents: 8000 },
] as const;

export const DEMO_STAFF = ["Ana", "Bruno", "Carla", "Diego"] as const;

export const DEMO_CUSTOMERS = [
  "Mariana Costa", "Lucas Ferreira", "Beatriz Alves", "Rafael Souza", "Camila Rocha", "Gustavo Lima",
  "Juliana Martins", "Pedro Carvalho", "Fernanda Dias", "Thiago Ribeiro", "Larissa Gomes", "Felipe Araújo",
  "Aline Barbosa", "Rodrigo Nunes", "Patrícia Mendes", "Bruno Teixeira", "Vanessa Pinto", "Henrique Cardoso",
  "Amanda Freitas", "Diego Moreira", "Carolina Lopes", "Marcelo Duarte", "Isabela Santos", "Vinícius Correia",
  "Renata Machado", "Leonardo Castro", "Natália Vieira", "André Monteiro",
] as const;

export type DemoStatus = "COMPLETED" | "NO_SHOW" | "CANCELLED" | "CONFIRMED" | "PENDING" | "PENDING_PAYMENT";

export type DemoBooking = {
  staffIndex: number;
  serviceIndex: number;
  customerIndex: number;
  startAt: Date;
  endAt: Date;
  status: DemoStatus;
};

/** Gerador pseudoaleatório pequeno e determinístico (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function generateDemoBookings({
  now,
  timezone,
  daysBack = 30,
  daysAhead = 10,
  seed = 42,
}: {
  now: Date;
  timezone: string;
  daysBack?: number;
  daysAhead?: number;
  seed?: number;
}): DemoBooking[] {
  const random = rng(seed);
  const today = dayKeyInTimezone(now, timezone);
  const bookings: DemoBooking[] = [];

  for (let offset = -daysBack; offset <= daysAhead; offset++) {
    const dayKey = new Date(keyToUtcMs(today) + offset * DAY_MS).toISOString().slice(0, 10);
    if (new Date(keyToUtcMs(dayKey)).getUTCDay() === 0) continue; // domingo: fechado

    for (let staffIndex = 0; staffIndex < DEMO_STAFF.length; staffIndex++) {
      // Agenda mais cheia no passado do que no futuro distante, como é na vida real.
      const fill = offset < 0 ? 0.42 : offset <= 3 ? 0.38 : 0.25;
      let cursor = OPEN_HOUR * 60 + Math.floor(random() * 4) * 15;
      while (cursor < CLOSE_HOUR * 60) {
        const serviceIndex = Math.floor(random() * DEMO_SERVICES.length);
        const service = DEMO_SERVICES[serviceIndex]!;
        const end = cursor + service.durationMinutes;
        if (end > CLOSE_HOUR * 60) break;
        if (random() < fill) {
          const startAt = tenantTimeToUtc(dayKey, hhmm(cursor), timezone);
          const endAt = tenantTimeToUtc(dayKey, hhmm(end), timezone);
          const roll = random();
          let status: DemoStatus;
          if (endAt.getTime() <= now.getTime()) status = roll < 0.93 ? "COMPLETED" : roll < 0.97 ? "NO_SHOW" : "CANCELLED";
          else status = roll < 0.82 ? "CONFIRMED" : roll < 0.92 ? "PENDING" : "PENDING_PAYMENT";
          bookings.push({ staffIndex, serviceIndex, customerIndex: Math.floor(random() * DEMO_CUSTOMERS.length), startAt, endAt, status });
        }
        cursor = end + pick(random, [0, 0, 15, 30] as const);
      }
    }
  }
  return bookings;
}
