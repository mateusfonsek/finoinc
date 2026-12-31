import { country } from "$lib/country";

const formatter = new Intl.NumberFormat(country.currency.locale, {
  style: "currency",
  currency: country.currency.code,
});

export function formatMoney(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) {
    throw new Error(`invalid amount: ${amount}`);
  }
  return formatter.format(n);
}

/** A plain decimal: a sign, digits and at most one point. */
export function isDecimal(text: string): boolean {
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text);
}
