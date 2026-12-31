# Languages

Each folder here is a **language**: the interface text and the names of the starting
categories. It is plain JSON, so you can add one **without touching any Rust or Svelte
code**. The app discovers every subfolder — no registry to edit.

A language never changes the currency, the rules or the tax id. Those belong to the
[country](../countries/README.md) ([why](../docs/adr/0001-country-separate-from-language.md)).

```
locales/
  pt-BR/            ← BCP-47 code, e.g. pt-BR, en-US, es-419
    manifest.json   ← name, flag (may be empty), how dates are written
    categories.json ← name of each default category, by its stable key
    strings.json    ← all UI text + native menu labels
```

## How to add your language

1. **Copy** `pt-BR/` to a new folder named with your BCP-47 code, e.g. `es-419/`.
2. **`manifest.json`** — set `code` (the folder name), `name`, `flag` and `dateLocale`. `name`
   is what the language picker shows. Name a country in it, and give its `flag`, only when the
   text is that country's own, as in `Português (Brasil)`; otherwise leave `flag` as `""`, as
   English does. `dateLocale` is the
   `Intl` locale that writes dates. It must put the day before the month, as Brazilian
   statements do: `en-US` uses `en-GB` for this reason.
3. **`categories.json`** — translate the names. **Keep the keys** (`market`, `restaurant`,
   …): they are what the rules point at. No two names may be equal.
4. **`strings.json`** — translate every value. Keep the **keys** unchanged.
   `{v}`, `{name}` etc. are interpolation placeholders — keep them.
   `weekdays_short` is the one array whose ORDER is fixed: it is indexed by the
   weekday number, so it always starts at Sunday, whatever day the country's week starts
   on. Rotating it yourself would desync it from the calendar, silently.
5. Rebuild the app. Your language appears in **Settings → Language** automatically.

## Notes

- Switching language updates the interface immediately; the **native macOS menu** updates on
  the next app launch.
- The starting categories are renamed with the language only while the database is untouched.
  Once the user imports a statement or edits a category or rule, a language switch changes
  none of their data.

## Checking your language

```sh
cargo test --manifest-path src-tauri/Cargo.toml contract::
pnpm test src/lib/i18n
```

The first checks every folder here against `pt-BR`: the same string keys, matching
`{placeholders}`, and a name for every category. The second checks that dates put the day
first. These mistakes are silent at runtime, so run both before opening a pull request.
