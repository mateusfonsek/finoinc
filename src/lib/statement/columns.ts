import { LAYOUTS } from "$lib/csv/layouts";
import type { CsvTable } from "$lib/csv/read";

/** Rows searched for the header; no bank writes more above it. */
const HEADER_WITHIN = 50;

/** Words a column's name says when, or how much, with. A header has both. */
const DATE_WORDS = ["data", "date", "dt"];
const AMOUNT_WORDS = [
  "valor", "valores", "quantia", "montante", "amount", "value", "entrada", "entradas", "saida", "saidas",
  "credito", "creditos", "debito", "debitos", "credit", "debit", "inflow", "outflow",
];

/** Words that only name a column, so they are safe to publish. Never add one
 *  that is also a person's or a company's name. */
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
  "observacoes", "operacao", "origem", "original", "pagador", "pagamento", "parcela", "parcelas", "processamento",
  "razao", "reais", "recebedor", "referencia", "remetente", "saldo", "saldos", "sequencia", "sinal", "situacao",
  "social", "status", "subcategoria", "tarifa", "taxa", "tipo", "titular", "titulo", "total", "transacao", "transacoes",
  "vencimento",
  // English.
  "account", "balance", "card", "category", "code", "currency", "description", "details", "fee", "installment", "memo",
  "merchant", "name", "number", "payee", "payment", "posted", "reference", "source", "time", "title", "transaction",
  "type",
  // The names in `bank.json`, which are public.
  ...LAYOUTS.flatMap((l) => l.header).flatMap(wordsOf),
]);

/** The row with the column names of a CSV whose layout is unknown, or `null`
 *  when there is none Finoinc is sure of. A row with a digit holds data (a
 *  date, an amount, an account), and so may one that doesn't name both a date
 *  and an amount. */
export function headerOf({ above = [], header, rows }: CsvTable): string[] | null {
  const names = (row: string[], words: string[]) =>
    row.some((cell) => safeName(cell) !== null && wordsOf(cell).some((w) => words.includes(w)));
  return (
    [...above, header, ...rows]
      .slice(0, HEADER_WITHIN)
      .map((row) => row.filter((cell) => cell.trim() !== ""))
      .find((row) => !row.some((cell) => /\p{N}/u.test(cell)) && names(row, DATE_WORDS) && names(row, AMOUNT_WORDS)) ?? null
  );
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
