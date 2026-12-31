import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadForCheck, renderTotals } from "./check";
import { renderReport, statementFacts } from "./report";
import { loadStatement } from "./load";

const BANKS = join(__dirname, "../../../countries/BR/banks");
const samples = readdirSync(BANKS, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .flatMap(({ name: bank }) =>
    readdirSync(join(BANKS, bank, "samples"))
      .filter((f) => !f.endsWith(".json"))
      .map((f) => ({ name: `${bank}/${f}`, path: join(BANKS, bank, "samples", f) })),
  );
const sample = (name: string) => readFileSync(join(BANKS, name.replace("/", "/samples/")));
const file = (name: string, content: string | Uint8Array) => new File([content as BlobPart], name);
const report = async (name: string, content: string | Uint8Array) =>
  renderReport(await statementFacts(await loadForCheck(file(name, content))), "1.2.3");
const lines = (...rows: string[]) => rows.join("\n") + "\n";

describe("what the report says", () => {
  it("a CSV of a known layout", async () => {
    expect(await report("extrato.csv", sample("itau/account.csv"))).toBe(
      lines(
        "Finoinc 1.2.3, CSV statement",
        "Result: matches the known layout itau-checking",
        "Encoding: windows-1252",
        "Columns, as the layout names them: data | lançamento | ag./origem | valor (R$) | saldos (R$)",
        "Bank: Itaú",
        "Account: checking",
        "Layout: itau-checking, from public examples",
        ITAU_COUNTS,
      ),
    );
  });

  it("an OFX of a known bank, with its ignored lines by reason", async () => {
    const said = await report("extrato.ofx", sample("banco-do-brasil/account.ofx"));
    expect(said).toContain("Finoinc 1.2.3, OFX statement\nResult: matches the known layout banco-do-brasil-ofx-checking\nEncoding: utf-8\n");
    expect(said).toContain("Bank: Banco do Brasil\nAccount: checking\nLayout: banco-do-brasil-ofx-checking, from public examples\n");
    expect(said).toMatch(/^Ignored: \d+ \(.*balance \d+.*\)$/m);
  });

  // No sources agree on C6's card OFX, so `bank.json` has no entry for it.
  it("every account in the file", async () => {
    const account = (n: number, amounts: string[]) =>
      `<CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><BANKID>336<ACCTID>${n}</CCACCTFROM><BANKTRANLIST>` +
      amounts.map((a, i) => `<STMTTRN><DTPOSTED>20260301<TRNAMT>${a}<FITID>${i}<MEMO>X</STMTTRN>`).join("") +
      "</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS>";
    const said = await report("a.ofx", `<OFX>${account(1, ["-1.00", "-2.00", "3.00"])}${account(2, ["4.00", "x"])}</OFX>`);
    expect(said).toContain("Account 1 of 2: card\nRead: 3 (incoming 1, outgoing 2)\nIgnored: 0\n");
    expect(said).toContain("Account 2 of 2: card\nRead: 1 (incoming 1, outgoing 0)\nIgnored: 1 (unreadable amount 1)\n");
    expect(said).toContain("Result: read, but Finoinc has no known OFX layout of that bank for this kind of account. 1 line could not be read");
  });

  it("an OFX of an unknown bank, without the code it gives", async () => {
    const ofx = "<OFX><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>9876<ACCTID>1</BANKACCTFROM><STMTTRN><DTPOSTED>20260301<TRNAMT>1.00<FITID>1<MEMO>X</STMTTRN></STMTRS></STMTTRNRS></OFX>";
    const said = await report("a.ofx", ofx);
    expect(said).toContain("Result: read, but Finoinc does not know the bank");
    expect(said).toContain("Bank: not recognized (the file has a bank code, and no known bank uses it)");
    expect(said).not.toContain("9876");
    expect(await report("a.ofx", ofx.replace("<BANKID>9876", ""))).toContain("Bank: not recognized (the file has no bank code)");
  });

  it("what differs from the closest layout", async () => {
    const said = await report("a.csv", lines("Data;Lançamento;Categoria;Moeda;Valor", "01/03/2026;LOJA;X;BRL;1,00", "02/03/2026;LOJA;X;BRL;1,00"));
    expect(said).toContain("Result: not a known layout");
    expect(said).toContain("Columns: Data | Lançamento | Categoria | Moeda | Valor\n");
    expect(said).toContain("Closest layout: inter-card\nMissing from this file: Tipo\nOnly in this file: Moeda\n");
    expect(said).toContain("Rows: 2\n");
  });

  it("a layout told apart only by the lines above it", async () => {
    const said = await report("a.csv", lines("Data;Descrição;Valor;Saldo", "01/03/2026;LOJA;1,00;1,00"));
    expect(said).toContain("Closest layout: santander-checking\nThe columns are the same, but the lines above them are not");
  });

  it("a column that repeats, which the layout does not say how to tell apart", async () => {
    const said = await report("a.csv", lines("Data,Valor,Valor,Identificador,Descrição", "01/03/2026,1.00,2.00,a,LOJA"));
    expect(said).toContain("Closest layout: nubank-checking\nThe columns have the same names, but some repeat");
    expect(said).not.toContain("lines above");
  });

  it("an OFX with no transactions", async () => {
    const said = await report("a.ofx", "<OFX><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><BANKID>336<ACCTID>1</CCACCTFROM></CCSTMTRS></CCSTMTTRNRS></OFX>");
    expect(said).toContain("for this kind of account. It has no transactions");
  });

  it("a known layout whose values changed", async () => {
    const said = await report("a.csv", lines("date,title,amount", "01/03/2026,LOJA,1.00", "02/03/2026,LOJA,1.00"));
    expect(said).toContain("Result: has the columns of nubank-card, but no transaction has a date written as yyyy-mm-dd");
    expect(said).toContain("Bank: Nubank\nAccount: card\nLayout: nubank-card, from public examples\nRead: 0 of 2 rows\n");
  });

  it.each([
    ["a.ofx", "<html>", "Result: not a statement"],
    ["a.pdf", "%PDF", "Result: not an .ofx or .csv file"],
    ["a.csv", "", "Result: no rows found"],
    ["a.csv", "Data;Valor\n", "Result: no rows found"],
    ["a.ofx", "<OFX><STMTTRN><DTPOSTED>x<TRNAMT>y<MEMO>z</STMTTRN></OFX>", "Result: none of its transactions could be read"],
  ])("%s holding %o", async (name, content, expected) => {
    expect(await report(name, content)).toContain(expected);
  });

  it("the reasons when no transaction could be read", async () => {
    expect(await report("a.ofx", "<OFX><STMTTRN><DTPOSTED>x<TRNAMT>1.00<MEMO>z</STMTTRN></OFX>")).toContain(
      "Read: 0 (incoming 0, outgoing 0)\nIgnored: 1 (unreadable date 1)\n",
    );
  });

  it("takes a file the app already loaded", async () => {
    const loaded = await loadStatement(file("a.csv", lines("Data;Valor;Moeda", "01/03/2026;1,00;BRL")), []);
    expect(await statementFacts(loaded)).toMatchObject({ result: "unknown layout", columns: ["Data", "Valor", "Moeda"] });
  });
});

const ITAU_COUNTS = "Read: 3 (incoming 1, outgoing 2)\nIgnored: 3 (balance 2, future 1)";

describe("columns", () => {
  const columns = async (content: string) =>
    (await report("a.csv", content)).match(/^Columns: (.*)$/m)?.[1];
  const row = "01/03/2026;PADARIA ZULMIRA;1,00";

  it.each([
    ["no header", lines(row, row, row)],
    ["no header, and a row with no digits", lines("Zulmira;Pagamento;Saldo", row, row)],
    ["a header with an account number", lines("Data;Conta 12345-6;Valor", row, row)],
    ["a row of known words that is not above its values", lines("Total;Débito;Data", "01/03/2026;LOJA;1,00", "02/03/2026;LOJA;1,00")],
    ["a title block instead", lines("Nome;Zulmira;Valor", row, row)],
  ])("says there is none for %s", async (_, content) => {
    expect(await columns(content)).toBe("no header recognized, so nothing of it is shown");
  });

  it.each([
    ["Data;Zulmira Souza;Valor", "Data | (not shown) | Valor"],
    ["Data;Valor (Zulmira);Valor", "Data | (not shown) | Valor"],
    ["Data;Descrição Зульмира;Valor", "Data | (not shown) | Valor"],
    ["Data;Descrição @zulmira;Valor", "Data | (not shown) | Valor"],
    ["dataLancamento;Histórico;VALOR_TOTAL", "dataLancamento | Histórico | VALOR_TOTAL"],
    ["Date;Description;Amount", "Date | Description | Amount"],
  ])("hides what is not a known word in %s", async (header, expected) => {
    expect(await columns(lines(header, row, row))).toBe(expected);
  });

  it("finds the header below lines of the same width", async () => {
    expect(await columns(lines("Cliente;Zulmira;Souza", "Data;Histórico;Valor", row, row))).toBe("Data | Histórico | Valor");
  });

  it("passes over a row of known words above the header, and counts the rows below it", async () => {
    const said = await report("a.csv", lines("Total;Débito;Data;Tipo", "Data;Histórico;Valor;Moeda", "01/03/2026;LOJA;1,00;BRL", "02/03/2026;LOJA;1,00;BRL"));
    expect(said).toContain("Columns: Data | Histórico | Valor | Moeda\n");
    expect(said).toContain("Rows: 2\n");
  });

  it("does not repeat what a known layout ignores in parentheses", async () => {
    const said = await report("a.csv", lines("Data (Zulmira),Valor,Identificador,Descrição", "01/03/2026,1.00,a,LOJA"));
    expect(said).toContain("nubank-checking");
    expect(said).not.toContain("Zulmira");
  });
});

/** Everything the file says that is not a column name: each cell or tag value,
 *  and each word of it. */
function valuesOf(text: string, isCsv: boolean): string[] {
  const body = isCsv
    ? text.split(/\r\n|\r|\n/).filter((l) => !HEADER.test(l)).join("\n")
    : text.replace(/<[^<>]*>/g, "\n");
  const cells = body.split(/[;,\t\n\r"]+/).map((c) => c.trim());
  return [...new Set([...cells, ...cells.flatMap((c) => c.split(/\s+/))])].filter((v) => v.length > 2);
}
const HEADER = /^\W*(data|date|RELEASE_DATE|INITIAL_BALANCE)\b/i;

/** What the report may say although a statement says it too: the banks' names,
 *  from `bank.json`, and `Saldo`, which is also a column. */
const PUBLIC = new Set([
  "Saldo",
  ...readdirSync(BANKS).filter((b) => !b.endsWith(".md"))
    .map((b) => JSON.parse(readFileSync(join(BANKS, b, "bank.json"), "utf-8")).name as string)
    .flatMap((name) => [name, ...name.split(" ")]),
]);
const text = (bytes: Uint8Array) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

describe("what the report never says", () => {
  const leaks = (said: string, values: string[]) =>
    values.filter((v) => !PUBLIC.has(v) && new RegExp(`(?<![\\p{L}\\d])${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "u").test(said));

  it("notices a leak", () => {
    expect(leaks("Columns: PADARIA MODELO | -84.37", ["PADARIA", "-84.37", "MODELO X"])).toEqual(["PADARIA", "-84.37"]);
  });

  const isCsv = (name: string) => name.endsWith(".csv");
  const headerless = (t: string) => t.split("\n").filter((l) => !HEADER.test(l)).join("\n");
  const TRICKS: [string, (text: string, name: string) => [string, string | Uint8Array]][] = [
    ["as it is", (t, n) => [n, t]],
    ["with no header", (t, n) => [n, headerless(t)]],
    ["with only its transactions", (t, n) => [n, headerless(t).split("\n").slice(-4).join("\n")]],
    ["with another bank's columns", (t, n) => [n, t.replace(/valor|amount|TRNAMT|BANKID/gi, "Quantia")]],
    ["with a name in the header", (t, n) => [n, t.replace(/^(\W*data?e?\b[^\n\r]*)/im, "$1;Zulmira Souza,Zulmira Souza")]],
    ["cut in half", (t, n) => [n, t.slice(0, t.length / 2)]],
    ["cut from the middle", (t, n) => [n, t.slice(t.length / 2)]],
    ["with unclosed quotes", (t, n) => [n, t.replace(/[;,]/g, ';"')]],
    ["with broken dates", (t, n) => [n, t.replace(/20(\d\d)/g, "xx$1")]],
    ["with the other extension", (t, n) => [isCsv(n) ? "a.ofx" : "a.csv", t]],
    ["as a text file", (t) => ["a.txt", t]],
    ["in UTF-16", (t, n) => [n, new Uint8Array(new Uint16Array([0xfeff, ...[...t].map((c) => c.charCodeAt(0))]).buffer)]],
  ];

  describe.each(samples)("$name", ({ name, path }) => {
    const bytes = readFileSync(path);
    const content = text(bytes);
    const expected = JSON.parse(readFileSync(`${path}.json`, "utf-8")).accounts as {
      id: string | null;
      transactions: { id: string; date: string; amount: string; description: string }[];
      ignored?: { date?: string; amount?: string; description?: string }[];
    }[];
    const values = [
      ...valuesOf(content, isCsv(name)),
      ...expected.flatMap((a) => [a.id, ...[...a.transactions, ...(a.ignored ?? [])].flatMap((t) => Object.entries(t).filter(([k]) => k !== "reason" && k !== "line").map(([, v]) => v as string))]),
      "Zulmira",
      "Souza",
    ].filter((v): v is string => typeof v === "string" && v.length > 2);

    it("byte for byte", async () => {
      expect(leaks(await report(name.split("/")[1], bytes), values)).toEqual([]);
    });
    it.each(TRICKS)("%s", async (_, trick) => {
      const [as, broken] = trick(content, name.split("/")[1]);
      expect(leaks(await report(as, broken), values)).toEqual([]);
    });
  });

  it("the file's name", async () => {
    expect(await report("Zulmira 12345-6.csv", "x")).not.toMatch(/Zulmira|12345/);
    expect(await report("extrato.Zulmira", "x")).not.toContain("Zulmira");
  });

  it("what an unexpected error says", async () => {
    const broken = file("a.csv", "x");
    broken.arrayBuffer = () => Promise.reject(new Error("bad row: PADARIA ZULMIRA"));
    const said = renderReport(await statementFacts(await loadForCheck(broken)), "1.2.3");
    expect(said).toContain("Result: Finoinc failed on this file");
    expect(said).not.toContain("ZULMIRA");
  });
});

describe("totals", () => {
  it("are what the bank's app would show, and say they are not to be shared", async () => {
    const said = renderTotals(await loadForCheck(file("a.csv", lines("date,title,amount", "2026-03-01,LOJA,1234.50", "2026-03-09,Pagamento recebido,-20.00"))));
    expect(said).toContain("Do not paste this");
    expect(said.replace(/\u00a0/g, " ")).toContain("Money out: R$ 1.234,50");
    expect(said.replace(/\u00a0/g, " ")).toContain("Money in: R$ 20,00");
    expect(said).toContain("From 2026-03-01 to 2026-03-09");
  });

  it("has none for a file that was not read", async () => {
    expect(renderTotals(await loadForCheck(file("a.csv", "x")))).toContain("No transactions were read");
  });
});
