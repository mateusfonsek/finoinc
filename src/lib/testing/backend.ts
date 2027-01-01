import { emit, TauriEvent } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { render } from "@testing-library/svelte";
import type { Component } from "svelte";
import type { Account, NewAccount, NewTransaction, TxKey } from "$lib/bindings";

type Stored = NewTransaction & { account_id: number; from_csv: boolean };
type Args = Record<string, any>;

/**
 * Stands in for the Rust side, in memory, so a test can mount a real screen. It
 * answers at Tauri's own boundary: everything in TypeScript, bindings included,
 * is the code the app runs. A command it doesn't know fails the call, so a screen
 * that needs another one has to add it here.
 *
 * It keeps only the rules a screen depends on. Whether a stored row repeats one
 * of the file is simpler here than in `transactions.rs`, whose own tests cover it.
 */
export function fakeBackend() {
  const accounts: Account[] = [];
  const transactions: Stored[] = [];
  /** Every attempt to change what is stored, in order, failed ones included. */
  const writes: [command: string, args: Args][] = [];
  const openedUrls: string[] = [];
  const settings = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  const failures = new Map<string, { message: string; stored: boolean }>();
  const held = new Map<string, Promise<void>>();

  const sameKey = (a: Stored, b: { ofx_fitid: string | null; date: string; amount: string }) =>
    a.ofx_fitid === b.ofx_fitid && a.date === b.date && a.amount === b.amount;
  const storedIn = (id: number) => transactions.filter((t) => t.account_id === id);
  const account = (id: number) => {
    const found = accounts.find((a) => a.id === id);
    if (!found) throw `no account ${id}`;
    return found;
  };

  function addAccount(input: Partial<NewAccount> & { name: string }): Account {
    const created: Account = {
      bank: null, ofx_acctid: null, ...input,
      kind: input.kind ?? "checking", id: accounts.length + 1, created_at: "2026-01-01 00:00:00",
    };
    accounts.push(created);
    return created;
  }

  function insert(account_id: number, txs: NewTransaction[], from_csv: boolean) {
    account(account_id);
    const before = transactions.length;
    for (const t of txs) {
      const same = storedIn(account_id).find((s) => sameKey(s, t));
      if (!same) transactions.push({ ...t, account_id, from_csv });
      // Rust numbers the second one's id.
      else if (same.description !== t.description) throw new Error("fakeBackend can't store two rows with one key");
    }
    const inserted = transactions.length - before;
    return { inserted, skipped_duplicates: txs.length - inserted, auto_categorized: 0 };
  }

  const others: Record<string, (args: Args) => unknown> = {
    health_check: () => ({ version: "0.0.0-test", db_path: "", category_count: 0 }),
    list_accounts: () => accounts.map((a) => ({ ...a })),
    list_categories: () => [],
    get_app_setting: ({ key }) => settings.get(key) ?? null,
    read_file_bytes: ({ path }) => {
      const bytes = files.get(path);
      if (!bytes) throw `could not read ${path}`;
      return [...bytes];
    },
    check_existing_tx_keys: ({ accountId, keys }) =>
      keys.filter((k: TxKey) => storedIn(accountId).some((s) => sameKey(s, k))),
    // Same day and amount under another id, when one of the two is from a CSV.
    probable_duplicate_keys: ({ accountId, keys, fromCsv }) =>
      keys.filter((k: TxKey) => {
        const sameDay = storedIn(accountId).filter((s) => s.date === k.date && s.amount === k.amount);
        return !sameDay.some((s) => sameKey(s, k)) && sameDay.some((s) => fromCsv || s.from_csv);
      }),
    // Off, as it is until the user turns it on: it ends at once, with nothing in it.
    start_tax_id_enrichment: ({ onEvent }) => {
      onEvent.onmessage({ kind: "Started", total: 0 });
      onEvent.onmessage({ kind: "Finished", report: { created_rules: [], txs_classified: 0, unresolved: [] } });
      return null;
    },
    "plugin:opener|open_url": ({ url }) => void openedUrls.push(url),
  };

  const changes: Record<string, (args: Args) => unknown> = {
    create_or_get_account: ({ input }) => {
      const found = input.ofx_acctid !== null && accounts.find((a) => a.ofx_acctid === input.ofx_acctid);
      if (!found) return { ...addAccount(input) };
      found.bank ??= input.bank;
      return { ...found };
    },
    fill_account_bank: ({ accountId, bank }) => {
      account(accountId).bank ??= bank;
      return { ...account(accountId) };
    },
    fill_account_number: ({ accountId, acctid }) => {
      if (account(accountId).ofx_acctid !== null || accounts.some((a) => a.ofx_acctid === acctid)) {
        throw `account ${accountId} can't take this number`;
      }
      account(accountId).ofx_acctid = acctid;
      return { ...account(accountId) };
    },
    insert_transactions: ({ accountId, txs, fromCsv }) => insert(accountId, txs, fromCsv),
    set_app_setting: ({ key, value }) => void settings.set(key, value),
  };

  mockWindows("main");
  mockIPC(
    async (command, payload) => {
      const args = (payload ?? {}) as Args;
      const run = others[command] ?? changes[command];
      if (!run) throw new Error(`fakeBackend does not know the command ${command}`);
      if (command in changes) writes.push([command, args]);
      const wait = held.get(command);
      held.delete(command);
      await wait;
      const failure = failures.get(command);
      failures.delete(command);
      if (failure && !failure.stored) throw failure.message;
      const result = run(args);
      if (failure) throw failure.message;
      return result;
    },
    { shouldMockEvents: true },
  );

  return {
    accounts,
    transactions,
    writes,
    openedUrls,
    addAccount,
    /** Puts rows in an account, as an earlier import left them. */
    addTransactions: (to: Account, rows: NewTransaction[], from: "ofx" | "csv") => void insert(to.id, rows, from === "csv"),
    /** Puts a file on the disk. */
    addFile(path: string, content: string | Uint8Array) {
      files.set(path, typeof content === "string" ? new TextEncoder().encode(content) : content);
      return path;
    },
    /** Lets go of a file over the window. */
    dropFile: (path: string) => emit(TauriEvent.DRAG_DROP, { paths: [path], position: { x: 0, y: 0 } }),
    /** Makes the next call of a command fail. With `stored`, only after it did its work. */
    failNext: (command: string, message: string, { stored = false } = {}) =>
      void failures.set(command, { message, stored }),
    /** Keeps the next call of a command waiting until the function it returns is called. */
    holdNext(command: string) {
      let release = () => {};
      held.set(command, new Promise((resolve) => (release = resolve)));
      return () => release();
    },
  };
}

/** Mounts a screen and waits until it listens to the window's events, so that a
 *  file dropped next is not missed. */
export async function openScreen(screen: Component) {
  render(screen);
  await new Promise((resolve) => setTimeout(resolve));
}

// jsdom has no Web Animations, which Svelte's transitions run on. Here they end at once.
Element.prototype.animate ??= function () {
  const animation = { onfinish: null as (() => void) | null, cancel() {}, currentTime: 0 };
  queueMicrotask(() => animation.onfinish?.());
  return animation as unknown as Animation;
};
