# Countries

Each folder here is a **country**: where the user banks. It decides the currency, the
tax id, the default categories and the classification rules. The language the interface is
written in is separate and lives in [`locales/`](../locales/README.md)
([why](../docs/adr/0001-country-separate-from-language.md)).

```
countries/
  BR/               ← ISO 3166-1 alpha-2 code
    manifest.json   ← currency, first day of the week, tax id (regex + lookup provider)
    categories.json ← default categories: key, colour, kind (names are in locales/)
    rules.json      ← activity code → category map, seed rules, description normalization, reversals
    banks/          ← how to recognize each bank, with made-up samples (see its README)
```

**Brazil is the only country, and the app always uses it.** There is no selector, because
the maintainer can only verify Brazilian banks. A second country starts with a contribution
of its folder and samples from its banks; a way to choose it comes with that contribution.

## How to add your country

Open an issue first, so we can agree on how the app will offer it.

1. **Copy** `BR/` to a folder named after your country's two-letter code, e.g. `PT/`.
   Nothing registers it: the contract test checks every folder here.
2. **`manifest.json`**
   - `code`: the folder name.
   - `currency`: the ISO code, and the `Intl` locale that writes money the way your banks do.
   - `firstDayOfWeek`: the weekday the calendar starts on, `0` = Sunday through `6` =
     Saturday (most of Europe wants `1`).
   - `taxId.name`: what people call a company's tax id (Brazil: CNPJ).
   - `taxId.regex`: how it appears in a statement description. Empty disables the lookup.
   - `taxId.provider`: which company-lookup service to call. Only `brasilapi` exists; leave
     it empty for no lookup.
3. **`categories.json`** — the categories a new database starts with. Keep the existing
   `key` values where they fit: rules point at them and every language already names them. A
   new key needs a name in every `locales/*/categories.json`.
4. **`rules.json`**
   - `cnae_map`: prefix of the activity code the lookup returns → category `key`. Brazil
     uses CNAE; use your country's scheme, or leave it empty.
   - `seed_rules`: text found in a description → category `key`. Add the merchants common
     in your country.
   - `normalization`: how your banks phrase statement lines (Pix, debit, boleto…). Each
     entry maps a description prefix to a readable label. With an empty list, descriptions
     keep their raw text.
   - `reversals`: how your banks phrase a reversal or refund and the transaction it undoes.
     Each phase picks a pairing `strategy` — `exact_remainder`, `counterparty_signature` or
     `quoted_merchant` — and supplies the prefix, the window in days and the two roles
     (`reversal`/`reversed`, `refund`/`refunded`). Phases run in order, and an earlier one
     wins a contested transaction. An empty list disables detection.
5. **Try it.** To run the app with your country, point the paths in
   `Country::brazil` (`src-tauri/src/locale/mod.rs`), the two imports in
   `src/lib/country.ts` and the path of the bank files in `src/lib/banks.ts` at your folder.
   Leave that out of the pull request.
6. **Samples.** Add each bank to `banks/`, as [Brazil does](BR/banks/README.md), with
   made-up statements in the exact structure it exports. Never commit a real statement.

Ship what you can verify and leave the rest empty: each empty field turns off one feature
and nothing else.

## Checking your country

```sh
cargo test --manifest-path src-tauri/Cargo.toml contract::
```

It checks that the currency, regexes and provider are valid, that colours exist in
`src/app.css`, that rules point at declared categories, and that every language names those
categories. These mistakes are silent at runtime, so run it before opening a pull request.
