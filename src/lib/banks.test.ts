import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bankName } from "./banks";

const COUNTRIES = join(__dirname, "../../countries");

const folders = (dir: string) =>
  readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

/** What is wrong with one `bank.json`. A field added to `BankData` needs its
 *  check here, or every file that uses it is reported. */
function problems(bank: Record<string, unknown>): string[] {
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
  const { layouts = [], notAvailable = [], ...data } = bank;
  return [
    ...Object.keys(data).filter((field) => !(field in checks)).map((field) => `unknown field ${field}`),
    ...Object.entries(checks).filter(([field, ok]) => !ok(data[field])).map(([field]) => `bad ${field}`),
    ...(Array.isArray(layouts) ? layouts.flatMap(layoutProblems) : ["bad layouts"]),
    ...(Array.isArray(notAvailable) ? notAvailable.flatMap((n) => notAvailableProblems(n, layouts)) : ["bad notAvailable"]),
  ];
}

const text = (v: unknown) => typeof v === "string" && v !== "" && v === v.trim();
const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
const oneOf = (...allowed: unknown[]) => (v: unknown) => allowed.includes(v);
const links = (v: unknown) => texts(v) && (v as string[]).every((s) => s.startsWith("https://"));
/** `2026-02-30` is written like a date and is not one. */
const day = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

type Checks = Record<string, (v: unknown) => boolean>;
const report = (o: Record<string, unknown>, c: Checks, at: string) => [
  ...Object.keys(o).filter((k) => !(k in c)).map((k) => `unknown field ${at}${k}`),
  ...Object.entries(c).filter(([k, ok]) => !ok(o[k])).map(([k]) => `bad ${at}${k}`),
];

/** What is wrong with one statement the bank is said not to export. */
function notAvailableProblems(entry: Record<string, unknown>, layouts: unknown): string[] {
  const offered = Array.isArray(layouts) && layouts.some((l) => l.file === entry.file && l.kind === entry.kind);
  return [
    ...report(entry, { file: oneOf("ofx", "csv"), kind: oneOf("checking", "credit_card"), sources: links }, "notAvailable "),
    ...(offered ? ["notAvailable has a layout"] : []),
  ];
}

/** What is wrong with one of its layouts. A wrong sign or a missing column
 *  would otherwise only show as wrong money. */
function layoutProblems(layout: Record<string, unknown>): string[] {
  // Every layout says these. An OFX says nothing else: the reader needs no more.
  const evidence: Checks = {
    id: (v) => typeof v === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v),
    file: oneOf("ofx", "csv"),
    kind: oneOf("checking", "credit_card"),
    status: oneOf("from public examples", "confirmed"),
    sources: links,
    confirmedOn: (v) => (layout.status === "confirmed" ? day(v) : v === undefined),
  };
  if (layout.file !== "csv") return report(layout, evidence, "layout ");

  const columns = (layout.columns ?? {}) as Record<string, unknown>;
  const split = columns.inflow !== undefined || columns.outflow !== undefined;
  const inHeader = (v: unknown) => Array.isArray(layout.header) && layout.header.includes(v);
  const checks: Checks = {
    ...evidence,
    header: texts,
    dateFormat: oneOf("dd/mm/yyyy", "dd-mm-yyyy", "yyyy-mm-dd", "mm/dd/yyyy"),
    decimal: oneOf(undefined, ",", ".", "either"),
    above: (v) => v === undefined || texts(v),
    futureLines: (v) => v === undefined || texts(v),
    direction: (v) =>
      columns.direction === undefined ? v === undefined : texts((v as { in: unknown })?.in) && texts((v as { out: unknown }).out),
    // Two columns, or one beside the amount, already say which way the money went.
    spending: split || columns.direction !== undefined ? oneOf(undefined) : oneOf("negative", "positive"),
    payments: (v) => v === undefined || texts(v),
  };
  const optional = (v: unknown) => v === undefined || inHeader(v);
  const columnChecks: Record<string, (v: unknown) => boolean> = {
    date: inHeader,
    description: (v) => texts(v) && (v as string[]).every(inHeader),
    installment: optional,
    bankId: optional,
    direction: optional,
    amount: (v) => (split ? v === undefined : inHeader(v)),
    inflow: (v) => !split || inHeader(v),
    outflow: (v) => !split || inHeader(v),
  };
  const { columns: _, ...rest } = layout;
  return [...report(rest, checks, "layout "), ...report(columns, columnChecks, "layout column ")];
}

