// @vitest-environment node
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** `pnpm bank:check`, run as a contributor runs it: Node alone, in a process
 *  where opening a connection or writing a file ends in an error. */
const ROOT = join(__dirname, "../../..");
const SAMPLES = join(ROOT, "countries/BR/banks");
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "bank-check-"));
  writeFileSync(
    join(dir, "offline.mjs"),
    `import net from "node:net";
     import dns from "node:dns";
     import dgram from "node:dgram";
     const refuse = () => { process.stdout.write("NETWORK"); throw new Error("network"); };
     net.Socket.prototype.connect = refuse;
     net.Server.prototype.listen = refuse;
     dgram.createSocket = refuse;
     dns.lookup = refuse;
     globalThis.fetch = refuse;`,
  );
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(...args: string[]) {
  const guard = ["--permission", "--allow-fs-read=*", "--allow-addons", "--import", `file://${join(dir, "offline.mjs").replaceAll("\\", "/").replace(/^(?!\/)/, "/")}`];
  const { status, stdout, stderr } = spawnSync(process.execPath, [...guard, join(ROOT, "scripts/bank-check.mjs"), ...args], {
    encoding: "utf-8",
    cwd: ROOT,
    env: { ...process.env, INIT_CWD: dir, NODE_OPTIONS: "" },
  });
  return { status, stdout, said: stdout + stderr };
}

describe("pnpm bank:check", () => {
  it.each([
    ["itau/samples/account.csv", "Result: matches the known layout itau-checking"],
    ["inter/samples/account.ofx", "Result: matches the known layout inter-ofx-checking"],
  ])("reports on %s with no network and no writes", (sample, expected) => {
    const { status, stdout, said } = run(join(SAMPLES, sample));
    expect(said).not.toMatch(/NETWORK|ERR_ACCESS_DENIED/);
    expect(stdout).toContain(expected);
    expect(status).toBe(0);
  }, 60_000);

  it("never says the file's name, and takes a path relative to where it was called", () => {
    copyFileSync(join(SAMPLES, "nubank/samples/card.csv"), join(dir, "Fatura Zulmira 12345-6.CSV"));
    const { status, said } = run("Fatura Zulmira 12345-6.CSV");
    expect(status).toBe(0);
    expect(said).toContain("nubank-card");
    expect(said).not.toMatch(/Zulmira|12345/);
  }, 60_000);

  it("prints totals apart from the report", () => {
    const sample = join(SAMPLES, "nubank/samples/card.csv");
    const report = run(sample).said;
    const totals = run(sample, "--totals").said;
    expect(totals).toContain("Do not paste this");
    expect(totals).toMatch(/Money out: R\$\s\d/);
    expect(totals).not.toContain("Result:");
    expect(report).not.toMatch(/R\$|Money/);
  }, 60_000);

  it.each([[["Zulmira.csv"]], [[]], [["a.csv", "Zulmira.csv"]], [["a.csv", "--Zulmira"]]])("explains %o without repeating it", (args) => {
    const { status, said } = run(...args);
    expect(status).toBe(1);
    expect(said).toContain("Usage: pnpm bank:check");
    expect(said).not.toContain("Zulmira");
  }, 60_000);
});
