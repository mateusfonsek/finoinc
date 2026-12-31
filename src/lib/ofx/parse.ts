import { type Bank, isBalanceLine, recognizeBank } from "$lib/banks";
import { isDecimal } from "$lib/format/money";
import { t } from "$lib/i18n/locale.svelte";
import type {
  ParsedAccount,
  ParsedStatement,
  ParsedTransaction,
  SkippedRow,
} from "$lib/statement/types";
import { computeSummary } from "$lib/statement/summary";
import { decodeEntities, type OfxFile, type OfxStatement, readOfx } from "./read";

/** Every account in the file, each as its own statement. Accounts with nothing
 *  to show, not even an ignored line, are left out when another one has some. Empty when the file
 *  holds no statement at all. */
export function parseOfxAccounts(content: string): ParsedStatement[] {
  const file = readOfx(content);
  const statements = file.statements.map((s) => toParsedStatement(file, s));
  const withLines = statements.filter((s) => s.transactions.length > 0 || s.skipped.length > 0);
  return withLines.length > 0 ? withLines : statements.slice(0, 1);
}

/** The first of [`parseOfxAccounts`], for a file known to hold one account. */
export function parseOfx(content: string): ParsedStatement {
  return parseOfxAccounts(content)[0];
}

function toParsedStatement({ org, fid }: OfxFile, statement: OfxStatement): ParsedStatement {
  const { type, bankid, branchid, acctid } = statement;
  const bank = recognizeBank({ bankid, org, fid });
  const account: ParsedAccount = {
    bank: bank?.key ?? "unknown",
    ofxAcctid: acctid,
    ofxBankid: bankid,
    ofxFid: fid,
    displayName: formatDisplayName(bank, branchid, acctid, type),
    type,
  };

  // Some banks reuse one FITID across distinct transactions. Nubank does it
  // within a day (the IOF fee and its purchase); others repeat a constant
  // FITID on every row. Each row still needs an id unique in the file (the
  // keyed `{#each}`, the selection) and the SAME id in every statement that
  // contains it, or re-importing an overlapping statement inserts it twice.
  // So repeats are numbered within their day ("#2", "#3" — what Nubank rows
  // have always been stored as), and a FITID that recurs on other days also
  // carries its date. Lines left out below still count here: the ids of the
  // ones that stay are stored, and must not depend on what is ignored.
  const dated = statement.transactions.map((t) => ({ t, date: writtenDate(t.dtposted) }));
  const daysOf = new Map<string, Set<string>>();
  for (const { t, date } of dated) {
    if (t.fitid) daysOf.set(t.fitid, (daysOf.get(t.fitid) ?? new Set()).add(date));
  }
  const seenThatDay = new Map<string, number>();
  const transactions: ParsedTransaction[] = [];
  const skipped: SkippedRow[] = [];
  for (const { t, date } of dated) {
    const rawFitid = t.fitid || null;
    let fitid = rawFitid;
    if (rawFitid) {
      if (daysOf.get(rawFitid)!.size > 1) fitid = `${rawFitid}#${date}`;
      const dayKey = `${rawFitid}|${date}`;
      const count = seenThatDay.get(dayKey) ?? 0;
      if (count > 0) fitid = `${fitid}#${count + 1}`;
      seenThatDay.set(dayKey, count + 1);
    }
    const amount = parseOfxAmount(t.trnamt ?? "");
    // Decoded once more because some banks escape the text twice.
    const description = decodeEntities((t.memo?.trim() ? t.memo : t.name) ?? "");
    const ignore = (reason: "date" | "amount" | "balance") =>
      skipped.push({
        reason,
        date: date || (t.dtposted ?? "").trim(),
        amount: amount ?? (t.trnamt ?? "").trim(),
        description,
      });
    if (isBalanceLine(bank, description)) ignore("balance");
    else if (!isRealDate(date)) ignore("date");
    else if (amount === null) ignore("amount");
    else transactions.push({ fitid, date, amount, description });
  }

  const summary = computeSummary(transactions);

  return { account, transactions, summary, skipped };
}

/** Raw OFX timestamp (`YYYYMMDDHHmmss...`), or an ISO one, → `YYYY-MM-DD`,
 *  whether or not that day exists. Empty when it is not shaped like a date.
 *  The time zone is ignored: the bank already wrote the local day. */
function writtenDate(raw: string | null): string {
  const m = (raw ?? "").trim().match(/^(\d{4})(-?)(\d{2})\2(\d{2})/);
  return m ? `${m[1]}-${m[3]}-${m[4]}` : "";
}

/** Whether a `YYYY-MM-DD` is on the calendar. Years before 1900 are how some
 *  systems write a date they don't have (`0001-01-01`). */
function isRealDate(iso: string): boolean {
  const day = new Date(`${iso}T00:00:00Z`);
  // An impossible day rolls over to the next month.
  return iso >= "1900" && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(iso);
}

/** The amount with a decimal point and no grouping, its digits untouched:
 *  duplicates are matched on the exact text, so `-50` must stay `-50`.
 *  `null` when it is not an amount.
 *
 *  The last separator is the decimal one, whichever it is (`-1.061.52` is
 *  -1061.52), unless it repeats before a group of three (`1.234.567`). */
function parseOfxAmount(raw: string): string | null {
  // A space may follow the sign or group thousands. Elsewhere it splits two numbers.
  if (/[\d.,]\s+(?!\d{3}(?!\d))[\d.,]/.test(raw)) return null;
  const amount = raw.replace(/\s+/g, "");
  const m = amount.match(/^([+-]?[\d.,]*)([.,])(\d*)$/);
  if (!m) return isDecimal(amount) ? amount : null;
  const [, before, separator, after] = m;
  // Grouping comes in threes: `1.2.3` could be anything.
  if (!/^[+-]?\d*([.,]\d{3})*$/.test(before)) return null;
  const whole = before.replace(/[.,]/g, "");
  const grouped = before.includes(separator) && !before.includes(separator === "." ? "," : ".");
  const plain = grouped && after.length === 3 ? whole + after : `${whole}.${after}`;
  return isDecimal(plain) ? plain : null;
}

function formatDisplayName(
  bank: Bank | null,
  branchid: string | null,
  acctid: string | null,
  type: "checking" | "credit_card",
): string {
  const bankLabel = bank?.name ?? t("import.account_generic");
  if (type === "credit_card") {
    // A card only has ACCTID (a long UUID). Shows "Bank · card · last XXXX".
    const tail = acctid ? acctid.slice(-4) : null;
    const parts = [bankLabel, t("import.account_card")];
    if (tail) parts.push(t("import.account_last4", { v: tail }));
    return parts.join(" · ");
  }
  const parts = [bankLabel];
  if (branchid) parts.push(t("import.account_branch", { v: branchid }));
  if (acctid) parts.push(t("import.account_number", { v: acctid }));
  return parts.join(" · ");
}
