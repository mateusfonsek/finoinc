<div align="center">

<sub><a href="README.md">Leia em português</a></sub>

<img src="src-tauri/icons/icon.png" width="116" alt="Finoinc" />

# Finoinc

### Your money. Your data too.

**Personal finance for people who bank in Brazil, kept on your own computer.**
No cloud. No account. No telemetry. One SQLite file you own.

<br>

<div>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_universal.dmg"><img src="https://img.shields.io/badge/⬇%20macOS-.dmg-3fa34d?logo=apple&logoColor=white" alt="Download for macOS" /></a>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_x64-setup.exe"><img src="https://img.shields.io/badge/⬇%20Windows-.exe-3fa34d?logo=windows&logoColor=white" alt="Download for Windows" /></a>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.AppImage"><img src="https://img.shields.io/badge/⬇%20Linux-.AppImage%20·%20.deb-3fa34d?logo=linux&logoColor=white" alt="Download for Linux" /></a>
<br>
<img src="https://img.shields.io/badge/macOS%2012%2B%20·%20Windows%2010%2B%20·%20Linux-111111" alt="macOS 12+, Windows 10+, Linux" />
<img src="https://img.shields.io/badge/network%20calls-0%20by%20default-3fa34d" alt="Zero network calls by default" />
<img src="https://img.shields.io/badge/license-MIT-3fa34d" alt="MIT license" />
<img src="https://img.shields.io/badge/built%20with-Tauri%20%2B%20Svelte%20%2B%20Rust-ff3e00" alt="Tauri + Svelte + Rust" />
</div>

<br>

<a href="https://mateusfonsek.github.io/finoinc/en/"><strong>Website</strong></a> ·
<a href="#-which-banks-work">Banks</a> ·
<a href="#-install">Install</a> ·
<a href="#-what-it-does">What it does</a> ·
<a href="#-privacy--the-actual-claim">Privacy</a> ·
<a href="#-ask-an-ai-agent-about-your-money">MCP</a> ·
<a href="#-contributing">Contributing</a> ·
<a href="#-under-the-hood">Under the hood</a>

</div>

<br>

Finoinc is a personal finance app for people who bank in Brazil. Export the statement your bank
already offers, preferably as OFX, drop it in, and review it before anything is saved. Finoinc marks
what you already have, points out the refunds it recognizes, applies your rules and lays the month out on
a dashboard. The interface is in Portuguese or English; the currency and the rules are Brazilian
either way.

Everything lives in one file on your computer. You know exactly where it is, you can copy
it anywhere, and any SQLite client can open it.

<br>

![Dashboard](docs/screenshots/en/dashboard.png)

<br>

## 🏦 Which banks work

| | Account | Card |
|---|---|---|
| Nubank | OFX, CSV | OFX, CSV |
| Inter, C6 Bank | OFX, CSV | CSV |
| Banco do Brasil, Itaú, Santander | OFX, CSV | — |
| Bradesco, Caixa, Sicoob, Sicredi | OFX | — |
| Mercado Pago | CSV | — |

**Only the Nubank account in OFX has been checked against statements downloaded from the bank. We know
the other files from examples other projects published.** They should work, but check the first import
against your bank's app. The "—" means we did not find enough examples to say anything. The
[bank table](docs/banks.en.md) has where each file stands today and where the information came from.

- **Bank not listed?** Its OFX may still be read, because the reader is the same for every bank.
- **What Finoinc doesn't do:** it doesn't connect to your bank or use Open Finance, and it doesn't read
  PDF or Excel files.
