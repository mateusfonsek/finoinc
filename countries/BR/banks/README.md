# Banks

One folder per bank, holding everything Finoinc knows about it. The folder name is the bank's
key: lowercase, hyphens, no accents. Accounts are stored with it, so never rename one.

```
banks/
  nubank/
    bank.json                      ← its name and how to recognize it
    samples/
      account.ofx                  ← a made-up statement
      account.ofx.json             ← what Finoinc must read from it
      account.csv
      account.csv.json
      card.ofx
      card.ofx.json
      card-without-list.ofx        ← an older layout of the card bill
      card-without-list.ofx.json
```

## Bank data

```json
{
  "name": "Nubank",
  "code": "260",
  "namesInStatements": ["Nubank", "Nu Pagamentos"]
}
```

A bank that lists balances among its transactions also declares them:

```json
"balanceLines": ["Saldo Anterior", "Saldo do dia", "S A L D O"]
```

- `name` is what people call the bank. New accounts are named after it.
- `code` is the bank's three-digit code. It is compared as a number with the account's `BANKID`, so
  `260` also matches `0260`, but never part of a longer number. `FID` is compared too when the file
  has neither a `BANKID` nor an `ORG`.
- `namesInStatements` are the names an OFX may give in `ORG` or `FID`, for files whose `BANKID` is
  missing or not a known bank's.
  They match as whole words, whatever the case, accents and punctuation: `Inter` does not match
  `International`. Avoid a name another institution could also use.
- `balanceLines` are the descriptions of lines that report a balance, in any file of the bank. They
  are left out of the import and listed as ignored. The whole description has to match, whatever the case, accents and spacing,
  so `Transferencia saldo poupanca` stays a transaction. In a CSV that describes a row in several
  columns, the first of them is enough. Leave it out when the bank has none.
