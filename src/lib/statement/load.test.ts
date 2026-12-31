import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

const readFileBytes = vi.hoisted(() => vi.fn());
vi.mock("$lib/api/files", () => ({ readFileBytes }));

import { StatementReadError, NoReadableTransactionsError } from "./errors";
import { loadStatement, loadStatementFromPath, UnsupportedFileError } from "./load";
import { CsvEmptyError } from "$lib/csv/read";
import { withSyntheticFitids } from "$lib/csv/fitid";
import { country } from "$lib/country";
import { txKeyString } from "$lib/api/transactions";
import { planImport, rowsToImport } from "$lib/ofx/selection";
import { rowKeys } from "./key";

const bytes = (rel: string) => new Uint8Array(readFileSync(join(__dirname, "..", rel)));
const file = (name: string, content: Uint8Array | string) =>
  new File([typeof content === "string" ? new TextEncoder().encode(content) : (content as BlobPart)], name);

describe("loadStatement", () => {
  it("ofx_goes_through_ofx_parser", async () => {
    const r = await loadStatement(file("itau.ofx", bytes("ofx/__fixtures__/itau-minimal.ofx")));
    expect(r.kind).toBe("parsed");
    if (r.kind !== "parsed") return;
    expect(r.layout).toBeUndefined();
    expect(r.parsed.transactions.length).toBeGreaterThan(0);
  });

  const transaction = (fitid: string, amount: string) => `<STMTTRN>
<TRNTYPE>DEBIT</TRNTYPE>
<DTPOSTED>20260105</DTPOSTED>
<TRNAMT>${amount}</TRNAMT>
<FITID>${fitid}</FITID>
<MEMO>PADARIA</MEMO>
</STMTTRN>`;
  const checking = (acctid: string, rows: string) => `<STMTTRNRS>
<TRNUID>1</TRNUID>
<STMTRS>
<CURDEF>BRL</CURDEF>
<BANKACCTFROM>
<BANKID>0341</BANKID>
<ACCTID>${acctid}</ACCTID>
<ACCTTYPE>CHECKING</ACCTTYPE>
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101</DTSTART>
<DTEND>20260131</DTEND>
${rows}
</BANKTRANLIST>
</STMTRS>
</STMTTRNRS>`;
  const card = (acctid: string, rows: string) => `<CCSTMTTRNRS>
<CCSTMTRS>
<CURDEF>BRL</CURDEF>
<CCACCTFROM>
<ACCTID>${acctid}</ACCTID>
</CCACCTFROM>
<BANKTRANLIST>
${rows}
</BANKTRANLIST>
</CCSTMTRS>
</CCSTMTTRNRS>`;
  const ofx = (body: string) => file("contas.ofx", `OFXHEADER:100
DATA:OFXSGML

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<LANGUAGE>POR</LANGUAGE>
</SONRS>
</SIGNONMSGSRSV1>
${body}
</OFX>`);
  /** Every account in the file, as `[account id, type, amounts]`. */
  async function accountsIn(f: File) {
    const r = await loadStatement(f);
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    return [r.parsed, ...(r.more ?? [])].map((s) => [
      s.account.ofxAcctid,
      s.account.type,
      s.transactions.map((t) => t.amount),
    ]);
  }

  it("ofx_with_two_accounts_gives_each_its_own_transactions", async () => {
    const f = ofx(`<BANKMSGSRSV1>
${checking("111", transaction("a", "-10.00"))}
${checking("222", transaction("b", "-20.00") + "\n" + transaction("c", "-30.00"))}
</BANKMSGSRSV1>`);
    expect(await accountsIn(f)).toEqual([
      ["111", "checking", ["-10.00"]],
      ["222", "checking", ["-20.00", "-30.00"]],
    ]);
  });

  it("ofx_with_an_account_and_a_card_gives_both", async () => {
    const f = ofx(`<BANKMSGSRSV1>
${checking("111", transaction("a", "-10.00"))}
</BANKMSGSRSV1>
<CREDITCARDMSGSRSV1>
${card("999", transaction("b", "-20.00"))}
</CREDITCARDMSGSRSV1>`);
    expect(await accountsIn(f)).toEqual([
      ["111", "checking", ["-10.00"]],
      ["999", "credit_card", ["-20.00"]],
    ]);
  });

  it("ofx_account_without_movement_is_not_offered_for_review", async () => {
    const f = ofx(`<BANKMSGSRSV1>
${checking("111", "")}
${checking("222", transaction("b", "-20.00"))}
</BANKMSGSRSV1>`);
    expect(await accountsIn(f)).toEqual([["222", "checking", ["-20.00"]]]);
  });

  /** `[id, date, amount, description]` of every transaction in the file. */
  async function rowsIn(content: Uint8Array | string) {
    const r = await loadStatement(file("extrato.ofx", content));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    return [r.parsed, ...(r.more ?? [])].flatMap((s) =>
      s.transactions.map((t) => [t.fitid, t.date, t.amount, t.description]),
    );
  }
  const OPEN_TAGS = `OFXHEADER:100
CHARSET:1252

<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<BANKACCTFROM>
<BANKID>0341
<ACCTID>111
</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260105000000[-3:BRT]
<TRNAMT>-50
<FITID>a
<MEMO>AÇAÍ MODELO
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260106
<TRNAMT>7.5
<FITID>b
<MEMO>PÃO MODELO
</STMTTRN>
</BANKTRANLIST>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`;
  const OPEN_TAGS_ROWS = [
    ["a", "2026-01-05", "-50", "AÇAÍ MODELO"],
    ["b", "2026-01-06", "7.5", "PÃO MODELO"],
  ];
  const single = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const utf16 = (text: string) =>
    new Uint8Array(Uint16Array.from("\uFEFF" + text, (c) => c.charCodeAt(0)).buffer);

  it.each<[string, Uint8Array | string]>([
    ["open_tags", OPEN_TAGS],
    ["open_tags_on_a_single_line", OPEN_TAGS.replace(/\n/g, "")],
    ["closed_tags", OPEN_TAGS.replace(/<(\w+)>(.+)/g, "<$1>$2</$1>")],
    ["closed_tags_on_a_single_line", OPEN_TAGS.replace(/<(\w+)>(.+)/g, "<$1>$2</$1>").replace(/\n/g, "")],
    ["open_and_closed_tags_in_one_file", OPEN_TAGS.replace(/<(TRNAMT|MEMO)>(.+)/g, "<$1>$2</$1>")],
    ["cr_only_line_endings", OPEN_TAGS.replace(/\n/g, "\r")],
    ["crlf_line_endings", OPEN_TAGS.replace(/\n/g, "\r\n")],
    ["a_utf8_bom", "\uFEFF" + OPEN_TAGS],
    ["utf16", utf16(OPEN_TAGS)],
    ["windows_1252_declared_as_such", single(OPEN_TAGS)],
    ["windows_1252_declared_as_utf8", single(OPEN_TAGS.replace("CHARSET:1252", "ENCODING:UTF-8"))],
    ["lowercase_tags", OPEN_TAGS.replace(/<[^>]+>/g, (tag) => tag.toLowerCase())],
    ["transactions_outside_the_list", OPEN_TAGS.replace(/<\/?BANKTRANLIST>\n/g, "")],
    ["no_message_set", OPEN_TAGS.replace(/<\/?BANKMSGSRSV1>\n/g, "")],
    ["transactions_never_closed", OPEN_TAGS.replace(/<\/STMTTRN>\n/g, "")],
    ["closing_tags_repeated_or_unknown", OPEN_TAGS.replace(/<\/STMTTRN>/g, "</STMTTRN></STMTTRN></OTHER>")],
    ["comments", OPEN_TAGS.replace("<OFX>", "<!-- <STMTTRN> -->\n<OFX>") + "<!-- never closed"],
  ])("ofx_reads_the_same_with_%s", async (_, content) => {
    expect(await rowsIn(content)).toEqual(OPEN_TAGS_ROWS);
  });

  it("ofx_in_utf8_survives_a_character_cut_in_half", async () => {
    const [before, after] = OPEN_TAGS.replace("AÇAÍ", "ACAI").split("MODELO\n</STMTTRN>\n</BANKTRANLIST>");
    const encode = (s: string) => [...new TextEncoder().encode(s)];
    const cut = Uint8Array.from([...encode(before), 0xc3, ...encode("\n</STMTTRN>\n</BANKTRANLIST>" + after)]);
    expect((await rowsIn(cut)).map((r) => r[3])).toEqual(["ACAI MODELO", "PÃO \uFFFD"]);
  });

  it.each([
    // Read right before: the exact text is part of the duplicate key.
    ["-50", "-50"],
    ["+50", "+50"],
    ["-50.0", "-50.0"],
    [".50", ".50"],
    ["1234,56", "1234.56"],
    ["1.234,56", "1234.56"],
    // Read wrong, or not at all.
    ["-1.061.52", "-1061.52"],
    ["1,234.56", "1234.56"],
    ["1.234.567,89", "1234567.89"],
    ["1.234.567", "1234567"],
    [",50", ".50"],
    ["- 5,00", "-5.00"],
    ["1 234,56", "1234.56"],
    ["       -9,50", "-9.50"],
  ])("ofx_amount_%s_is_%s", async (written, amount) => {
    expect((await rowsIn(OPEN_TAGS.replace("-50\n", `${written}\n`)))[0][2]).toBe(amount);
  });

  /** What the review lists as ignored, for every account in the file. */
  async function ignoredIn(content: string) {
    const r = await loadStatement(file("extrato.ofx", content));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    return [r.parsed, ...(r.more ?? [])].map((s) => s.skipped);
  }
  const SECOND_ROW = OPEN_TAGS_ROWS[1];

  it.each([
    ["N/D", "N/D"],
    ["", ""],
    ["-", "-"],
    [".", "."],
    ["R$ 5,00", "R$ 5,00"],
    ["1.2.3", "1.2.3"],
    ["5E3", "5E3"],
    ["10.00 5.00", "10.00 5.00"],
    ["-10 20", "-10 20"],
  ])("ofx_amount_%j_is_ignored_with_the_reason", async (written, shown) => {
    const f = OPEN_TAGS.replace("-50\n", `${written}\n`);
    expect(await rowsIn(f)).toEqual([SECOND_ROW]);
    expect(await ignoredIn(f)).toEqual([
      [{ date: "2026-01-05", amount: shown, description: "AÇAÍ MODELO", reason: "amount" }],
    ]);
  });

  it("ofx_transaction_without_an_amount_is_ignored_not_zero", async () => {
    const f = OPEN_TAGS.replace("<TRNAMT>-50\n", "");
    expect(await rowsIn(f)).toEqual([SECOND_ROW]);
    expect(await ignoredIn(f)).toEqual([
      [{ date: "2026-01-05", amount: "", description: "AÇAÍ MODELO", reason: "amount" }],
    ]);
  });

  it("ofx_amount_of_zero_is_a_transaction", async () => {
    expect((await rowsIn(OPEN_TAGS.replace("-50\n", "0.00\n")))[0][2]).toBe("0.00");
  });

  it.each([
    ["", ""],
    ["20260230120000[-3:BRT]", "2026-02-30"],
    ["20261301", "2026-13-01"],
    ["00000000", "0000-00-00"],
    // What some systems write for a date they don't have.
    ["00010101000000", "0001-01-01"],
    ["05/01/2026", "05/01/2026"],
  ])("ofx_date_%j_is_ignored_with_the_reason", async (written, shown) => {
    const f = OPEN_TAGS.replace("20260105000000[-3:BRT]", written);
    expect(await rowsIn(f)).toEqual([SECOND_ROW]);
    expect(await ignoredIn(f)).toEqual([
      [{ date: shown, amount: "-50", description: "AÇAÍ MODELO", reason: "date" }],
    ]);
  });

  it("ofx_leap_day_is_a_date", async () => {
    expect((await rowsIn(OPEN_TAGS.replace("20260105000000[-3:BRT]", "20280229")))[0][1]).toBe("2028-02-29");
  });

  it("ofx_totals_leave_out_what_was_ignored", async () => {
    const r = await loadStatement(file("extrato.ofx", OPEN_TAGS.replace("20260105000000", "20260230000000")));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    expect(r.parsed.summary).toEqual({
      totalIn: "7.50", totalOut: "0.00", net: "7.50", earliest: "2026-01-06", latest: "2026-01-06",
    });
  });

  const row = (id: string, day: string, amount: string, memo = "x") =>
    `<STMTTRN>\n<DTPOSTED>${day}\n<TRNAMT>${amount}\n<FITID>${id}\n<MEMO>${memo}\n</STMTTRN>\n`;
  /** An Itaú statement (or another bank's, by code) with these rows only. */
  const withRows = (rows: string, bankid = "0341") =>
    OPEN_TAGS.replace(/<STMTTRN>[\s\S]*<\/STMTTRN>\n/, rows).replace("0341", bankid);

  it.each(["SALDO DO DIA", "Saldo do dia", " saldo  do dia ", "S A L D O  D O  D I A", "SÁLDO DO DIA"])(
    "ofx_balance_line_%j_is_left_out",
    async (memo) => {
      const f = withRows(row("a", "20260105", "-50") + row("s", "20260105", "1.000,00", memo));
      expect((await rowsIn(f)).map((r) => r[0])).toEqual(["a"]);
      expect((await ignoredIn(f))[0]).toMatchObject([{ date: "2026-01-05", amount: "1000.00", reason: "balance" }]);
    },
  );

  it.each(["Transferencia saldo poupanca", "SALDO DO DIA 05/01", "PAGTO SALDO DO DIA", ""])(
    "ofx_transaction_%j_is_not_a_balance_line",
    async (memo) => {
      expect(await rowsIn(withRows(row("a", "20260105", "-50", memo)))).toHaveLength(1);
    },
  );

  // Banco do Brasil writes it spaced out, and declares it that way.
  it.each(["S A L D O", "Saldo"])("ofx_banco_do_brasil_%j_is_a_balance_line", async (memo) => {
    expect(await rowsIn(withRows(row("a", "20260105", "50", memo), "001"))).toEqual([]);
  });

  it("ofx_from_an_unknown_bank_has_no_balance_lines", async () => {
    expect(await rowsIn(withRows(row("a", "20260105", "50", "SALDO DO DIA"), "999"))).toHaveLength(1);
  });

  it("ofx_balance_line_without_a_date_is_still_a_balance_line", async () => {
    const f = withRows(row("a", "20260105", "-50") + row("s", "00000000", "", "SALDO DO DIA"));
    expect((await ignoredIn(f))[0]).toMatchObject([{ reason: "balance" }]);
  });

  // The ids are stored: a line that leaves must not renumber the ones that stay.
  it("ofx_repeated_ids_are_numbered_as_if_nothing_was_left_out", async () => {
    const f = withRows(
      row("day", "20260105", "900.00", "SALDO DO DIA") +
        row("day", "20260105", "N/D") +
        row("day", "20260105", "-1.00") +
        row("apart", "20260106", "900.00", "SALDO DO DIA") +
        row("apart", "20260107", "-2.00") +
        row("undated", "20260230", "-3.00") +
        row("undated", "20260108", "-3.00") +
        row("missing", "", "-4.00") +
        row("missing", "20260109", "-4.00"),
    );
    expect((await rowsIn(f)).map((r) => r[0])).toEqual([
      "day#3", "apart#2026-01-07", "undated#2026-01-08", "missing#2026-01-09",
    ]);
  });

  it("ofx_with_no_readable_transaction_is_an_error", async () => {
    const f = withRows(row("a", "20260230", "-50") + row("b", "20260105", "N/D") + row("s", "20260105", "9", "SALDO DO DIA"));
    await expect(rowsIn(f)).rejects.toBeInstanceOf(NoReadableTransactionsError);
  });

  it.each([
    ["nothing", "", []],
    ["balance_lines", row("s", "20260105", "9", "SALDO DO DIA"), ["balance"]],
  ])("ofx_with_only_%s_is_a_valid_empty_statement", async (_, rows, reasons) => {
    expect(await rowsIn(withRows(rows))).toEqual([]);
    expect((await ignoredIn(withRows(rows)))[0]?.map((s) => s.reason)).toEqual(reasons);
  });

  it("ofx_account_with_nothing_readable_is_still_reviewed_beside_another", async () => {
    const f = OPEN_TAGS + withRows(row("a", "20260230", "-50")).replace("<ACCTID>111", "<ACCTID>222");
    expect((await ignoredIn(f)).map((s) => s?.length)).toEqual([0, 1]);
  });

  it("ofx_ids_keep_their_exact_text", async () => {
    const id = (written: string) => rowsIn(OPEN_TAGS.replace("<FITID>a", `<FITID>${written}`)).then((r) => r[0][0]);
    expect(await id(" -2")).toBe(" -2");
    expect(await id("a  b: 1,5 {x} [y] \"z\" ")).toBe("a  b: 1,5 {x} [y] \"z\"");
    expect(await id("a </FITID>")).toBe("a ");
    expect(await id("a&amp;b&#231;")).toBe("a&bç");
  });

  it("ofx_transaction_is_not_mixed_with_the_blocks_inside_it", async () => {
    const f = OPEN_TAGS.replace(
      "<FITID>a\n",
      "<FITID>a\n<BANKACCTTO>\n<BANKID>0237\n<ACCTID>999\n</BANKACCTTO>\n<PAYEE>\n<NAME>OTHER\n</PAYEE>\n",
    );
    expect(await rowsIn(f)).toEqual(OPEN_TAGS_ROWS);
    expect(await accountsIn(file("a.ofx", f))).toEqual([["111", "checking", ["-50", "7.5"]]]);
  });

  it("ofx_text_may_hold_something_that_looks_like_a_tag", async () => {
    const f = OPEN_TAGS.replace("<MEMO>AÇAÍ MODELO", "<MEMO>LOJA <b>X</b> </MEMO>");
    expect((await rowsIn(f))[0][3]).toBe("LOJA <b>X</b> ");
  });

  it("ofx_currency_and_payee_may_be_plain_values", async () => {
    const f = OPEN_TAGS.replace("<DTPOSTED>", "<PAYEE>LOJA\n<CURRENCY>BRL\n<DTPOSTED>");
    expect(await rowsIn(f)).toEqual(OPEN_TAGS_ROWS);
  });

  it("ofx_open_text_may_hold_something_that_looks_like_a_tag_or_a_comment", async () => {
    const f = OPEN_TAGS.replace("AÇAÍ MODELO", "LOJA <B> X <!-- Y").replace("PÃO MODELO", "C --> D");
    expect((await rowsIn(f)).map((r) => r[3])).toEqual(["LOJA <B> X <!-- Y", "C --> D"]);
  });

  it("ofx_investment_movements_do_not_join_the_checking_account", async () => {
    const investment = "<INVSTMTMSGSRSV1><INVTRANLIST><STMTTRN><TRNAMT>-9<FITID>z</STMTTRN></INVTRANLIST></INVSTMTMSGSRSV1>";
    expect(await rowsIn(OPEN_TAGS.replace("</OFX>", `${investment}\n</OFX>`))).toEqual(OPEN_TAGS_ROWS);
  });

  it("ofx_text_in_cdata_is_read", async () => {
    const f = OPEN_TAGS.replace("<MEMO>AÇAÍ MODELO", "<MEMO><![CDATA[A & <B>]]></MEMO>");
    expect((await rowsIn(f))[0][3]).toBe("A & <B>");
  });

  // Stored forever. The hashes come from `printf '<date>|<amount>|<DESCRIPTION>' | shasum -a 256`.
  it.each([
    ["empty", "<FITID>\n"],
    ["empty_and_closed", "<FITID></FITID>\n"],
    ["missing", ""],
  ])("ofx_transaction_with_its_id_%s_gets_one_from_its_content", async (_, tag) => {
    const f = OPEN_TAGS.replace("<FITID>a\n", tag).replace("<FITID>b\n", tag);
    expect((await rowsIn(f)).map((r) => r[0])).toEqual(["csv:d7ea76811707dda0#1", "csv:11d52d11c8b1dc6b#1"]);
  });

  it("ofx_ignored_lines_without_an_id_do_not_count", async () => {
    const f = withRows(
      row("", "20260105", "-50", "SALDO DO DIA") + row("", "20260230", "-50", "AÇAÍ MODELO") +
        row("", "20260105", "N/D", "AÇAÍ MODELO") + row("", "20260105", "-50", "AÇAÍ MODELO"),
    );
    expect((await rowsIn(f)).map((r) => r[0])).toEqual(["csv:d7ea76811707dda0#1"]);
    expect((await ignoredIn(f))[0].map((s) => s.reason)).toEqual(["balance", "date", "amount"]);
  });

  it("ofx_ids_from_the_bank_stay_the_same_beside_transactions_without_one", async () => {
    const withIds =
      row("a", "20260105", "-1.00") + row("a", "20260105", "-1.00") + row(" -2", "20260105", "-1.00") +
      row("0", "20260105", "-1.00") + row("0", "20260106", "-1.00") + row("  </FITID>", "20260105", "-1.00");
    const ids = ["a", "a#2", " -2", "0#2026-01-05", "0#2026-01-06", "  "];
    expect((await rowsIn(withRows(withIds))).map((r) => r[0])).toEqual(ids);
    const mixed = withRows(row("", "20260105", "-1.00") + withIds + row("", "20260105", "-1.00"));
    expect((await rowsIn(mixed)).map((r) => r[0]).slice(1, -1)).toEqual(ids);
  });

  it("ofx_every_account_in_the_file_gets_its_missing_ids", async () => {
    const f = OPEN_TAGS.replace("<FITID>a\n", "");
    expect((await rowsIn(f + f.replace("<ACCTID>111", "<ACCTID>222"))).map((r) => r[0])).toEqual([
      "csv:d7ea76811707dda0#1", "b", "csv:d7ea76811707dda0#1", "b",
    ]);
  });

  it("ofx_without_ids_overlapping_an_imported_one_selects_only_what_is_new", async () => {
    const first = row("", "20260105", "-5.00", "CAFE") + row("", "20260106", "-7.00", "UBER");
    const again = row("", "20260106", "-7.00", "UBER");
    const selectedIn = async (rows: string, stored: string[]) => {
      const r = await loadStatement(file("extrato.ofx", withRows(rows)));
      if (r.kind !== "parsed") throw new Error("expected a parsed statement");
      const { transactions } = r.parsed;
      const { selected } = planImport(transactions, new Set(stored), []);
      return rowsToImport(transactions, selected).map((t) => txKeyString({ ...t, ofx_fitid: t.ofx_fitid! }));
    };
    const stored = await selectedIn(first + again, []);
    expect(stored).toHaveLength(3);
    expect(await selectedIn(first + again, stored)).toEqual([]);
    // The next statement starts on the 6th and brings one ride more.
    const next = await selectedIn(again + again + again + row("", "20260107", "-7.00", "UBER"), stored);
    expect(next.map((k) => k.split("|").slice(1))).toEqual([["2026-01-06", "-7.00"], ["2026-01-07", "-7.00"]]);
  });

  it("ofx_and_csv_give_the_same_transaction_the_same_id", async () => {
    const csv = await loadStatement(file("Nubank.csv", "date,title,amount\n2026-01-05,Padaria Modelo,50.00\n"));
    if (csv.kind !== "parsed") throw new Error("expected a parsed statement");
    const [ofxRow] = await rowsIn(withRows(row("", "20260105", "-50,00", "PADARIA MODELO")));
    expect(ofxRow[0]).toBe(csv.parsed.transactions[0].fitid);
  });

  it("ofx_files_joined_together_are_all_read", async () => {
    const other = OPEN_TAGS.replace("<ACCTID>111", "<ACCTID>222");
    expect(await accountsIn(file("a.ofx", OPEN_TAGS + other))).toEqual([
      ["111", "checking", ["-50", "7.5"]],
      ["222", "checking", ["-50", "7.5"]],
    ]);
  });

  it("ofx_without_any_statement_is_an_error", async () => {
    await expect(rowsIn("<html><body>Session expired</body></html>")).rejects.toBeInstanceOf(UnsupportedFileError);
    await expect(rowsIn("")).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("ofx_overlapping_a_statement_imported_before_this_reader_adds_no_duplicate", async () => {
    // What the previous reader stored for January's file, as (id, date, amount).
    const stored = [
      ["a", "2026-01-05", "-50"],
      ["b", "2026-01-06", "7.5"],
      ["b#2", "2026-01-06", "1234.56"],
      [" -2", "2026-01-07", "-9.5"],
      ["0#2026-01-08", "2026-01-08", "-1.00"],
      ["0#2026-01-09", "2026-01-09", "-1.00"],
    ].map(([ofx_fitid, date, amount]) => txKeyString({ ofx_fitid, date, amount }));
    const overlapping = OPEN_TAGS.replace(
      "</BANKTRANLIST>",
      row("b", "20260106", "1.234,56") + row(" -2", "20260107", "-9.5") +
        row("0", "20260108", "-1.00") + row("0", "20260109", "-1.00") +
        row("new", "20260110", "-3") + "</BANKTRANLIST>",
    );
    const r = await loadStatement(file("extrato.ofx", overlapping));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    expect([...planImport(r.parsed.transactions, new Set(stored), []).selected]).toEqual(["new|2026-01-10|-3"]);
  });

  it("nubank_csv_with_a_refund_under_its_purchase_id_adds_nothing_when_imported_again", async () => {
    const r = await loadStatement(file("NU_2026-11.csv", bytes("../../countries/BR/banks/nubank/samples/account-refund-same-id.csv")));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    // What the database holds for these rows, as id|date|amount.
    const stored = [
      "6a1f0c2e-0000-4000-8000-000000000011|2026-11-02|-80.00",
      "6a1f0c2e-0000-4000-8000-000000000012|2026-11-03|-12.00",
      "6a1f0c2e-0000-4000-8000-000000000011|2026-11-04|80.00",
    ];
    const { transactions } = r.parsed;
    const first = rowsToImport(transactions, planImport(transactions, new Set(), []).selected);
    expect(first.map((t) => `${t.ofx_fitid}|${t.date}|${t.amount}`)).toEqual(stored);
    const again = planImport(transactions, new Set(stored), country.reversals);
    expect(rowsToImport(transactions, again.selected)).toEqual([]);
    // Imported for the first time, the refund cancels its purchase out.
    expect([...planImport(transactions, new Set(), country.reversals).selected]).toEqual([stored[1]]);
  });

  it("nubank_csv_says_which_layout_read_it", async () => {
    const r = await loadStatement(file("Nubank_2026-10.csv", bytes("../../countries/BR/banks/nubank/samples/card.csv")));
    expect(r.kind).toBe("parsed");
    if (r.kind !== "parsed") return;
    expect(r.layout?.id).toBe("nubank-card");
    expect(r.parsed.transactions.every((t) => t.fitid?.startsWith("csv:"))).toBe(true);
    expect(r.parsed.skipped).toEqual([]);
  });

  // Rows without a bank id are stored under a hash of date, amount and
  // description. These were taken from the app before layouts became data:
  // changing one makes every Nubank card row already imported a new one.
  it("nubank_card_ids_never_change", async () => {
    const bill = `date,title,amount
2026-10-01,Café Modelo,"12,90"
2026-10-02,Loja Modelo -  Parcela 3/4,"1.050,00"
2026-10-03,Pagamento recebido,"- 2.859,82"
2026-10-04,Loja Grande,5000.00
2026-10-05, Café  Modelo ,7.5
2026-10-05,Café Modelo,7.50
2026-10-06,Loja Modelo,1.234
2026-10-07,Loja Modelo,1234.56
2026-10-08,Ajuste,0
2026-10-09,Depósito Modelo,-1234.56
`;
    const ids = async (content: string | Uint8Array) => {
      const r = await loadStatement(file("Nubank.csv", content));
      if (r.kind !== "parsed") throw new Error("expected a parsed statement");
      return r.parsed.transactions.map((t) => `${t.date} ${t.amount} ${t.description} ${t.fitid}`);
    };
    const pinned = [
      "2026-10-01 -12.90 Café Modelo csv:edc651a79f31b373#1",
      "2026-10-02 -1050.00 Loja Modelo - Parcela 3/4 csv:c261c66973c34a27#1",
      "2026-10-03 2859.82 Pagamento recebido csv:065ac6708d74b6a4#1",
      "2026-10-04 -5000.00 Loja Grande csv:68c11f5d2f671bd0#1",
      "2026-10-05 -7.50 Café Modelo csv:715b7f57f5fa9204#1",
      "2026-10-05 -7.50 Café Modelo csv:715b7f57f5fa9204#2",
      "2026-10-06 -1.234 Loja Modelo csv:602acc6f7a3be634#1",
      "2026-10-07 -1234.56 Loja Modelo csv:242416ef1206a0d5#1",
      "2026-10-08 0.00 Ajuste csv:77065e5e360573ff#1",
      "2026-10-09 1234.56 Depósito Modelo csv:6b4367ea8b60bda7#1",
    ];
    expect(await ids(bill)).toEqual(pinned);
    expect(await ids("\uFEFF" + bill.replace(/\n/g, "\r\n"))).toEqual(pinned);
    expect(await ids(single(bill))).toEqual(pinned);
  });

  /** `[date, amount, description]` of every row of a CSV, or why not. */
  async function csvRows(content: string) {
    const r = await loadStatement(file("extrato.csv", content));
    if (r.kind !== "parsed") return r.kind;
    return r.parsed.transactions.map((t) => [t.date, t.amount, t.description]);
  }
  const interAccount = (...rows: string[]) =>
    `Extrato Conta Corrente\nConta ;1\nPeríodo ;x\nSaldo ;1,00\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n${rows.join("\n")}\n`;
  const interCard = (...rows: string[]) => `"Data","Lançamento","Categoria","Tipo","Valor"\n${rows.join("\n")}\n`;

  const c6Account = (...rows: string[]) =>
    `Extrato\n\nData Lançamento,Data Contábil,Título,Descrição,Entrada(R$),Saída(R$),Saldo do Dia(R$)\n${rows.join("\n")}\n`;
  const c6Card = (...rows: string[]) =>
    `Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)\n${rows.join("\n")}\n`;
  const bb = (...rows: string[]) =>
    `"Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"\n${rows.join("\n")}\n`;
  const santander = (...rows: string[]) =>
    `Extrato de conta corrente\nNome;P\nPeríodo do extrato;x\n\nLançamentos:\nData;Descrição;Valor;Saldo\n${rows.join("\n")}\n`;
  const itau = (...rows: string[]) => `data;lançamento;ag./origem;valor (R$);saldos (R$)\n${rows.join("\n")}\n`;
  const mercadoPago = (...rows: string[]) =>
    `INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE\n0,00;0,00;0,00;0,00\n\nRELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE\n${rows.join("\n")}\n`;

  it.each<[string, string, string]>([
    ["nubank account purchase", "Data,Valor,Identificador,Descrição\n01/03/2026,-10.00,a,Compra\n", "-10.00"],
    ["nubank account deposit", "Data,Valor,Identificador,Descrição\n01/03/2026,10.00,a,Pix\n", "10.00"],
    ["nubank card purchase", "date,title,amount\n2026-03-01,Loja,10.00\n", "-10.00"],
    ["nubank card payment", "date,title,amount\n2026-03-01,Pagamento recebido,-10.00\n", "10.00"],
    ["inter account purchase", interAccount("01/03/2026;Compra no débito;Loja;-10,00;0,00"), "-10.00"],
    ["inter account deposit", interAccount("01/03/2026;Pix recebido;Maria;10,00;0,00"), "10.00"],
    ["inter account without type purchase", 'Data Lançamento;Descrição;Valor;Saldo\n01/03/2026;Compra: "Loja";-10,00;0,00\n', "-10.00"],
    ["inter account without type deposit", 'Data Lançamento;Descrição;Valor;Saldo\n01/03/2026;Pix: "Maria";10,00;0,00\n', "10.00"],
    ["inter card purchase", interCard('"01/03/2026","LOJA","COMPRAS","Compra à vista","R$ 10,00"'), "-10.00"],
    ["inter card refund", interCard('"01/03/2026","LOJA","COMPRAS","Compra à vista","-R$ 10,00"'), "10.00"],
    ["inter card payment, negative", interCard('"01/03/2026","PAGAMENTO ON LINE","OUTROS","Compra à vista","-R$ 10,00"'), "10.00"],
    ["inter card payment, positive", interCard('"01/03/2026","PAGAMENTO ON LINE","OUTROS","Compra à vista","R$ 10,00"'), "10.00"],
    ["inter card payment, other wording", interCard('"01/03/2026","Pagto  Débito Automático","OUTROS","Compra à vista","R$ 10,00"'), "10.00"],
    ["c6 account purchase", c6Account("01/03/2026,01/03/2026,DEBITO DE CARTAO,LOJA,0.00,10.00,0.00"), "-10.00"],
    ["c6 account deposit", c6Account("01/03/2026,01/03/2026,Pix recebido,MARIA,10.00,0.00,0.00"), "10.00"],
    ["c6 card purchase", c6Card("01/03/2026;P;0;Loja;LOJA;Única;0;0;10.00"), "-10.00"],
    ["c6 card purchase in dollars", c6Card("01/03/2026;P;0;Loja;LOJA;Única;2.00;5.00;10.00"), "-10.00"],
    ["c6 card payment", c6Card('01/03/2026;P;0;-;"Inclusao de Pagamento    ";Única;0;0;-10.00'), "10.00"],
    ["banco do brasil purchase", bb('"01/03/2026","Compra com Cartão","LOJA","1","-10,00","Saída"'), "-10.00"],
    ["banco do brasil purchase, unsigned", bb('"01/03/2026","Compra com Cartão","LOJA","1","10,00","Saída"'), "-10.00"],
    ["banco do brasil deposit", bb('"01/03/2026","Pix - Recebido","MARIA","1","10,00","Entrada"'), "10.00"],
    ["santander purchase", santander('01/03/2026;"Pix enviado\nLoja";-10,00;0,00'), "-10.00"],
    ["santander deposit", santander('01/03/2026;"Pix recebido\nMaria";10,00;0,00'), "10.00"],
    ["itau purchase", itau("01/03/2026;RSHOP-LOJA-01/03;;-10,00;"), "-10.00"],
    ["itau deposit", itau("01/03/2026;PIX TRANSF MARIA01/03;;10,00;"), "10.00"],
    ["mercado pago purchase", mercadoPago("01-03-2026;Pagamento Loja;1;-10,00;0,00"), "-10.00"],
    ["mercado pago deposit", mercadoPago("01-03-2026;Pix recebido Maria;1;10,00;0,00"), "10.00"],
    // A merchant whose name only starts like a payment is a purchase.
    ["inter card purchase at a payment company", interCard('"01/03/2026","PAGAMENTO ON LINE LOJA","OUTROS","Compra à vista","R$ 10,00"'), "-10.00"],
  ])("csv_sign_of_%s", async (_, content, amount) => {
    expect((await csvRows(content))[0][1]).toBe(amount);
  });

  it("inter_statement_with_a_single_transaction_is_recognized", async () => {
    expect(await csvRows(interAccount("01/03/2026;Pix enviado ;Loja Modelo;-10,00;0,00"))).toEqual([
      ["2026-03-01", "-10.00", "Pix enviado - Loja Modelo"],
    ]);
  });

  it("inter_amount_without_cents_is_thousands", async () => {
    expect(await csvRows(interCard('"01/03/2026","LOJA","COMPRAS","Compra à vista","R$ 1.234"'))).toEqual([
      ["2026-03-01", "-1234.00", "LOJA"],
    ]);
  });

  // `-35.50` read with a decimal comma would be 3550.
  it("inter_amount_with_a_decimal_point_is_refused_not_misread", async () => {
    expect(await csvRows(interAccount("01/03/2026;Pix enviado;Loja;-35.50;0.00"))).toBe("refused_csv");
  });

  it("inter_description_does_not_repeat_the_movement", async () => {
    const rows = await csvRows(interAccount(
      "01/03/2026;Compra no débito;Compra no debito - Loja Modelo;-10,00;0,00",
      "01/03/2026;Pix;Pixel Loja;-10,00;0,00",
      "01/03/2026;Tarifa;;-10,00;0,00",
    ));
    expect((rows as string[][]).map((r) => r[2])).toEqual(["Compra no debito - Loja Modelo", "Pix - Pixel Loja", "Tarifa"]);
  });

  // The date is the purchase's in every bill, so only the number tells the
  // March installment from April's.
  it("inter_installments_of_one_purchase_are_different_transactions", async () => {
    const id = async (kind: string) => {
      const r = await loadStatement(file("a.csv", interCard(`"05/01/2026","LOJA","COMPRAS","${kind}","R$ 10,00"`)));
      return r.kind === "parsed" && r.parsed.transactions[0].fitid;
    };
    expect(await id("Parcela 3/12")).not.toBe(await id("Parcela 4/12"));
    expect(await id("Parcela 3/12")).toBe(await id("Parcela 3/12 da compra"));
  });

  /** The lines a CSV's review lists as ignored. */
  async function csvIgnored(content: string) {
    const r = await loadStatement(file("extrato.csv", content));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    return r.parsed.skipped;
  }

  it("csv_balance_lines_are_listed_with_what_the_bank_wrote", async () => {
    const f = interAccount(
      "01/03/2026;SALDO ANTERIOR;Saldo Anterior;1.500,00;1.500,00",
      "02/03/2026;Pix enviado;Saldo Anterior Bar;-10,00;1.490,00",
      "Saldo final;;;;1.490,00",
    );
    expect(await csvRows(f)).toEqual([["2026-03-02", "-10.00", "Pix enviado - Saldo Anterior Bar"]]);
    expect(await csvIgnored(f)).toEqual([
      { date: "2026-03-01", amount: "1500.00", description: "Saldo Anterior", reason: "balance" },
      { date: "", amount: "", description: "Saldo final", reason: "balance" },
    ]);
  });

  it("csv_with_only_balance_lines_is_a_valid_empty_statement", async () => {
    expect(await csvRows(itau("01/03/2026;SALDO ANTERIOR;;;3,00"))).toEqual([]);
    expect(await csvRows(itau("01/03/2026;SALDO ANTERIOR;;;3,00", "x;LOJA;;-1,00;"))).toBe("refused_csv");
  });

  it("itau_future_transactions_are_never_imported", async () => {
    const f = itau(
      "01/03/2026;RSHOP-LOJA-01/03;;-10,00;",
      "05/04/2026;LANÇAMENTO FUTURO;;-99,00;",
      "02/03/2026;TAR EXEMPLO;;-5,00;",
      "06/04/2026;LANÇAMENTO FUTURO - PIX;;-9,00;",
      "lançamentos futuros 04/2026;;;;",
      "10/04/2026;SISPAG SALÁRIO;;8.500,00;",
    );
    expect(await csvRows(f)).toEqual([["2026-03-01", "-10.00", "RSHOP-LOJA-01/03"], ["2026-03-02", "-5.00", "TAR EXEMPLO"]]);
    expect(await csvIgnored(f)).toEqual([
      { date: "2026-04-05", amount: "-99.00", description: "LANÇAMENTO FUTURO", reason: "future" },
      { date: "2026-04-06", amount: "-9.00", description: "LANÇAMENTO FUTURO - PIX", reason: "future" },
      { date: "", amount: "", description: "lançamentos futuros 04/2026", reason: "future" },
      { date: "2026-04-10", amount: "8500.00", description: "SISPAG SALÁRIO", reason: "future" },
    ]);
  });

  // The type says which way the money went, so without it a line could be
  // anything: a balance worded in a new way would become income.
  it.each([["10,00", ""], ["-10,00", "Entrada"], ["10,00", "Outro"]])(
    "banco_do_brasil_%s_of_type_%j_is_refused",
    async (amount, type) => {
      const f = bb('"01/03/2026","Tarifa","","1","-5,00","Saída"', `"02/03/2026","Lançamento","","2","${amount}","${type}"`);
      expect(await csvRows(f)).toHaveLength(1);
      expect(await csvIgnored(f)).toEqual([{ line: 3, reason: "amount" }]);
    },
  );

  it("c6_amounts_are_read_with_either_decimal_mark_and_never_guessed", async () => {
    const amounts = async (written: string) => {
      const rows = await csvRows(c6Account(`01/03/2026,01/03/2026,A,B,0.00,1.00,0.00`, `02/03/2026,02/03/2026,A,B,"0,00","${written}",0.00`));
      return (rows as string[][])[1]?.[1] ?? null;
    };
    expect(await amounts("1234.56")).toBe("-1234.56");
    expect(await amounts("1.234,56")).toBe("-1234.56");
    expect(await amounts("1,234.56")).toBe("-1234.56");
    expect(await amounts("23,8")).toBe("-23.80");
    expect(await amounts("1234")).toBe("-1234.00");
    // A thousand or one and a bit: nothing in the row says which.
    expect(await amounts("1.234")).toBeNull();
    expect(await amounts("1,234")).toBeNull();
  });

  it("c6_negative_money_in_is_refused_not_income", async () => {
    const f = c6Account(
      "01/03/2026,01/03/2026,A,B,-10.00,0.00,0.00",
      "01/03/2026,01/03/2026,A,B,(10.00),0.00,0.00",
      "02/03/2026,02/03/2026,A,B,5.00,0.00,0.00",
    );
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["5.00"]);
    expect(await csvIgnored(f)).toEqual([{ line: 4, reason: "amount" }, { line: 5, reason: "amount" }]);
    expect(await csvRows(itau("01/03/2026;LOJA;;(-10,00);"))).toBe("refused_csv");
  });

  // An unquoted delimiter pushes every amount one column to the right.
  it.each([
    ["itau, one more", itau("01/03/2026;LOJA;;-5,00;", "02/03/2026;LOJA;FILIAL;1234;-87,30;")],
    ["santander, one more", santander("01/03/2026;LOJA;-5,00;0,00", "02/03/2026;LOJA;10,00;-87,30;")],
    ["c6, one less", c6Account("01/03/2026,01/03/2026,A,B,0.00,5.00,0.00", "02/03/2026,02/03/2026,LOJA,0.00,10.00,55.00")],
  ])("csv_row_with_other_columns_than_the_header_is_refused_%s", async (_, f) => {
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-5.00"]);
    expect((await csvIgnored(f)).map((s) => s.reason)).toEqual(["amount"]);
  });

  it("csv_rows_may_all_end_in_a_delimiter_the_header_lacks", async () => {
    const f = interAccount("01/03/2026;Pix;A;-10,00;0,00;", "02/03/2026;Pix;B;5,00;0,00;");
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-10.00", "5.00"]);
  });

  it("csv_rows_may_all_leave_the_last_column_out", async () => {
    const f = interAccount("01/03/2026;Pix;A;-10,00", "02/03/2026;Pix;B;5,00");
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-10.00", "5.00"]);
  });

  it("csv_ignored_line_is_its_line_in_the_file", async () => {
    const f = santander('01/03/2026;"Pix\nA";-1,00;0,00', "", '02/03/2026;"Pix\nB";-1,00;0,00', "03/03/2026;C;x;0,00");
    expect(await csvIgnored(f)).toEqual([{ line: 12, reason: "amount" }]);
  });

  // The whole statement read as one row, or a row gone, is never silent.
  it("csv_quote_never_closed_in_the_last_column_loses_no_row", async () => {
    const f = bb(
      '"02/03/2026","Tarifa","","1","-5,00","Saída',
      '"03/03/2026","Pix","ANA","2","-7,00","Saída"',
      '"04/03/2026","Pix","BIA","3","-8,00","Saída"',
    );
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-5.00", "-7.00", "-8.00"]);
  });

  it.each([
    ["santander", santander("01/03/2026;LOJA;-5,00;0,00", "02/03/2026;Saldo anterior;500,00;500,00")],
    ["mercado pago", mercadoPago("01-03-2026;Loja;1;-5,00;0,00", "02-03-2026;Saldo anterior;2;500,00;500,00")],
    ["c6", c6Account("01/03/2026,01/03/2026,A,B,0.00,5.00,0.00", "02/03/2026,02/03/2026,Saldo anterior,,500.00,0.00,0.00")],
    ["inter, with a text of its own", interAccount("01/03/2026;Pix;A;-5,00;0,00", "02/03/2026;SALDO ANTERIOR;Fevereiro;500,00;500,00")],
  ])("csv_balance_is_not_income_in_%s", async (_, f) => {
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-5.00"]);
    expect((await csvIgnored(f)).map((s) => s.reason)).toEqual(["balance"]);
  });

  it("csv_row_with_more_columns_than_the_header_is_refused_not_misread", async () => {
    const f = c6Account(
      "01/03/2026,01/03/2026,DEBITO,LOJA,0.00,10.00,5.00",
      "02/03/2026,02/03/2026,PIX, MARIA,Pix,10.00,0.00,5.00",
      "03/03/2026,03/03/2026,PIX,MARIA,1500,00,0,00,5,00",
      "04/03/2026,04/03/2026,PIX,MARIA,5.00,0.00,5.00",
    );
    expect((await csvRows(f) as string[][]).map((r) => r[1])).toEqual(["-10.00", "5.00"]);
    expect(await csvIgnored(f)).toEqual([{ line: 5, reason: "amount" }, { line: 6, reason: "amount" }]);
  });

  it("c6_card_reads_reais_whatever_the_order_and_case_of_the_columns", async () => {
    const f = "Valor (Em R$);Data De Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Cotação (em R$);Valor (Em US$)\n10.00;01/03/2026;P;0;x;LOJA;Única;5.00;2.00\n";
    expect(await csvRows(f)).toEqual([["2026-03-01", "-10.00", "LOJA"]]);
    expect(await csvRows(f.replace("Em R$", "a").replace("Em US$", "b"))).toBe("refused_csv");
  });

  it("c6_card_installments_of_one_purchase_are_different_transactions", async () => {
    const rows = await csvRows(c6Card("05/01/2026;P;0;x;LOJA;3/12;0;0;10.00", "05/01/2026;P;0;x;LOJA;4/12;0;0;10.00"));
    expect((rows as string[][]).map((r) => r[2])).toEqual(["LOJA - Parcela 3/12", "LOJA - Parcela 4/12"]);
  });

  it("a_file_with_santanders_header_alone_is_not_taken_for_santander", async () => {
    const row = "01/03/2026;Loja;-10,00;0,00";
    expect(await csvRows(santander(row))).toHaveLength(1);
    expect(await csvRows(`Data;Descrição;Valor;Saldo\n${row}\n`)).toBe("refused_csv");
    expect(await csvRows(`Extrato\nOutro Banco;x\nPeríodo;x\nData;Descrição;Valor;Saldo\n${row}\n`)).toBe("refused_csv");
  });

  it("mercado_pago_repeated_ids_are_told_apart", async () => {
    const r = await loadStatement(file("a.csv", mercadoPago(
      "01-03-2026;Pagamento Loja;7;-10,00;0,00",
      "01-03-2026;Pagamento Loja;7;-10,00;0,00",
      "02-03-2026;Pagamento Loja;7;10,00;0,00",
      "02-03-2026;Rendimentos;8;1,00;0,00",
    )));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    expect(r.parsed.transactions.map((t) => t.fitid)).toEqual(["7#2026-03-01", "7#2026-03-01#2", "7#2026-03-02", "8"]);
  });

  it("csv_of_an_unknown_layout_is_refused", async () => {
    const r = await loadStatement(file("inter.csv", "Data;Histórico;Valor\n01/10/2026;PIX;-10,00"));
    expect(r).toMatchObject({ kind: "refused_csv", file: { name: "inter.csv" } });
    expect(r).not.toHaveProperty("layout");
  });

  // The bank kept its columns and changed what is in them: not an unknown bank.
  it.each([
    ["date", "01/10/2026,Uber,10.00"],
    ["amount", "2026-10-01,Uber,ten"],
  ])("csv_of_a_known_layout_with_no_readable_%s_is_refused_naming_it", async (column, row) => {
    const r = await loadStatement(file("Nubank.csv", `date,title,amount\n${row}\n`));
    expect(r).toMatchObject({ kind: "refused_csv", layout: { id: "nubank-card" }, unreadable: column });
  });

  // A layout mapped by hand put the description together its own way, so the
  // same transaction was stored under another id.
  it("csv_rows_stored_through_a_hand_made_mapping_are_probable_duplicates", async () => {
    const r = await loadStatement(file("inter.csv", interAccount(
      "01/03/2026;Pix enviado;Loja Modelo;-10,00;0,00",
      "02/03/2026;Pix enviado;Loja Nova;-20,00;0,00",
    )));
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    const { transactions } = r.parsed;
    const [byHand] = await withSyntheticFitids([{ ...transactions[0], fitid: null, description: "Loja Modelo" }]);
    expect(byHand.fitid).not.toBe(transactions[0].fitid);

    const keys = [...rowKeys(transactions)];
    // What the backend answers for an account holding `byHand`: see
    // `a_csv_row_stored_under_a_hand_made_mapping_is_probable`.
    const plan = planImport(transactions, new Set(), [], new Set([keys[0]]));
    expect([...plan.probable]).toEqual([keys[0]]);
    expect(rowsToImport(transactions, plan.selected).map((t) => t.description)).toEqual(["Pix enviado - Loja Nova"]);
  });

  it("extension_is_case_insensitive", async () => {
    const r = await loadStatement(file("EXTRATO.CSV", bytes("../../countries/BR/banks/nubank/samples/account.csv")));
    expect(r.kind).toBe("parsed");
  });

  it("other_extension_rejected", async () => {
    await expect(loadStatement(file("fatura.pdf", "%PDF"))).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("empty_csv_message", async () => {
    await expect(loadStatement(file("vazio.csv", "Data,Valor\n"))).rejects.toBeInstanceOf(CsvEmptyError);
  });
});

describe("loadStatementFromPath", () => {
  beforeEach(() => vi.clearAllMocks());

  it("read_failure_is_statement_read_error", async () => {
    readFileBytes.mockRejectedValue(new Error("gone"));
    await expect(loadStatementFromPath("/x/a.csv")).rejects.toBeInstanceOf(StatementReadError);
  });

  it("names_file_after_path", async () => {
    readFileBytes.mockResolvedValue(bytes("../../countries/BR/banks/nubank/samples/card.csv"));
    const r = await loadStatementFromPath("C:\\Users\\a\\Nubank.csv");
    expect(r.file.name).toBe("Nubank.csv");
  });

  // Whatever marks a watched file `invalid` (permanent) relies on this: junk
  // content must not look like a transient read failure.
  it("content_failure_is_not_a_read_error", async () => {
    readFileBytes.mockResolvedValue(new TextEncoder().encode("<OFX>"));
    await expect(loadStatementFromPath("/tmp/lixo.ofx")).rejects.toThrow();
    await expect(loadStatementFromPath("/tmp/lixo.ofx")).rejects.not.toBeInstanceOf(StatementReadError);
  });
});
