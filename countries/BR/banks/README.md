# Banks

One folder per bank, holding everything Finoinc knows about it. The folder name is the bank's
key: lowercase, hyphens, no accents.

```
banks/
  nubank/
    samples/
      account.ofx                  ← a made-up statement
      account.ofx.json             ← what Finoinc must read from it
      card.ofx
      card.ofx.json
      card-without-list.ofx        ← an older layout of the card bill
      card-without-list.ofx.json
```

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
- `id` and `amount` are exact text, because duplicates are matched on them: `-50` in the file is
  `-50` here, not `-50.00`. A decimal comma becomes a point and grouping goes away.
- When an id repeats within a day, the later ones end in `#2`, `#3`. When it repeats on other days,
  each one ends in its date: `#2026-03-05`.

**Write it by hand, reading the sample.** Never paste what the app returned: a test that agrees
with the code by construction cannot find a mistake.

## Adding a sample

Drop the two files in and run:

```sh
pnpm vitest run src/lib/statement/samples.test.ts
```

One test walks every bank in every country, so there is no test code to write.
