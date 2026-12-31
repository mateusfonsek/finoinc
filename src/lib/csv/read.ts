/** A CSV as rows of text, before anything is interpreted. `preamble` is how
 *  many file lines come before the header (bank title, period, blank lines);
 *  `above` is what they say. `lines` is where in the file each row starts,
 *  counting from 1. */
export type CsvTable = {
  header: string[];
  rows: string[][];
  preamble: number;
  above?: string[][];
  lines?: number[];
};

/** The file has no data rows — empty, or a header alone. */
export class CsvEmptyError extends Error {
  constructor(message = "CSV has no rows") {
    super(message);
    this.name = "CsvEmptyError";
  }
}

const DELIMITERS = [",", ";", "\t"] as const;

/** Lines checked for a known header; no bank writes more above it. */
export const HEADER_WITHIN = 50;

type Record_ = { fields: string[]; line: number };

/**
 * Reads a bank CSV. Banks disagree on everything here: UTF-8 with or without
 * BOM or windows-1252, `,` or `;` or tab, and some put a title block above
 * the header. The delimiter is the one that splits the most lines into the
 * same number of columns; the header is the first line with that many.
 *
 * `isKnownHeader` recognizes a header by its names instead, which also finds
 * it in a file with fewer transactions than lines above them.
 */
export function readCsv(bytes: Uint8Array, isKnownHeader: (header: string[], above: string[][]) => boolean = () => false): CsvTable {
  const text = decode(bytes);
  let best: { records: Record_[]; width: number; count: number } | null = null;
  for (const d of DELIMITERS) {
    const records = split(text, d).filter((r) => !isBlank(r.fields));
    const known = records.slice(0, HEADER_WITHIN).findIndex((r, i) => isKnownHeader(r.fields, fieldsOf(records.slice(0, i))));
    if (known >= 0) return tableAt(records, known);
    const { width, count } = modalWidth(records);
    if (width < 2) continue;
    if (!best || count > best.count || (count === best.count && width > best.width)) {
      best = { records, width, count };
    }
  }
  if (!best) throw new CsvEmptyError();
  // Some exports close every data row with a delimiter the header lacks; the
  // empty trailing fields every full-width row shares don't count against it.
  const { width } = best;
  const trailing = Math.min(
    ...best.records.filter((r) => r.fields.length === width).map((r) => trailingEmpty(r.fields)),
  );
  const headerAt = best.records.findIndex(
    (r) => r.fields.length <= width && r.fields.length >= Math.max(2, width - trailing),
  );
  return tableAt(best.records, headerAt);
}

function tableAt(records: Record_[], headerAt: number): CsvTable {
  const header = records[headerAt];
  const below = records.slice(headerAt + 1);
  const rows = fieldsOf(below);
  if (rows.length === 0) throw new CsvEmptyError();
  return {
    header: header.fields.map((h) => h.trim()),
    rows,
    preamble: header.line,
    above: fieldsOf(records.slice(0, headerAt)),
    lines: below.map((r) => r.line + 1),
  };
}

function fieldsOf(records: Record_[]): string[][] {
  return records.map((r) => r.fields);
}

function decode(bytes: Uint8Array): string {
  const text = new TextDecoder(csvEncoding(bytes)).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** The character set a CSV is read in. */
export function csvEncoding(bytes: Uint8Array): "utf-8" | "windows-1252" {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}

function trailingEmpty(fields: string[]): number {
  let n = 0;
  while (n < fields.length && fields[fields.length - 1 - n].trim() === "") n++;
  return n;
}

function isBlank(fields: string[]): boolean {
  return fields.every((f) => f.trim() === "");
}

function modalWidth(records: Record_[]): { width: number; count: number } {
  const counts = new Map<number, number>();
  for (const r of records) counts.set(r.fields.length, (counts.get(r.fields.length) ?? 0) + 1);
  let width = 0;
  let count = 0;
  for (const [w, c] of counts) {
    if (c > count || (c === count && w > width)) [width, count] = [w, c];
  }
  return { width, count };
}

/**
 * RFC 4180 split: quotes may hold the delimiter, newlines and `""`. Each
 * record keeps the 0-based file line it starts on.
 *
 * A quote that opens a field and is never closed would run into the rows below
 * it. When it did, it is read again as part of the text, so no row is lost.
 */
function split(text: string, delimiter: string): Record_[] {
  const out: Record_[] = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let line = 0;
  let start = 0;
  let opened = { at: 0, line: 0 };
  const reopenAsText = () => {
    quoted = false;
    field = '"';
    line = opened.line;
    return opened.at;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        const next = text[i + 1];
        const closed = next === undefined || next === delimiter || next === "\n" || next === "\r";
        if (ranIntoRows(field, delimiter, closed)) i = reopenAsText();
      } else {
        if (c === "\n" || (c === "\r" && text[i + 1] !== "\n")) line++;
        field += c;
      }
      if (quoted && i >= text.length - 1 && ranIntoRows(field, delimiter, false)) i = reopenAsText();
    } else if (c === '"' && field === "") {
      quoted = true;
      opened = { at: i, line };
    } else if (c === delimiter) {
      fields.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      fields.push(field);
      out.push({ fields, line: start });
      fields = [];
      field = "";
      line++;
      start = line;
    } else {
      field += c;
    }
  }
  if (field !== "" || fields.length > 0) {
    fields.push(field);
    out.push({ fields, line: start });
  }
  return out;
}

/** Whether a quoted field holds the rows below it. It spans lines, and either
 *  its closing quote is the one that opens the next row, or it spans delimiters
 *  too and closes mid-text or has a line that opens with a date. */
function ranIntoRows(field: string, delimiter: string, closed: boolean): boolean {
  const lines = field.split(/[\r\n]+/);
  if (lines.length < 2) return false;
  if (!closed && lines.at(-1)!.trim() === "") return true;
  if (!field.includes(delimiter)) return false;
  return !closed || lines.slice(1).some((l) => /^\s*"?\d{1,4}[/-]\d{1,2}[/-]\d{1,4}"?$/.test(l.split(delimiter)[0]) && l.includes(delimiter));
}
