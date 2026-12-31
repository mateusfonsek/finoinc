import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadStatement } from "./load";

/** Every bank sample in the country data, loaded the way the app loads a file
 *  and compared with the expected result beside it. Adding a sample needs no
 *  change here: see `countries/BR/banks/README.md`. */
const COUNTRIES = join(__dirname, "../../../countries");

const folders = (dir: string) =>
  readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

for (const country of folders(COUNTRIES)) {
  const banks = join(COUNTRIES, country, "banks");
  for (const bank of folders(banks)) {
    describe(`${country}/${bank}`, () => {
      const dir = join(banks, bank, "samples");
      const files = readdirSync(dir).sort();

      it("has a statement for every expected result", () => {
        const orphans = files.filter((f) => f.endsWith(".json") && !existsSync(join(dir, basename(f, ".json"))));
        expect(orphans).toEqual([]);
      });

      it("has a sample for every layout", async () => {
        const { layouts = [] } = JSON.parse(readFileSync(join(banks, bank, "bank.json"), "utf-8"));
        const statements = files.filter((f) => !f.endsWith(".json"));
        const read = await Promise.all(statements.map(async (name) => {
          const loaded = await loadStatement(new File([readFileSync(join(dir, name))], name), []);
          if (loaded.kind !== "parsed") return [];
          return name.endsWith(".csv") ? [loaded.formatId] : [loaded.parsed, ...(loaded.more ?? [])].map((p) => p.account.type);
        }));
        // A CSV is read by one layout; an OFX only says which kinds of account it has.
        const sampled = new Set(read.flat());
        const missing = layouts.filter((l: { file: string; id: string; kind: string }) => !sampled.has(l.file === "csv" ? l.id : l.kind));
        expect(missing).toEqual([]);
      });

      it.each(files.filter((f) => !f.endsWith(".json")))("%s", async (name) => {
        const expected = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf-8"));
        const loaded = await loadStatement(new File([readFileSync(join(dir, name))], name), []);
        if (loaded.kind !== "parsed") throw new Error(`${name} is not a known layout`);
        const accounts = [loaded.parsed, ...(loaded.more ?? [])].map(({ account, transactions, skipped }) => ({
          bank: account.bank === "unknown" ? null : account.bank,
          id: account.ofxAcctid,
          type: account.type,
          transactions: transactions.map(({ fitid, date, amount, description }) => ({
            id: fitid, date, amount, description,
          })),
          ignored: skipped,
        }));
        // A sample that ignores nothing may leave `ignored` out.
        expect({ accounts }).toEqual({
          ...expected,
          accounts: expected.accounts.map((a: object) => ({ ignored: [], ...a })),
        });
      });
    });
  }
}
