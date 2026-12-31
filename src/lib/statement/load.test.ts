import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

const readFileBytes = vi.hoisted(() => vi.fn());
vi.mock("$lib/api/files", () => ({ readFileBytes }));

import { StatementReadError } from "./errors";
import { loadStatement, loadStatementFromPath, UnsupportedFileError } from "./load";
import { CsvEmptyError } from "$lib/csv/read";
import { txKeyString } from "$lib/api/transactions";
import { planImport } from "$lib/ofx/selection";

const bytes = (rel: string) => new Uint8Array(readFileSync(join(__dirname, "..", rel)));
const file = (name: string, content: Uint8Array | string) =>
  new File([typeof content === "string" ? new TextEncoder().encode(content) : (content as BlobPart)], name);

describe("loadStatement", () => {
  it("ofx_goes_through_ofx_parser", async () => {
    const r = await loadStatement(file("itau.ofx", bytes("ofx/__fixtures__/itau-minimal.ofx")), []);
    expect(r.kind).toBe("parsed");
    if (r.kind !== "parsed") return;
    expect(r.formatId).toBeUndefined();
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
    const r = await loadStatement(f, []);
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
    const r = await loadStatement(file("extrato.ofx", content), []);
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
    ["       -9,50", "-9.50"],
    ["N/D", "N/D"],
  ])("ofx_amount_%s_is_%s", async (written, amount) => {
    expect((await rowsIn(OPEN_TAGS.replace("-50\n", `${written}\n`)))[0][2]).toBe(amount);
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

  it("ofx_transactions_without_an_id_have_none", async () => {
    const f = OPEN_TAGS.replace("<FITID>a", "<FITID>").replace("<FITID>b", "<FITID></FITID>");
    expect((await rowsIn(f)).map((r) => r[0])).toEqual([null, null]);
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
    const row = (id: string, day: string, amount: string) =>
      `<STMTTRN>\n<DTPOSTED>${day}\n<TRNAMT>${amount}\n<FITID>${id}\n<MEMO>x\n</STMTTRN>\n`;
    const overlapping = OPEN_TAGS.replace(
      "</BANKTRANLIST>",
      row("b", "20260106", "1.234,56") + row(" -2", "20260107", "-9.5") +
        row("0", "20260108", "-1.00") + row("0", "20260109", "-1.00") +
        row("new", "20260110", "-3") + "</BANKTRANLIST>",
    );
    const r = await loadStatement(file("extrato.ofx", overlapping), []);
    if (r.kind !== "parsed") throw new Error("expected a parsed statement");
    expect([...planImport(r.parsed.transactions, new Set(stored), []).selected]).toEqual(["new"]);
  });

  it("nubank_csv_parsed_with_builtin", async () => {
    const r = await loadStatement(file("Nubank_2026-10.csv", bytes("csv/__fixtures__/nubank-card.csv")), []);
    expect(r.kind).toBe("parsed");
    if (r.kind !== "parsed") return;
    expect(r.formatId).toBe("nubank-card");
    expect(r.parsed.transactions.every((t) => t.fitid?.startsWith("csv:"))).toBe(true);
    expect(r.parsed.skipped).toEqual([]);
  });

  it("unknown_csv_needs_mapping", async () => {
    const r = await loadStatement(file("inter.csv", "Data;Histórico;Valor\n01/10/2026;PIX;-10,00"), []);
    expect(r.kind).toBe("needs_mapping");
    if (r.kind !== "needs_mapping") return;
    expect(r.guess).toEqual({ date: 0, description: 1, amount: 2 });
    expect(r.table.rows).toHaveLength(1);
  });

  // The bank changed its date layout but kept the header: the built-in format
  // can't read a single row, and can't be deleted either. The user gets the
  // mapping screen, seeded from that format, pointing at the failing column.
  it("matched_format_failing_every_row_returns_mapping", async () => {
    const r = await loadStatement(file("Nubank.csv", "date,title,amount\n01/10/2026,Uber,10.00\n"), []);
    expect(r.kind).toBe("needs_mapping");
    if (r.kind !== "needs_mapping") return;
    expect(r.seed?.id).toBe("nubank-card");
    expect(r.failed).toBe("date");
  });

  it("extension_is_case_insensitive", async () => {
    const r = await loadStatement(file("EXTRATO.CSV", bytes("csv/__fixtures__/nubank-checking.csv")), []);
    expect(r.kind).toBe("parsed");
  });

  it("other_extension_rejected", async () => {
    await expect(loadStatement(file("fatura.pdf", "%PDF"), [])).rejects.toBeInstanceOf(UnsupportedFileError);
  });

  it("empty_csv_message", async () => {
    await expect(loadStatement(file("vazio.csv", "Data,Valor\n"), [])).rejects.toBeInstanceOf(CsvEmptyError);
  });
});

describe("loadStatementFromPath", () => {
  beforeEach(() => vi.clearAllMocks());

  it("read_failure_is_statement_read_error", async () => {
    readFileBytes.mockRejectedValue(new Error("gone"));
    await expect(loadStatementFromPath("/x/a.csv", [])).rejects.toBeInstanceOf(StatementReadError);
  });

  it("names_file_after_path", async () => {
    readFileBytes.mockResolvedValue(bytes("csv/__fixtures__/nubank-card.csv"));
    const r = await loadStatementFromPath("C:\\Users\\a\\Nubank.csv", []);
    expect(r.file.name).toBe("Nubank.csv");
  });

  // Whatever marks a watched file `invalid` (permanent) relies on this: junk
  // content must not look like a transient read failure.
  it("content_failure_is_not_a_read_error", async () => {
    readFileBytes.mockResolvedValue(new TextEncoder().encode("<OFX>"));
    await expect(loadStatementFromPath("/tmp/lixo.ofx", [])).rejects.toThrow();
    await expect(loadStatementFromPath("/tmp/lixo.ofx", [])).rejects.not.toBeInstanceOf(StatementReadError);
  });
});
