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
  recordsNumber,
  NEW_ACCOUNT,
  rememberAccount,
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

const deps = (accounts: Account[], remembered: number | null = null) => ({
  listAccounts: vi.fn(async () => accounts),
  getFormatAccount: vi.fn(async () => remembered),
});

beforeEach(() => locale.set("pt-BR"));

describe("resolveAccount for a CSV of a known bank", () => {
  const csv = (accounts: Account[], remembered: number | null = null, parsed = stmt()) =>
    resolveAccount(parsed, "inter-card", deps(accounts, remembered));

  it("the_only_account_of_that_bank_and_kind_is_used", async () => {
    expect(await csv([nubankCard, interCard])).toEqual({ account: interCard });
  });

  it("with_none_an_account_is_proposed", async () => {
    const interChecking = acc(1, { bank: "inter" });
    expect(await csv([interChecking, nubankCard])).toEqual({
      create: { name: "Inter · cartão", bank: "inter", ofx_acctid: null, kind: "credit_card" },
    });
  });

  it("the_proposed_name_says_the_kind_in_the_interface_language", async () => {
    const name = async (type: "checking" | "credit_card") => {
      const r = await csv([], null, stmt({ type }));
      return "create" in r ? r.create.name : null;
    };
    expect(await name("checking")).toBe("Inter · conta");
    await locale.set("en-US");
    expect(await name("checking")).toBe("Inter · account");
    expect(await name("credit_card")).toBe("Inter · card");
  });

  // Account names tell accounts apart, so the new one can't look like another.
  it("a_taken_name_gets_a_number", async () => {
    const taken = [acc(1, { name: "inter · Cartão", bank: "nubank" }), acc(2, { name: "Inter · cartão 2", bank: "nubank" })];
    expect(await csv(taken)).toMatchObject({ create: { name: "Inter · cartão 3" } });
  });

  it("with_several_it_asks", async () => {
    const second = { ...interCard, id: 8 };
    expect(await csv([interCard, second])).toEqual({ ask: { initial: null } });
    expect(await csv([interCard, second], 8)).toEqual({ ask: { initial: 8 } });
  });

  // It may be this very account, created before banks were recognized.
  it("an_account_of_that_kind_with_no_known_bank_makes_it_ask", async () => {
    expect(await csv([oldCard])).toEqual({ ask: { initial: null } });
    expect(await csv([interCard, oldCard])).toEqual({ ask: { initial: null } });
    expect(await csv([interCard, oldCard], interCard.id)).toEqual({ ask: { initial: interCard.id } });
    expect(await csv([interCard, acc(9)])).toEqual({ account: interCard });
  });

  it("asks_when_the_user_last_chose_an_account_that_does_not_match", async () => {
    expect(await csv([interCard, nubankCard], nubankCard.id)).toEqual({ ask: { initial: nubankCard.id } });
    expect(await csv([nubankCard], nubankCard.id)).toEqual({ ask: { initial: nubankCard.id } });
    expect(await csv([interCard], 77)).toEqual({ account: interCard });
  });
});

describe("resolveAccount for a CSV mapped by hand", () => {
  const mapped = (accounts: Account[], remembered: number | null) =>
    resolveAccount(stmt({ bank: "unknown" }), "a-uuid", deps(accounts, remembered));

  it("goes_to_the_remembered_account", async () => {
    expect(await mapped([interCard, oldCard], 7)).toEqual({ account: oldCard });
  });

  it("asks_the_first_time_or_when_the_account_is_gone", async () => {
    expect(await mapped([interCard], null)).toEqual({ ask: { initial: null } });
    expect(await mapped([], null)).toEqual({ ask: { initial: null } });
    expect(await mapped([interCard], 77)).toEqual({ ask: { initial: null } });
  });
});

describe("resolveAccount for an OFX", () => {
  const ofx = stmt({ ofxAcctid: "123", displayName: "Inter · conta 123", type: "checking" });
  const created = { create: { name: "Inter · conta 123", bank: "inter", ofx_acctid: "123", kind: "checking" } };
  const resolve = (accounts: Account[], parsed = ofx) => resolveAccount(parsed, undefined, deps(accounts));
  const fromCsv = acc(1, { bank: "inter" });

  it("uses_the_account_with_its_number", async () => {
    const mine = acc(3, { ofx_acctid: "123" });
    const d = deps([fromCsv, mine]);
    expect(await resolveAccount(ofx, undefined, d)).toEqual({ account: mine });
    expect(d.getFormatAccount).not.toHaveBeenCalled();
  });

  it("asks_about_an_account_of_its_bank_and_kind_with_no_number", async () => {
    const second = acc(2, { bank: "inter" });
    expect(await resolve([interCard, fromCsv, second])).toEqual({ askSame: [fromCsv, second] });
  });

  // A CSV mapped by hand made it, and nothing says which bank that was.
  it("an_account_with_no_known_bank_may_be_the_same_one", async () => {
    const unknown = acc(4);
    expect(await resolve([unknown])).toEqual({ askSame: [unknown] });
    expect(await resolve([fromCsv, unknown], stmt({ ...ofx.account, bank: "unknown" }))).toEqual({ askSame: [unknown] });
  });

  it("goes_on_without_asking_otherwise", async () => {
    const others = [
      interCard,
      acc(6, { bank: "nubank" }),
      acc(7, { bank: "inter", ofx_acctid: "999" }),
      acc(8, { ofx_acctid: "888" }),
      oldCard,
    ];
    expect(await resolve([])).toEqual(created);
    expect(await resolve(others)).toEqual(created);
  });

  // With no number to record, the answer could not be kept.
  it("a_file_that_names_no_account_does_not_ask", async () => {
    expect(await resolve([fromCsv], stmt({ ...ofx.account, ofxAcctid: null }))).toHaveProperty("create");
  });
});