- **You can help.** One command checks your bank's statement
  [without the file leaving your computer](CONTRIBUTING.en.md#checking-your-bank). You can also
  [add a bank](CONTRIBUTING.en.md#adding-a-bank).

<br>

## 📥 Install

### macOS 12+ (Apple Silicon and Intel)

**With Homebrew:**

```sh
brew install --cask mateusfonsek/tap/finoinc
```

**Or by hand:**

1. Download **[Finoinc_universal.dmg](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_universal.dmg)**, open it and drag **Finoinc** into **Applications**.
2. **First launch.** The app is not signed with a paid Apple Developer certificate, so macOS blocks it once with *"Apple could not verify 'Finoinc' is free of malware…"*. Click **OK** — never *Move to Trash* — then run this in Terminal:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Finoinc.app"
   ```

   Open it normally from then on.

   <details>
   <summary>Prefer not to use the Terminal?</summary>

   **System Settings → Privacy & Security → Security → "Open Anyway"**. The button only
   appears right after you try to open the app, so try to open it first.
   </details>

> Your browser tags every download with a `quarantine` flag. Without Apple notarization —
> which needs a paid developer account — Gatekeeper asks for this one manual confirmation.
> Homebrew removes the flag for you. The source is right here: audit it, or build it yourself.

### Windows 10+

1. Download **[Finoinc_x64-setup.exe](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_x64-setup.exe)** and run it. It installs for your user only — no administrator needed.
2. **First launch.** The installer is not code-signed, so SmartScreen may say *"Windows protected your PC"*. Click **More info → Run anyway**.

### Linux (x86-64)

- **AppImage**, any distribution with glibc 2.35 or newer (Ubuntu 22.04+, Debian 12+, Fedora 36+): download **[Finoinc_amd64.AppImage](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.AppImage)**, then

  ```sh
  chmod +x Finoinc_amd64.AppImage
  ./Finoinc_amd64.AppImage
  ```

- **Debian / Ubuntu**: download **[Finoinc_amd64.deb](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.deb)**, then

  ```sh
  sudo apt install ./Finoinc_amd64.deb
  ```

### Staying up to date

**Settings → Updates → Check now** tells you whether a newer version exists and installs it
in place (macOS, Windows and the AppImage; a `.deb` install gets a link to the download).
Turn on **Check automatically** to have it ask when the app opens and, while it stays open,
once a day — it is off until you do.

<br>

## ✨ What it does

### Import a statement, review before anything is saved

Drag the `.ofx` or `.csv` in, open it with Finoinc from your file manager, or point the app at a folder and
let it find new statements on its own. Nothing is written until you say so.

**Prefer OFX.** It is a standard format and usually says which account it belongs to. When a line can't be
read, or is only a balance, Finoinc leaves it out and shows you which and why.

**A CSV is read only when Finoinc knows that bank's file**, and there is nothing to set up: no screen
asks what each column is. The [bank table](docs/banks.en.md) says which ones it knows. Any other CSV is
refused: export the statement as OFX instead, or request support for the file on GitHub, with a text
you read first and that has nothing from your transactions.

A CSV doesn't say which account it belongs to, and sometimes an OFX doesn't either. Finoinc then uses
your only account of that bank and kind, or creates one when you import, and asks when it can't be sure.
You can change the account before importing. If you later import an OFX and already have an account made
from a CSV, which has no number, Finoinc asks whether it is the same, so the two don't become two
accounts.

Re-importing an overlapping statement is safe and expected: every row you already have is
flagged **duplicate** and left unchecked, so only genuinely new transactions are selected.
One that already came in from another file, such as a CSV before the OFX, shows as a **probable
duplicate**: it is left unchecked too, and you check it if it isn't the same one.
When Finoinc recognizes a charge and its refund in the same statement, it marks the pair and leaves
both unchecked, since they add up to zero.

![Import](docs/screenshots/en/import.png)

### Rules that categorize for you

A rule is *"if the description contains X — or Y, or Z — file it under this category"*.
Rules run on every import, and manual categorization always wins over them. Give a rule a
due day and it also becomes a bill on the calendar.

The app ships with more than a hundred rules for merchants and descriptions common in Brazilian
statements. What they don't recognize stays uncategorized until you say where it goes, or until the
tax-id lookup, if you turn it on, finds the company's line of business.

![Rules](docs/screenshots/en/rules.png)

### It shows you which rules you're missing

Finoinc finds the repeated charges that landed with no category and pre-fills the
description snippet, ready to become a rule. **You pick the category** — the app points at
the pattern, it never guesses what it means. One dropdown, one click, and the rule applies
to the past occurrences as well as the next ones.

![Suggestions](docs/screenshots/en/suggestions.png)

### A month you can actually read

Income, expenses, balance and transaction count. Spending by category. **Income sources**,
with the recurring ones flagged.
Investments tracked apart from spending, because moving money to a brokerage is not an
expense. The last twelve months side by side, to see whether things are drifting.

Transfers between your own accounts — paying a card bill, funding an investment — are
excluded from the totals, so the card statement and the checking statement never
double-count the same money.

![Transactions](docs/screenshots/en/transactions.png)

### Bills on a calendar, not in your head

Every rule with a due day becomes a recurring bill. The calendar shows what is paid, what
is pending, and what is overdue, and lets you settle an occurrence against the exact
transaction that paid it — or mark it paid outside the statement, in cash.

![Calendar](docs/screenshots/en/calendar.png)

### Categories that bend to you

Thirteen come pre-made, and every category has a **type** — that is what decides how it
enters the maths:

| Type | What it is | What it does to the numbers |
|---|---|---|
| **Expense** | What you spend | Adds to Expenses, shows up in the category donut, pulls the month's balance down |
| **Income** | What you receive | Adds to Income, pushes the month's balance up |
| **Transfer** | Money merely moving: a card bill, a move between your own accounts, a contribution to a brokerage | **Excluded from everything** — income, expenses and balance |

That third type exists to kill the most common distortion for anyone tracking a checking
account and a card in one place: the bill payment leaves the checking account looking like
an expense, while that card's purchases were already counted one by one — the same spending enters twice.
Marked as a transfer, the payment drops out of the totals and only the purchases count.

**Investments** is a transfer with its own treatment: it gets a dedicated dashboard panel
with contributed, redeemed and invested balance for the month — because moving money to a
brokerage is not spending, but it is not something you want out of sight either. That
treatment is part of the starting categories; every other transfer simply stays out of the way.

Rename them, recolor them, change their type, delete the ones you don't want, add your own.
Deleting a category leaves its transactions intact and uncategorized, and removes the rules that filed into it.

![Categories](docs/screenshots/en/categories.png)

<br>

## 🔒 Privacy — the actual claim

No account. No login. No telemetry. No ads. No analytics SDK. Everything lives in one file:

| | Your data |
|---|---|
| macOS | `~/Library/Application Support/app.finoinc/finoinc.db` |
| Windows | `%APPDATA%\app.finoinc\finoinc.db` |
| Linux | `~/.local/share/app.finoinc/finoinc.db` |

**Settings → Database** takes you straight to it. Back it up, copy it to another computer,
open it with any SQLite client. It is yours.

Specific about the network, because "local-first" is a word people abuse:

| | Network request? |
|---|---|
| Launching, importing, categorizing, browsing, backing up | **Never** |
| Tax-id lookup **off** (the default) | **Never** |
| Tax-id lookup **on** (you turn it on) | Sends only the **CNPJ digits** — public registry data — to [BrasilAPI](https://brasilapi.com.br), to find the company's name and line of business. When that matches a category, Finoinc creates the rule, which you can change or delete. Never amounts, never descriptions, never anything personal. |
| Requesting support for a CSV | **Never** by the app. It opens a GitHub form in your browser, with the file's structure filled in: column names and how many rows, never your transactions. Opening it gives GitHub that text; it becomes public only if you submit. |
| MCP server **on** | The server itself still dials out **never**. It listens. See below. |
| Checking for updates | **Never**, unless you click **Check now** or turn on automatic checks. Then it reads one file from GitHub and sends only what any download sends (IP, user agent). Installing the new version, when you click, downloads it from there. |

<br>

## 🔌 Ask an AI agent about your money

Turn on the **MCP server** and an AI agent running on this same computer can query your finances
in plain language — *how much did I spend on dining last month, and is it going up?*

It binds to `127.0.0.1` only. A cloud-hosted agent cannot reach it; the port is not on the
network. There is no token, because there is no remote surface to protect: the server
refuses any request carrying a web `Origin`, which is what stops a page open in your
browser from talking to it.

![MCP server](docs/screenshots/en/mcp.png)

You choose every tool, one switch at a time. The six **read** tools start on; the three
**write** tools start off:

| Read | Write |
|---|---|
| `list_transactions` · `get_month_summary` · `get_trend` | `categorize_transactions` |
| `list_bills` · `list_categories` · `list_rules` | `create_rule` · `settle_bill` |

You also choose how far back the agent can see, and the last 50 calls it made are listed on screen
while the app is open.

Be clear-eyed about the trade, though. **The server sends nothing anywhere — but the agent
you connect does.** Whatever it reads, it forwards to its own provider. That is the deal,
and it is yours to make; that is exactly why this ships off, why writing starts off, and
why you pick the tools one by one.

<br>

## 🌍 Speak your language

The interface and the names of the starting categories live in
[languages](locales/README.md) — plain JSON folders, no code. Ships with **Português
(Brasil)** and **English**.

A language changes only the text. The currency, the first day of the week, the tax id and
the classification rules belong to the [country](countries/README.md), and that is always
Brazil. If you bank somewhere else, [a country has a place of its own](CONTRIBUTING.en.md#adding-a-country),
waiting for someone who can check its banks.

<br>

## 🪶 Why it's this small

No Electron, no bundled Chromium: the interface is [Svelte 5](https://svelte.dev) running in
the web view your system already ships, and everything underneath is Rust.

| | Download | Web view |
|---|---|---|
| macOS `.dmg` | 15 MB | WebKit, built into macOS |
| Windows `.exe` | 5 MB | WebView2, built into Windows 10 and 11 |
| Linux `.deb` | 7 MB | WebKitGTK, installed as a dependency |
| Linux `.AppImage` | 85 MB | WebKitGTK, carried inside so it runs anywhere |

The macOS binary is universal, so that single file carries both Apple Silicon and Intel. The
interface code, both languages and every icon come to about 180 KB compressed — only the
logo image weighs more: 55 hand-picked icons embedded as data rather than a library of
~1,500.

<br>

## 🧱 Under the hood

[Tauri 2](https://tauri.app) · [Svelte 5](https://svelte.dev) (runes) · Rust · SQLite via
`rusqlite`. No backend, no ORM, no state-management library.

<details>
<summary><b>How it fits together</b></summary>

<br>

```
┌─ Svelte 5 (webview) ────────────────────┐
│  routes/ · components/ · stores         │
│  lib/ofx/ · lib/csv/ — parse, dedupe    │  statements are parsed in the
│  lib/api/ — typed wrappers              │  frontend; only rows
└───────────────┬─────────────────────────┘  reach Rust
                │  tauri-specta: Rust types generated into TypeScript,
                │  so a command signature cannot drift from its caller
┌───────────────┴─────────────────────────┐
│  Rust                                   │
│  commands/  — one module per feature    │
│  domain/    — Account, Rule, Summary…   │
│  db/        — forward-only migrations   │
│  locale/    — country + language data   │
│  enrich/    — tax-id lookup (opt-in)    │
│  mcp/       — server, tools, audit log  │
└───────────────┬─────────────────────────┘
                │
        finoinc.db, in the OS's app data folder
```

A few decisions worth knowing about:

- **Money is `TEXT`, never a float.** Amounts are parsed into `Decimal`. A cent never
  evaporates into binary floating point.
- **Deduplication is `(account, FITID, date, amount)`, not the FITID alone.** Some banks
  reuse one FITID across genuinely different transactions — a purchase and its refund, a
  fee and its principal, instalments 3/12 and 4/12. Keying on FITID alone silently drops
  half of them.
- **Rules reference a category `key`, never its name.** That is what lets you rename
  "Groceries" without breaking classification, and what lets one rule set work in any
  language.
- **A contract test asserts no dead UI strings exist.** Every key in a language must be
  reachable from code, or `cargo test` fails.
- **Migrations are forward-only and never seed rows.** A fresh database is seeded from the
  country's data instead, with the category names in the language you pick.

</details>

### Build it yourself

Prerequisites: [Rust](https://rustup.rs), [Node 22 (22.22+) or 24](https://nodejs.org),
[pnpm](https://pnpm.io), plus each OS's [Tauri prerequisites](https://tauri.app/start/prerequisites/):

- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Windows:** Microsoft C++ Build Tools and WebView2 (already on Windows 10 and 11).
- **Linux (Debian/Ubuntu):**
  ```sh
  sudo apt install libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev \
    libayatana-appindicator3-dev librsvg2-dev
  ```

```sh
pnpm install
pnpm tauri dev      # development
pnpm tauri build    # this OS's packages, in src-tauri/target/release/bundle/

# macOS universal build (Apple Silicon + Intel):
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

```sh
pnpm test        # frontend (vitest)
cargo test       # backend, from src-tauri/
```

<br>

## 🤝 Contributing

The most useful thing today is **checking a bank**, and it takes no code:

- **[Check your bank](CONTRIBUTING.en.md#checking-your-bank).** Run `pnpm bank:check` on a statement
  you downloaded. It is read on your computer, and the report has no names, amounts, dates or account
  numbers.
- **[Add a bank](CONTRIBUTING.en.md#adding-a-bank).** One JSON file and a made-up statement.
- **[Add a country](CONTRIBUTING.en.md#adding-a-country)** or a [language](locales/README.md). JSON too.
- **Found a problem or have an idea?** [Open an issue](https://github.com/MateusFonseK/finoinc/issues),
  in Portuguese or English.

For code, the [contributing guide](CONTRIBUTING.en.md) has the commit format, the architecture and how
a release happens.

<br>

## 📄 License

[MIT](LICENSE) © 2026 Mateus Fonseca

<div align="center">
<br>
<sub>Made with care. 🌱</sub>
<br>
<sub>Screenshots use fictitious data.</sub>
</div>
