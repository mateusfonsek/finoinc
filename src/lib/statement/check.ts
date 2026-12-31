import { bankName } from "$lib/banks";
import { formatMoney } from "$lib/format/money";
import { type LoadResult, loadStatement } from "./load";
import { kindText, type LoadFailure } from "./report";

export { renderReport, statementFacts } from "./report";

/** Loads a file the way the app does, for `pnpm bank:check`. */
export async function check(file: File): Promise<LoadResult | LoadFailure> {
  return loadStatement(file, []).catch((error: unknown) => ({ kind: "failed", file, error }));
}

/** What to compare with the bank's app. It has amounts and dates, so it is
 *  never printed together with the report. */
export function renderTotals(loaded: LoadResult | LoadFailure): string {
  const out = ["Only for you, to compare with your bank's app. Do not paste this anywhere.", ""];
  const statements = loaded.kind === "parsed" ? [loaded.parsed, ...(loaded.more ?? [])] : [];
  if (statements.every((s) => s.transactions.length === 0)) out.push("No transactions were read, so there are no totals.");
  else {
    for (const { account, transactions, summary } of statements) {
      out.push(
        `${bankName(account.bank) ?? "Unknown bank"}, ${kindText(account.type)}: ${transactions.length} transactions`,
        ...(summary.earliest ? [`From ${summary.earliest} to ${summary.latest}`] : []),
        `Money in: ${formatMoney(summary.totalIn)}`,
        `Money out: ${formatMoney(summary.totalOut)}`,
        "",
      );
    }
  }
  return out.join("\n").trimEnd() + "\n";
}
