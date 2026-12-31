import { t } from "$lib/i18n/locale.svelte";
import type {
  ParsedAccount,
  ParsedStatement,
  ParsedTransaction,
} from "$lib/statement/types";
import { computeSummary } from "$lib/statement/summary";
import { decodeEntities, type OfxFile, type OfxStatement, readOfx } from "./read";

/** Every account in the file, each as its own statement. Accounts without
 *  transactions are left out when another one has some. Throws when the file
 *  holds no statement at all. */
export function parseOfxAccounts(content: string): ParsedStatement[] {
  const file = readOfx(content);
  if (file.statements.length === 0) throw new Error("No OFX statement found in this file.");
  const statements = file.statements.map((s) => toParsedStatement(file, s));
  const moved = statements.filter((s) => s.transactions.length > 0);
  return moved.length > 0 ? moved : statements.slice(0, 1);
}

/** The file's first statement, for a file known to hold one. */
export function parseOfx(content: string): ParsedStatement {
  return parseOfxAccounts(content)[0];
}

function toParsedStatement({ org, fid }: OfxFile, statement: OfxStatement): ParsedStatement {
  const { type, bankid, branchid, acctid } = statement;
  const bank = detectBank({ fid, org, bankid });
  const account: ParsedAccount = {
    bank,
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
  // carries its date.
  const dated = statement.transactions.map((t) => ({ t, date: parseOfxDate(t.dtposted ?? "") }));
  const daysOf = new Map<string, Set<string>>();
  for (const { t, date } of dated) {
    if (t.fitid) daysOf.set(t.fitid, (daysOf.get(t.fitid) ?? new Set()).add(date));
  }
  const seenThatDay = new Map<string, number>();
  const transactions: ParsedTransaction[] = dated.map(({ t, date }) => {
    const rawFitid = t.fitid || null;
    let fitid = rawFitid;
    if (rawFitid) {
      if (daysOf.get(rawFitid)!.size > 1) fitid = `${rawFitid}#${date}`;
      const dayKey = `${rawFitid}|${date}`;
      const count = seenThatDay.get(dayKey) ?? 0;
      if (count > 0) fitid = `${fitid}#${count + 1}`;
      seenThatDay.set(dayKey, count + 1);
    }
    return {
      fitid,
      date,
      amount: parseOfxAmount(t.trnamt ?? "0"),
      // Decoded once more because some banks escape the text twice.
      description: decodeEntities((t.memo?.trim() ? t.memo : t.name) ?? ""),
    };
  });

  const summary = computeSummary(transactions);

  return { account, transactions, summary };
}

/** Raw OFX timestamp (`YYYYMMDDHHmmss...`), or an ISO one, → `YYYY-MM-DD`.
 *  The time zone is ignored: the bank already wrote the local day. */
function parseOfxDate(raw: string): string {
  const m = raw.trim().match(/^(\d{4})(-?)(\d{2})\2(\d{2})/);
  return m ? `${m[1]}-${m[3]}-${m[4]}` : "";
}

/** The amount with a decimal point and no grouping, its digits untouched:
 *  duplicates are matched on the exact text, so `-50` must stay `-50`.
 *
 *  The last separator is the decimal one, whichever it is (`-1.061.52` is
 *  -1061.52), unless it repeats before a group of three (`1.234.567`). */
function parseOfxAmount(raw: string): string {
  const amount = raw.replace(/\s+/g, "");
  const m = amount.match(/^([+-]?[\d.,]*)([.,])(\d*)$/);
  if (!m) return amount;
  const [, before, separator, after] = m;
  const whole = before.replace(/[.,]/g, "");
  const grouped = before.includes(separator) && !before.includes(separator === "." ? "," : ".");
  return grouped && after.length === 3 ? whole + after : `${whole}.${after}`;
}

function detectBank(meta: {
  fid: string | null;
  org: string | null;
  bankid: string | null;
}): string {
  const fingerprint = [meta.fid, meta.org, meta.bankid]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (/itau|341/.test(fingerprint)) return "itau";
  if (/bradesco|237/.test(fingerprint)) return "bradesco";
  if (/nubank|260|nu pagamentos|nu_pagamentos/.test(fingerprint)) return "nubank";
  if (/santander|033/.test(fingerprint)) return "santander";
  if (/inter|077/.test(fingerprint)) return "inter";
  if (/c6\b|c6 bank|336/.test(fingerprint)) return "c6";
  return "unknown";
}

function formatDisplayName(
  bank: string,
  branchid: string | null,
  acctid: string | null,
  type: "checking" | "credit_card",
): string {
  const bankLabel = bank === "unknown" ? t("import.account_generic") : capitalize(bank);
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

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

