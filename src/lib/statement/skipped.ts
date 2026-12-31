import { formatMoney, isDecimal } from "$lib/format/money";
import { t } from "$lib/i18n/locale.svelte";
import type { ParsedStatement, SkippedRow } from "./types";

/** Whether the line should have been a transaction. A balance, or something
 *  that has not happened yet, is left out because it was understood. */
export function isUnreadable(row: SkippedRow): boolean {
  return row.reason === "date" || row.reason === "amount";
}

/** Whether these statements had transactions and none could be read. Balance
 *  and future lines alone are not that: they are a period with no transactions. */
export function nothingReadable(statements: ParsedStatement[]): boolean {
  return (
    statements.every((s) => s.transactions.length === 0) &&
    statements.some((s) => s.skipped.some(isUnreadable))
  );
}

/** One ignored line as the review lists it: what identifies it, and why it was
 *  left out. What could not be read shows as the bank wrote it. */
export function describeSkipped(row: SkippedRow): string {
  const reason = t("import.rows_ignored_reason_" + row.reason);
  if ("line" in row) return t("import.rows_ignored_line", { line: row.line, reason });
  const amount = isDecimal(row.amount) ? formatMoney(row.amount) : row.amount;
  const what = [row.date, row.description.trim(), amount].filter(Boolean).join(" · ");
  return `${what || t("import.rows_ignored_blank")}: ${reason}`;
}
