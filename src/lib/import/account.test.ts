import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, NewAccount } from "$lib/bindings";
import type { ParsedStatement } from "$lib/statement/types";
import { locale } from "$lib/i18n/locale.svelte";
import {
  type AccountTarget,
  chosenTarget,
  defaultPick,
  ensureAccount,
  isTaken,
  recordBank,
  recordsNumber,
  NEW_ACCOUNT,
  resolveAccount,
  separateAccount,
} from "./account";

const acc = (id: number, over: Partial<Account> = {}): Account => ({
  id,
  name: `a${id}`,
  bank: null,
  ofx_acctid: null,
  kind: "checking",
  created_at: "",
  ...over,
});

const stmt = (account: Partial<ParsedStatement["account"]> = {}): ParsedStatement =>
  ({
    account: {
      bank: "inter",
      ofxAcctid: null,
      ofxBankid: null,
      ofxFid: null,
      displayName: "Inter — cartão",
      type: "credit_card",
      ...account,
    },
    transactions: [],
    skipped: [],
    summary: { totalIn: "0", totalOut: "0", net: "0", earliest: null, latest: null },
  }) as ParsedStatement;

const interCard = acc(5, { name: "My Inter", bank: "inter", kind: "credit_card" });
const nubankCard = acc(6, { name: "Nubank", bank: "nubank", kind: "credit_card" });
const oldCard = acc(7, { name: "Old card", kind: "credit_card" });

beforeEach(() => locale.set("pt-BR"));

describe("resolveAccount for a CSV of a known bank", () => {
  const csv = (accounts: Account[], parsed = stmt()) => resolveAccount(parsed, accounts, true);

  it("the_only_account_of_that_bank_and_kind_is_used", () => {
    expect(csv([nubankCard, interCard])).toEqual({ account: interCard });
  });

  it("with_none_an_account_is_proposed", () => {
    const interChecking = acc(1, { bank: "inter" });
    expect(csv([interChecking, nubankCard])).toEqual({
      create: { name: "Inter · cartão", bank: "inter", ofx_acctid: null, kind: "credit_card" },
    });
  });

  it("the_proposed_name_says_the_kind_in_the_interface_language", async () => {
    const name = (type: "checking" | "credit_card") => {
      const r = csv([], stmt({ type }));
      return "create" in r ? r.create.name : null;
    };
    expect(name("checking")).toBe("Inter · conta");
    await locale.set("en-US");
    expect(name("checking")).toBe("Inter · account");
    expect(name("credit_card")).toBe("Inter · card");
  });

  // Account names tell accounts apart, so the new one can't look like another.
  it("a_taken_name_gets_a_number", () => {
    const taken = [acc(1, { name: "inter · Cartão", bank: "nubank" }), acc(2, { name: "Inter · cartão 2", bank: "nubank" })];
    expect(csv(taken)).toMatchObject({ create: { name: "Inter · cartão 3" } });
  });

  it("with_several_it_asks", () => {
    expect(csv([interCard, { ...interCard, id: 8 }])).toEqual({ ask: true });
  });

  // It may be this very account, created before banks were recognized or by a
  // layout mapped by hand.
  it("an_account_of_that_kind_with_no_known_bank_makes_it_ask", () => {
    expect(csv([oldCard])).toEqual({ ask: true });
    expect(csv([interCard, oldCard])).toEqual({ ask: true });
    expect(csv([interCard, acc(9)])).toEqual({ account: interCard });
  });

  // Mapping a card bill by hand said "checking account" unless changed. A new
  // account would hold its rows a second time, with no warning.
  it("before_a_new_account_it_asks_about_one_mapped_by_hand_as_another_kind", () => {
    expect(csv([acc(9)])).toEqual({ ask: true });
    expect(csv([acc(9), nubankCard])).toEqual({ ask: true });
    expect(csv([acc(9, { ofx_acctid: "123" })])).toHaveProperty("create");
  });
});