describe("problems", () => {
  const good = { name: "Banco Modelo", code: "001", namesInStatements: ["Modelo"] };
  const layout = {
    id: "modelo-checking",
    file: "csv",
    kind: "checking",
    header: ["Data", "Texto", "Valor"],
    columns: { date: "Data", description: ["Texto"], amount: "Valor" },
    dateFormat: "dd/mm/yyyy",
    spending: "negative",
    status: "from public examples",
    sources: ["https://example.com/a.csv"],
  };
  const { amount: _, ...noAmount } = layout.columns;

  it.each([
    [{}, []],
    [{ spending: undefined }, ["bad layout spending"]],
    [{ sources: [] }, ["bad layout sources"]],
    [{ status: "confirmed" }, ["bad layout confirmedOn"]],
    [{ status: "confirmed", confirmedOn: "2026-12-31" }, []],
    [{ status: "confirmed", confirmedOn: "2026-02-30" }, ["bad layout confirmedOn"]],
    [{ confirmedOn: "2026-12-31" }, ["bad layout confirmedOn"]],
    [{ file: "pdf" }, expect.arrayContaining(["bad layout file"])],
    [{ colums: {} }, ["unknown field layout colums"]],
    [{ columns: { ...layout.columns, amount: "Preço" } }, ["bad layout column amount"]],
    [{ columns: { ...noAmount, inflow: "Valor", outflow: "Texto" }, spending: undefined }, []],
    [{ columns: { ...layout.columns, direction: "Texto" }, spending: undefined, direction: { in: ["E"], out: ["S"] } }, []],
    [{ columns: { ...layout.columns, direction: "Texto" }, spending: undefined }, ["bad layout direction"]],
    [{ direction: { in: ["E"], out: ["S"] } }, ["bad layout direction"]],
    [{ columns: { ...noAmount, inflow: "Valor" }, spending: undefined }, ["bad layout column outflow"]],
  ])("a layout with %o has %o", (change, expected) => {
    expect(problems({ ...good, layouts: [{ ...layout, ...change }] })).toEqual(expected);
  });

  const ofx = { id: "modelo-ofx-card", file: "ofx", kind: "credit_card", status: "from public examples", sources: ["https://example.com/a.ofx"] };

  it.each([
    [{}, []],
    [{ sources: [] }, ["bad layout sources"]],
    [{ sources: undefined }, ["bad layout sources"]],
    [{ status: "confirmed" }, ["bad layout confirmedOn"]],
    [{ status: "confirmed", confirmedOn: "2026-12-31" }, []],
    // The OFX reader takes nothing from here.
    [{ dateFormat: "dd/mm/yyyy" }, ["unknown field layout dateFormat"]],
  ])("an OFX layout with %o has %o", (change, expected) => {
    expect(problems({ ...good, layouts: [{ ...ofx, ...change }] })).toEqual(expected);
  });

  const missing = { file: "ofx", kind: "checking", sources: ["https://example.com/help"] };

  it.each([
    [{}, []],
    [{ sources: [] }, ["bad notAvailable sources"]],
    [{ kind: "savings" }, ["bad notAvailable kind"]],
    [{ kind: "credit_card" }, ["notAvailable has a layout"]],
  ])("a statement not available with %o has %o", (change, expected) => {
    expect(problems({ ...good, layouts: [ofx], notAvailable: [{ ...missing, ...change }] })).toEqual(expected);
  });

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
      const ids = (read(key).layouts ?? []).map((l: { id: string }) => l.id);
      expect(ids.filter((id: string) => !id.startsWith(`${key}-`))).toEqual([]);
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