- `layouts` are the statements the bank exports, [OFX](#ofx-layouts) and [CSV](#csv-layouts).
- `notAvailable` are the ones a source says it does **not** export. Leave out what nobody knows: the
  published table shows it as "No sample yet", which is not the same.

```json
"notAvailable": [{ "file": "ofx", "kind": "checking", "sources": ["https://…"] }]
```

`src/lib/banks.ts` loads these files and `src/lib/banks.test.ts` checks them. Only `bank.json`
goes into the app; samples don't.

## The published table

[Which banks work](../../../docs/banks.md), in [Portuguese](../../../docs/banks.pt-BR.md) too, is
generated from these files. After changing one, run `pnpm banks:table` and commit both pages: a test
fails when they are out of date. The same command lists the layouts confirmed more than six months
ago, which are due for another check. Those are marked on the page as of the day it was generated, so
time passing never fails the test.

## OFX layouts

An OFX is read the same way for every bank, so its entry only says how we know the bank exports it.
One entry per kind of account, whatever the variations:

```json
{
  "id": "nubank-ofx-card",
  "file": "ofx",
  "kind": "credit_card",
  "status": "from public examples",
  "sources": ["https://github.com/…"]
}
```

The fields mean the same as in a CSV layout, below. Every entry needs a
sample. A sample alone is not enough for an entry: one source that others contradict stays out, as
C6's card OFX does.

## CSV layouts

One entry per header the bank uses, for one kind of account. Adding one needs no code:

```json
{
  "id": "inter-card",
  "file": "csv",
  "kind": "credit_card",
  "header": ["Data", "Lançamento", "Categoria", "Tipo", "Valor"],
  "columns": {
    "date": "Data",
    "description": ["Lançamento"],
    "installment": "Tipo",
    "amount": "Valor"
  },
  "dateFormat": "dd/mm/yyyy",
  "decimal": ",",
  "spending": "positive",
  "payments": ["Pagamento On Line"],
  "status": "from public examples",
  "sources": ["https://github.com/…"]
}
```

- `id` starts with the bank's folder name. Never change it: reports, issues and the published table name the layout by it.
- `kind` is `checking` or `credit_card`.
- `header` is every column name. It is what recognizes the file, wherever it is in it, ignoring order,
  case, accents and anything in parentheses. Lines above it are skipped.
- `above`, when another bank could use the same header: the lines this bank writes above it, up to
  the first delimiter. The file is recognized only if it has them all. Leave it out for a header no one else would write.
- `columns` names, from `header`, the ones to read:
  - `date`.
  - `description`, a list. Several are joined with ` - `, so put the kind of movement first and the
    merchant last: `Compra no débito - PADARIA`. An empty one, or one the next repeats, is left out.
  - `amount`, or both `inflow` and `outflow` when money in and money out have their own columns.
  - `installment`, if a column says `3/12`. It ends the description as ` - Parcela 3/12`. Card bills
    repeat the purchase's date, so without it the next month's installment looks like a duplicate.
  - `bankId`, if the bank gives each transaction an id.
  - `direction`, if a column says whether the money came in or went out.
- `dateFormat` is `dd/mm/yyyy`, `dd-mm-yyyy`, `yyyy-mm-dd` or `mm/dd/yyyy`.
- `decimal` is the decimal mark, `,` or `.`, or `either` when the bank's files use both. An amount
  written another way is listed as not read, never misread, and so is `1.234` under `either`. A row
  whose columns are not the header's, as when an unquoted delimiter pushes them aside, is listed too. Only
  Nubank's layouts leave it out, and guess: their rows were stored before these checks existed.
- `spending` is the sign money out has in `amount`: `negative` in most accounts, `positive` in most card
  bills. Getting it wrong turns purchases into income, so check it against a purchase. Leave it out
  with `inflow` and `outflow`, or with `direction`.
- `direction` goes with the column of that name: what it says for money in and for money out, as
  `{ "in": ["Entrada"], "out": ["Saída"] }`. Money out counts as spending even when it has no minus
  sign. A row that says anything else, or has a negative amount as money in, is listed as not read.
- `payments` are the exact descriptions of a card bill's payment, for a bank that does not always give
  it the opposite sign of a purchase. They count as money in either way.
- `futureLines` are how the descriptions of what has not happened yet start. Those lines are never imported and
  are listed as ignored. One with no date is a title, and leaves out everything below it.
- `status` is `from public examples` or `confirmed`, as defined in the [glossary](../../../GLOSSARY.md).
- `sources` are links to where the layout was seen.
- `confirmedOn` is the date a `confirmed` layout was checked, as `2026-12-31`. It comes from a
  [bank check](../../../CONTRIBUTING.md#checking-your-bank), never from a sample.

A row with no `bankId` is stored under its date, amount and description. Once a layout has shipped,
changing how those three are read makes every row people already imported come in again.

## Samples

A sample is a **made-up** statement that keeps the exact structure of one the bank exports: the
same tags or columns, line endings, character set, number format and quirks. Never start from a
real statement, not even with the names changed: write it from scratch.

- The name is `account` or `card`, plus what makes it different when there is more than one:
  `card-without-list.ofx`. The extension is the statement's own.
- The expected result has the sample's full name plus `.json`, so `account.ofx` and `account.csv`
  can sit side by side.
- Files here are kept byte for byte (see `.gitattributes`). Check that your editor did not change
  the character set or the line endings: `file samples/*`.

What each bank does is in the [research](../../../docs/research/brazilian-bank-statements.md).

## Expected results

```json
{
  "accounts": [
    {
      "bank": "banco-do-brasil",
      "id": "22222-2",
      "type": "checking",
      "transactions": [
        { "id": "202603051843702", "date": "2026-03-05", "amount": "-84.37", "description": "Compra com Cartão" }
      ]
    }
  ]
}
```

- `accounts` has one entry per account in the file, in order. `type` is `checking` or `credit_card`.
- `bank` is the folder's name, or `null` when nothing in the file says which bank it is from.
- `id` is `null` for an account in a CSV, which does not name it.
- `id` and `amount` are exact text, because duplicates are matched on them: `-50` in the file is
  `-50` here, not `-50.00`. A decimal comma becomes a point and grouping goes away.
- When a bank's id repeats within a day, the later ones end in `#2`, `#3`. When it repeats on other days,
  each one ends in its date: `#2026-03-05`. Ignored lines count too. Nubank's
  CSVs keep the id as it is, so a refund may share its purchase's: the date and amount tell them apart.
- A transaction the bank left without an id gets one from its content: `csv:`, the first 16
  characters of a SHA-256, and `#1` (`#2`, `#3` for identical ones in the same account). This is
  the same for OFX and CSV. The text to hash is the date, the amount and the description in
  capitals with single spaces, joined by `|`:

  ```sh
  printf '%s' '2026-03-12|-6.50|CAFETERIA MODELO' | shasum -a 256 | cut -c1-16
  ```

- `ignored` lists the lines left out of the import, in order. Leave it out when there are none:

  ```json
  "ignored": [
    { "date": "2026-02-27", "amount": "500.00", "description": "Saldo Anterior", "reason": "balance" }
  ]
  ```

  `reason` is `date` or `amount` when that is missing or can't be read, `balance` for a balance
  line, and `future` for what has not happened yet. A `date` or `amount` that can't be read is the
  file's own text, and `""` when missing. A CSV row that can't be read is `{ "line": 5, "reason": "date" }`,
  with its line in the file.

**Write it by hand, reading the sample.** Never paste what the app returned: a test that agrees
with the code by construction cannot find a mistake.

## Adding a sample

Drop the two files in and run:

```sh
pnpm banks:table
pnpm vitest run src/lib/statement/samples.test.ts src/lib/banks.test.ts src/lib/bankTable.test.ts
```

The first command updates [the published table](#the-published-table). The tests walk every bank, so there is no test code to write.
