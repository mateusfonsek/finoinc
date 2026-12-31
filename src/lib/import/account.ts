import { bankName } from "$lib/banks";
import type { Account, NewAccount } from "$lib/bindings";
import { t } from "$lib/i18n/locale.svelte";
import type { ParsedStatement } from "$lib/statement/types";

/** Where a statement goes: an account that exists, or one that is only
 *  created when the user imports. */
export type AccountTarget = { account: Account } | { create: NewAccount };

/** What the user picked: an account that exists, or a name for a new one. */
export type AccountChoice = { accountId: number } | { newName: string };

/** Either where to import, or what to ask: which account a statement with no
 *  account number is for, or whether a numbered one is from one of `askSame`. */
export type AccountResolution = AccountTarget | { ask: true } | { askSame: Account[] };

type Writes = {
  createOrGetAccount: (input: NewAccount) => Promise<Account>;
  fillAccountNumber: (accountId: number, number: string) => Promise<unknown>;
  fillAccountBank: (accountId: number, bank: string) => Promise<unknown>;
};

/**
 * Finds where a statement goes, without writing anything. An OFX usually gives
 * its account's number (`ACCTID`), but an account made without one can't be
 * found by it, so the user is asked whether it is one of those. A CSV, and an
 * OFX that leaves the number out, go to the only account of their bank and
 * kind, or to a new one when there is none. Transactions in the wrong account
 * are worse than a question, so the user is asked when there are several, when
 * the bank of the account or of the statement is not known (it may be this very
 * one), when the file has another account that could go there too, when another
 * account was stored with a blank number, and before creating one when any other
 * account has neither bank nor number: a CSV mapped by hand made it, maybe as
 * the wrong kind.
 */
export function resolveAccount(parsed: ParsedStatement, accounts: Account[]): AccountResolution {
  const { ofxAcctid, type, mayHaveTwin } = parsed.account;
  if (ofxAcctid !== null) {
    const found = accounts.find((a) => a.ofx_acctid === ofxAcctid);
    if (found) return { account: found };
    const same = maybeOf(parsed, accounts).filter((a) => a.ofx_acctid === null);
    return same.length > 0 ? { askSame: same } : separateAccount(parsed);
  }

  const bank = knownBank(parsed);
  const candidates = bank === null ? accounts.filter((a) => a.kind === type) : maybeOf(parsed, accounts);
  const [only] = candidates;
  const inDoubt = bank === null || mayHaveTwin || only?.bank === null;
  if (candidates.length > 1 || (only && inDoubt)) return { ask: true };
  // A blank number was once stored as one, shared by files of any bank and kind.
  if (accounts.some((a) => a !== only && a.ofx_acctid?.trim() === "")) return { ask: true };
  if (!only && accounts.some((a) => a.bank === null && a.ofx_acctid === null)) return { ask: true };
  return only ? { account: only } : { create: newAccount(suggestedName(parsed, accounts), parsed) };
}

/** The accounts a statement may be from: of its kind and bank. One with no known
 *  bank counts too: it may be this very one. */
function maybeOf(parsed: ParsedStatement, accounts: Account[]): Account[] {
  const bank = knownBank(parsed);
  return accounts.filter((a) => a.kind === parsed.account.type && (a.bank === null || a.bank === bank));
}

/** An account of its own for a numbered OFX, named after what the file says. Its
 *  number is what keeps the question from coming back. */
export function separateAccount(parsed: ParsedStatement): AccountTarget {
  return { create: newAccount(parsed.account.displayName, parsed) };
}

/** Whether importing gives an existing account the number in the file. */
export function recordsNumber(target: AccountTarget, parsed: ParsedStatement): boolean {
  return "account" in target && target.account.ofx_acctid === null && parsed.account.ofxAcctid !== null;
}

/** The bank's key, or `null` when the statement doesn't tell. */
function knownBank(parsed: ParsedStatement): string | null {
  return parsed.account.bank === "unknown" ? null : parsed.account.bank;
}

function newAccount(name: string, parsed: ParsedStatement): NewAccount {
  const { ofxAcctid, type } = parsed.account;
  return { name, bank: knownBank(parsed), ofx_acctid: ofxAcctid, kind: type };
}

/** The name offered for the new account of a statement with no account number,
 *  with a count when an account already has it. */
export function suggestedName(parsed: ParsedStatement, accounts: Account[]): string {
  const { bank, type } = parsed.account;
  const known = bankName(bank);
  const kind = t(type === "credit_card" ? "import.account_card" : "import.account_checking");
  const generic = t("import.account_generic");
  // "Account · account" says nothing twice.
  const name = known || type === "credit_card" ? `${known ?? generic} · ${kind}` : generic;
  let free = name;
  for (let n = 2; isTaken(free, accounts); n++) free = `${name} ${n}`;
  return free;
}

/** Whether an account already goes by this name. The database allows two, but
 *  the user could not tell them apart. */
export function isTaken(name: string, accounts: Account[]): boolean {
  const plain = (s: string) => s.trim().toLocaleLowerCase();
  return accounts.some((a) => plain(a.name) === plain(name));
}

/** Where the statement goes after the user picked, or `null` when the account
 *  is not in the list. */
export function chosenTarget(choice: AccountChoice, accounts: Account[], parsed: ParsedStatement): AccountTarget | null {
  if ("newName" in choice) return { create: newAccount(choice.newName, parsed) };
  const account = accounts.find((a) => a.id === choice.accountId);
  return account ? { account } : null;
}

export function targetName(target: AccountTarget): string {
  return "account" in target ? target.account.name : target.create.name;
}

/** The account to import into, created or given its number now if needed. */
export async function ensureAccount(
  target: AccountTarget,
  parsed: ParsedStatement,
  deps: Pick<Writes, "createOrGetAccount" | "fillAccountNumber">,
): Promise<Account> {
  if ("create" in target) return deps.createOrGetAccount(target.create);
  // Found by its number, and given the bank an older version did not know.
  const { ofxAcctid } = parsed.account;
  if (ofxAcctid !== null) {
    if (recordsNumber(target, parsed)) await deps.fillAccountNumber(target.account.id, ofxAcctid);
    return deps.createOrGetAccount(newAccount(parsed.account.displayName, parsed));
  }
  return target.account;
}

/** After a statement with no number went into an account of its kind with no
 *  known bank: it is this one, so the next may go there without asking. */
export async function recordBank(
  account: Account,
  parsed: ParsedStatement,
  deps: Pick<Writes, "fillAccountBank">,
): Promise<void> {
  const bank = knownBank(parsed);
  if (bank !== null && account.bank === null && account.kind === parsed.account.type) await deps.fillAccountBank(account.id, bank);
}

/** The picker's "New account" choice. */
export const NEW_ACCOUNT = -1;

/** What the account picker starts on. `null` is nothing: being asked means
 *  there is a doubt, and one click on a preselected account would settle it
 *  for good. */
export function defaultPick(accounts: Account[], initial: number | null): number | null {
  return initial === NEW_ACCOUNT || accounts.some((a) => a.id === initial) ? initial : null;
}
