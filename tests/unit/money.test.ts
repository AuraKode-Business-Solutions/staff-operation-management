import { describe, expect, it } from "vitest";
import {
  createMoney,
  divideAndRound,
  formatMinorUnits,
} from "../../src/modules/shared/money";

describe("money minor-unit helpers", () => {
  it("validates ISO 4217 currency codes", () => {
    expect(createMoney(125050n, "INR")).toEqual({
      amountMinor: 125050n,
      currency: "INR",
    });
    expect(() => createMoney(100n, "inr")).toThrow(/Invalid ISO 4217/);
    expect(() => createMoney(100n, "RUPEE")).toThrow(/Invalid ISO 4217/);
  });

  it("applies explicit rounding rules accurately without floating point drift", () => {
    // 5 / 2 = 2.5
    expect(divideAndRound(5n, 2n, "HALF_UP")).toBe(3n);
    expect(divideAndRound(5n, 2n, "HALF_EVEN")).toBe(2n);
    expect(divideAndRound(5n, 2n, "DOWN")).toBe(2n);
    expect(divideAndRound(5n, 2n, "UP")).toBe(3n);

    // 7 / 2 = 3.5 (rounds to 4 under HALF_EVEN)
    expect(divideAndRound(7n, 2n, "HALF_EVEN")).toBe(4n);

    // Negative values preserve symmetry
    expect(divideAndRound(-5n, 2n, "HALF_UP")).toBe(-3n);
    expect(divideAndRound(-5n, 2n, "DOWN")).toBe(-2n);
    expect(divideAndRound(-5n, 2n, "UP")).toBe(-3n);

    // Exact division & zero
    expect(divideAndRound(10n, 2n, "UP")).toBe(5n);
    expect(divideAndRound(0n, 3n, "UP")).toBe(0n);
  });

  it("rejects non-positive denominators", () => {
    expect(() => divideAndRound(10n, 0n, "HALF_UP")).toThrow(/positive integer/);
    expect(() => divideAndRound(10n, -2n, "HALF_UP")).toThrow(/positive integer/);
  });

  it("formats minor units cleanly", () => {
    expect(formatMinorUnits(createMoney(125050n, "INR"))).toBe("INR 1250.50");
    expect(formatMinorUnits(createMoney(5n, "USD"))).toBe("USD 0.05");
    expect(formatMinorUnits(createMoney(-105n, "INR"))).toBe("INR -1.05");
    expect(formatMinorUnits(createMoney(0n, "INR"))).toBe("INR 0.00");
  });
});
