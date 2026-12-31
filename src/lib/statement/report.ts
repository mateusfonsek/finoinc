import { bankName, bankWithKey } from "$lib/banks";
import { type Layout, LAYOUTS, normalizeName, signatureOf } from "$lib/csv/layouts";
import { CsvEmptyError, csvEncoding } from "$lib/csv/read";
import { ofxEncoding } from "$lib/ofx/normalize";
import { headerOf, safeName } from "./columns";
import { NoReadableTransactionsError } from "./errors";
import { type LoadResult, UnsupportedFileError } from "./load";
import type { ParsedAccount, ParsedStatement, SkippedRow } from "./types";

/** A file `loadStatement` refused, and what it threw. */
export type LoadFailure = { kind: "failed"; file: File; error: unknown };

/**
 * What can be said in public about a statement. Every field is a count, one of
 * a fixed set of words, or text from `bank.json`, except `columns` and
 * `closest.extra`, which hold only names made of known words (see `columns.ts`).
 *
 * This is the whole report: people paste it into public issues trusting that
 * nothing of theirs is in it. Never add text that comes from the file.
 */
export type StatementFacts = {
  file: "ofx" | "csv" | "other";
  encoding: string | null;
  result:
    | "read"
    | "unknown layout"
    /** The columns of `layout`, and no row with a valid `unreadable`. */
    | "unreadable layout"
    | "unreadable transactions"
    | "no rows"
    | "not a statement"
    | "failed";
  accounts: AccountFacts[];
  /** The CSV layout the file has. */
  layout: Layout | null;
  unreadable: "date" | "amount" | null;
  /** The CSV's column names: `null` for one that is not shown, or for all when
   *  no header was recognized. */
  columns: (string | null)[] | null;
  /** How many rows a CSV that was not read has. */
  rows: number | null;
  /** The known layout most like a CSV of an unknown one. */
  closest: { layout: string; missing: string[]; extra: (string | null)[]; sameNames: SameNames } | null;
};

/** Why a CSV with every column name of a layout, and no other, is not of it:
 *  the lines above them are not that bank's, or a name repeats. */
type SameNames = "lines above" | "repeated" | null;

/** What a report says of a layout, all of it from `bank.json`. */
export type LayoutEvidence = Pick<Layout, "id" | "status" | "confirmedOn">;

export type AccountFacts = {
  /** The bank's name in `bank.json`. */
  bank: string | null;
  /** What the file has for a bank code when the bank is not recognized. */
  bankCode: "unknown" | "missing" | null;
  kind: ParsedAccount["type"];
  layout: LayoutEvidence | null;
  read: number;
  incoming: number;
  outgoing: number;
  ignored: Record<SkippedRow["reason"], number>;
};

/** The facts about a file that went through `loadStatement`. */
export async function statementFacts(loaded: LoadResult | LoadFailure): Promise<StatementFacts> {
  const file = /\.ofx$/i.test(loaded.file.name) ? "ofx" : /\.csv$/i.test(loaded.file.name) ? "csv" : "other";
  const facts: StatementFacts = {
    file,
    encoding: null,
    result: "failed",
    accounts: [],
    layout: null,
    unreadable: null,
    columns: null,
    rows: null,
    closest: null,
  };
  if (loaded.kind === "failed") {
    const { error } = loaded;
    if (error instanceof UnsupportedFileError) return { ...facts, result: "not a statement" };
    if (error instanceof CsvEmptyError) return { ...facts, result: "no rows" };
    if (!(error instanceof NoReadableTransactionsError)) return facts;
    facts.result = "unreadable transactions";
    facts.accounts = error.statements.map((s) => accountFacts(s, null));
  }
  const bytes = new Uint8Array(await loaded.file.arrayBuffer());
  facts.encoding = file === "ofx" ? ofxEncoding(bytes) : csvEncoding(bytes);
  if (loaded.kind === "failed") return facts;

  const id = loaded.kind === "parsed" ? loaded.formatId : loaded.seed?.id;
  facts.layout = LAYOUTS.find((l) => l.id === id) ?? null;
  // The layout's own names: the file's may say more in parentheses.
  facts.columns = facts.layout?.header ?? null;
  if (loaded.kind === "parsed") {
    return { ...facts, result: "read", accounts: statementsOf(loaded).map((s) => accountFacts(s, facts.layout)) };
  }
  facts.rows = loaded.table.rows.length;
  if (facts.layout) return { ...facts, result: "unreadable layout", unreadable: loaded.failed ?? null };
  const found = headerOf(loaded.table);
  return {
    ...facts,
    rows: found?.rows ?? facts.rows,
    result: "unknown layout",
    columns: found && found.header.map(safeName),
    closest: found && closestLayout(found.header),
  };
}

