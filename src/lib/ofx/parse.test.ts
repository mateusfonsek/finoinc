import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseOfx } from "./parse";

const __dirname = dirname(fileURLToPath(import.meta.url));
const itauFixture = readFileSync(
  join(__dirname, "__fixtures__/itau-minimal.ofx"),
  "utf-8",
);

describe("parseOfx — Itaú minimal fixture", () => {
  const result = parseOfx(itauFixture);

  it("detects Itaú as the bank", () => {
    expect(result.account.bank).toBe("itau");
  });

  it("extracts ACCTID and BANKID", () => {
    expect(result.account.ofxAcctid).toBe("56789-0");
    expect(result.account.ofxBankid).toBe("0341");
  });

  it("formats a sensible display name", () => {
    expect(result.account.displayName).toBe("Itaú · ag 1234 · cc 56789-0");
  });

  it("extracts 3 transactions", () => {
    expect(result.transactions).toHaveLength(3);
  });

  it("each transaction has fitid, date, amount, description", () => {
    for (const t of result.transactions) {
      expect(t.fitid).toMatch(/^ITAU\d+$/);
      expect(t.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof t.amount).toBe("string");
      expect(t.description.length).toBeGreaterThan(0);
    }
  });

  it("summary aggregates in/out/net correctly", () => {
    expect(result.summary.totalIn).toBe("3500.00");
    expect(result.summary.totalOut).toBe("79.90");
    expect(result.summary.net).toBe("3420.10");
  });

  it("summary captures date range", () => {
    expect(result.summary.earliest).toBe("2026-03-05");
    expect(result.summary.latest).toBe("2026-03-15");
  });
});

