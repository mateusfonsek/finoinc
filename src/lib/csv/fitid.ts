import type { ParsedTransaction } from "$lib/statement/types";

/**
 * Gives every row the bank left without an id one derived from what it says,
 * so the database's `UNIQUE(account_id, ofx_fitid, date, amount)` skips it
 * when the same statement, or an overlapping period, comes in again. Rows that
 * have an id are returned as they are.
 *
 * `#n` counts identical rows within one account's statement: two equal Uber rides on the
 * same day stay two, and re-importing the file produces the same `#1`, `#2`.
 * It can't tell apart identical rows that never share a statement, such as two
 * equal purchases on a card's closing day, one on each bill: both are `#1`, and
 * the second reads as already imported.
 *
 * The date is part of the id, so a row whose date the bank moves comes in as a
 * new one, with no warning: with no id from the bank, nothing tells it from the
 * same bus fare paid the next day.
 *
 * These ids are stored, so their form can never change. OFX rows get `csv:`
 * too: a transaction written the same way in both files is then the same one,
 * whichever comes in first.
 */
export async function withSyntheticFitids(txs: ParsedTransaction[]): Promise<ParsedTransaction[]> {
  const seen = new Map<string, number>();
  return Promise.all(
    txs.map(async (t) => {
      if (t.fitid) return t;
      const key = `${t.date}|${t.amount}|${t.description.replace(/\s+/g, " ").trim().toUpperCase()}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { ...t, fitid: `csv:${await sha256Hex16(key)}#${n}` };
    }),
  );
}

async function sha256Hex16(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}
