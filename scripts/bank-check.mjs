// Reads a statement with the app's own code and prints a report that is safe to
// paste into a public issue. No network, and nothing written to disk.
//
//   pnpm bank:check <file>            the report
//   pnpm bank:check <file> --totals   totals to compare with the bank's app
//
// Every message here is fixed text: a path or an error may name a person.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { runnerImport } from "vite";

const USAGE = `Usage: pnpm bank:check <file.ofx or file.csv> [--totals]
If the path has spaces, put it in quotes.`;

const root = fileURLToPath(new URL("..", import.meta.url));

// Node has its own localStorage, which warns when it has no file to write to.
delete globalThis.localStorage;

async function main(args) {
  const paths = args.filter((a) => !a.startsWith("--"));
  const options = args.filter((a) => a.startsWith("--") && a !== "--");
  if (paths.length !== 1 || options.some((o) => o !== "--totals")) return fail(USAGE);

  // pnpm runs scripts from the project's folder, wherever it was called from.
  const path = resolve(process.env.INIT_CWD ?? ".", paths[0]);
  let bytes;
  try {
    bytes = await readFile(path);
  } catch {
    return fail(`Could not open the file. Check the path.\n\n${USAGE}`);
  }

  // The app's code is TypeScript and Svelte. This compiles it in memory.
  const { module: app } = await runnerImport("/src/lib/statement/check.ts", {
    root,
    configFile: false,
    envFile: false,
    logLevel: "silent",
    plugins: [svelte({ configFile: false })],
    resolve: { alias: { $lib: fileURLToPath(new URL("../src/lib", import.meta.url)) } },
  });

  // Only the extension matters to the app, and the name may be someone's.
  const loaded = await app.loadForCheck(new File([bytes], `statement${path.match(/\.[^./\\]*$/)?.[0] ?? ""}`));
  if (options.length > 0) return console.log(app.renderTotals(loaded));

  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf-8"));
  console.log(`
Copy only what is between the lines, not the command above, which has your file's path. It has
no names, descriptions, dates, amounts or account numbers from your file. Never attach the
statement itself.

----------------------------------------
${app.renderReport(await app.statementFacts(loaded), version)}----------------------------------------

To compare the totals with your bank's app, run it again with --totals. Do not paste those.
`);
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

main(process.argv.slice(2)).catch(() =>
  fail("The check itself failed. The error is not shown because it may quote the file.\nDid you run `pnpm install`?"),
);
