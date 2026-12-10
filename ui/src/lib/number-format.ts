import { DEFAULT_NUMBER_FORMAT_LOCALE, resolveNumberFormatLocale } from "@paperclipai/shared";

/**
 * The number format of the instance (its general settings), as a language tag.
 *
 * The formatting helpers are plain functions called from every screen, so the
 * tag lives here and not in React state: `useInstanceNumberFormat` sets it
 * from the general settings and remounts the routes when it changes.
 */
let locale: string = DEFAULT_NUMBER_FORMAT_LOCALE;
let decimalSign = ".";

export function numberFormatLocale(): string {
  return locale;
}

/** A tag this browser cannot format falls back to the default, not to the browser's language. */
export function setNumberFormatLocale(tag: unknown): string {
  const next = resolveNumberFormatLocale(tag) ?? DEFAULT_NUMBER_FORMAT_LOCALE;
  if (next !== locale) {
    locale = next;
    decimalSign = new Intl.NumberFormat(next).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? ".";
  }
  return locale;
}

/** Thousands are always separated: without it `it-IT` and `es-ES` write 1234,56 next to 12.345,67. */
export const GROUPED: Intl.NumberFormatOptions = { useGrouping: "always" };

/**
 * `value.toFixed(fractionDigits)` in the instance's number format, ungrouped.
 * `toFixed` still does the rounding, so the default format prints what it
 * printed before.
 */
export function formatDecimal(value: number, fractionDigits: number): string {
  return Number(value.toFixed(fractionDigits)).toLocaleString(locale, {
    useGrouping: false,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** `$${value.toFixed(fractionDigits)}` in the instance's number format: run and task costs with sub-cent digits. */
export function formatUsd(value: number, fractionDigits: number): string {
  return Number(value.toFixed(fractionDigits)).toLocaleString(locale, {
    style: "currency",
    currency: "USD",
    useGrouping: false,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** A number as JavaScript prints it (a percentage that arrives as 41.89), ungrouped, with the format's digits and decimal sign. */
export function formatPlainNumber(value: number): string {
  return value.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 20 });
}

/** A plain decimal string ("1250.50") as the text of an amount field: the format's decimal sign, no grouping. */
export function amountInputValue(plain: string): string {
  return decimalSign === "." ? plain : plain.replace(".", decimalSign);
}

/**
 * The text of an amount field as the plain decimal string `Number()` reads, or
 * null when it cannot be read in the instance's number format.
 *
 * Where the decimal sign is a point the text passes through untouched. In any
 * other format a point is refused: "1.000" is a thousand to the person who
 * typed it and 1 to `Number()`, and no grouping is accepted in either format.
 */
export function parseAmountInput(text: string): string | null {
  if (decimalSign === ".") return text;
  if (text.includes(".") || text.indexOf(decimalSign) !== text.lastIndexOf(decimalSign)) return null;
  return text.replace(decimalSign, ".");
}

/**
 * The `type` of an amount field that was a native number field. Such a field
 * reads what is typed in the browser's language, not in the instance's format,
 * so it stays native only where the decimal sign is a point and is a text
 * field read by `parseAmountInput` everywhere else.
 */
export function amountInputType(): "number" | "text" {
  return decimalSign === "." ? "number" : "text";
}

/** What to add to an amount field's error where the decimal sign is not a point; empty otherwise. */
export function amountInputFormatHint(): string {
  return decimalSign === "." ? "" : ` Write it like ${amountInputValue("1250.50")}, without a thousands separator.`;
}
