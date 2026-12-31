// Writes the page that says which banks work, in each language, from the banks' data:
//   pnpm banks:table
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @typedef {{ file: string, kind: string, sources: string[] }} Entry
 * @typedef {Entry & { id: string, status: string, confirmedOn?: string }} Layout
 * @typedef {{ name: string, layouts?: Layout[], notAvailable?: Entry[] }} Bank
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BANKS = join(ROOT, "countries/BR/banks");

/** Where each language's page is.
 *  @type {Record<string, string>} */
export const PAGES = { "pt-BR": "docs/banks.md", en: "docs/banks.en.md" };

const COLUMNS = [
  { kind: "checking", file: "ofx" },
  { kind: "checking", file: "csv" },
  { kind: "credit_card", file: "ofx" },
  { kind: "credit_card", file: "csv" },
];

/** The words of each page. Everything else on it comes from the banks' data.
 *  @type {Record<string, Record<string, string>>} */
const TEXT = {
  "pt-BR": {
    other: '<sub><a href="banks.en.md">Read in English</a></sub>',
    title: "Quais bancos funcionam",
    intro:
      "O que o Finoinc lê de cada banco, e como sabemos. Prefira o OFX quando o banco oferecer: é um formato padrão e geralmente já diz de qual conta é.",
    bank: "Banco",
    checking: "Conta",
    credit_card: "Cartão",
    legend: "O que cada situação quer dizer",
    confirmed: "Confirmado em {date}",
    due: "Confirmado em {date}, precisa de nova conferência",
    examples: "Por exemplos públicos",
    notAvailable: "Não disponível",
    unknown: "Sem amostra ainda",
    confirmedMeans: "**Confirmado**: conferido nessa data com um extrato baixado do banco.",
    dueMeans:
      "**Precisa de nova conferência**: confirmado há mais de seis meses, e o banco pode ter mudado o arquivo. Marcas calculadas em {date}.",
    examplesMeans:
      "**Por exemplos públicos**: deve funcionar. Conhecemos o arquivo por exemplos que outros projetos publicaram, e ninguém conferiu ainda com um extrato baixado do banco. Se você tem conta nele, [ajude a conferir](../CONTRIBUTING.md#conferindo-o-seu-banco): o extrato não sai do seu computador.",
    notAvailableMeans: "**Não disponível**: uma fonte mostra que o banco não oferece esse arquivo.",
    unknownMeans:
      "**Sem amostra ainda**: não sabemos. Não achamos exemplos suficientes para dizer se o banco oferece o arquivo ou se o Finoinc o lê.",
    missing:
      "**Seu banco não está aqui?** O OFX dele ainda pode ser lido, porque o leitor é o mesmo para todos. Um CSV que não está na tabela não é reconhecido. Veja [como acrescentar um banco](../CONTRIBUTING.md#acrescentando-um-banco).",
    sources: "De onde vem cada informação",
    source: "fontes",
    again: "conferir de novo depois de {date}",
  },
  en: {
    other: '<sub><a href="banks.md">Leia em português</a></sub>',
    title: "Which banks work",
    intro:
      "What Finoinc reads from each bank, and how we know. Prefer OFX when your bank offers it: it is a standard format and usually names its own account.",
    bank: "Bank",
    checking: "Account",
    credit_card: "Card",
    legend: "What each status means",
    confirmed: "Confirmed on {date}",
    due: "Confirmed on {date}, due for another check",
    examples: "From public examples",
    notAvailable: "Not available",
    unknown: "No sample yet",
    confirmedMeans: "**Confirmed**: checked on that date against a statement downloaded from the bank.",
    dueMeans:
      "**Due for another check**: confirmed more than six months ago, and the bank may have changed the file. Marks computed on {date}.",
    examplesMeans:
      "**From public examples**: should work. We know the file from examples other projects published, and nobody has checked it against a statement downloaded from the bank yet. If you bank there, [help check it](../CONTRIBUTING.en.md#checking-your-bank): the statement does not leave your computer.",
    notAvailableMeans: "**Not available**: a source shows the bank does not offer this file.",
    unknownMeans:
      "**No sample yet**: we don't know. We haven't found enough examples to say whether the bank offers the file or Finoinc reads it.",
    missing:
      "**Your bank is not here?** Its OFX may still be read, because the reader is the same for every bank. A CSV that is not in the table is not recognized. See [how to add a bank](../CONTRIBUTING.en.md#adding-a-bank).",
    sources: "Where each answer comes from",
    source: "sources",
    again: "check again after {date}",
  },
};

/** @returns {Bank[]} */
export function readBanks() {
  return readdirSync(BANKS)
    .map((key) => join(BANKS, key, "bank.json"))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, "utf-8")));
}

/** The last day a confirmation holds: six months later, or that month's last day.
 *  @param {string} confirmedOn */
