/**
 * Integer minor-unit monetary value helpers (Phase 1 foundation).
 * Never stores floating-point currency amounts.
 */

import type { RoundingRule } from "./vocabulary";

export interface MoneyValue {
  /** Integer minor units (e.g., paise for INR, cents for USD). */
  amountMinor: bigint;
  /** ISO 4217 3-letter uppercase code (e.g., "INR"). */
  currency: string;
}

const ISO_CURRENCY_RE = /^[A-Z]{3}$/;

export function createMoney(amountMinor: bigint, currency: string): MoneyValue {
  if (!ISO_CURRENCY_RE.test(currency)) {
    throw new Error(`Invalid ISO 4217 currency code: "${currency}"`);
  }
  return { amountMinor, currency };
}

/**
 * Divides a bigint numerator by a positive bigint denominator using an explicit rounding rule.
 * Used across future proration, overtime, and payroll line-item calculations.
 */
export function divideAndRound(
  numerator: bigint,
  denominator: bigint,
  rule: RoundingRule,
): bigint {
  if (denominator <= 0n) {
    throw new Error("Denominator must be a positive integer.");
  }
  if (numerator === 0n) {
    return 0n;
  }

  const isNegative = numerator < 0n;
  const absNum = isNegative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;

  if (remainder === 0n) {
    return isNegative ? -quotient : quotient;
  }

  let roundAwayFromZero = false;
  switch (rule) {
    case "DOWN":
      roundAwayFromZero = false;
      break;
    case "UP":
      roundAwayFromZero = true;
      break;
    case "HALF_UP":
      roundAwayFromZero = remainder * 2n >= denominator;
      break;
    case "HALF_EVEN": {
      const doubled = remainder * 2n;
      if (doubled > denominator) {
        roundAwayFromZero = true;
      } else if (doubled === denominator) {
        roundAwayFromZero = quotient % 2n !== 0n;
      }
      break;
    }
  }

  const magnitude = roundAwayFromZero ? quotient + 1n : quotient;
  return isNegative ? -magnitude : magnitude;
}

/** Formats minor units with 2 decimal digits for display (does not use float division). */
export function formatMinorUnits(value: MoneyValue, minorExponent = 2): string {
  const isNegative = value.amountMinor < 0n;
  const abs = isNegative ? -value.amountMinor : value.amountMinor;
  const divisor = 10n ** BigInt(minorExponent);
  const major = abs / divisor;
  const minor = abs % divisor;
  const sign = isNegative ? "-" : "";
  const minorStr =
    minorExponent > 0 ? `.${minor.toString().padStart(minorExponent, "0")}` : "";
  return `${value.currency} ${sign}${major.toString()}${minorStr}`;
}
