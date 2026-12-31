import { LAYOUTS } from "$lib/csv/layouts";
import { type CsvTable, HEADER_WITHIN } from "$lib/csv/read";

/** Words a column's name says when, or how much, with. A header has both. */
const DATE_WORDS = ["data", "date", "dt"];
const AMOUNT_WORDS = [
  "valor", "valores", "quantia", "montante", "amount", "value", "entrada", "entradas", "saida", "saidas",
  "credito", "creditos", "debito", "debitos", "credit", "debit", "inflow", "outflow",
];

/** Words that only name a column, so they are safe to publish. Never add one
 *  that is also a person's name. */
const WORDS = new Set([
  ...DATE_WORDS,
  ...AMOUNT_WORDS,
  // Joining words, units and abbreviations.
  "a", "ao", "as", "c", "com", "d", "da", "das", "de", "do", "dos", "e", "em", "in", "n", "na", "no", "o", "of", "ou",
  "out", "para", "por", "r", "the", "us", "brl", "usd", "id", "num", "nr", "nro", "cod", "doc", "desc", "obs", "ref",
  // Portuguese.
  "agencia", "autorizacao", "balancete", "beneficiario", "cambio", "canal", "categoria", "cidade", "cnpj", "codigo",
  "complemento", "compra", "conta", "contabil", "contraparte", "conversao", "cotacao", "cpf", "descricao", "destinatario",
  "destino", "detalhe", "detalhes", "documento", "dolar", "efetivacao", "estabelecimento", "estado", "estorno", "fatura",
  "favorecido", "final", "forma", "hora", "historico", "identificacao", "identificador", "iof", "lancamento", "lancamentos",
  "liquido", "bruto", "local", "meio", "moeda", "movimentacao", "movimento", "natureza", "nome", "numero", "observacao",
  "observacoes", "operacao", "origem", "pagador", "pagamento", "parcela", "parcelas", "processamento",
  "reais", "recebedor", "referencia", "remetente", "saldo", "saldos", "sequencia", "sinal", "situacao",
  "status", "subcategoria", "tarifa", "taxa", "tipo", "titular", "titulo", "total", "transacao", "transacoes",
  "vencimento",
  // English.
  "account", "balance", "card", "category", "code", "currency", "description", "details", "fee", "installment", "memo",
  "merchant", "name", "number", "payee", "payment", "posted", "reference", "source", "time", "title", "transaction",
  "type",
  // The names in `bank.json`, which are public.
  ...LAYOUTS.flatMap((l) => l.header).flatMap(wordsOf),
]);

/**
 * The column names of a CSV whose layout is unknown, and how many rows are
 * below them. `null` when there are none Finoinc is sure of: a row is the header
 * only if it has no digit, names a date and an amount, and has one of each
 * under those names.
 */
export function headerOf({ above = [], header, rows }: CsvTable): { header: string[]; rows: number } | null {
  const all = [...above, header, ...rows];
  const at = all.slice(0, HEADER_WITHIN).findIndex((row, i) => {
    if (row.some((cell) => /\p{N}/u.test(cell))) return false;
    const dates = columnsNamed(row, DATE_WORDS);
    const amounts = columnsNamed(row, AMOUNT_WORDS);
    return all
      .slice(i + 1)
      .some((r) => dates.some((c) => DATE.test(r[c] ?? "")) && amounts.some((c) => AMOUNT.test(r[c] ?? "")));
  });
  return at < 0 ? null : { header: all[at].filter((cell) => cell.trim() !== ""), rows: all.length - at - 1 };
}

/** `01/03/2026`, `2026-03-01`, `01.03`, `20260301`, `1 mar`. */
const DATE = /^\s*(\d{1,4}[/.-]\d{1,2}([/.-]\d{1,4})?(?!\d|[.,])|\d{8}(?!\d)|\d{1,2}[ /-]\p{L}{3})/u;
const AMOUNT = /^\s*[-+(]?\s*(R\$|US\$|BRL)?\s*[-+]?\s*\d[\d.,]*\s*[-+)]?\s*[CD]?\s*$/i;

function columnsNamed(row: string[], words: string[]): number[] {
  return row.flatMap((cell, i) => (safeName(cell) !== null && wordsOf(cell).some((w) => words.includes(w)) ? [i] : []));
}

/**
 * A column's name if it is safe to publish. `null` when it has any word that is
 * not known to name columns: it may be a person's.
 *
 * Nothing here tells personal data apart; it only lets known words through.
 */
export function safeName(cell: string): string | null {
  const words = wordsOf(cell);
  return words.length > 0 && words.every((w) => WORDS.has(w)) ? cell.replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim() : null;
}

/** Split at the punctuation column names use. Any other character stays in its
 *  word, which is then not a known one. */
function wordsOf(name: string): string[] {
  return name
    .replace(/^\uFEFF/, "")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[\s._/()$º°:-]+/)
    .filter((w) => w !== "");
}
