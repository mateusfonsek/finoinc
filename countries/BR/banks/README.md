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
- `balanceLines` are the descriptions of lines that report a balance. They are left out of the import
  and listed as ignored. The whole description has to match, whatever the case, accents and spacing,
  so `Transferencia saldo poupanca` stays a transaction. Leave it out when the bank has none.

`src/lib/banks.ts` loads these files and `src/lib/banks.test.ts` checks them. Only `bank.json`
goes into the app; samples don't.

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
- `id` and `amount` are exact text, because duplicates are matched on them: `-50` in the file is
  `-50` here, not `-50.00`. A decimal comma becomes a point and grouping goes away.
- When an id repeats within a day, the later ones end in `#2`, `#3`. When it repeats on other days,
  each one ends in its date: `#2026-03-05`. Ignored lines count too.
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

  `reason` is `date` or `amount` when that is missing or can't be read, and `balance` for a balance
  line. A `date` or `amount` that can't be read is the file's own text, and `""` when missing.

**Write it by hand, reading the sample.** Never paste what the app returned: a test that agrees
with the code by construction cannot find a mistake.

## Adding a sample

Drop the two files in and run:

```sh
pnpm vitest run src/lib/statement/samples.test.ts src/lib/banks.test.ts
```

These tests walk every bank in every country, so there is no test code to write.
