# CSV is read only when its layout is known

OFX is the main import path: it is a standard and usually names its own account. CSV stays because some card bills, such as Inter's and C6's, are not documented as available in OFX. The column-mapping screen is removed: importing must take no setup, and a wrong mapping silently records spending as income. A CSV whose layout Finoinc does not know is refused with a pointer to OFX and a way to request the bank.

## Considered options

- **Drop CSV entirely.** Simplest, but loses those card bills.
- **Keep the mapping screen as a fallback.** Covers any bank, at the cost of asking users to understand their bank's file.
