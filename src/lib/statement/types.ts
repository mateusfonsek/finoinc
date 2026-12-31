export interface ParsedStatement {
  account: ParsedAccount;
  transactions: ParsedTransaction[];
  summary: ParsedSummary;
  /** Lines of the file left out of `transactions`. */
  skipped: SkippedRow[];
}

/** A line left out of the import, and why. A CSV row that could not be read is
 *  found by its 1-based line in the file. Any other line carries what the bank
 *  wrote: `date` and `amount` are normalized when they can be read, the
 *  original text when not, and empty when missing. */
export type SkippedRow =
  | { reason: "date" | "amount"; line: number }
  | { reason: "date" | "amount" | "balance" | "future"; date: string; amount: string; description: string };

export interface ParsedAccount {
  /** The bank's key (its folder in `countries/BR/banks/`), or `unknown`. */
  bank: string;
  ofxAcctid: string | null;
  ofxBankid: string | null;
  ofxFid: string | null;
  displayName: string;
  /** `checking` = checking account (BANKMSGSRSV1) · `credit_card` = credit card statement (CREDITCARDMSGSRSV1) */
  type: "checking" | "credit_card";
  /** The file has another account that may be of the same bank and kind, even
   *  one with nothing to import. */
  mayHaveTwin?: boolean;
}

export interface ParsedTransaction {
  fitid: string | null;
  /** ISO 8601 YYYY-MM-DD */
  date: string;
  /** Decimal as a string (e.g. "-123.45") */
  amount: string;
  description: string;
}

export interface ParsedSummary {
  totalIn: string;
  totalOut: string;
  net: string;
  earliest: string | null;
  latest: string | null;
}
