/** A bank's data file, `countries/BR/banks/<key>/bank.json`. Its fields are
 *  documented in the README beside those folders. */
export type BankData = {
  name: string;
  code: string;
  namesInStatements: string[];
};

/** `key` is the folder name. Accounts are stored with it, so it never changes. */
export type Bank = BankData & { key: string };

// Only the data files: the samples beside them stay out of the packaged app.
const files = import.meta.glob<BankData>("/countries/BR/banks/*/bank.json", { eager: true, import: "default" });

const BANKS: Bank[] = Object.entries(files).map(([path, data]) => ({ ...data, key: path.split("/")[4] }));

/** The name a bank goes by, or `null` when the key is not a known bank's. */
export function bankName(key: string): string | null {
  return BANKS.find((b) => b.key === key)?.name ?? null;
}

/**
 * The bank an OFX says it comes from, or `null`. The account's own bank code
 * is the best evidence, then the institution's name. A code in `FID` counts
 * only when the file has neither: `1` is Banco do Brasil's code, but also a
 * common placeholder, and a wrong bank would stay on the account for good.
 */
export function recognizeBank(from: {
  bankid: string | null;
  org: string | null;
  fid: string | null;
}): Bank | null {
  const code = bankCode(from.bankid);
  const found = withCode(code) ?? named(from.org) ?? named(from.fid);
  if (found || code !== null || from.org?.trim()) return found;
  return withCode(bankCode(from.fid));
}

/** `1`, `001` and `0001` are the same code. Anything but digits is not one,
 *  and neither is zero. */
function bankCode(text: string | null): number | null {
  return text !== null && /^\s*\d+\s*$/.test(text) ? Number(text) || null : null;
}

function withCode(code: number | null): Bank | null {
  if (code === null) return null;
  return BANKS.find((b) => bankCode(b.code) === code) ?? null;
}

function named(text: string | null): Bank | null {
  if (text === null) return null;
  const found = words(text);
  return BANKS.find((b) => b.namesInStatements.some((name) => found.includes(words(name)))) ?? null;
}

/** The text's words between spaces, without case, accents or punctuation, so
 *  that a name is only found as whole words: `Inter`, not `International`. */
function words(text: string): string {
  const plain = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return ` ${plain.replace(/[^a-z0-9]+/g, " ").trim()} `;
}
