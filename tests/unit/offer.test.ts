import { describe, expect, test } from "vitest";
import { monthlyNoShowLoss } from "@/lib/marketing/offer";

describe("monthlyNoShowLoss", () => {
  test("projects weekly no-shows into a monthly loss", () => expect(monthlyNoShowLoss(50, 2)).toBe(433));
  test("returns 0 for empty, zero, or negative input", () => {
    expect(monthlyNoShowLoss(0, 2)).toBe(0);
    expect(monthlyNoShowLoss(50, -1)).toBe(0);
    expect(monthlyNoShowLoss(Number.NaN, 2)).toBe(0);
  });
});