function goodUntil(confirmedOn) {
  const [year, month, day] = confirmedOn.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + 6, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + 5, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

/** Dates are `2026-12-31`, which sort as text.
 *  @param {string} confirmedOn
 *  @param {string} today */
export function isDue(confirmedOn, today) {
  return today > goodUntil(confirmedOn);
}

/** The day a layout was confirmed, or `null` when it was not.
 *  @param {Layout} layout
 *  @returns {string | null} */
function confirmation({ id, status, confirmedOn }) {
  if (status !== "confirmed") return null;
  if (!confirmedOn) throw new Error(`${id} is confirmed but has no confirmedOn`);
  return confirmedOn;
}

/** The layouts to check again, for whoever runs the command.
 *  @param {Bank[]} banks
 *  @param {string} today */
export function dueForCheck(banks, today) {
  return banks
    .flatMap((bank) => bank.layouts ?? [])
    .flatMap((layout) => {
      const day = confirmation(layout);
      return day && isDue(day, today) ? [`${layout.id} (${day})`] : [];
    });
}

/** The day a page's marks are from, or `null` when it is not a generated page.
 *  @param {string} page */
export function generatedOn(page) {
  return page.match(/^<!-- Generated by `pnpm banks:table` on (\d{4}-\d{2}-\d{2})\./)?.[1] ?? null;
}

/** The page in one language, with its marks as of `today`.
 *  @param {Bank[]} banks
 *  @param {string} today
 *  @param {string} language */
export function render(banks, today, language) {
  const t = TEXT[language];
  /** @param {string} date */
  const written = (date) => (language === "pt-BR" ? date.split("-").reverse().join("/") : date);
  /** @param {string} text
   *  @param {string} date */
  const on = (text, date) => text.replace("{date}", written(date));

  /** @param {Layout} layout */
  const status = (layout) => {
    const day = confirmation(layout);
    if (!day) return `📄 ${t.examples}`;
    return isDue(day, today) ? `🔁 ${on(t.due, day)}` : `✅ ${on(t.confirmed, day)}`;
  };

  /** @param {Bank} bank
   *  @param {{ kind: string, file: string }} column */
  const cell = (bank, { kind, file }) => {
    /** @param {Entry} e */
    const here = (e) => e.kind === kind && e.file === file;
    const layouts = (bank.layouts ?? []).filter(here);
    // Confirmed ones first.
    const known = [...new Set(layouts.sort((a, b) => Number(!confirmation(a)) - Number(!confirmation(b))).map(status))];
    if (known.length > 0) return known.join("<br>");
    return bank.notAvailable?.some(here) ? `➖ ${t.notAvailable}` : `❔ ${t.unknown}`;
  };

  /** @param {{ kind: string, file: string }} e */
  const name = (e) => `${t[e.kind]}, ${e.file.toUpperCase()}`;
  /** @param {Entry} e */
  const sources = (e) => `${t.source}: ${e.sources.map((url) => `[${sourceName(url)}](${url})`).join(", ")}`;

  const sorted = [...banks].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return [
    `<!-- Generated by \`pnpm banks:table\` on ${today}. Do not edit: change the banks' data in countries/BR/banks/. -->`,
    t.other,
    "",
    `# ${t.title}`,
    "",
    t.intro,
    "",
    `| ${[t.bank, ...COLUMNS.map(name)].join(" | ")} |`,
    "|---|---|---|---|---|",
    ...sorted.map((bank) => `| ${[`**${bank.name}**`, ...COLUMNS.map((column) => cell(bank, column))].join(" | ")} |`),
    "",
    t.missing,
    "",
    `## ${t.legend}`,
    "",
    `- ✅ ${t.confirmedMeans}`,
    `- 🔁 ${on(t.dueMeans, today)}`,
    `- 📄 ${t.examplesMeans}`,
    `- ➖ ${t.notAvailableMeans}`,
    `- ❔ ${t.unknownMeans}`,
    "",
    `## ${t.sources}`,
    ...sorted.flatMap((bank) => [
      "",
      `### ${bank.name}`,
      "",
      ...(bank.layouts ?? []).map((layout) => {
        const day = confirmation(layout);
        const again = day ? `; ${on(t.again, goodUntil(day))}` : "";
        return `- ${name(layout)} (\`${layout.id}\`): ${status(layout)}${again}; ${sources(layout)}`;
      }),
      ...(bank.notAvailable ?? []).map((entry) => `- ${name(entry)}: ➖ ${t.notAvailable}; ${sources(entry)}`),
    ]),
    "",
  ].join("\n");
}

/** `owner/repository` on GitHub, the site's name elsewhere.
 *  @param {string} url */
function sourceName(url) {
  const { hostname, pathname } = new URL(url);
  return hostname === "github.com" ? pathname.split("/").slice(1, 3).join("/") : hostname.replace(/^www\./, "");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const now = new Date();
  // The day here, not in UTC, where a Brazilian evening is already tomorrow.
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const banks = readBanks();
  for (const [language, path] of Object.entries(PAGES)) {
    writeFileSync(join(ROOT, path), render(banks, today, language));
    console.log(`Wrote ${path}`);
  }
  const due = dueForCheck(banks, today);
  console.log(due.length > 0 ? `Due for another check:\n  ${due.join("\n  ")}` : "No layout is due for another check.");
}
