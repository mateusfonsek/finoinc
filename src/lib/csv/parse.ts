import { normalizeTransactionText } from "$lib/ofx/normalize";
import { computeSummary } from "$lib/statement/summary";
import type { ParsedStatement, ParsedTransaction, SkippedRow } from "$lib/statement/types";
import { uniqueIds } from "$lib/statement/ids";
import { isUnreadable } from "$lib/statement/skipped";
import { bankWithKey, isBalanceLine, words } from "$lib/banks";
import type { CsvTable } from "./read";

/** How to read a CSV's rows. Columns are indexes into the header. */
export type CsvReading = {
  name: string;
  bank: string | null;
  kind: "checking" | "credit_card";
  columns: {
    date: number;
    /** Several are joined, in this order. */
    description: number | number[];
    /** Holds `3/12` when the row is one installment of a purchase. */
    installment?: number;
    amount?: number;
    inflow?: number;
    outflow?: number;
    bankId?: number;
    /** Says whether the money came in or went out. */
    direction?: number;
  };
  dateFormat: "dd/mm/yyyy" | "dd-mm-yyyy" | "yyyy-mm-dd" | "mm/dd/yyyy";
  /** The decimal mark every amount uses, or `either`. Without it, each amount
   *  is guessed. */
  decimal?: "," | "." | "either";
  /** Card bills list purchases as positive; flip them to spending. */
  invertSign: boolean;
  /** Descriptions of a card bill's payment: money in, whatever its sign. */
  payments?: string[];
  /** What the `direction` column says for money in and for money out. */
  direction?: { in: string[]; out: string[] };
  /** Descriptions of what has not happened yet. */
  futureLines?: string[];
  /** How many columns a row may have. In one with more, an unquoted delimiter
   *  pushed the amounts out of place. */
  strictWidth?: number;
};

/** No row parsed: the mapping is wrong, and `column` says where. */
export class CsvMappingError extends Error {
  readonly column: "date" | "amount";

  constructor(column: "date" | "amount") {
    super(`no row has a valid ${column}`);
    this.name = "CsvMappingError";
    this.column = column;
  }
}

/**
 * A money string as a plain decimal (`"-1234.56"`). Accepts `R$`, Brazilian
 * and US grouping and accounting parentheses. With both `.` and `,` the
 * rightmost is the decimal mark; a single `.` alone is decimal too, because
 * banks that use `.` for thousands also print cents with `,` — except in
 * `R$ 1.234`, which is written the Brazilian way and has no cents.
 *
 * `decimal` says which mark the file uses. Then nothing is guessed, and an
 * amount written another way is refused instead of read a hundred times off.
 * With `either`, so is one that both marks could explain (`1.234`).
 */
export function parseAmount(raw: string, decimal?: CsvReading["decimal"]): string | null {
  if (decimal === "either") {
    return /^\D*\d{1,3}[.,]\d{3}\D*$/.test(raw) ? null : (parseAmount(raw, ",") ?? parseAmount(raw, "."));
  }
  let s = raw.replace(/R\$/gi, "").replace(/\s/g, "");
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  if (decimal) {
    const group = decimal === "," ? "." : ",";
    if (!new RegExp(`^(\\d+|\\d{1,3}(\\${group}\\d{3})+)(\\${decimal}\\d{1,2})?$`).test(s)) return null;
    s = s.replaceAll(group, "").replace(",", ".");
  } else if (/R\$/i.test(raw) && /^[1-9]\d{0,2}\.\d{3}$/.test(s)) {
    s = s.replace(".", "");
  }

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let intPart: string;
  let decPart = "";
  if (lastDot >= 0 && lastComma >= 0) {
    const mark = Math.max(lastDot, lastComma);
    intPart = s.slice(0, mark).replace(/[.,]/g, "");
    decPart = s.slice(mark + 1);
  } else if (lastComma >= 0) {
    if (s.indexOf(",") !== lastComma) return null;
    [intPart, decPart] = s.split(",");
  } else if (lastDot >= 0 && s.indexOf(".") === lastDot) {
    [intPart, decPart] = s.split(".");
  } else {
    intPart = s.replace(/\./g, "");
  }
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(decPart)) return null;
  const decimals = decPart.padEnd(2, "0");
  const whole = intPart.replace(/^0+(?=\d)/, "") || "0";
  const value = `${whole}.${decimals}`;
  return negative && /[1-9]/.test(value) ? `-${value}` : value;
}

