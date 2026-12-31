import { beforeEach, describe, expect, it } from "vitest";
import { txKeyString } from "$lib/api/transactions";
import type { Account, NewAccount } from "$lib/bindings";
import { locale } from "$lib/i18n/locale.svelte";
import { country } from "$lib/country";
import { planImport, rowsToImport } from "$lib/ofx/selection";
import { loadStatement } from "$lib/statement/load";
import { rowKeys } from "$lib/statement/key";
import type { ParsedStatement } from "$lib/statement/types";
import { type AccountChoice, type AccountTarget, chosenTarget, ensureAccount, recordBank, resolveAccount } from "./account";

const INTER = "077";
const NUBANK = "0260";
/** No bank has this code. */
const UNKNOWN = "9999";

const row = (day: string, amount: string, memo: string, id = "") =>
  `<STMTTRN><DTPOSTED>202601${day}<TRNAMT>${amount}${id && `<FITID>${id}`}<MEMO>${memo}</STMTTRN>`;
const checking = (bank: string, rows: string, number = "") =>
  `<STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>${bank}</BANKID>${number}</BANKACCTFROM>${rows}</STMTRS></STMTTRNRS>`;
const card = (rows: string) =>
  `<CCSTMTTRNRS><CCSTMTRS><CCACCTFROM></CCACCTFROM>${rows}</CCSTMTRS></CCSTMTTRNRS>`;
const numbered = (n: string) => `<ACCTID>${n}</ACCTID>`;

const COFFEE = row("05", "-6.50", "CAFE MODELO", "A1");
const MARKET = row("06", "-80.00", "MERCADO MODELO", "B1");

/** The app's database, as the backend keeps it, and an import as the review
 *  does it. `pick` answers the question, and fails the test when not expected. */
function app(accounts: Account[] = []) {
  const stored: { account: number; key: string }[] = [];
  const asked: string[][] = [];

  async function importStatement(parsed: ParsedStatement, pick?: (accounts: Account[]) => AccountChoice) {
    const resolved = resolveAccount(parsed, accounts);
    let target: AccountTarget;
    if ("ask" in resolved || "askSame" in resolved) {
      asked.push(accounts.map((a) => a.name));
      if (!pick) throw new Error("asked for the account");
      target = chosenTarget(pick(accounts), accounts, parsed)!;
    } else target = resolved;
    const account = await ensureAccount(target, parsed, {
      createOrGetAccount: async (n: NewAccount) => {
        const found = n.ofx_acctid !== null && accounts.find((a) => a.ofx_acctid === n.ofx_acctid);
        if (found) return found;
        const created = { id: accounts.length + 1, created_at: "", ...n, kind: n.kind ?? "checking" } as Account;
        accounts.push(created);
        return created;
      },
      fillAccountNumber: async () => {},
    });
    await recordBank(account, parsed, {
      fillAccountBank: async (id, bank) => { accounts.find((a) => a.id === id)!.bank ??= bank; },
    });
    const existing = new Set(stored.filter((s) => s.account === account.id).map((s) => s.key));
    const inFile = rowKeys(parsed.transactions);
    const duplicates = new Set([...inFile].filter((k) => existing.has(k)));
    const { selected } = planImport(parsed.transactions, duplicates, country.reversals);
    const rows = rowsToImport(parsed.transactions, selected);
    for (const t of rows) {
      stored.push({ account: account.id, key: txKeyString({ ...t, ofx_fitid: t.ofx_fitid! }) });
    }
    return { account: account.name, added: rows.length };
  }

  return {
    accounts,
    asked,
    /** Imports every account of the file. The nth pick answers for the nth. */
    async drop(body: string, ...picks: ((accounts: Account[]) => AccountChoice)[]) {
      const r = await loadStatement(new File([`<OFX>${body}</OFX>`], "extrato.ofx"));
      if (r.kind !== "parsed") throw new Error("expected a parsed statement");
      const results = [];
      for (const [i, s] of [r.parsed, ...(r.more ?? [])].entries()) results.push(await importStatement(s, picks[i]));
      return results;
    },
  };
}

const existing = (id: number, over: Partial<Account>): Account => ({
  id, name: `a${id}`, bank: "inter", ofx_acctid: null, kind: "checking", created_at: "", ...over,
});
const named = (name: string) => (accounts: Account[]) => ({ accountId: accounts.find((a) => a.name === name)!.id });

beforeEach(() => locale.set("pt-BR"));

