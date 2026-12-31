import { describe, expect, it } from "vitest";
import { BANKS } from "$lib/banks";
import { LAYOUTS, matchLayout, signatureOf } from "./layouts";

describe("signatureOf", () => {
  it("signature_ignores_order_case_accents", () => {
    expect(signatureOf(["Data", "Descrição", "Valor"])).toBe(signatureOf(["valor", "DATA", "descricao"]));
  });

  it("signature_ignores_bom_and_empty_trailing_columns", () => {
    expect(signatureOf(["﻿Data", "Valor", ""])).toBe(signatureOf(["Data", "Valor"]));
  });
});

describe("LAYOUTS", () => {
  // Reports, issues and the published table name a layout by its id.
  it("ids_never_change", () => {
    const ids = LAYOUTS.map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining([
      "banco-do-brasil-checking", "c6-card", "c6-checking", "inter-card",
      "inter-checking", "inter-checking-without-type", "itau-checking", "mercado-pago-checking", "nubank-card",
      "nubank-checking", "santander-checking",
    ]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  // An OFX names its own bank and account: its layouts are evidence, not reading instructions.
  it("has_only_the_csv_layouts", () => {
    expect(LAYOUTS.filter((l) => l.file !== "csv")).toEqual([]);
    expect(BANKS.some((b) => b.layouts?.some((l) => l.file === "ofx"))).toBe(true);
  });

  it("no_two_layouts_share_a_header", () => {
    const signatures = LAYOUTS.map((l) => signatureOf(l.header));
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it("names_the_bank_and_the_kind_of_account", () => {
    expect(matchLayout(["date", "title", "amount"])?.name).toBe("Nubank — cartão");
    expect(matchLayout(["foo", "bar"])).toBeNull();
  });
});
