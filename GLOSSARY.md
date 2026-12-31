# Finoinc

Personal finance from the statements a bank already hands out, kept on the user's own computer.

## Language

### Place and language

**Country**:
Where the user banks. It decides the currency, the tax id, the classification rules and which banks are known.
_Avoid_: Region, locale, market

**Language**:
What the interface is written in. It never changes the currency, the rules or the banks.
_Avoid_: Locale, country

### Statements

**Statement**:
A file a bank exports with the transactions of one or more accounts over a period.
_Avoid_: Extract, export, OFX (as a synonym)

**Account**:
A checking account or a credit card that transactions belong to.
_Avoid_: Wallet, bank

**Card bill**:
The statement of a credit card for one billing cycle.
_Avoid_: Invoice, fatura (in English text)

**Layout**:
The shape of one bank's statement for one kind of account: for a CSV, its columns, their meaning and their signs. A bank may have several, and may change them.
_Avoid_: Format, mapping, template

**Balance line**:
A line in a statement that reports a balance instead of a transaction.
_Avoid_: Summary row, footer

**Future line**:
A line in a statement for something the bank expects but that has not happened yet.
_Avoid_: Scheduled transaction, pending

### Bank support

**Sample**:
A made-up statement that keeps the exact structure of one a bank exports.
_Avoid_: Real statement, example

**Confirmed**:
Said of a layout checked against a statement someone downloaded from the bank, on a known date.
_Avoid_: Tested, supported

**From public examples**:
Said of a layout known only from independent public sources, not yet confirmed.
_Avoid_: Unverified, experimental

**Not available**:
Said of a statement a source shows the bank does not export.
_Avoid_: Unsupported, missing

**No sample yet**:
Said of a statement nobody has shown the bank exports, or doesn't.
_Avoid_: Not available, unsupported

**Due for another check**:
Said of a layout confirmed more than six months ago.
_Avoid_: Expired, outdated