describe("parseOfx — FITID duplicated within one file (Nubank card)", () => {
  const ofx = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE
<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0</CODE>
<SEVERITY>INFO</SEVERITY>
</STATUS>
<DTSERVER>20260518132022[0:GMT]</DTSERVER>
<LANGUAGE>POR</LANGUAGE>
<FI>
<ORG>NU PAGAMENTOS S.A.</ORG>
<FID>260</FID>
</FI>
</SONRS>
</SIGNONMSGSRSV1>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS>
<TRNUID>1001</TRNUID>
<STATUS>
<CODE>0</CODE>
<SEVERITY>INFO</SEVERITY>
</STATUS>
<CCSTMTRS>
<CURDEF>BRL</CURDEF>
<CCACCTFROM>
<ACCTID>00000000-0000-4000-8000-000000000001</ACCTID>
</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>20260318000000[-3:BRT]</DTSTART>
<DTEND>20260418000000[-3:BRT]</DTEND>
<STMTTRN>
<TRNTYPE>CREDIT</TRNTYPE>
<DTPOSTED>20260318000000[-3:BRT]</DTPOSTED>
<TRNAMT>3.75</TRNAMT>
<FITID>SHARED-FITID</FITID>
<MEMO>IOF de "Acme.Ai"</MEMO>
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT</TRNTYPE>
<DTPOSTED>20260318000000[-3:BRT]</DTPOSTED>
<TRNAMT>108.14</TRNAMT>
<FITID>SHARED-FITID</FITID>
<MEMO>Estorno de "Acme.Ai" (Acme.Ai)</MEMO>
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT</TRNTYPE>
<DTPOSTED>20260318000000[-3:BRT]</DTPOSTED>
<TRNAMT>-47.45</TRNAMT>
<FITID>UNIQUE-FITID</FITID>
<MEMO>Hubla Parcela 3/12</MEMO>
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>0.00</BALAMT>
<DTASOF>20260418000000[-3:BRT]</DTASOF>
</LEDGERBAL>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>`;

  const r = parseOfx(ofx);

  it("keeps every transaction sharing a duplicated FITID", () => {
    expect(r.transactions).toHaveLength(3);
  });

  it("the first occurrence keeps the original FITID; the rest get a #N suffix", () => {
    expect(r.transactions[0].fitid).toBe("SHARED-FITID");
    expect(r.transactions[1].fitid).toBe("SHARED-FITID#2");
    expect(r.transactions[2].fitid).toBe("UNIQUE-FITID");
  });

  it("every FITID ends up unique, which the keyed {#each} and the DB UNIQUE both require", () => {
    const ids = r.transactions.map((t) => t.fitid);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

function cardStatement(stmttrns: string): string {
  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE
<OFX>
<CREDITCARDMSGSRSV1>
<CCSTMTTRNRS>
<CCSTMTRS>
<CURDEF>BRL</CURDEF>
<CCACCTFROM>
<ACCTID>00000000-0000-4000-8000-000000000002</ACCTID>
</CCACCTFROM>
<BANKTRANLIST>
<DTSTART>20260301000000[-3:BRT]</DTSTART>
<DTEND>20260331000000[-3:BRT]</DTEND>
${stmttrns}
</BANKTRANLIST>
</CCSTMTRS>
</CCSTMTTRNRS>
</CREDITCARDMSGSRSV1>
</OFX>`;
}

function stmttrn(fitid: string, date: string, amount: string, memoLine: string): string {
  return `<STMTTRN>
<TRNTYPE>DEBIT</TRNTYPE>
<DTPOSTED>${date.replaceAll("-", "")}000000[-3:BRT]</DTPOSTED>
<TRNAMT>${amount}</TRNAMT>
<FITID>${fitid}</FITID>
${memoLine}
</STMTTRN>`;
}

/** A card statement whose rows all carry the same FITID, as some banks emit. */
function constantFitidStatement(rows: [string, string][]): string {
  return cardStatement(rows.map(([date, amount]) => stmttrn("0", date, amount, "<MEMO>PADARIA</MEMO>")).join("\n"));
}

describe("parseOfx — FITID reused across days", () => {
  // The same row must get the same FITID in any statement that contains it,
  // or re-importing an overlapping statement inserts it twice.
  it("gives a row the same FITID in two overlapping statements", () => {
    const a = parseOfx(constantFitidStatement([["2026-03-03", "-10.00"], ["2026-03-09", "-20.00"]]));
    const b = parseOfx(constantFitidStatement([["2026-03-09", "-20.00"], ["2026-03-12", "-30.00"]]));
    const inA = a.transactions.find((t) => t.date === "2026-03-09")!.fitid;
    const inB = b.transactions.find((t) => t.date === "2026-03-09")!.fitid;
    expect(inA).toBe(inB);
  });

  it("still keeps every FITID in the file unique", () => {
    const r = parseOfx(constantFitidStatement([
      ["2026-03-03", "-10.00"], ["2026-03-09", "-20.00"], ["2026-03-09", "-20.00"],
    ]));
    const ids = r.transactions.map((t) => t.fitid);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("parseOfx — statements that used to fail", () => {
  it("reads a row with an empty MEMO", () => {
    const r = parseOfx(cardStatement([
      stmttrn("A", "2026-03-03", "-10.00", "<MEMO>"),
      stmttrn("B", "2026-03-04", "-20.00", "<MEMO>PADARIA</MEMO>"),
    ].join("\n")));
    expect(r.transactions.map((t) => [t.fitid, t.description])).toEqual([["A", ""], ["B", "PADARIA"]]);
  });

  it("reads a MEMO containing < and decodes entities", () => {
    const r = parseOfx(cardStatement([
      stmttrn("A", "2026-03-03", "-10.00", "<MEMO>A < B</MEMO>"),
      stmttrn("B", "2026-03-04", "-20.00", "<MEMO>C&amp;A MODAS</MEMO>"),
    ].join("\n")));
    expect(r.transactions.map((t) => t.description)).toEqual(["A < B", "C&A MODAS"]);
  });

  it("reads a card statement with no transactions", () => {
    expect(parseOfx(cardStatement("")).transactions).toEqual([]);
  });

  it("reads a checking statement with no transactions", () => {
    const empty = itauFixture.replace(/<STMTTRN>[\s\S]*<\/STMTTRN>\s*/, "");
    expect(parseOfx(empty).transactions).toEqual([]);
  });
});

describe("parseOfx — the account's bank", () => {
  type Evidence = { org?: string; fid?: string; bankid?: string };
  const account = ({ org, fid, bankid }: Evidence) =>
    parseOfx(`<OFX>
<SIGNONMSGSRSV1><SONRS><FI>${org ? `<ORG>${org}</ORG>` : ""}${fid ? `<FID>${fid}</FID>` : ""}</FI></SONRS></SIGNONMSGSRSV1>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKACCTFROM>${bankid ? `<BANKID>${bankid}</BANKID>` : ""}<ACCTID>77-7</ACCTID></BANKACCTFROM>
<BANKTRANLIST>${stmttrn("A", "2026-03-03", "-10.00", "<MEMO>PADARIA</MEMO>")}</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`).account;

  it.each(["1", "001", "0001"])("reads bank code %s as Banco do Brasil", (bankid) => {
    expect(account({ bankid })).toMatchObject({ bank: "banco-do-brasil", displayName: "Banco do Brasil · cc 77-7" });
  });

  it("writes the bank's name properly", () => {
    expect(account({ bankid: "336" }).displayName).toBe("C6 Bank · cc 77-7");
  });

  it.each<Evidence>([
    // 341, 237 and 001 are inside these.
    { bankid: "3410" },
    { bankid: "12375" },
    { bankid: "1001" },
    { fid: "93411" },
    { bankid: "0000" },
    { bankid: "212", org: "Banco Modelo S.A." },
    // Another bank's code wins over a placeholder FID.
    { bankid: "212", fid: "1" },
    { org: "Fintech Modelo", fid: "1" },
    // Holds "inter", but is not Inter.
    { org: "International Bank" },
    {},
  ])("imports %o with a generic name", (evidence) => {
    expect(account(evidence)).toMatchObject({ bank: "unknown", displayName: "Conta · cc 77-7" });
  });

  it.each<[Evidence, string]>([
    [{ org: "BANCO ITAÚ S/A" }, "itau"],
    [{ org: "nu_pagamentos" }, "nubank"],
    [{ org: "Caixa Economica Federal" }, "caixa"],
    [{ fid: "SICREDI" }, "sicredi"],
    [{ fid: "077" }, "inter"],
    // The account's own code is the best evidence.
    [{ bankid: "756", org: "Banco do Brasil", fid: "1" }, "sicoob"],
    [{ org: "SANTANDER", fid: "1" }, "santander"],
  ])("recognizes %o as %s", (evidence, bank) => {
    expect(account(evidence).bank).toBe(bank);
  });
});
