import { readFileBytes } from "$lib/api/files";
import { t } from "$lib/i18n/locale.svelte";
import { withSyntheticFitids } from "$lib/csv/fitid";
import { type Layout, layoutReading, matchLayout } from "$lib/csv/layouts";
import { CsvUnreadableError, parseCsv } from "$lib/csv/parse";
import { CsvEmptyError, type CsvTable, readCsv } from "$lib/csv/read";
import { decodeOfxFile } from "$lib/ofx/normalize";
import { parseOfxAccounts } from "$lib/ofx/parse";
import { StatementReadError, NoReadableTransactionsError } from "./errors";
import { nothingReadable } from "./skipped";
import type { ParsedStatement } from "./types";

/** A statement ready for the preview, or a CSV Finoinc can't read. */
export type LoadResult =
  | {
      kind: "parsed";
      file: File;
      parsed: ParsedStatement;
      /** The file's other accounts, reviewed one by one after `parsed`. */
      more?: ParsedStatement[];
      /** The layout a CSV was read with; absent for OFX. */
      layout?: Layout;
    }
  | RefusedCsv;

export type RefusedCsv = {
  kind: "refused_csv";
  file: File;
  table: CsvTable;
  /** The layout whose columns the file has, when no row could be read with it:
   *  the bank may have changed the file. Absent when the layout is unknown. */
  layout?: Layout;
  /** What no row has, for that layout. */
  unreadable?: "date" | "amount";
};

/** Neither `.ofx` nor `.csv`, or an `.ofx` with no statement inside. */
export class UnsupportedFileError extends Error {
  constructor() {
    super(t("import.unsupported_file"));
    this.name = "UnsupportedFileError";
  }
}

export function isStatementName(name: string): boolean {
  return /\.(ofx|csv)$/i.test(name);
}

/** The one door every import path goes through: drop, file picker, Open With
 *  and the watched folder. */
export async function loadStatement(file: File): Promise<LoadResult> {
  if (/\.ofx$/i.test(file.name)) {
    const [parsed, ...more] = await Promise.all(
      parseOfxAccounts(await decodeOfxFile(file)).map(withFitids),
    );
    // A web page saved as `.ofx`, an empty download.
    if (!parsed) throw new UnsupportedFileError();
    if (nothingReadable([parsed, ...more])) {
      throw new NoReadableTransactionsError(t("import.none_readable"), [parsed, ...more]);
    }
    return { kind: "parsed", file, parsed, more };
  }
  if (!/\.csv$/i.test(file.name)) throw new UnsupportedFileError();

  let table: CsvTable;
  try {
    table = readCsv(new Uint8Array(await file.arrayBuffer()), (header, above) => matchLayout(header, above) !== null);
  } catch (e) {
    if (e instanceof CsvEmptyError) throw new CsvEmptyError(t("import.csv_empty"));
    throw e;
  }
  const layout = matchLayout(table.header, table.above);
  if (!layout) return { kind: "refused_csv", file, table };
  let parsed: ParsedStatement;
  try {
    parsed = parseCsv(table, layoutReading(layout, table.header));
  } catch (e) {
    if (!(e instanceof CsvUnreadableError)) throw e;
    return { kind: "refused_csv", file, table, layout, unreadable: e.column };
  }
  return { kind: "parsed", file, parsed: await withFitids(parsed), layout };
}

async function withFitids(statement: ParsedStatement): Promise<ParsedStatement> {
  return { ...statement, transactions: await withSyntheticFitids(statement.transactions) };
}

/** [`loadStatement`] by path. A failure to read the bytes is a
 *  `StatementReadError` (transient); anything after that is about content. */
export async function loadStatementFromPath(path: string): Promise<LoadResult> {
  let bytes: Uint8Array;
  try {
    bytes = await readFileBytes(path);
  } catch (e) {
    throw new StatementReadError(path, e);
  }
  const name = path.split(/[\\/]/).pop() || "extrato";
  return loadStatement(new File([bytes as BlobPart], name));
}