/** Every account a file was read into; none when it was not read. */
export function statementsOf(loaded: LoadResult | LoadFailure): ParsedStatement[] {
  return loaded.kind === "parsed" ? [loaded.parsed, ...(loaded.more ?? [])] : [];
}

/** The bank's OFX entry for this kind of account. It says how we know the file,
 *  not how to read it. */
function ofxLayout(bank: string, kind: ParsedAccount["type"]): LayoutEvidence | null {
  const layouts: (LayoutEvidence & { file: string; kind: string })[] = bankWithKey(bank)?.layouts ?? [];
  return layouts.find((l) => l.file === "ofx" && l.kind === kind) ?? null;
}

function accountFacts({ account, transactions, skipped }: ParsedStatement, csvLayout: Layout | null): AccountFacts {
  const bank = bankName(account.bank);
  const outgoing = transactions.filter((t) => Number(t.amount) < 0).length;
  const ignored = { date: 0, amount: 0, balance: 0, future: 0 };
  for (const row of skipped) ignored[row.reason]++;
  return {
    bank,
    bankCode: bank ? null : account.ofxBankid?.trim() ? "unknown" : "missing",
    kind: account.type,
    layout: csvLayout ?? ofxLayout(account.bank, account.type),
    read: transactions.length,
    incoming: transactions.length - outgoing,
    outgoing,
    ignored,
  };
}

/** The layout that shares the most columns, when it is at least half of all
 *  the names in both. */
function closestLayout(header: string[]): StatementFacts["closest"] {
  const names = header.map(normalizeName);
  const [best] = LAYOUTS.map((layout) => {
    const known = layout.header.map(normalizeName);
    const missing = layout.header.filter((_, i) => !names.includes(known[i]));
    const extra = header.filter((_, i) => !known.includes(names[i])).map(safeName);
    const shared = layout.header.length - missing.length;
    return { layout, missing, extra, likeness: shared / (shared + missing.length + extra.length) };
  }).sort((a, b) => b.likeness - a.likeness);
  if (best.likeness < 0.5) return null;
  const { layout, missing, extra } = best;
  const same = missing.length + extra.length === 0;
  const sameNames = !same ? null : signatureOf(header) === signatureOf(layout.header) ? "lines above" : "repeated";
  return { layout: layout.id, missing, extra, sameNames };
}

