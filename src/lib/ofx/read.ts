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
  /** The file describes the account, even if it gives no number. */
  described: boolean;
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

const TRANSACTION_FIELDS: Record<string, keyof OfxTransaction> = {
  FITID: "fitid",
  DTPOSTED: "dtposted",
  TRNAMT: "trnamt",
  NAME: "name",
  MEMO: "memo",
};

const ACCOUNT_FIELDS: Record<string, "bankid" | "branchid" | "acctid"> = {
  BANKID: "bankid",
  BRANCHID: "branchid",
  ACCTID: "acctid",
};

const FI_FIELDS: Record<string, "org" | "fid"> = { ORG: "org", FID: "fid" };

export function readOfx(content: string): OfxFile {
  const text = withoutMarkup(content);
  const file: OfxFile = { org: null, fid: null, statements: [] };
  let statement: OfxStatement | null = null;
  let wrappers = new Set<string>();
  let transaction: OfxTransaction | null = null;
  /** The block whose values are being read. */
  let block: string | null = null;

  const openStatement = (type: OfxStatement["type"]): OfxStatement => {
    const opened: OfxStatement = { type, bankid: null, branchid: null, acctid: null, described: false, transactions: [] };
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
      statement.described = true;
      block = name;
    } else if (name === "FI" || (transaction && ASIDES.has(name) && opensBlock(text, start))) {
      block = name;
    }

    const textEnd = block === "STMTTRN" && (name === "MEMO" || name === "NAME") ? endOfText(text, name, start) : null;
    if (textEnd !== null) tag.lastIndex = textEnd;
    next = tag.exec(text);
    const closed = next?.[1] === "/" && next[2].toUpperCase() === name;
    const value = () => readValue(text.slice(start, textEnd ?? next?.index ?? text.length), closed);
    if (block === "FI" && name in FI_FIELDS) file[FI_FIELDS[name]] = value();
    else if (transaction && block === "STMTTRN" && name in TRANSACTION_FIELDS) {
      transaction[TRANSACTION_FIELDS[name]] = value();
    } else if (statement && (block === "BANKACCTFROM" || block === "CCACCTFROM") && name in ACCOUNT_FIELDS) {
      statement[ACCOUNT_FIELDS[name]] = value();
    }
  }

  file.statements = file.statements.filter((s) => s.described || s.transactions.length > 0);
  return file;
}

/** Drops what is not data (NUL bytes, comments, the CDATA marks around text)
 *  and investment accounts, whose movements are not a checking account's. */
function withoutMarkup(content: string): string {
  return content
    .replace(/\0/g, "")
    // Only at the start of a line: a description may hold `<!--`.
    .replace(/^[ \t]*<!--[\s\S]*?-->/gm, "")
    .replace(/<INVSTMTMSGSRSV1>[\s\S]*?<\/INVSTMTMSGSRSV1>/gi, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) =>
      text.replace(/&/g, "&amp;").replace(/</g, "&lt;"),
    );
}

/** Whether the tag that ends at `from` holds other tags, not a value. */
function opensBlock(text: string, from: number): boolean {
  const nextTag = /\s*</y;
  nextTag.lastIndex = from;
  return nextTag.test(text);
}

/** Where free text ends, for text that may hold something that looks like a
 *  tag: at its own closing tag or, when it is never closed and has a line to
 *  itself, at the end of the line. `null` when the next tag is what ends it. */
function endOfText(text: string, name: string, from: number): number | null {
  const boundary = new RegExp(`<(/?)${name}\\s*>|</?STMTTRN\\s*>`, "gi");
  boundary.lastIndex = from;
  const found = boundary.exec(text);
  if (found?.[1] === "/") return found.index;

  const line = /[^\r\n]*/y;
  line.lastIndex = from;
  const rest = line.exec(text)![0];
  const sharesLine = /<\/?(STMTTRN|BANKTRANLIST|TRN\w+|DT\w+|FITID|CHECKNUM|REFNUM|PAYEE\w*|SIC|NAME|MEMO|\w*CURRENCY|\w+ACCTTO)\b/i;
  return sharesLine.test(rest) ? null : from + rest.length;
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