describe("resolveAccount for an OFX", () => {
  const ofx = stmt({ ofxAcctid: "123", displayName: "Inter · conta 123", type: "checking" });
  const created = { create: { name: "Inter · conta 123", bank: "inter", ofx_acctid: "123", kind: "checking" } };
  const resolve = (accounts: Account[], parsed = ofx) => resolveAccount(parsed, accounts, false);
  const fromCsv = acc(1, { bank: "inter" });

  it("uses_the_account_with_its_number", () => {
    const mine = acc(3, { ofx_acctid: "123" });
    expect(resolve([fromCsv, mine])).toEqual({ account: mine });
  });

  it("asks_about_an_account_of_its_bank_and_kind_with_no_number", () => {
    const second = acc(2, { bank: "inter" });
    expect(resolve([interCard, fromCsv, second])).toEqual({ askSame: [fromCsv, second] });
  });

  // A CSV mapped by hand made it, and nothing says which bank that was.
  it("an_account_with_no_known_bank_may_be_the_same_one", () => {
    const unknown = acc(4);
    expect(resolve([unknown])).toEqual({ askSame: [unknown] });
    expect(resolve([fromCsv, unknown], stmt({ ...ofx.account, bank: "unknown" }))).toEqual({ askSame: [unknown] });
  });

  it("goes_on_without_asking_otherwise", () => {
    const others = [
      interCard,
      acc(6, { bank: "nubank" }),
      acc(7, { bank: "inter", ofx_acctid: "999" }),
      acc(8, { ofx_acctid: "888" }),
      oldCard,
    ];
    expect(resolve([])).toEqual(created);
    expect(resolve(others)).toEqual(created);
  });

  // With no number to record, the answer could not be kept.
  it("a_file_that_names_no_account_does_not_ask", () => {
    expect(resolve([fromCsv], stmt({ ...ofx.account, ofxAcctid: null }))).toHaveProperty("create");
  });
});

describe("the account picker", () => {
  it("starts_on_the_initial_account", () => {
    expect(defaultPick([interCard, nubankCard], nubankCard.id)).toBe(nubankCard.id);
    expect(defaultPick([interCard], NEW_ACCOUNT)).toBe(NEW_ACCOUNT);
  });

  // One click on a preselected account would put the statement in it for good.
  it("starts_on_nothing_when_the_account_is_in_doubt", () => {
    expect(defaultPick([interCard, oldCard], null)).toBe(null);
  });

  it("knows_a_taken_name", () => {
    expect(isTaken(" MY INTER ", [interCard])).toBe(true);
    expect(isTaken("My Inter 2", [interCard])).toBe(false);
  });

  it("gives_the_chosen_account_or_a_new_one", () => {
    expect(chosenTarget({ accountId: 5 }, [interCard], stmt())).toEqual({ account: interCard });
    expect(chosenTarget({ newName: "Card" }, [interCard], stmt())).toEqual({
      create: { name: "Card", bank: "inter", ofx_acctid: null, kind: "credit_card" },
    });
  });
});