/** A date in one of the formats banks use, as ISO `YYYY-MM-DD`. */
export function parseDate(raw: string, fmt: CsvReading["dateFormat"]): string | null {
  const s = raw.trim();
  const m =
    fmt === "yyyy-mm-dd"
      ? s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
      : s.match(fmt === "dd-mm-yyyy" ? /^(\d{1,2})-(\d{1,2})-(\d{4})/ : /^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const [y, mo, d] =
    fmt === "yyyy-mm-dd" ? [m[1], m[2], m[3]] : fmt === "mm/dd/yyyy" ? [m[3], m[1], m[2]] : [m[3], m[2], m[1]];
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) return null;
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

function negate(amount: string): string {
  if (amount.startsWith("-")) return amount.slice(1);
  return /[1-9]/.test(amount) ? `-${amount}` : amount;
}

/** A split column's value: `null` when the cell says nothing (empty, `-`,
 *  zero), so the other column decides. */
function sideAmount(raw: string, decimal: CsvReading["decimal"]): string | null {
  const v = parseAmount(raw, decimal);
  return v === null || !/[1-9]/.test(v) ? null : v.replace(/^-/, "");
}

function rowAmount(row: string[], f: CsvReading): string | null {
  const c = f.columns;
  let amount: string | null;
  if (c.amount !== undefined) {
    amount = parseAmount(row[c.amount] ?? "", f.decimal);
  } else {
    // Banks with Crédito/Débito columns fill the unused side with "", "-" or
    // "0,00". Whatever is left is inflow minus outflow.
    const cell = (i: number | undefined) => (i === undefined ? "" : (row[i] ?? "").trim());
    // A number that can't be read must not leave the other side to stand alone.
    if ([cell(c.inflow), cell(c.outflow)].some((v) => /\d/.test(v) && parseAmount(v, f.decimal) === null)) return null;
    // Its sign would be dropped, and money out would become income.
    if (f.decimal && /^\D*-/.test(cell(c.inflow)) && sideAmount(cell(c.inflow), f.decimal) !== null) return null;
    const inflow = sideAmount(cell(c.inflow), f.decimal);
    const outflow = sideAmount(cell(c.outflow), f.decimal);
    if (inflow === null && outflow === null) {
      const zero = [cell(c.inflow), cell(c.outflow)].some((v) => parseAmount(v, f.decimal) !== null);
      amount = zero ? "0.00" : null;
    } else if (outflow === null) amount = inflow;
    else if (inflow === null) amount = negate(outflow);
    else {
      const cents = Math.round(Number(inflow) * 100) - Math.round(Number(outflow) * 100);
      amount = (cents / 100).toFixed(2);
    }
  }
  if (amount !== null && f.invertSign) amount = negate(amount);
  return amount;
}

/** The row's amount with the sign the `direction` column gives it: banks may
 *  write money out unsigned there. `null` when that column says neither, or
 *  says money in for a negative amount. */
function directed(amount: string, row: string[], f: CsvReading): string | null {
  if (!f.direction || f.columns.direction === undefined) return amount;
  const says = words(row[f.columns.direction] ?? "");
  if (f.direction.out.some((w) => words(w) === says)) return amount.startsWith("-") ? amount : negate(amount);
  return f.direction.in.some((w) => words(w) === says) && !amount.startsWith("-") ? amount : null;
}

/**
 * The kind of movement comes before the merchant (`Compra no débito - LOJA`):
 * rules look for the merchant anywhere, while grouping and reversals read the
 * start. A part the next one opens with is said only once.
 *
 * Part of what a row is stored under: changing how a description is put
 * together brings every row already imported in again.
 */
function rowDescription(row: string[], f: CsvReading): string {
  const parts = [f.columns.description].flat().map((i) => normalizeTransactionText(row[i] ?? "")).filter((p) => p !== "");
  return parts.filter((p, i) => !(i + 1 < parts.length && words(parts[i + 1]).startsWith(words(p)))).join(" - ");
}

/** ` - Parcela 3/12`, or nothing. Every bill repeats the date of the purchase,
 *  so without it the next installment would look like the same row. */
function rowInstallment(row: string[], f: CsvReading): string {
  const i = f.columns.installment;
  const m = i === undefined ? null : (row[i] ?? "").match(/(\d+)\s*\/\s*(\d+)/);
  return m ? ` - Parcela ${Number(m[1])}/${Number(m[2])}` : "";
}

/**
 * Turns a CSV into the statement the import preview reads. A row without a
 * valid date or amount is left out and reported, never fatal — unless every row
 * fails, which means the mapping itself is wrong. So are balance lines and what
 * has not happened yet, which alone make a statement with no transactions.
 */
export function parseCsv(table: CsvTable, reading: CsvReading): ParsedStatement {
  const transactions: ParsedTransaction[] = [];
  const skipped: SkippedRow[] = [];
  const bank = bankWithKey(reading.bank);
  const payments = (reading.payments ?? []).map(words);
  const futureLines = (reading.futureLines ?? []).map(words);
  const { columns, strictWidth } = reading;
  const cell = (row: string[], i: number | undefined) => (i === undefined ? "" : (row[i] ?? "").trim());
  const rows = table.rows.map((row) => ({
    row,
    date: parseDate(cell(row, columns.date), reading.dateFormat),
    id: cell(row, columns.bankId) || null,
  }));
  const ids =
    strictWidth === undefined
      ? rows.map((r) => r.id)
      : uniqueIds(rows.map(({ row, date, id }) => ({ id, date: date ?? cell(row, columns.date) })));
  let anyDate = false;
  let inFuture = false;
  for (const [i, { row, date }] of rows.entries()) {
    const line = table.preamble + 2 + i;
    const written = cell(row, columns.date);
    const description = rowDescription(row, reading);
    const misplaced = strictWidth !== undefined && row.slice(strictWidth).some((v) => v.trim() !== "");
    const read = misplaced ? null : rowAmount(row, reading);

    // A line with nothing but a title has it in the first column.
    const title = description === "" && !date;
    const what = title ? written : description;
    const leaveOut = (reason: "balance" | "future") =>
      skipped.push({
        date: title ? "" : (date ?? written),
        amount: read ?? cell(row, columns.amount),
        description: what,
        reason,
      });
    if (isBalanceLine(bank, what)) {
      leaveOut("balance");
      continue;
    }
    const future = futureLines.includes(words(what));
    // With no date it is the title of the lines below it.
    if (future && !date) inFuture = true;
    if (future || inFuture) {
      leaveOut("future");
      continue;
    }

    if (!date) {
      skipped.push({ line, reason: "date" });
      continue;
    }
    anyDate = true;
    let amount = read === null ? null : directed(read, row, reading);
    if (amount === null) {
      skipped.push({ line, reason: "amount" });
      continue;
    }
    if (payments.includes(words(description))) amount = amount.replace("-", "");
    transactions.push({
      fitid: ids[i],
      date,
      amount,
      description: description + rowInstallment(row, reading),
    });
  }
  if (transactions.length === 0 && (skipped.length === 0 || skipped.some(isUnreadable))) {
    throw new CsvMappingError(anyDate ? "amount" : "date");
  }
  return {
    account: {
      bank: reading.bank ?? "unknown",
      ofxAcctid: null,
      ofxBankid: null,
      ofxFid: null,
      displayName: reading.name,
      type: reading.kind,
    },
    transactions,
    summary: computeSummary(transactions),
    skipped,
  };
}
