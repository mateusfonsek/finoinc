import { describe, expect, it } from "vitest";
import { loadStatement } from "./load";
import { bankRequest, MAX_URL } from "./request";

const request = async (...rows: string[]) => {
  const loaded = await loadStatement(new File([rows.join("\n") + "\n"], "extrato-zulmira.csv"));
  if (loaded.kind !== "refused_csv") throw new Error("expected a refused CSV");
  return bankRequest(loaded, "1.2.3");
};
const inUrl = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe("bankRequest", () => {
  it("opens the bank check form with the text the user reads, and nothing else", async () => {
    const { text, url } = await request("Data;Histórico;Moeda;Valor", "01/03/2026;PADARIA ZULMIRA;BRL;12,34");
    expect(text).toBe(
      "Finoinc 1.2.3, CSV statement\nResult: not a known layout\nEncoding: utf-8\n" +
        "Columns: Data | Histórico | Moeda | Valor\nRows: 1",
    );
    expect(url).toMatch(/^https:\/\/github\.com\/MateusFonseK\/finoinc\/issues\/new\?/);
    expect(inUrl(url)).toEqual({ template: "bank_check.yml", report: text });
  });

  it("has nothing of the file when its first row looks like data", async () => {
    const { text } = await request("01/03/2026;PADARIA ZULMIRA;12,34", "02/03/2026;PIX ZULMIRA;56,78");
    expect(text).toContain("no header recognized, so nothing of it is shown");
    expect(text).not.toMatch(/zulmira|padaria|12,34|01\/03/i);
  });

  it("names the known layout whose rows could not be read", async () => {
    const { text } = await request("date,title,amount", "01/03/2026,PADARIA ZULMIRA,12.34");
    expect(text).toContain("Result: has the columns of nubank-card, but no transaction has a date");
    expect(text).not.toMatch(/zulmira|12.34/i);
  });

  it.each([
    ["many columns", Array(400).fill("Descrição")],
    ["a column with a name that never ends", ["Descrição ".repeat(2000)]],
  ])("stays within what browsers accept with %s, and says the same as the text", async (_, extra) => {
    const header = ["Data", "Valor", ...extra];
    const { text, url } = await request(header.join(";"), "01/03/2026;1,00" + ";x".repeat(extra.length));
    expect(url.length).toBeLessThanOrEqual(MAX_URL);
    expect(inUrl(url).report).toBe(text);
    expect(text).toMatch(/^Columns: Data \| Valor \| Descrição.*…$/m);
    expect(text).toMatch(/Rows: 1$/);
  });
});
