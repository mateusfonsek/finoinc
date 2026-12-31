import { describe, it, expect } from "vitest";
import { planImport, rowsToImport, selectableRows } from "./selection";
import { repeatedRows, rowKey } from "$lib/statement/key";
import type { ReversalPhase } from "./reversals";
import type { ParsedTransaction } from "$lib/statement/types";

const PHASES: ReversalPhase[] = [
  { strategy: "exact_remainder", prefix: "Estorno - ", window_days: 7,
    role: "reversal", counterpart_role: "reversed" },
];

const purchase: ParsedTransaction = { fitid: "P", date: "2026-03-09", amount: "-50.00", description: "LOJA FOO" };
const refund: ParsedTransaction = { fitid: "R", date: "2026-03-12", amount: "50.00", description: "Estorno - LOJA FOO" };
const other: ParsedTransaction = { fitid: "O", date: "2026-03-13", amount: "-9.90", description: "PADARIA" };

const keys = (...txs: ParsedTransaction[]) => txs.map((t) => rowKey(t)!).sort();

describe("planImport", () => {
  it("leaves out duplicates and a pair that cancels out within the statement", () => {
    const plan = planImport([purchase, refund, other], new Set(), PHASES);
    expect([...plan.selected]).toEqual(keys(other));
    expect(plan.reversals.size).toBe(2);
  });

  // The purchase came in with an earlier, overlapping statement. Pairing it
  // again would leave the refund out and the month off by its amount.
  it("selects a refund whose purchase was already imported", () => {
    const already = new Set(["P|2026-03-09|-50.00"]);
    const plan = planImport([purchase, refund, other], already, PHASES);
    expect([...plan.selected].sort()).toEqual(keys(other, refund));
    expect(plan.reversals.size).toBe(0);
  });

  it("probable_duplicates_start_unselected", () => {
    const probable = new Set(["O|2026-03-13|-9.90"]);
    const plan = planImport([other], new Set(), PHASES, probable);
    expect(plan.selected.size).toBe(0);
    expect([...plan.probable]).toEqual(keys(other));
  });

  // The purchase came in with a CSV. Pairing it with its refund would leave the
  // refund out, and the month off by its amount.
  it("selects_a_refund_whose_purchase_is_a_probable_duplicate", () => {
    const plan = planImport([purchase, refund, other], new Set(), PHASES, new Set(["P|2026-03-09|-50.00"]));
    expect([...plan.selected].sort()).toEqual(keys(other, refund));
    expect([...plan.probable]).toEqual(keys(purchase));
    expect(plan.reversals.size).toBe(0);
  });

  it("exact_duplicate_not_reported_as_probable", () => {
    const key = "O|2026-03-13|-9.90";
    const plan = planImport([other], new Set([key]), PHASES, new Set([key]));
    expect(plan.probable.size).toBe(0);
    expect(plan.selected.size).toBe(0);
  });
});

// A Nubank CSV may give a refund the id of its purchase.
describe("rows that share an id", () => {
  const sameIdRefund = { ...refund, fitid: "P" };

  it("pairs a refund with the purchase whose id it repeats", () => {
    const plan = planImport([purchase, sameIdRefund, other], new Set(), PHASES);
    expect([...plan.selected]).toEqual(keys(other));
    expect([...plan.reversals].map(([key, { role }]) => [key, role]).sort()).toEqual([
      ["P|2026-03-09|-50.00", "reversed"],
      ["P|2026-03-12|50.00", "reversal"],
    ]);
  });

  it("imports only the one that is selected", () => {
    const txs = [purchase, sameIdRefund];
    expect(rowsToImport(txs, new Set(keys(purchase)))).toEqual([
      { ofx_fitid: "P", date: "2026-03-09", amount: "-50.00", description: "LOJA FOO" },
    ]);
    expect(rowsToImport(txs, new Set(keys(sameIdRefund)))).toEqual([
      { ofx_fitid: "P", date: "2026-03-12", amount: "50.00", description: "Estorno - LOJA FOO" },
    ]);
  });

  it("selects a refund whose purchase was already imported", () => {
    const plan = planImport([purchase, sameIdRefund], new Set(["P|2026-03-09|-50.00"]), PHASES);
    expect([...plan.selected]).toEqual(keys(sameIdRefund));
  });

  it("marks only the one that is probably stored already", () => {
    const plan = planImport([purchase, sameIdRefund], new Set(), PHASES, new Set(["P|2026-03-09|-50.00"]));
    expect([...plan.probable]).toEqual(keys(purchase));
    expect([...plan.selected]).toEqual(keys(sameIdRefund));
  });
});

// The database keeps one row per id, date and amount.
describe("rows identical in id, date and amount", () => {
  const again = { ...other, description: "PADARIA 2" };

  it("tells which ones repeat an earlier row", () => {
    expect([...repeatedRows([other, purchase, again, other])]).toEqual([2, 3]);
    expect(repeatedRows([purchase, { ...refund, fitid: "P" }, other]).size).toBe(0);
  });

  it("never takes rows without an id for a repeat", () => {
    const noId = { ...other, fitid: null };
    expect(repeatedRows([noId, noId]).size).toBe(0);
  });

  it("never cancels a refund out against a row that is left out", () => {
    const repeatOfOther = { ...purchase, fitid: "O", date: other.date, amount: other.amount };
    const itsRefund = { ...refund, amount: "9.90" };
    const plan = planImport([other, repeatOfOther, itsRefund], new Set(), PHASES);
    expect(plan.reversals.size).toBe(0);
    expect([...plan.selected].sort()).toEqual(keys(other, itsRefund));
  });

  it("imports the first and leaves the others out", () => {
    const plan = planImport([other, again], new Set(), PHASES);
    expect(rowsToImport([other, again], plan.selected).map((t) => t.description)).toEqual(["PADARIA"]);
  });
});

// The database refuses only the exact same row. One stored under another
// position of its id would go in again.
describe("selecting everything", () => {
  it("leaves out what is stored already and keeps what only may be", () => {
    const txs = [purchase, refund, other];
    const duplicates = new Set(keys(purchase));
    expect([...selectableRows(txs, duplicates)].sort()).toEqual(keys(other, refund));
    expect(planImport(txs, duplicates, PHASES, new Set(keys(other))).probable).toEqual(new Set(keys(other)));
  });
});