describe("importing into the account", () => {
  const writes = () => ({
    fillAccountNumber: vi.fn(async (id: number, number: string) => acc(id, { ofx_acctid: number })),
    createOrGetAccount: vi.fn(async (n: NewAccount) => acc(9, { ...n, kind: n.kind ?? "checking" })),
    fillAccountBank: vi.fn(async () => {}),
  });

  it("creates_the_proposed_account", async () => {
    const d = writes();
    const create = { name: "Inter · cartão", bank: "inter", ofx_acctid: null, kind: "credit_card" };
    expect(await ensureAccount({ create }, stmt(), d)).toMatchObject({ id: 9, name: "Inter · cartão" });
    expect(d.createOrGetAccount).toHaveBeenCalledWith(create);
  });

  it("creates_nothing_when_the_account_exists", async () => {
    const d = writes();
    expect(await ensureAccount({ account: interCard }, stmt(), d)).toBe(interCard);
    expect(d.createOrGetAccount).not.toHaveBeenCalled();
  });

  // The backend fills in the bank of an account an older version stored.
  it("an_ofx_account_goes_through_the_backend_as_always", async () => {
    const d = writes();
    const parsed = stmt({ ofxAcctid: "123", displayName: "Inter · conta 123", type: "checking" });
    await ensureAccount({ account: acc(3, { ofx_acctid: "123" }) }, parsed, d);
    expect(d.createOrGetAccount).toHaveBeenCalledWith({
      name: "Inter · conta 123", bank: "inter", ofx_acctid: "123", kind: "checking",
    });
  });

  it("fills_in_the_bank_of_an_account_that_had_none", async () => {
    const d = writes();
    await recordBank(oldCard, stmt(), d);
    expect(d.fillAccountBank).toHaveBeenCalledWith(7, "inter");
  });

  it("never_touches_a_known_bank_or_an_account_of_another_kind", async () => {
    const d = writes();
    await recordBank(nubankCard, stmt(), d);
    // Of another kind: with a bank it would no longer be asked about.
    await recordBank(acc(9), stmt(), d);
    expect(d.fillAccountBank).not.toHaveBeenCalled();
  });

  // The account of a layout mapped by hand has no known bank.
  it("the_next_csv_after_a_choice_does_not_ask", async () => {
    const accounts = [{ ...oldCard }];
    const fillAccountBank = async (id: number, bank: string) => { accounts.find((a) => a.id === id)!.bank = bank; };
    expect(resolveAccount(stmt(), accounts, true)).toEqual({ ask: true });
    const target = chosenTarget({ accountId: 7 }, accounts, stmt()) as AccountTarget;
    await recordBank(await ensureAccount(target, stmt(), writes()), stmt(), { fillAccountBank });
    expect(resolveAccount(stmt(), accounts, true)).toHaveProperty("account.id", 7);
  });

  describe("an OFX that follows a CSV", () => {
    const parsed = stmt({ ofxAcctid: "123", displayName: "Inter · conta 123", type: "checking" });

    /** The accounts table, as the backend keeps it. */
    const store = (accounts: Account[]) => ({
      accounts,
      listAccounts: async () => accounts.map((a) => ({ ...a })),
      createOrGetAccount: async (n: NewAccount) => {
        let found = accounts.find((a) => a.ofx_acctid === n.ofx_acctid);
        if (!found) accounts.push((found = acc(accounts.length + 1, { ...n, kind: n.kind ?? "checking" })));
        found.bank ??= n.bank;
        return found;
      },
      fillAccountNumber: async (id: number, number: string) => {
        const found = accounts.find((a) => a.id === id)!;
        found.ofx_acctid ??= number;
        return found;
      },
    });

    it("yes_records_the_number_on_import_and_does_not_ask_again", async () => {
      const db = store([acc(1, { name: "My Inter" })]);
      expect(resolveAccount(parsed, await db.listAccounts(), false)).toHaveProperty("askSame");
      const target = chosenTarget({ accountId: 1 }, await db.listAccounts(), parsed) as AccountTarget;
      expect(recordsNumber(target, parsed)).toBe(true);
      expect(db.accounts[0].ofx_acctid).toBe(null);

      const account = await ensureAccount(target, parsed, db);
      expect(account).toMatchObject({ id: 1, name: "My Inter", bank: "inter", ofx_acctid: "123", kind: "checking" });
      expect(db.accounts).toHaveLength(1);
      const next = (resolveAccount(parsed, await db.listAccounts(), false)) as AccountTarget;
      expect(next).toHaveProperty("account.id", 1);
      expect(recordsNumber(next, parsed)).toBe(false);
    });

    it("no_creates_an_account_on_import_and_does_not_ask_again", async () => {
      const db = store([acc(1, { bank: "inter" })]);
      const target = separateAccount(parsed);
      expect(recordsNumber(target, parsed)).toBe(false);
      // Cancelled here: nothing was written, so the answer is not kept.
      expect(resolveAccount(parsed, await db.listAccounts(), false)).toHaveProperty("askSame");

      await ensureAccount(target, parsed, db);
      expect(db.accounts).toHaveLength(2);
      expect(db.accounts[0].ofx_acctid).toBe(null);
      expect(resolveAccount(parsed, await db.listAccounts(), false)).toHaveProperty("account.id", 2);
      // Another account of the same bank is another question.
      const other = stmt({ ...parsed.account, ofxAcctid: "456" });
      expect(resolveAccount(other, await db.listAccounts(), false)).toEqual({ askSame: [db.accounts[0]] });
    });
  });
});