describe("an OFX that doesn't say its account number", () => {
  it.each([
    ["the bank's ids", COFFEE + MARKET],
    ["ids made from the content", row("05", "-6.50", "CAFE MODELO") + row("05", "-6.50", "CAFE MODELO")],
  ])("adds_nothing_the_second_time_with_%s", async (_, rows) => {
    const db = app();
    expect(await db.drop(checking(INTER, rows))).toEqual([{ account: "Inter · conta", added: 2 }]);
    expect(await db.drop(checking(INTER, rows))).toEqual([{ account: "Inter · conta", added: 0 }]);
    expect(db.accounts).toHaveLength(1);
  });

  it("goes_to_the_only_account_of_its_bank_and_kind", async () => {
    const db = app([
      existing(1, { name: "Card", kind: "credit_card" }),
      existing(2, { name: "Other bank", bank: "nubank" }),
      existing(3, { name: "Mine", ofx_acctid: "123" }),
    ]);
    expect(await db.drop(checking(INTER, COFFEE))).toEqual([{ account: "Mine", added: 1 }]);
  });

  it("asks_when_several_accounts_fit", async () => {
    // What the bug left behind: the same name, once per import.
    const db = app([existing(1, { name: "Inter" }), existing(2, { name: "Inter" })]);
    expect(await db.drop(checking(INTER, COFFEE), () => ({ accountId: 2 }))).toHaveLength(1);
    expect(db.asked).toHaveLength(1);
    expect(db.accounts).toHaveLength(2);
  });

  it("fills_in_the_bank_of_the_account_picked_and_does_not_ask_again", async () => {
    const db = app([existing(1, { name: "Old", bank: null })]);
    await db.drop(checking(INTER, COFFEE), named("Old"));
    expect(await db.drop(checking(INTER, COFFEE))).toEqual([{ account: "Old", added: 0 }]);
    expect(db.asked).toHaveLength(1);
  });

  describe("from an unknown bank", () => {
    it("the_first_makes_an_account_and_the_next_asks", async () => {
      const db = app();
      expect(await db.drop(checking(UNKNOWN, COFFEE))).toEqual([{ account: "Conta", added: 1 }]);
      expect(await db.drop(checking(UNKNOWN, COFFEE), named("Conta"))).toEqual([{ account: "Conta", added: 0 }]);
      expect(db.asked).toEqual([["Conta"]]);
    });

    // Nothing says it is not this one.
    it("asks_about_an_account_of_a_known_bank", async () => {
      const db = app([existing(1, { name: "Mine" })]);
      await db.drop(checking(UNKNOWN, COFFEE), named("Mine"));
      expect(db.asked).toHaveLength(1);
    });

    it("names_a_card_as_one", async () => {
      expect(await app().drop(card(COFFEE))).toEqual([{ account: "Conta · cartão", added: 1 }]);
    });
  });

  describe("in a file with several accounts", () => {
    it("two_of_the_same_bank_and_kind_never_become_one_silently", async () => {
      const db = app();
      const file = checking(INTER, COFFEE) + checking(INTER, MARKET);
      const second = () => ({ newName: "Second" });
      expect(await db.drop(file, undefined!, second)).toEqual([
        { account: "Inter · conta", added: 1 },
        { account: "Second", added: 1 },
      ]);
      expect(db.asked).toEqual([["Inter · conta"]]);

      expect(await db.drop(file, named("Inter · conta"), named("Second"))).toEqual([
        { account: "Inter · conta", added: 0 },
        { account: "Second", added: 0 },
      ]);
      expect(db.accounts).toHaveLength(2);
    });

    // The one account there is may be either of them.
    it("asks_for_the_first_too_when_there_is_an_account", async () => {
      const db = app([existing(1, { name: "Mine" })]);
      await db.drop(checking(INTER, COFFEE) + checking(INTER, MARKET), named("Mine"), () => ({ newName: "Second" }));
      expect(db.asked).toEqual([["Mine"], ["Mine"]]);
    });

    it("asks_when_the_other_one_has_a_number", async () => {
      const db = app([existing(1, { name: "Mine", ofx_acctid: "123" })]);
      const file = checking(INTER, COFFEE, numbered("123")) + checking(INTER, MARKET);
      await db.drop(file, undefined!, () => ({ newName: "Second" }));
      expect(db.asked).toEqual([["Mine"]]);
    });

    // An account with no movement is not reviewed, but it is still there.
    it.each([
      ["no_number", ""],
      ["a_number", numbered("123")],
    ])("asks_when_the_other_one_has_%s_and_no_movement", async (_, number) => {
      const db = app([existing(1, { name: "Mine" })]);
      await db.drop(checking(INTER, "", number) + checking(INTER, COFFEE), named("Mine"));
      expect(db.asked).toEqual([["Mine"]]);
    });

    it("does_not_ask_about_accounts_of_other_banks_or_kinds", async () => {
      const db = app();
      const file = checking(INTER, COFFEE) + checking(NUBANK, MARKET);
      const added = (n: number) => [
        { account: "Inter · conta", added: n },
        { account: "Nubank · conta", added: n },
      ];
      expect(await db.drop(file)).toEqual(added(1));
      expect(await db.drop(file)).toEqual(added(0));
    });
  });

  // Older versions put every blank number, of any bank, in one account.
  it("asks_before_a_new_account_when_one_was_stored_with_a_blank_number", async () => {
    const db = app([existing(1, { name: "Mixed", ofx_acctid: "" })]);
    await db.drop(checking(NUBANK, COFFEE, "<ACCTID></ACCTID>"), named("Mixed"));
    expect(db.asked).toEqual([["Mixed"]]);
  });

  // The file's rows may be in the mixed one, even with an account of its bank.
  it("asks_when_one_was_stored_with_a_blank_number_and_another_fits", async () => {
    const db = app([existing(1, { name: "Mixed", ofx_acctid: "" }), existing(2, { name: "Mine", bank: "nubank" })]);
    await db.drop(checking(NUBANK, COFFEE, "<ACCTID></ACCTID>"), named("Mixed"));
    expect(db.asked).toEqual([["Mixed", "Mine"]]);
  });

  it("uses_the_one_stored_with_a_blank_number_when_it_is_the_only_one_that_fits", async () => {
    const db = app([existing(1, { name: "Mine", ofx_acctid: "" })]);
    expect(await db.drop(checking(INTER, COFFEE, "<ACCTID></ACCTID>"))).toEqual([{ account: "Mine", added: 1 }]);
  });

  it.each(["<ACCTID></ACCTID>", "<ACCTID> </ACCTID>", "<ACCTID>"])("a_blank_number_is_none (%s)", async (blank) => {
    const db = app();
    await db.drop(checking(INTER, COFFEE, blank));
    await db.drop(checking(NUBANK, MARKET, blank));
    expect(db.accounts.map((a) => [a.name, a.ofx_acctid])).toEqual([["Inter · conta", null], ["Nubank · conta", null]]);
  });
});
