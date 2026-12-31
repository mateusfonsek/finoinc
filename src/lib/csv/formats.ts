import { type Layout, layoutReading, locate, normalizeName, signatureOf } from "./layouts";
import type { CsvReading } from "./parse";

export type ColumnRole = "date" | "description" | "amount" | "inflow" | "outflow" | "bankId";

/**
 * How to read one bank's CSV. `columns` holds indexes into the header of the
 * file at hand; `columnNames` keeps the header names those indexes came from,
 * so a saved format still lines up when the bank reorders its columns.
 */
export type CsvFormat = {
  id: string;
  name: string;
  bank: string | null;
  kind: "checking" | "credit_card";
  signature: string;
  columns: { date: number; description: number; amount?: number; inflow?: number; outflow?: number; bankId?: number };
  columnNames: Partial<Record<ColumnRole, string>>;
  dateFormat: CsvReading["dateFormat"];
  /** Card bills list purchases as positive; flip them to spending. */
  invertSign: boolean;
  builtin: boolean;
};

/** The user's own format this header belongs to, with its column indexes
 *  pointed at this file's order. `null` when none matches. */
export function matchFormat(header: string[], saved: CsvFormat[]): CsvFormat | null {
  const sig = signatureOf(header);
  const found = saved.find((f) => f.signature === sig);
  if (!found) return null;
  const columns = { ...found.columns };
  for (const [role, name] of Object.entries(found.columnNames) as [ColumnRole, string][]) {
    // An ambiguous name keeps the stored index.
    const i = locate(header, name);
    if (i !== null) columns[role] = i;
  }
  return { ...found, columns };
}

/** A bank's layout as the mapping screen's starting point, for when the bank
 *  changed what is under a header it kept. */
export function layoutSeed(layout: Layout, header: string[]): CsvFormat {
  const { description, date, amount, inflow, outflow, bankId } = layoutReading(layout, header).columns;
  return {
    id: layout.id,
    name: layout.name,
    bank: layout.bank,
    kind: layout.kind,
    signature: signatureOf(header),
    columns: { date, description: [description].flat().at(-1)!, amount, inflow, outflow, bankId },
    columnNames: {},
    dateFormat: layout.dateFormat,
    invertSign: layout.spending === "positive",
    builtin: true,
  };
}

const GUESSES: Record<ColumnRole, string[]> = {
  date: ["data", "date", "data lancamento", "data do lancamento", "data movimento", "data da transacao"],
  description: ["descricao", "historico", "title", "lancamento", "description", "memo", "estabelecimento", "detalhes"],
  amount: ["valor", "amount", "value", "valor r"],
  inflow: ["entrada", "entradas", "credito", "creditos"],
  outflow: ["saida", "saidas", "debito", "debitos"],
  bankId: ["identificador", "id", "id transacao", "codigo"],
};

/** Pre-fills the mapping from the header names banks commonly use. */
export function guessColumns(header: string[]): Partial<CsvFormat["columns"]> {
  const out: Partial<CsvFormat["columns"]> = {};
  header.map(normalizeName).forEach((n, i) => {
    for (const [role, names] of Object.entries(GUESSES) as [ColumnRole, string[]][]) {
      if (out[role] === undefined && names.includes(n)) {
        out[role] = i;
        return;
      }
    }
  });
  return out;
}

/** The date layout of a column's values. Day-first unless a value proves
 *  otherwise — Brazilian banks are the common case. */
export function guessDateFormat(samples: string[]): CsvFormat["dateFormat"] {
  const s = samples.map((v) => v.trim());
  if (s.some((v) => /^\d{4}-\d{1,2}-\d{1,2}/.test(v))) return "yyyy-mm-dd";
  const parts = s.map((v) => v.match(/^(\d{1,2})\/(\d{1,2})\/\d{4}/)).filter((m) => m !== null);
  if (parts.some((m) => Number(m[1]) > 12)) return "dd/mm/yyyy";
  if (parts.some((m) => Number(m[2]) > 12)) return "mm/dd/yyyy";
  return "dd/mm/yyyy";
}
