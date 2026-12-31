import { txKeyString } from "$lib/api/transactions";
import type { ParsedTransaction } from "./types";

/**
 * What tells a row of a statement from the others: the id, date and amount the
 * database keeps one row for. The id alone does not, because a Nubank CSV may
 * give a refund the id of its purchase. `null` for a row with no id.
 */
export function rowKey(t: ParsedTransaction): string | null {
  return t.fitid ? txKeyString({ ofx_fitid: t.fitid, date: t.date, amount: t.amount }) : null;
}

export function rowKeys(txs: ParsedTransaction[]): Set<string> {
  return new Set(txs.map(rowKey).filter((k) => k !== null));
}

/** The positions of rows with the key of an earlier one. The database keeps
 *  only the first, so the review has to say these are left out. */
export function repeatedRows(txs: ParsedTransaction[]): Set<number> {
  const seen = new Set<string>();
  const repeated = new Set<number>();
  for (const [i, t] of txs.entries()) {
    const key = rowKey(t);
    if (key === null) continue;
    if (seen.has(key)) repeated.add(i);
    seen.add(key);
  }
  return repeated;
}
