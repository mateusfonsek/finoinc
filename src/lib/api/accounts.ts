import { commands } from "../bindings";
import type { Account, NewAccount } from "../bindings";

function unwrap<T>(result: { status: "ok"; data: T } | { status: "error"; error: string }): T {
  if (result.status === "error") throw new Error(result.error);
  return result.data;
}

export async function listAccounts(): Promise<Account[]> {
  return unwrap(await commands.listAccounts());
}

export async function createOrGetAccount(input: NewAccount): Promise<Account> {
  return unwrap(await commands.createOrGetAccount(input));
}

/** Records the number of an account that had none. Fails when it already has
 *  another, or when another account has this one. */
export async function fillAccountNumber(accountId: number, acctid: string): Promise<Account> {
  return unwrap(await commands.fillAccountNumber(accountId, acctid));
}

/** Records the bank of an account that had none; a known one is never replaced. */
export async function fillAccountBank(accountId: number, bank: string): Promise<Account> {
  return unwrap(await commands.fillAccountBank(accountId, bank));
}
