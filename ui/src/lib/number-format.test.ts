import { afterEach, describe, expect, it } from "vitest";
import {
  amountInputFormatHint,
  amountInputType,
  amountInputValue,
  formatDecimal,
  formatPlainNumber,
  formatUsd,
  numberFormatLocale,
  parseAmountInput,
  setNumberFormatLocale,
} from "./number-format";
import { formatCents, formatDetailedCents, formatNumber, formatProjectBudget, formatTokens } from "./utils";

/** Intl separates a currency from its amount with a no-break space. */
const plainSpaces = (text: string) => text.replace(/[  ]/g, " ");

afterEach(() => {
  setNumberFormatLocale("en-US");
});

describe("the instance's number format", () => {
  it("writes en-US by default, as the helpers always did", () => {
    expect(numberFormatLocale()).toBe("en-US");
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(123456789)).toBe("$1,234,567.89");
    expect(formatCents(123456, "XYZ1")).toBe("XYZ1 1,234.56");
    expect(formatCents(123456, "EUR")).toBe("€1,234.56");
    expect(formatDetailedCents("0.0123")).toBe("$0.000123");
    expect(formatProjectBudget({ amountCents: 250000, windowKind: "calendar_month_utc" })).toBe("$2,500.00/mo");
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(0.5, { style: "percent" })).toBe("50%");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1234)).toBe("1.2k");
    expect(formatTokens(1_500_000)).toBe("1.5M");
    expect(formatTokens(2_340_000_000)).toBe("2.3B");
    expect(formatUsd(0.123456, 4)).toBe("$0.1235");
    expect(formatUsd(1234.5, 2)).toBe("$1234.50");
    expect(formatDecimal(1234.5, 1)).toBe("1234.5");
    expect(formatPlainNumber(41.89)).toBe("41.89");
    expect(formatPlainNumber(1234.5)).toBe("1234.5");
  });

  it("rounds as toFixed does, where Intl alone would round the other way", () => {
    // 1.15 is stored just below 1.15: toFixed writes 1.1, Intl would write 1.2.
    expect((1.15).toFixed(1)).toBe("1.1");
    expect(formatDecimal(1.15, 1)).toBe("1.1");
    expect(formatTokens(1150)).toBe("1.1k");
    for (const value of [0, 0.004, 0.005, 1.005, 12.345, 999.995, 1234.5678]) {
      for (const digits of [0, 1, 2, 3, 4, 6]) {
        expect(formatDecimal(value, digits)).toBe(value.toFixed(digits));
        expect(formatUsd(value, digits)).toBe(`$${value.toFixed(digits)}`);
      }
    }
    for (const value of [0, 7, 41.89, 100, 33.333333333333336, 99.99999999999999, 1234.5]) {
      expect(formatPlainNumber(value)).toBe(String(value));
    }
  });

  it("writes it-IT amounts, counts, tokens and percentages", () => {
    expect(setNumberFormatLocale("it-IT")).toBe("it-IT");
    expect(plainSpaces(formatCents(123456))).toBe("1.234,56 USD");
    expect(plainSpaces(formatCents(123456789))).toBe("1.234.567,89 USD");
    expect(formatCents(123456, "XYZ1")).toBe("XYZ1 1.234,56");
    expect(plainSpaces(formatProjectBudget({ amountCents: 250000, windowKind: "calendar_month_utc" }))).toBe("2.500,00 USD/mo");
    // Italian leaves four digits ungrouped by default; the board groups them like every other amount.
    expect(formatNumber(1234)).toBe("1.234");
    expect(formatNumber(1234567)).toBe("1.234.567");
    expect(formatTokens(1234)).toBe("1,2k");
    expect(formatTokens(1_500_000)).toBe("1,5M");
    expect(plainSpaces(formatUsd(0.123456, 4))).toBe("0,1235 USD");
    expect(formatDecimal(1234.5, 1)).toBe("1234,5");
    expect(formatPlainNumber(41.89)).toBe("41,89");
  });

  it("writes de-DE amounts with the currency sign after the amount", () => {
    setNumberFormatLocale("de-DE");
    expect(plainSpaces(formatCents(123456))).toBe("1.234,56 $");
    expect(formatNumber(1234567)).toBe("1.234.567");
    expect(formatTokens(2_340_000_000)).toBe("2,3B");
    expect(formatPlainNumber(12.5)).toBe("12,5");
  });

  it("takes an explicit format for one call without changing the instance's", () => {
    expect(plainSpaces(formatCents(123456, "USD", "de-DE"))).toBe("1.234,56 $");
    expect(formatCents(123456)).toBe("$1,234.56");
  });

  it("stores the canonical tag and falls back to en-US for a tag it cannot format", () => {
    expect(setNumberFormatLocale("it-it")).toBe("it-IT");
    for (const tag of ["italian", "it_IT", "zz-ZZ", "", undefined, null, 42]) {
      setNumberFormatLocale("it-IT");
      expect(setNumberFormatLocale(tag)).toBe("en-US");
      expect(formatCents(123456)).toBe("$1,234.56");
      expect(formatTokens(1234)).toBe("1.2k");
    }
  });
});

describe("amounts typed into a field", () => {
  it("passes every text through untouched where the decimal sign is a point", () => {
    for (const text of ["1250.50", "1,000", "1.000", " 12 ", "1e3", "", "abc", "-5", "1.250,50"]) {
      expect(parseAmountInput(text)).toBe(text);
    }
    expect(amountInputValue("1250.50")).toBe("1250.50");
    expect(amountInputFormatHint()).toBe("");
    expect(amountInputType()).toBe("number");
  });

  it("reads the comma of it-IT as the decimal sign and refuses a point", () => {
    setNumberFormatLocale("it-IT");
    expect(parseAmountInput("1250,5")).toBe("1250.5");
    expect(parseAmountInput("1250")).toBe("1250");
    expect(parseAmountInput("0,07")).toBe("0.07");
    expect(Number(parseAmountInput("1250,50"))).toBe(1250.5);
    // "1.000" is a thousand to the person and 1 to Number(): refused, never read as 1.
    expect(parseAmountInput("1.000")).toBeNull();
    expect(parseAmountInput("1.250,50")).toBeNull();
    expect(parseAmountInput("1250.50")).toBeNull();
    expect(parseAmountInput("1,250,50")).toBeNull();
    // Whatever else Number() refuses stays refused by it.
    expect(Number(parseAmountInput("1 250,50"))).toBeNaN();
    expect(amountInputValue("1250.50")).toBe("1250,50");
    expect(parseAmountInput(amountInputValue("1250.50"))).toBe("1250.50");
    expect(amountInputFormatHint()).toBe(" Write it like 1250,50, without a thousands separator.");
    expect(amountInputType()).toBe("text");
  });

  it("keeps the point where a format groups with another sign", () => {
    setNumberFormatLocale("de-CH");
    expect(parseAmountInput("1250.50")).toBe("1250.50");
    expect(Number(parseAmountInput("1'250.50"))).toBeNaN();
    expect(amountInputType()).toBe("number");
  });
});
