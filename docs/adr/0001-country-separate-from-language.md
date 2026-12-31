# Country is separate from language

A locale pack bundled both, so choosing English also switched the currency to US dollars and the rules to US merchants, for users whose money is in Brazil. Country data (currency, tax id, rules, reversals, banks) moves to `countries/<code>/`; `locales/<code>/` keeps only text. Brazil is the one country and there is no selector: the maintainer can only verify Brazilian banks. A second country is added by contributing its folder with samples from its banks.

## Considered options

- **Copy the Brazilian data into the `en-US` pack.** Smaller change, but every rule lives twice and a new country still has no place of its own.
- **Keep the US rules dormant.** Nobody can verify them, and unverified data in the tree reads as supported. Git history has them.
