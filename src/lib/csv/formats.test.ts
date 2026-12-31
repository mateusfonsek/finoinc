import { describe, expect, it } from "vitest";
import { type CsvFormat, guessColumns, guessDateFormat, matchFormat } from "./formats";
import { signatureOf } from "./layouts";

const saved = (header: string[], over: Partial<CsvFormat> = {}): CsvFormat => ({
  id: "mine",
  name: "Meu",
  bank: null,
  kind: "checking",
  signature: signatureOf(header),
  columns: { date: 0, description: 2, amount: 1 },
  columnNames: { date: header[0], amount: header[1], description: header[2] },
  dateFormat: "dd/mm/yyyy",
  invertSign: false,
  builtin: false,
  ...over,
});

describe("matchFormat", () => {
  it("match_remaps_columns_to_file_order", () => {
    const mine = saved(["Data", "Valor", "Desc"]);
    const f = matchFormat(["Desc", "Data", "Valor"], [mine]);
    expect(f?.columns).toMatchObject({ date: 1, amount: 2, description: 0 });
  });

  // "Valor (R$)" and "Valor (US$)" both normalize to "valor": the saved
  // index is the only thing that tells them apart.
  it("ambiguous_names_keep_stored_index", () => {
    const header = ["Data", "Descrição", "Valor (R$)", "Valor (US$)"];
    const mine = saved(header, {
      columns: { date: 0, description: 1, amount: 3 },
      columnNames: { date: "Data", description: "Descrição", amount: "Valor (US$)" },
    });
    expect(matchFormat(header, [mine])?.columns.amount).toBe(3);
  });

  it("unknown_header_matches_nothing", () => {
    expect(matchFormat(["foo", "bar"], [])).toBeNull();
  });
});

describe("guessing", () => {
  it("guess_columns_pt_and_en", () => {
    expect(guessColumns(["Data", "Histórico", "Valor"])).toEqual({ date: 0, description: 1, amount: 2 });
    expect(guessColumns(["date", "title", "amount"])).toEqual({ date: 0, description: 1, amount: 2 });
    expect(guessColumns(["Data", "Lançamento", "Crédito", "Débito"])).toEqual({
      date: 0,
      description: 1,
      inflow: 2,
      outflow: 3,
    });
    expect(guessColumns(["Data", "Valor (R$)", "Identificador", "Descrição"])).toEqual({
      date: 0,
      amount: 1,
      bankId: 2,
      description: 3,
    });
  });

  it("guess_date_format", () => {
    expect(guessDateFormat(["31/10/2026"])).toBe("dd/mm/yyyy");
    expect(guessDateFormat(["2026-10-31"])).toBe("yyyy-mm-dd");
    expect(guessDateFormat(["10/31/2026"])).toBe("mm/dd/yyyy");
    expect(guessDateFormat(["01/02/2026"])).toBe("dd/mm/yyyy");
  });
});
