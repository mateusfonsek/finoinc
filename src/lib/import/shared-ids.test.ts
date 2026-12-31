import { beforeEach, describe, expect, it } from "vitest";
import { country } from "$lib/country";
import { locale } from "$lib/i18n/locale.svelte";
import { planImport, rowsToImport } from "$lib/ofx/selection";
import { rowKey } from "$lib/statement/key";
import { loadStatement } from "$lib/statement/load";
import cases from "./__fixtures__/shared-ids.json";

/**
 * An open bill and then the closed one, with made-up transactions that share
 * the bank's id. The Rust tests read the same cases: `ids` is what the app
 * makes of `lines`, checked here, and what the database is asked about, there.
 * The rows found already stored are given by their position; the rest is new.
 */
type Bill = { lines: string[][]; ids: string[] };
type Found = { duplicates: number[]; probable: number[] };

async function load({ lines }: Bill) {
  const rows = lines.map(([id, date, amount, memo]) =>
    `<STMTTRN><DTPOSTED>${date.replaceAll("-", "")}<TRNAMT>${amount}<FITID>${id}<MEMO>${memo}</STMTTRN>`);
  const body = `<OFX><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>1</CCACCTFROM>${rows.join("")}</CCSTMTRS></CCSTMTTRNRS></OFX>`;
  const r = await loadStatement(new File([body], "fatura.ofx"));
  if (r.kind !== "parsed") throw new Error("expected a parsed statement");
  return r.parsed.transactions;
}

beforeEach(() => locale.set("pt-BR"));

describe.each(cases)("$name", ({ open, closed, closedAfterOpen, openAfterClosed }) => {
  it.each<[string, Bill, Found]>([
    ["closed bill after the open one", closed, closedAfterOpen],
    ["open bill after the closed one", open, openAfterClosed],
  ])("%s", async (_, bill, found) => {
    const txs = await load(bill);
    expect(txs.map((t) => t.fitid)).toEqual(bill.ids);

    const keysAt = (rows: number[]) => new Set(rows.map((i) => rowKey(txs[i])!));
    const plan = planImport(txs, keysAt(found.duplicates), country.reversals, keysAt(found.probable));
    expect(plan.probable).toEqual(keysAt(found.probable));
    const isNew = txs.filter((_, i) => !found.duplicates.includes(i) && !found.probable.includes(i));
    expect(rowsToImport(txs, plan.selected).map((t) => t.ofx_fitid)).toEqual(isNew.map((t) => t.fitid));
  });
});
