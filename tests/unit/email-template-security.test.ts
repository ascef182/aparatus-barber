import { describe, expect, test, vi } from "vitest";
import { renderBrandedEmail } from "@/lib/email-template";

// lib/notifications cria filas BullMQ no import; aqui só interessa o template.
vi.mock("bullmq", () => ({
  Queue: class {
    on() {
      return this;
    }
  },
}));

const { buildNotificationEmail } = await import("@/lib/notifications");

describe("transactional email rendering", () => {
  test("escapes dynamic HTML while preserving the plain-text message", () => {
    const payload = `<img src=x onerror="alert(1)"><a href="https://evil.test">phishing</a>`;
    const email = renderBrandedEmail({
      preheader: payload,
      heading: payload,
      paragraphs: [payload],
      footerNote: payload,
    });

    expect(email.html).not.toContain("<img");
    expect(email.html).not.toContain('<a href="https://evil.test"');
    expect(email.html).toContain("&lt;img");
    expect(email.text).toContain(payload);
  });

  test("rejects non-http call-to-action protocols", () => {
    expect(() =>
      renderBrandedEmail({
        heading: "Security",
        paragraphs: ["Open the link"],
        ctaLabel: "Open",
        ctaUrl: "javascript:alert(1)",
      }),
    ).toThrow("CTA URL must use http or https");
  });

  test("rescheduled email escapes tenant-controlled service and organization names", () => {
    const payload = `<img src=x onerror="alert(1)">`;
    const email = buildNotificationEmail(
      { bookingId: "b1", type: "rescheduled", revision: 1, startAt: "2026-08-10T09:00:00.000Z" },
      {
        id: "b1",
        status: "CONFIRMED",
        rescheduleCount: 1,
        startAt: new Date("2026-08-10T09:00:00.000Z"),
        endAt: new Date("2026-08-10T09:30:00.000Z"),
        customer: { email: "c@example.com", locale: "pt" },
        service: { name: payload },
        organization: { name: payload, defaultLocale: "pt", timezone: "America/Sao_Paulo" },
      },
    );
    expect(email).not.toBeNull();
    expect(email?.html).not.toContain("<img");
    expect(email?.html).toContain("&lt;img");
    expect(email?.text).toContain(payload);
  });
});
