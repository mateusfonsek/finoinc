<sub><a href="CONTRIBUTING.pt-BR.md">🇧🇷 Leia em português</a></sub>

# Contributing

## Where to start

- **Add your language.** A [language](locales/README.md) is plain JSON — UI strings and
  category names — and needs no Rust or Svelte.
- **Bring your country.** A [country](countries/README.md) is also JSON — currency, tax id,
  categories, classification rules. Brazil is the only one so far.
- **Check your bank.** One command tells whether Finoinc reads your statement, and
  [no one else sees it](#checking-your-bank). No code needed.
- **Pick a small task.** Issues labelled
  [`good first issue`](https://github.com/MateusFonseK/finoinc/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
  are scoped to be done without knowing the whole codebase.
- **Something bigger?** Open an issue first, so the approach is agreed before you write it.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Security
problems go through [SECURITY.md](SECURITY.md), never a public issue.

## Commit format

The repo uses [conventional commits](https://www.conventionalcommits.org/). It's not
a style preference: **the commit message is what decides the next release's
version**. CI rejects any PR whose title or commits stray from the format.

```
type(optional-scope): description
```

| Type | Effect on version | Example |
|---|---|---|
| `feat` | minor — `0.2.0` → `0.3.0` | `feat(watch): watched folder` |
| `fix` | patch — `0.2.0` → `0.2.1` | `fix: fix the SETTLE guard` |
| `perf` | patch | `perf: scan outside the mutex` |
| `i18n` | patch | `i18n: translate the language picker` |
| `docs`, `chore`, `test`, `ci`, `refactor`, `build`, `style`, `revert` | none | `docs: tweak README` |

Breaking change: `!` after the type, or `BREAKING CHANGE:` in the body. Bumps
**major** (`0.2.0` → `1.0.0`).

```
feat!: remove the legacy OFX parser
```

## How a release happens

There is no manual step. Merging into `main` is what ships:

1. You open the PR → CI runs types, tests, build and validates the commit format.
2. You merge → CI runs the suite again, computes the new version from the
   commits, writes it into the three version files, builds the macOS,
   Windows and Linux packages, creates the tag and **publishes the release**.
3. If the commits are only `docs`/`chore`/`test`/`ci`/`refactor`, no release is
   created — and that's the correct behavior, not a failure.

The packages come out at `https://github.com/MateusFonseK/finoinc/releases/latest`.

## Running locally

```sh
pnpm install
pnpm tauri dev          # development
pnpm check              # types
pnpm test               # frontend tests
pnpm banks:table        # rewrites docs/banks*.md from the banks' data
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml contract::   # validates every country and language
.github/scripts/next-version.test.sh          # CI script tests
.github/scripts/check-commit-format.test.sh
.github/scripts/release-notes.test.sh
.github/scripts/set-version.test.sh
.github/scripts/latest-json.test.sh
.github/scripts/render-cask.test.sh
```

## Checking your bank

Most layouts are known only from public examples. A check against a statement you downloaded is
what makes one **confirmed**. The file stays on your computer: it is read there, with no network
request, and nothing is written to disk.

1. Download the statement from your bank, as OFX or CSV.
2. Compare the totals with your bank's app. This part has amounts and dates, so it is only for you:

   ```sh
   pnpm install
   pnpm bank:check "path/to/statement.ofx" --totals
   ```

3. Get the report, and paste what is between the lines into a
   [bank check issue](https://github.com/MateusFonseK/finoinc/issues/new?template=bank_check.yml):

   ```sh
   pnpm bank:check "path/to/statement.ofx"
   ```

The report has the bank, the layout, the encoding, the column names and how many transactions were
read, ignored, incoming and outgoing. It never has descriptions, names, amounts, dates, ids,
account numbers or the file's name. A column name with a word Finoinc doesn't know as one shows as
`(not shown)`: if it is not personal, write it in the issue yourself. **Never attach the statement**,
not even with the names changed.

### From a report to a confirmed date

A layout becomes `confirmed` when a report from a file downloaded from the bank shows that:

- the result is a known layout;
- no line has an unreadable date or amount;
- the totals and the number of transactions are the ones in the bank's app.

Whoever handles the issue then sets, in that layout in the bank's `bank.json`, `status` to
`confirmed` and `confirmedOn` to the day of the report, and adds the issue's link to `sources`. One
report confirms one layout: the account says nothing about the card, nor the CSV about the OFX. `bank.json` has
no place for an OFX yet, so an issue with one stays open until
[#54](https://github.com/MateusFonseK/finoinc/issues/54) adds it.

A report that does not match is as useful: it says which columns changed. The fix is a new layout and
a made-up sample, as the [banks guide](countries/BR/banks/README.md) explains, and it is confirmed
by running the check again.

## Architecture

The diagram and the main design decisions are in the
[README](README.md#-under-the-hood). What you need to know to change things:

| You want to… | Where |
|---|---|
| Change how a statement is read | `src/lib/ofx/` — parsing, encoding, normalization, reversal pairing. OFX is parsed in the frontend; only rows reach Rust |
| Add or fix a bank | its `bank.json`, a sample and its expected result in [`countries/BR/banks/`](countries/BR/banks/README.md), then `pnpm banks:table` to update [the published table](docs/banks.md) |
| Change what a bank check says | `src/lib/statement/report.ts` — built only from what is safe to publish, never by taking things out of the file |
| Change what a bank check says | `src/lib/statement/report.ts`, and `columns.ts` for the column names — built only from what is safe to publish, never by taking things out of the file |
| Add a backend feature | a module in `src-tauri/src/commands/`, registered in `collect_commands!` in `src-tauri/src/lib.rs` |
| Call it from the UI | a typed wrapper in `src/lib/api/` over `src/lib/bindings.ts` |
| Add a screen | `src/routes/` and `src/routes/routes.ts`; components live in `src/lib/components/<feature>/` |
| Change the schema | a new numbered file in `src-tauri/migrations/`, listed in `src-tauri/src/db/migrations.rs` |
| Add UI text | a key in **every** `locales/*/strings.json` |
| Change a default rule or category | `countries/BR/` — a category's name is in `locales/*/categories.json` |
| Touch the MCP server | `src-tauri/src/mcp/` — `protocol.rs` (HTTP + JSON-RPC), `tools/read.rs`, `tools/write.rs` |

Rules that keep the codebase coherent:

- **`src/lib/bindings.ts` is generated — never edit it by hand.** A debug build
  (`pnpm tauri dev`) rewrites it from the Rust command signatures; commit the
  regenerated file with your change.
- **Migrations are forward-only and never seed rows.** Never edit a migration that
  already shipped; write a new one. Default categories and rules come from
  `countries/BR/`.
- **Money is never a float.** Amounts travel as strings and are parsed into `Decimal`.
- **Rules point at a category `key`, never at its name.**
- **No new network request unless it is opt-in** and listed in the README privacy table.
- Code, comments and commit messages are in English.

## Debugging

> ⚠️ `pnpm tauri dev` uses the **same database** as the installed app:
> `~/Library/Application Support/app.finoinc/finoinc.db`. If you also use Finoinc
> for your own money, back it up first (**Settings → Backup**) or copy the file.

- **Frontend:** in a dev build, right-click the window → **Inspect Element** for the
  WebKit inspector (console, network, DOM).
- **Rust:** panics and errors print in the terminal that runs `pnpm tauri dev`.
- **Database:** open the file above with `sqlite3` or any SQLite client. Quit the
  app first if you are going to write to it.
- **Import problems:** add a made-up statement and its expected result to the bank's folder in
  [`countries/BR/banks/`](countries/BR/banks/README.md) — one test runs them all, faster than clicking.
- **MCP server:** it listens on `127.0.0.1:7717` (or a random port if that one is
  taken — the MCP screen shows which). The same screen lists every call the agent
  makes while the app is open.
- **Single test:** `pnpm vitest run src/lib/ofx/parse.test.ts` or
  `cargo test --manifest-path src-tauri/Cargo.toml mcp::protocol`.