/** The facts as the text to paste into an issue. */
export function renderReport(facts: StatementFacts, version: string): string {
  const { accounts, layout, columns, closest } = facts;
  const out = [`Finoinc ${version}, ${facts.file === "other" ? "neither OFX nor CSV" : `${facts.file.toUpperCase()} statement`}`];
  out.push(`Result: ${resultText(facts)}`);
  if (facts.encoding) out.push(`Encoding: ${facts.encoding}`);
  if (facts.file === "csv" && facts.encoding) {
    out.push(`Columns${layout ? ", as the layout names them" : ""}: ${columns ? joinNames(columns) : "no header recognized, so nothing of it is shown"}`);
  }
  if (closest) {
    out.push(`Closest layout: ${closest.layout}`);
    if (closest.missing.length > 0) out.push(`Missing from this file: ${closest.missing.join(" | ")}`);
    if (closest.extra.length > 0) out.push(`Only in this file: ${joinNames(closest.extra)}`);
    if (closest.sameNames === "lines above") {
      out.push("The columns are the same, but the lines above them are not the ones that bank writes");
    }
    if (closest.sameNames === "repeated") out.push("The columns have the same names, but some repeat");
  }
  if (facts.rows !== null && layout) {
    out.push(`Bank: ${bankName(layout.bank)}`, `Account: ${kindText(layout.kind)}`, `Layout: ${layoutText(layout)}`);
    out.push(`Read: 0 of ${facts.rows} rows`);
  } else if (facts.rows !== null) out.push(`Rows: ${facts.rows}`);
  accounts.forEach((a, i) => {
    const code = a.bankCode === "missing" ? "the file has no bank code" : "the file has a bank code, and no known bank uses it";
    out.push(`Bank: ${a.bank ?? `not recognized (${code})`}`);
    out.push(`Account${accounts.length > 1 ? ` ${i + 1} of ${accounts.length}` : ""}: ${kindText(a.kind)}`);
    if (a.layout) out.push(`Layout: ${layoutText(a.layout)}`);
    out.push(`Read: ${a.read} (incoming ${a.incoming}, outgoing ${a.outgoing})`);
    out.push(`Ignored: ${ignoredText(a.ignored)}`);
  });
  return out.join("\n") + "\n";
}

export function kindText(kind: AccountFacts["kind"]): string {
  return kind === "credit_card" ? "card" : "checking";
}

function joinNames(columns: (string | null)[]): string {
  return columns.map((c) => c ?? "(not shown)").join(" | ");
}

function layoutText({ id, status, confirmedOn }: LayoutEvidence): string {
  return `${id}, ${status}${confirmedOn ? ` on ${confirmedOn}` : ""}`;
}

const REASONS: Record<SkippedRow["reason"], string> = {
  date: "unreadable date",
  amount: "unreadable amount",
  balance: "balance",
  future: "future",
};

function ignoredText(ignored: AccountFacts["ignored"]): string {
  const reasons = (Object.keys(REASONS) as SkippedRow["reason"][]).filter((r) => ignored[r] > 0);
  const total = reasons.reduce((sum, r) => sum + ignored[r], 0);
  return total === 0 ? "0" : `${total} (${reasons.map((r) => `${REASONS[r]} ${ignored[r]}`).join(", ")})`;
}

function resultText(facts: StatementFacts): string {
  switch (facts.result) {
    case "read": {
      const unread = facts.accounts.reduce((sum, a) => sum + a.ignored.date + a.ignored.amount, 0);
      const empty = facts.accounts.every((a) => a.read === 0);
      const but = empty ? ", but it has no transactions" : unread > 0 ? `, but ${unread} line${unread > 1 ? "s" : ""} could not be read` : "";
      const known = [...new Set(facts.accounts.map((a) => a.layout?.id))];
      if (!known.includes(undefined)) return `matches the known layout ${known.join(" and ")}${but}`;
      return facts.accounts.every((a) => a.bank)
        ? `read, from a bank Finoinc knows${but}`
        : `read, but Finoinc does not know the bank${but}`;
    }
    case "unknown layout":
      return "not a known layout";
    case "unreadable layout":
      return `has the columns of ${facts.layout!.id}, but no transaction has ${
        facts.unreadable === "date" ? `a date written as ${facts.layout!.dateFormat}` : "an amount in the place and the form it expects"
      }`;
    case "unreadable transactions":
      return "none of its transactions could be read";
    case "no rows":
      return "no rows found";
    case "not a statement":
      return facts.file === "other" ? "not an .ofx or .csv file" : "not a statement: no account or transaction in it";
    case "failed":
      return "Finoinc failed on this file. The error is not shown because it may quote the file";
  }
}
