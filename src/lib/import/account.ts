import { bankName } from "$lib/banks";
import type { Account, NewAccount } from "$lib/bindings";
import { t } from "$lib/i18n/locale.svelte";
import type { ParsedStatement } from "$lib/statement/types";

/** Where a statement goes: an account that exists, or one that is only
 *  created when the user imports. */
export type AccountTarget = { account: Account } | { create: NewAccount };

/** What the user picked: an account that exists, or a name for a new one. */
export type AccountChoice = { accountId: number } | { newName: string };

/** Either where to import, or what to ask: which account a CSV is for, with the
 *  picker starting on `initial`, or whether an OFX is from one of `askSame`. */
export type AccountResolution = AccountTarget | { ask: { initial: number | null } } | { askSame: Account[] };

type Reads = {
  listAccounts: () => Promise<Account[]>;
  getFormatAccount: (formatId: string) => Promise<number | null>;
};

type Writes = {
  createOrGetAccount: (input: NewAccount) => Promise<Account>;
  fillAccountNumber: (accountId: number, number: string) => Promise<unknown>;
  fillAccountBank: (accountId: number, bank: string) => Promise<unknown>;
  setFormatAccount: (formatId: string, accountId: number) => Promise<void>;
};

/**
 * Finds where a statement goes, without writing anything. An OFX names its
 * account (`ACCTID`), but one made from a CSV has no number to be found by, so
 * the user is asked about those. A CSV does not: it goes to the only account of its bank
 * and kind, or to a new one when there is none. Transactions in the wrong
 * account are worse than a question, so the user is asked when there are
 * several, when an account of that kind has no known bank (it may be this very
 * one), and when the last CSV in this layout went into some other account.
 *
 * A CSV read through a layout the user mapped has no known bank: it goes to
 * the account that layout imported into last time.
 */
export async function resolveAccount(
  parsed: ParsedStatement,
  formatId: string | undefined,
  deps: Reads,
): Promise<AccountResolution> {
  const { ofxAcctid, type } = parsed.account;
  const bank = knownBank(parsed);
  const accounts = await deps.listAccounts();
  if (ofxAcctid !== null || formatId === undefined) {
    const found = ofxAcctid !== null && accounts.find((a) => a.ofx_acctid === ofxAcctid);
    if (found) return { account: found };
    const same = ofxAcctid === null ? [] : maybeSame(parsed, accounts);
    return same.length > 0 ? { askSame: same } : separateAccount(parsed);
  }

  const rememberedId = await deps.getFormatAccount(formatId);
  const remembered = accounts.find((a) => a.id === rememberedId);
  const ask = { ask: { initial: remembered?.id ?? null } };
  if (bank === null) return remembered ? { account: remembered } : ask;

  const candidates = accounts.filter((a) => a.kind === type && (a.bank === bank || a.bank === null));
  const [only] = candidates;
  if (candidates.length > 1 || only?.bank === null) return ask;
  if (remembered && remembered !== only) return ask;
  return only ? { account: only } : { create: newAccount(proposedName(bank, type, accounts), parsed) };
}

/** The accounts an OFX may be from without Finoinc knowing: of its kind, with no
 *  number, and of its bank. One with no known bank counts too: a CSV mapped by
 *  hand made it, and it may be this very one. */
function maybeSame(parsed: ParsedStatement, accounts: Account[]): Account[] {
  const bank = knownBank(parsed);
  return accounts.filter(
    (a) => a.ofx_acctid === null && a.kind === parsed.account.type && (a.bank === null || a.bank === bank),
  );
}

/** An account of its own for an OFX, named after what the file says. Its number
 *  is what keeps the question from coming back. */
export function separateAccount(parsed: ParsedStatement): AccountTarget {
  return { create: newAccount(parsed.account.displayName, parsed) };
}

/** Whether importing gives an existing account the number in the file. */
export function joins(target: AccountTarget, parsed: ParsedStatement): boolean {
  return "account" in target && target.account.ofx_acctid === null && parsed.account.ofxAcctid !== null;
}

/** The bank's key, or `null` when the statement doesn't tell. */
export function knownBank(parsed: ParsedStatement): string | null {
  return parsed.account.bank === "unknown" ? null : parsed.account.bank;
}

function newAccount(name: string, parsed: ParsedStatement): NewAccount {
  const { ofxAcctid, type } = parsed.account;
  return { name, bank: knownBank(parsed), ofx_acctid: ofxAcctid, kind: type };
}

function proposedName(bank: string, kind: ParsedStatement["account"]["type"], accounts: Account[]): string {
  const label = t(kind === "credit_card" ? "import.account_card" : "import.account_checking");
  return freeName(`${bankName(bank) ?? bank} · ${label}`, accounts);
}

/** The name, numbered when an account already has it. */
function freeName(name: string, accounts: Account[]): string {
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

/** The name the picker offers for a new account. */
export function suggestedName(parsed: ParsedStatement, accounts: Account[]): string {
  const bank = knownBank(parsed);
  return bank === null
    ? freeName(parsed.account.displayName, accounts)
    : proposedName(bank, parsed.account.type, accounts);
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
    if (joins(target, parsed)) await deps.fillAccountNumber(target.account.id, ofxAcctid);
    return deps.createOrGetAccount(newAccount(parsed.account.displayName, parsed));
  }
  return target.account;
}

/** After a CSV went into an account: the next one goes there without asking. */
export async function rememberAccount(
  account: Account,
  parsed: ParsedStatement,
  formatId: string,
  deps: Pick<Writes, "fillAccountBank" | "setFormatAccount">,
): Promise<void> {
  const bank = knownBank(parsed);
  if (bank !== null && account.bank === null) await deps.fillAccountBank(account.id, bank);
  await deps.setFormatAccount(formatId, account.id);
}

/** The picker's "New account" choice. */
export const NEW_ACCOUNT = -1;

/** What the account picker starts on. `null` is nothing: when the bank is
 *  known, being asked means there is a doubt, and one click on a preselected
 *  account would settle it for good. */
export function defaultPick(accounts: Account[], bank: string | null, initial: number | null): number | null {
  if (initial === NEW_ACCOUNT || accounts.some((a) => a.id === initial)) return initial;
  return bank === null ? NEW_ACCOUNT : null;
}
