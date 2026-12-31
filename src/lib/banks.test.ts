import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bankName } from "./banks";

const COUNTRIES = join(__dirname, "../../countries");

const folders = (dir: string) =>
  readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

/** What is wrong with one `bank.json`. A field added to `BankData` needs its
 *  check here, or every file that uses it is reported. */
function problems(data: Record<string, unknown>): string[] {
  const text = (v: unknown) => typeof v === "string" && v !== "" && v === v.trim();
  const checks: Record<string, (v: unknown) => boolean> = {
    name: text,
    // As the Central Bank writes it: three digits.
    code: (v) => typeof v === "string" && /^\d{3}$/.test(v) && Number(v) > 0,
    // Optional: most banks don't list balances among the transactions.
    balanceLines: (v) => v === undefined || (Array.isArray(v) && v.length > 0 && v.every(text)),
    // A name with no letter or digit would be found in every statement.
    namesInStatements: (v) =>
      Array.isArray(v) && v.length > 0 && v.every((n) => text(n) && /[a-z0-9]/i.test(n)),
  };
  return [
    ...Object.keys(data).filter((field) => !(field in checks)).map((field) => `unknown field ${field}`),
    ...Object.entries(checks).filter(([field, ok]) => !ok(data[field])).map(([field]) => `bad ${field}`),
  ];
}

describe("problems", () => {
  const good = { name: "Banco Modelo", code: "001", namesInStatements: ["Modelo"] };

  it.each([
    [good, []],
    [{ ...good, nmae: "x" }, ["unknown field nmae"]],
    [{ name: "Banco Modelo", namesInStatements: ["Modelo"] }, ["bad code"]],
    [{ ...good, code: "1" }, ["bad code"]],
    [{ ...good, code: 341 }, ["bad code"]],
    [{ ...good, balanceLines: ["S A L D O"] }, []],
    [{ ...good, balanceLines: "Saldo" }, ["bad balanceLines"]],
    // Would leave out every transaction with no description.
    [{ ...good, balanceLines: [""] }, ["bad balanceLines"]],
    [{ ...good, namesInStatements: "Modelo" }, ["bad namesInStatements"]],
    [{ ...good, namesInStatements: ["-"] }, ["bad namesInStatements"]],
  ])("%o has %o", (data, expected) => {
    expect(problems(data)).toEqual(expected);
  });
});

for (const country of folders(COUNTRIES)) {
  const dir = join(COUNTRIES, country, "banks");
  const keys = folders(dir);
  const read = (key: string) => JSON.parse(readFileSync(join(dir, key, "bank.json"), "utf-8"));

  describe(`${country} banks`, () => {
    it.each(keys)("%s", (key) => {
      expect(key).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(existsSync(join(dir, key, "bank.json")), "bank.json is missing").toBe(true);
      expect(problems(read(key))).toEqual([]);
    });

    it("no two banks share a code or a name", () => {
      const banks = keys.map(read);
      const codes = banks.map((b) => b.code);
      const names = banks.flatMap((b) => b.namesInStatements.map((n: string) => n.normalize("NFD").replace(/[^a-z0-9]/gi, "").toLowerCase()));
      expect(new Set(codes).size).toBe(codes.length);
      expect(new Set(names).size).toBe(names.length);
    });
  });
}

describe("bankName", () => {
  // Accounts already stored carry these keys: renaming a folder orphans them.
  it.each([
    ["itau", "Itaú"],
    ["bradesco", "Bradesco"],
    ["nubank", "Nubank"],
    ["santander", "Santander"],
    ["inter", "Inter"],
    ["c6", "C6 Bank"],
  ])("knows the stored key %s", (key, name) => {
    expect(bankName(key)).toBe(name);
  });

  it("does not know other keys", () => {
    expect(bankName("unknown")).toBeNull();
  });
});
