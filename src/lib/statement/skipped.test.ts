import { describe, expect, it } from "vitest";
import { describeSkipped } from "./skipped";

/** Currency formatting puts non-breaking spaces between symbol and digits. */
const text = (row: Parameters<typeof describeSkipped>[0]) => describeSkipped(row).replace(/\s/g, " ");

describe("describeSkipped", () => {
  it("names a CSV row by its line", () => {
    expect(text({ line: 5, reason: "date" })).toBe("Linha 5: sem data válida");
  });

  it("names an OFX line by what the bank wrote", () => {
    const row = { date: "2026-03-31", amount: "1652.73", description: "Saldo do dia", reason: "balance" as const };
    expect(text(row)).toMatch(/^2026-03-31 · Saldo do dia · \D*1[.,]652[.,]73: é um saldo, não um lançamento$/);
  });

  // An amount nobody could read must never look like one that was.
  it.each(["N/D", "5E3", "1.2.3"])("shows the unreadable amount %s as written", (amount) => {
    const row = { date: "2026-03-05", amount, description: "PADARIA", reason: "amount" as const };
    expect(text(row)).toBe(`2026-03-05 · PADARIA · ${amount}: sem valor válido`);
  });

  it("leaves out what is missing, instead of showing zero", () => {
    expect(text({ date: "", amount: "", description: "PADARIA", reason: "date" })).toBe("PADARIA: sem data válida");
  });

  it("says so when nothing was written", () => {
    expect(text({ date: "", amount: "", description: " ", reason: "date" })).toBe("Lançamento sem dados: sem data válida");
  });
});
