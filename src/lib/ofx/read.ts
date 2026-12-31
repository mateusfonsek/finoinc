/**
 * A tolerant OFX reader. It takes the tags in the order they come and keeps
 * only what Finoinc uses, so it does not care whether tags are closed, how the
 * file is broken into lines, or whether a wrapper is missing.
 *
 * Values come out as the bank wrote them. Interpreting them is `parse.ts`'s job.
 */
export interface OfxFile {
  org: string | null;
  fid: string | null;
  /** One per account, in file order. */
  statements: OfxStatement[];
}

export interface OfxStatement {
  type: "checking" | "credit_card";
  bankid: string | null;
  branchid: string | null;
  acctid: string | null;
  transactions: OfxTransaction[];
}

export interface OfxTransaction {
  fitid: string | null;
  dtposted: string | null;
  trnamt: string | null;
  name: string | null;
  memo: string | null;
}

/** Each of these opens one account's statement, or continues the one an outer
 *  wrapper opened. */
const STATEMENT_WRAPPERS: Record<string, OfxStatement["type"]> = {
  BANKMSGSRSV1: "checking",
  STMTTRNRS: "checking",
  STMTRS: "checking",
  CREDITCARDMSGSRSV1: "credit_card",
  CCSTMTTRNRS: "credit_card",
  CCSTMTRS: "credit_card",
};

/** Blocks inside a transaction with a NAME or an id of their own, which are
 *  not the transaction's. */
const ASIDES = new Set(["BANKACCTTO", "CCACCTTO", "PAYEE", "CURRENCY", "ORIGCURRENCY"]);

export function readOfx(content: string): OfxFile {
  const text = withoutMarkup(content);
  const file: OfxFile = { org: null, fid: null, statements: [] };
  let statement: OfxStatement | null = null;
  let wrappers = new Set<string>();
  let transaction: OfxTransaction | null = null;
  /** The block whose values are being read. */
  let block: string | null = null;

  const openStatement = (type: OfxStatement["type"]): OfxStatement => {
    const opened: OfxStatement = { type, bankid: null, branchid: null, acctid: null, transactions: [] };
    file.statements.push(opened);
    wrappers = new Set();
    return opened;
  };

  const tag = /<(\/?)([A-Za-z][\w.]*)(?:\s[^<>]*)?\/?>/g;
  let next = tag.exec(text);
  while (next) {
    const closing = next[1] === "/";
    const name = next[2].toUpperCase();
    const start = tag.lastIndex;

    if (closing) {
      if (name in STATEMENT_WRAPPERS) statement = transaction = block = null;
      else if (name === "STMTTRN") transaction = block = null;
      else if (name === block) block = transaction && "STMTTRN";
      next = tag.exec(text);
      continue;
    }

    if (name in STATEMENT_WRAPPERS) {
      const type = STATEMENT_WRAPPERS[name];
      if (!statement || statement.type !== type || wrappers.has(name)) statement = openStatement(type);
      wrappers.add(name);
      transaction = block = null;
    } else if (name === "STMTTRN") {
      statement ??= file.statements[file.statements.length - 1] ?? openStatement("checking");
      transaction = { fitid: null, dtposted: null, trnamt: null, name: null, memo: null };
      statement.transactions.push(transaction);
      block = name;
    } else if (name === "BANKACCTFROM" || name === "CCACCTFROM") {
      statement ??= openStatement("checking");
      if (name === "CCACCTFROM") statement.type = "credit_card";
      block = name;
    } else if (name === "FI" || (transaction && ASIDES.has(name))) {
      block = name;
    } else if (block === "STMTTRN" && (name === "MEMO" || name === "NAME")) {
      // Free text may hold something that looks like a tag; its own closing
      // tag, when there is one, is what ends it.
      const end = ownClosingTag(text, name, start);
      if (end) {
        transaction![name === "MEMO" ? "memo" : "name"] = readValue(text.slice(start, end.start), true);
        tag.lastIndex = end.after;
        next = tag.exec(text);
        continue;
      }
    }

    next = tag.exec(text);
    const closed = next?.[1] === "/" && next[2].toUpperCase() === name;
    const value = () => readValue(text.slice(start, next?.index ?? text.length), closed);
    if (block === "FI") {
      if (name === "ORG") file.org = value();
      else if (name === "FID") file.fid = value();
    } else if (block === "STMTTRN") {
      if (name === "FITID") transaction!.fitid = value();
      else if (name === "DTPOSTED") transaction!.dtposted = value();
      else if (name === "TRNAMT") transaction!.trnamt = value();
      else if (name === "NAME") transaction!.name = value();
      else if (name === "MEMO") transaction!.memo = value();
    } else if (block === "BANKACCTFROM" || block === "CCACCTFROM") {
      if (name === "BANKID") statement!.bankid = value();
      else if (name === "BRANCHID") statement!.branchid = value();
      else if (name === "ACCTID") statement!.acctid = value();
    }
  }

  file.statements = file.statements.filter((s) => s.acctid !== null || s.transactions.length > 0);
  return file;
}

/** Drops what is not data: NUL bytes, comments, and the CDATA marks around text. */
function withoutMarkup(content: string): string {
  return content
    .replace(/\0/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) =>
      text.replace(/&/g, "&amp;").replace(/</g, "&lt;"),
    );
}

/** Where `</name>` is, if it comes before another `<name>` and before the
 *  transaction ends. */
function ownClosingTag(text: string, name: string, from: number): { start: number; after: number } | null {
  const boundary = new RegExp(`<(/?)${name}\\s*>|</?STMTTRN\\s*>`, "gi");
  boundary.lastIndex = from;
  const found = boundary.exec(text);
  return found?.[1] === "/" ? { start: found.index, after: boundary.lastIndex } : null;
}

/** A tag's value. Spaces on its line are kept, except before a tag that ends
 *  it without closing it: ids are matched by their exact text, and Sicredi
 *  writes some that start with a space. */
function readValue(raw: string, closed: boolean): string {
  let value = closed ? raw : raw.trimEnd();
  if (/[\r\n]/.test(value)) value = value.trim().replace(/\s*[\r\n]\s*/g, " ");
  return decodeEntities(value);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g, (whole, name, dec, hex) => {
    if (name) return ENTITIES[name];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}
