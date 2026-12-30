import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi, beforeEach } from "vitest";

const readFileBytes = vi.hoisted(() => vi.fn());
vi.mock("$lib/api/files", () => ({ readFileBytes }));

import { StatementReadError } from "./errors";
import { loadStatement, loadStatementFromPath, UnsupportedFileError } from "./load";
import { CsvEmptyError } from "$lib/csv/read";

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