describe("the account picker", () => {
  it("starts_on_the_initial_account", () => {
    expect(defaultPick([interCard, nubankCard], "inter", nubankCard.id)).toBe(nubankCard.id);
    expect(defaultPick([interCard], "inter", NEW_ACCOUNT)).toBe(NEW_ACCOUNT);
  });

  // One click on a preselected account would put the statement in it for good.
  it("starts_on_nothing_when_a_known_bank_is_in_doubt", () => {
    expect(defaultPick([interCard, oldCard], "inter", null)).toBe(null);
  });

  it("starts_on_a_new_account_when_the_bank_is_unknown", () => {
    expect(defaultPick([interCard], null, null)).toBe(NEW_ACCOUNT);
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
    expect(chosenTarget({ newName: "Card" }, [], stmt({ bank: "unknown" }))).toMatchObject({ create: { bank: null } });
  });
});

describe("importing into the account", () => {
  const writes = () => ({
    fillAccountNumber: vi.fn(async (id: number, number: string) => acc(id, { ofx_acctid: number })),
    createOrGetAccount: vi.fn(async (n: NewAccount) => acc(9, { ...n, kind: n.kind ?? "checking" })),
    fillAccountBank: vi.fn(async () => {}),
    setFormatAccount: vi.fn(async () => {}),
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

  it("remembers_the_choice_and_fills_in_the_bank", async () => {
    const d = writes();
    await rememberAccount(oldCard, stmt(), "inter-card", d);
    expect(d.setFormatAccount).toHaveBeenCalledWith("inter-card", 7);
    expect(d.fillAccountBank).toHaveBeenCalledWith(7, "inter");
  });

  it("never_touches_a_known_bank_or_fills_in_an_unknown_one", async () => {
    const d = writes();
    await rememberAccount(nubankCard, stmt(), "inter-card", d);
    await rememberAccount(oldCard, stmt({ bank: "unknown" }), "a-uuid", d);
    expect(d.fillAccountBank).not.toHaveBeenCalled();
    expect(d.setFormatAccount).toHaveBeenCalledTimes(2);
  });

  it("the_next_csv_after_a_choice_does_not_ask", async () => {
    const accounts = [{ ...oldCard }];
    let remembered: number | null = null;
    const store = {
      fillAccountNumber: async () => { throw new Error("no number to record"); },
      listAccounts: async () => accounts,
      getFormatAccount: async () => remembered,
      createOrGetAccount: async () => { throw new Error("no account to create"); },
      fillAccountBank: async (id: number, bank: string) => { accounts.find((a) => a.id === id)!.bank = bank; },
      setFormatAccount: async (_: string, id: number) => { remembered = id; },
    };
    expect(await resolveAccount(stmt(), "inter-card", store)).toHaveProperty("ask");
    const target = chosenTarget({ accountId: 7 }, accounts, stmt()) as AccountTarget;
    await rememberAccount(await ensureAccount(target, stmt(), store), stmt(), "inter-card", store);
    expect(await resolveAccount(stmt(), "inter-card", store)).toHaveProperty("account.id", 7);
  });

  describe("an OFX that follows a CSV", () => {
    const parsed = stmt({ ofxAcctid: "123", displayName: "Inter · conta 123", type: "checking" });

    /** The accounts table, as the backend keeps it. */
    const store = (accounts: Account[]) => ({
      accounts,
      listAccounts: async () => accounts.map((a) => ({ ...a })),
      getFormatAccount: async () => null,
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
      expect(await resolveAccount(parsed, undefined, db)).toHaveProperty("askSame");
      const target = chosenTarget({ accountId: 1 }, await db.listAccounts(), parsed) as AccountTarget;
      expect(recordsNumber(target, parsed)).toBe(true);
      expect(db.accounts[0].ofx_acctid).toBe(null);

      const account = await ensureAccount(target, parsed, db);
      expect(account).toMatchObject({ id: 1, name: "My Inter", bank: "inter", ofx_acctid: "123", kind: "checking" });
      expect(db.accounts).toHaveLength(1);
      const next = (await resolveAccount(parsed, undefined, db)) as AccountTarget;
      expect(next).toHaveProperty("account.id", 1);
      expect(recordsNumber(next, parsed)).toBe(false);
    });

    it("no_creates_an_account_on_import_and_does_not_ask_again", async () => {
      const db = store([acc(1, { bank: "inter" })]);
      const target = separateAccount(parsed);
      expect(recordsNumber(target, parsed)).toBe(false);
      // Cancelled here: nothing was written, so the answer is not kept.
      expect(await resolveAccount(parsed, undefined, db)).toHaveProperty("askSame");

      await ensureAccount(target, parsed, db);
      expect(db.accounts).toHaveLength(2);
      expect(db.accounts[0].ofx_acctid).toBe(null);
      expect(await resolveAccount(parsed, undefined, db)).toHaveProperty("account.id", 2);
      // Another account of the same bank is another question.
      const other = stmt({ ...parsed.account, ofxAcctid: "456" });
      expect(await resolveAccount(other, undefined, db)).toEqual({ askSame: [db.accounts[0]] });
    });
  });
});
