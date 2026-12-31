import type { RefusedCsv } from "./load";
import { renderReport, statementFacts } from "./report";

const FORM = "https://github.com/MateusFonseK/finoinc/issues/new";

/** GitHub answers 414 to an address too long for it, and Windows' own limit is
 *  2,083 characters. Someone signed out gets there through a login address that holds
 *  this one encoded again, which this leaves room for. */
export const MAX_URL = 2000;

/** A request to support the bank of a CSV that was refused: what to show the
 *  user, and the address of a GitHub form filled in with that exact text. */
export async function bankRequest(refused: RefusedCsv, version: string): Promise<{ text: string; url: string }> {
  const lines = renderReport(await statementFacts(refused), version).trimEnd().split("\n");
  // Only column names have no limit, so the longest line has some to spare.
  while (formUrl(lines).length > MAX_URL) {
    const longest = lines.reduce((at, line, i) => (line.length > lines[at].length ? i : at), 0);
    lines[longest] = `${lines[longest].slice(0, -10)}…`;
  }
  return { text: lines.join("\n"), url: formUrl(lines) };
}

function formUrl(lines: string[]): string {
  return `${FORM}?${new URLSearchParams({ template: "bank_check.yml", report: lines.join("\n") })}`;
}
