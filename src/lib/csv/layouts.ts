import { BANKS } from "$lib/banks";
import type { CsvReading } from "./parse";

/** One entry of `layouts` in a `bank.json`: how to recognize and read one CSV
 *  the bank exports. Columns are named as in `header`. Every field is
 *  documented in `countries/BR/banks/README.md`. */
export type LayoutData = {
  /** Never changes: the account a layout imports into is stored under it. */
  id: string;
  file: "csv";
  kind: CsvReading["kind"];
  header: string[];
  columns: {
    date: string;
    description: string[];
    installment?: string;
    bankId?: string;
    amount?: string;
    inflow?: string;
    outflow?: string;
  };
  dateFormat: CsvReading["dateFormat"];
  decimal?: CsvReading["decimal"];
  /** The sign spending has in the `amount` column. */
  spending?: "negative" | "positive";
  payments?: string[];
  status: "from public examples" | "confirmed";
  sources: string[];
  confirmedOn?: string;
};

export type Layout = LayoutData & { bank: string; name: string };

export const LAYOUTS: Layout[] = BANKS.flatMap((bank) =>
  (bank.layouts ?? []).map((layout) => ({
    ...layout,
    bank: bank.key,
    name: `${bank.name} — ${layout.kind === "credit_card" ? "cartão" : "conta"}`,
  })),
);

/** The layout this header belongs to, or `null`. */
export function matchLayout(header: string[]): Layout | null {
  const signature = signatureOf(header);
  return LAYOUTS.find((l) => signatureOf(l.header) === signature) ?? null;
}

/** The layout as the parser takes it, its columns found in this file's header. */
export function layoutReading(layout: Layout, header: string[]): CsvReading {
  const { name, bank, kind, dateFormat, decimal, payments, columns: c } = layout;
  const at = (column: string) => locate(header, column) ?? layout.header.indexOf(column);
  const maybe = (column: string | undefined) => (column === undefined ? undefined : at(column));
  return {
    name,
    bank,
    kind,
    dateFormat,
    decimal,
    payments,
    invertSign: layout.spending === "positive",
    columns: {
      date: at(c.date),
      description: c.description.map(at),
      installment: maybe(c.installment),
      bankId: maybe(c.bankId),
      amount: maybe(c.amount),
      inflow: maybe(c.inflow),
      outflow: maybe(c.outflow),
    },
  };
}

/** A header name reduced to what identifies it: no BOM, accents, case,
 *  units in parentheses or punctuation. */
export function normalizeName(name: string): string {
  return name
    .replace(/^\uFEFF/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Identifies a CSV layout by its column names, in any order. Empty names
 *  (a trailing delimiter Excel adds) are left out. */
export function signatureOf(header: string[]): string {
  return header
    .map(normalizeName)
    .filter((n) => n !== "")
    .sort()
    .join("|");
}

/** Where a column is in this header. The exact name first; then the
 *  normalized one, but only when it is unambiguous ("Valor (R$)" and
 *  "Valor (US$)" both normalize to "valor"). */
export function locate(header: string[], column: string): number | null {
  const exact = header.findIndex((h) => h.replace(/^\uFEFF/, "").trim() === column.trim());
  if (exact >= 0) return exact;
  const names = header.map(normalizeName);
  const first = names.indexOf(normalizeName(column));
  return first >= 0 && first === names.lastIndexOf(normalizeName(column)) ? first : null;
}
