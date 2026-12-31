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
  /** Lines the file has above a header other banks could also write. */
  above?: string[];
  columns: {
    date: string;
    description: string[];
    installment?: string;
    bankId?: string;
    amount?: string;
    inflow?: string;
    outflow?: string;
    direction?: string;
  };
  dateFormat: CsvReading["dateFormat"];
  decimal?: CsvReading["decimal"];
  /** The sign spending has in the `amount` column. */
  spending?: "negative" | "positive";
  payments?: string[];
  /** What the `direction` column says for money in and for money out. */
  direction?: { in: string[]; out: string[] };
  futureLines?: string[];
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

/** The layout this header, under these lines, belongs to. `null` when there is
 *  none, or when the names don't say which column is which. */
export function matchLayout(header: string[], above: string[][] = []): Layout | null {
  const signature = signatureOf(header);
  const linesAbove = above.map((line) => normalizeName(line[0] ?? ""));
  return (
    LAYOUTS.find(
      (l) =>
        signatureOf(l.header) === signature &&
        (l.above ?? []).every((line) => linesAbove.includes(normalizeName(line))) &&
        Object.values(l.columns).flat().every((column) => locate(header, column) !== null),
    ) ?? null
  );
}

/** The layout as the parser takes it, its columns found in this file's header,
 *  which `matchLayout` has checked. */
export function layoutReading(layout: Layout, header: string[]): CsvReading {
  const { name, bank, kind, dateFormat, decimal, payments, direction, futureLines, columns: c } = layout;
  const at = (column: string) => locate(header, column)!;
  const maybe = (column: string | undefined) => (column === undefined ? undefined : at(column));
  return {
    name,
    bank,
    kind,
    dateFormat,
    decimal,
    payments,
    direction,
    futureLines,
    // Nubank's layouts have no `decimal`: rows stored before this check
    // existed must keep the ids they were stored under.
    strictWidth: decimal === undefined ? undefined : header.length,
    invertSign: layout.spending === "positive",
    columns: {
      date: at(c.date),
      description: c.description.map(at),
      installment: maybe(c.installment),
      bankId: maybe(c.bankId),
      amount: maybe(c.amount),
      inflow: maybe(c.inflow),
      outflow: maybe(c.outflow),
      direction: maybe(c.direction),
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

/** Where a column is in this header. The exact name first, then whatever its
 *  case; then the normalized one, but only when it is unambiguous
 *  ("Valor (R$)" and "Valor (US$)" both normalize to "valor"). */
export function locate(header: string[], column: string): number | null {
  const written = header.map((h) => h.replace(/^\uFEFF/, "").trim());
  const exact = written.indexOf(column.trim());
  if (exact >= 0) return exact;
  const anyCase = written.map((h) => h.toLowerCase()).indexOf(column.trim().toLowerCase());
  if (anyCase >= 0) return anyCase;
  const names = header.map(normalizeName);
  const first = names.indexOf(normalizeName(column));
  return first >= 0 && first === names.lastIndexOf(normalizeName(column)) ? first : null;
}
