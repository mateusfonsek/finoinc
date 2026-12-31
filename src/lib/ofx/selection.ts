import type { NewTransaction } from "$lib/bindings";
import { repeatedRows, rowKey } from "$lib/statement/key";
import type { ParsedTransaction } from "$lib/statement/types";
import { detectReversalPairs, type ReversalInfo, type ReversalPhase } from "./reversals";

/** What Import pre-selects: everything except rows already in the database,
 *  reversal pairs that cancel out inside this statement and rows that probably
 *  repeat one stored under another id (`probable`). Probable rows stay visible
 *  and can be re-selected. Every set and map is keyed by `rowKey`. */
export function planImport(
  txs: ParsedTransaction[],
  duplicateKeys: Set<string>,
  phases: ReversalPhase[],
  probable: Set<string> = new Set(),
): { reversals: Map<string, ReversalInfo>; selected: Set<string>; probable: Set<string> } {
  const isIn = (keys: Set<string>) => (t: ParsedTransaction) => keys.has(rowKey(t) ?? "");
  const isDuplicate = isIn(duplicateKeys);
  const isProbable = isIn(probable);
  // Pairing runs on new rows only: a refund whose purchase came in with an
  // earlier statement has nothing left to cancel against, so it must import.
  const fresh = txs.filter((t) => !isDuplicate(t));
  const reversals = detectReversalPairs(fresh.filter((t) => !isProbable(t)), phases);
  const keysOf = (rows: ParsedTransaction[]) => new Set(rows.map(rowKey).filter((k) => k !== null));
  return {
    reversals,
    selected: keysOf(fresh.filter((t) => !isProbable(t) && !reversals.has(rowKey(t) ?? ""))),
    probable: keysOf(fresh.filter(isProbable)),
  };
}

/** The rows to store for a selection of `rowKey`s. Of rows with the same key
 *  only the first goes, as the review says. */
export function rowsToImport(txs: ParsedTransaction[], selected: Set<string>): NewTransaction[] {
  const repeated = repeatedRows(txs);
  return txs
    .filter((t, i) => !repeated.has(i) && selected.has(rowKey(t) ?? ""))
    .map((t) => ({ date: t.date, amount: t.amount, description: t.description, ofx_fitid: t.fitid }));
}
