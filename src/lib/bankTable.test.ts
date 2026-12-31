import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dueForCheck, generatedOn, isDue, PAGES, readBanks, render } from "../../scripts/bank-table.mjs";

const ROOT = join(__dirname, "../..");

const source = "https://github.com/someone/samples/blob/HEAD/a.ofx";
const layout = { id: "modelo-ofx-checking", file: "ofx", kind: "checking", status: "from public examples", sources: [source] };
const confirmed = { ...layout, status: "confirmed", confirmedOn: "2026-06-15" };
const bank = (data: object) => [{ name: "Banco Modelo", ...data }];

/** The bank's line in the table: account OFX, account CSV, card OFX, card CSV. */
const row = (page: string) => page.split("\n").find((line) => line.startsWith("| **Banco Modelo**"));

describe("the published bank table", () => {
  it("shows each status for account and card, OFX and CSV", () => {
    const banks = bank({
      layouts: [confirmed, { ...layout, file: "csv" }],
      notAvailable: [{ file: "ofx", kind: "credit_card", sources: ["https://banco.example/ajuda"] }],
    });
    expect(row(render(banks, "2026-07-01", "en"))).toBe(
      "| **Banco Modelo** | ✅ Confirmed on 2026-06-15 | 📄 From public examples | ➖ Not available | ❔ No sample yet |",
    );
    expect(row(render(banks, "2026-07-01", "pt-BR"))).toBe(
      "| **Banco Modelo** | ✅ Confirmado em 15/06/2026 | 📄 Por exemplos públicos | ➖ Não disponível | ❔ Sem amostra ainda |",
    );
  });

  it("does not call a missing sample not available", () => {
    expect(row(render(bank({}), "2026-07-01", "en"))).toBe(
      "| **Banco Modelo** | ❔ No sample yet | ❔ No sample yet | ❔ No sample yet | ❔ No sample yet |",
    );
  });

  it("says once what two layouts of the same statement share, and both when they differ", () => {
    const csv = { ...layout, file: "csv" };
    expect(row(render(bank({ layouts: [csv, { ...csv, id: "b" }] }), "2026-07-01", "en"))).toContain("| 📄 From public examples |");
    expect(row(render(bank({ layouts: [csv, { ...confirmed, file: "csv", id: "b" }] }), "2026-07-01", "en"))).toContain(
      "| ✅ Confirmed on 2026-06-15<br>📄 From public examples |",
    );
  });

  it("links every source, and says when a confirmation needs another check", () => {
    const page = render(bank({ layouts: [confirmed] }), "2026-07-01", "en");
    expect(page).toContain(`[someone/samples](${source})`);
    expect(page).toContain("check again after 2026-12-15");
  });

  it("marks a layout confirmed more than six months before", () => {
    const banks = bank({ layouts: [confirmed] });
    expect(row(render(banks, "2026-12-15", "en"))).toContain("| ✅ Confirmed on 2026-06-15 |");
    expect(row(render(banks, "2026-12-16", "en"))).toContain("| 🔁 Confirmed on 2026-06-15, due for another check |");
    expect(row(render(banks, "2026-12-16", "pt-BR"))).toContain("| 🔁 Confirmado em 15/06/2026, precisa de nova conferência |");
    expect(dueForCheck(banks, "2026-12-15")).toEqual([]);
    expect(dueForCheck(banks, "2026-12-16")).toEqual(["modelo-ofx-checking (2026-06-15)"]);
  });

  it("never writes a confirmation without its date, or a date without a confirmation", () => {
    expect(() => render(bank({ layouts: [{ ...confirmed, confirmedOn: undefined }] }), "2026-07-01", "en")).toThrow("modelo-ofx-checking");
    expect(row(render(bank({ layouts: [{ ...confirmed, status: "from public examples" }] }), "2026-07-01", "en"))).toContain(
      "| 📄 From public examples |",
    );
  });

  it.each([
    // Six months after August 31 is the end of February, not March 3.
    ["2026-08-31", "2027-02-28", false],
    ["2026-08-31", "2027-03-01", true],
    ["2026-10-10", "2027-04-10", false],
    ["2026-10-10", "2027-04-11", true],
  ])("confirmed on %s, seen on %s: due is %s", (confirmedOn, today, due) => {
    expect(isDue(confirmedOn, today)).toBe(due);
  });

  it("remembers the day its marks are from", () => {
    expect(generatedOn(render([], "2026-07-01", "en"))).toBe("2026-07-01");
    expect(generatedOn("# Something else")).toBeNull();
  });
});

describe("the two pages", () => {
  it("puts Portuguese first, and each links to the other", () => {
    expect(PAGES).toEqual({ "pt-BR": "docs/banks.md", en: "docs/banks.en.md" });
    expect(render([], "2026-07-01", "pt-BR")).toContain('<a href="banks.en.md">Read in English</a>');
    expect(render([], "2026-07-01", "en")).toContain('<a href="banks.md">Leia em português</a>');
  });

  it("send the reader to the guide in their language", () => {
    expect(render([], "2026-07-01", "pt-BR")).toContain("../CONTRIBUTING.md#conferindo-o-seu-banco");
    expect(render([], "2026-07-01", "en")).toContain("../CONTRIBUTING.en.md#checking-your-bank");
  });
});

/** Bank names and what the README's short table says of each: `[account, card]`. */
function shortTable(readme: string) {
  const rows = [...readme.matchAll(/^\| ([^|*`]+?) \| ((?:OFX|CSV|, )+|—) \| ((?:OFX|CSV|, )+|—) \|$/gm)];
  return Object.fromEntries(rows.flatMap(([, names, account, card]) => names.split(", ").map((name) => [name, [account, card]])));
}

describe.each(["README.md", "README.en.md"])("the short table in %s", (path) => {
  it("lists every bank with the files there are examples of", () => {
    const files = (b: ReturnType<typeof readBanks>[number], kind: string) =>
      ["ofx", "csv"].filter((file) => b.layouts?.some((l) => l.kind === kind && l.file === file)).join(", ").toUpperCase() || "—";
    const expected = Object.fromEntries(readBanks().map((b) => [b.name, [files(b, "checking"), files(b, "credit_card")]]));
    expect(shortTable(readFileSync(join(ROOT, path), "utf-8"))).toEqual(expected);
  });
});

it.each(["pt", "en"])("the site in %s names every bank", (language) => {
  const { body } = JSON.parse(readFileSync(join(ROOT, `site/src/i18n/${language}.json`), "utf-8")).banks;
  expect(readBanks().map((b) => b.name).filter((name) => !body.includes(name))).toEqual([]);
});

// Compared as of the day each page was generated, not today: the marks depend on
// the date, and a page nobody touched must not start failing.
describe.each(Object.entries(PAGES))("the committed page in %s", (language, path) => {
  it("is up to date: run `pnpm banks:table` if this fails", () => {
    const page = readFileSync(join(ROOT, path), "utf-8");
    const day = generatedOn(page);
    expect(day).not.toBeNull();
    expect(page).toBe(render(readBanks(), day!, language));
  });

  // A mistyped year would hide the mark for as long as it is wrong.
  it("has no confirmation from after the day it was generated", () => {
    const day = generatedOn(readFileSync(join(ROOT, path), "utf-8"));
    const dates = readBanks().flatMap((b) => b.layouts ?? []).flatMap((l) => l.confirmedOn ?? []);
    expect(dates.filter((date) => date > day!)).toEqual([]);
  });
});
