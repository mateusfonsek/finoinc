import { readFileSync } from "node:fs";
import { screen, waitFor, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { locale } from "$lib/i18n/locale.svelte";
import { openStatementPaths, takeStashed } from "$lib/ofx/open";
import { fakeBackend, openScreen } from "$lib/testing/backend";
import Import from "./Import.svelte";

// Made-up statements, each in the shape its bank exports.

const nubankCsv = (...rows: string[]) => ["Data,Valor,Identificador,Descrição", ...rows].join("\n");
const SALARY = "01/10/2026,5000.00,id-1,Pix recebido - EMPRESA EXEMPLO";
const MARKET = "02/10/2026,-120.50,id-2,Compra no débito - MERCADO EXEMPLO";
/** The same purchase, as the database keeps it. */
const STORED_MARKET = { date: "2026-10-02", amount: "-120.50", description: "Compra no débito - MERCADO EXEMPLO", ofx_fitid: "id-2" };

const row = (id: string, day: string, amount: string, memo: string) =>
  `<STMTTRN><DTPOSTED>${day}<TRNAMT>${amount}<FITID>${id}<MEMO>${memo}</STMTTRN>`;
const NUBANK = "0260";
const ITAU = "0341";
const ofxAccount = (bank: string, number: string, ...rows: string[]) =>
  `<STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>${bank}</BANKID><ACCTID>${number}</ACCTID></BANKACCTFROM>${rows.join("")}</STMTRS></STMTTRNRS>`;
const ofx = (...accounts: string[]) => `<OFX>${accounts.join("")}</OFX>`;
const OFX_MARKET = row("ofx-1", "20261002", "-120.50", "MERCADO EXEMPLO");
const BAKERY = row("ofx-2", "20261003", "-12.00", "PADARIA EXEMPLO");

const user = userEvent.setup();
let backend: ReturnType<typeof fakeBackend>;

beforeEach(() => {
  locale.set("pt-BR");
  backend = fakeBackend();
});

// Files still waiting live outside the screen, and would reach the next test.
afterEach(() => {
  while (takeStashed());
});

async function drop(name: string, content: string | Uint8Array) {
  await backend.dropFile(backend.addFile(`/statements/${name}`, content));
}

/** Opens the screen and drops a file on it. */
async function start(name: string, content: string | Uint8Array) {
  await openScreen(Import);
  await drop(name, content);
}

const click = async (name: string | RegExp) => user.click(await screen.findByRole("button", { name }));
const see = (text: string | RegExp) => screen.findByText(text);
const isDisabled = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name }).disabled;
const plain = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();

/** Waits for the review to be ready: until then even leaving it is disabled. */
const reviewReady = () =>
  waitFor(() => {
    const leave = screen.getAllByRole<HTMLButtonElement>("button", { name: "Cancelar" }).at(-1)!;
    if (leave.disabled) throw new Error("still preparing the review");
  });

const MARKS: Record<string, string> = { "true/false": "[x]", "false/false": "[ ]", "false/true": "[-]", "true/true": "[x-]" };

/** The rows on the review as the user sees them: `[x]` selected, `[ ]` not
 *  selected, `[-]` can't be selected (`[x-]` would be a tick nobody can remove). */
async function rows() {
  await reviewReady();
  const [, ...body] = within(await screen.findByRole("table")).getAllByRole("row");
  return body.map((tr) => {
    const box = within(tr).getByRole<HTMLInputElement>("checkbox");
    const [, ...cells] = within(tr).getAllByRole("cell").map((c) => plain(c.textContent));
    return [MARKS[`${box.checked}/${box.disabled}`], ...cells].join(" | ");
  });
}

/** Clicks the checkbox of a row, the first being 1. */
const clickRow = async (n: number) =>
  user.click(within(within(await screen.findByRole("table")).getAllByRole("row")[n]).getByRole("checkbox"));
const clickAll = async () => user.click(await screen.findByRole("checkbox", { name: "Selecionar todas as transações" }));
const pick = async (name: string | RegExp) => user.click(await screen.findByRole("radio", { name }));

/** Opens what is folded under a line of text, which must be closed until then:
 *  jsdom finds the text inside either way. */
async function unfold(text: string) {
  const line = await see(text);
  const fold = line.closest("details")!;
  expect(fold.open).toBe(false);
  await user.click(line);
  expect(fold.open).toBe(true);
}

const importAgain = async (name: string, content: string | Uint8Array) => {
  await click("Importar outro arquivo");
  await drop(name, content);
};

const isBackAtTheStart = () => see("Arraste seu extrato (OFX ou CSV)");
/** The transactions sent to the database, one list per attempt. */
const sent = () => backend.writes.filter(([command]) => command === "insert_transactions").map(([, args]) => args);

describe("a statement", () => {
  it("is_reviewed_and_then_imported_as_shown", async () => {
    await start("nubank.csv", nubankCsv(SALARY, MARKET));

    expect(await rows()).toEqual([
      "[x] | 01 out | Pix recebido - EMPRESA EXEMPLO | R$ 5.000,00",
      "[x] | 02 out | Compra no débito - MERCADO EXEMPLO | -R$ 120,50",
    ]);
    expect(screen.getByText("nubank.csv")).toBeTruthy();
    expect(backend.writes).toEqual([]);

    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
    expect(backend.writes).toEqual([
      ["create_or_get_account", { input: { name: "Nubank · conta", bank: "nubank", ofx_acctid: null, kind: "checking" } }],
      ["insert_transactions", {
        accountId: 1,
        fromCsv: true,
        txs: [
          { date: "2026-10-01", amount: "5000.00", description: "Pix recebido - EMPRESA EXEMPLO", ofx_fitid: "id-1" },
          { date: "2026-10-02", amount: "-120.50", description: "Compra no débito - MERCADO EXEMPLO", ofx_fitid: "id-2" },
        ],
      }],
    ]);
  });

  it("is_imported_without_the_rows_the_user_cleared", async () => {
    await start("nubank.csv", nubankCsv(SALARY, MARKET));
    await rows();
    await clickRow(1);
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.transactions.map((t) => t.ofx_fitid)).toEqual(["id-2"]);
  });

  it("can_be_picked_instead_of_dropped", async () => {
    await openScreen(Import);
    // The file picker is the system's, and its field is hidden: a click on the drop area opens it.
    const field = document.querySelector<HTMLInputElement>("input[type=file]")!;
    await user.upload(field, new File([nubankCsv(MARKET)], "nubank.csv"));
    expect(await rows()).toHaveLength(1);
  });

  it("imported_again_has_every_row_as_a_duplicate_that_can_not_be_selected", async () => {
    await start("nubank.csv", nubankCsv(SALARY, MARKET));
    await click("Importar 2 transações");
    const before = backend.writes.length;
    await importAgain("nubank.csv", nubankCsv(SALARY, MARKET));

    const duplicates = [
      "[-] | 01 out | Pix recebido - EMPRESA EXEMPLO duplicada | R$ 5.000,00",
      "[-] | 02 out | Compra no débito - MERCADO EXEMPLO duplicada | -R$ 120,50",
    ];
    expect(await rows()).toEqual(duplicates);
    await clickRow(1);
    await clickAll();
    expect(await rows()).toEqual(duplicates);
    await click("Importar 0 transações");
    expect(backend.writes).toHaveLength(before);
  });
});

describe("a probable duplicate", () => {
  beforeEach(() => {
    const account = backend.addAccount({ name: "Minha conta", bank: "nubank" });
    backend.addTransactions(account, [
      { date: "2026-10-02", amount: "-120.50", description: "MERCADO EXEMPLO", ofx_fitid: "ofx-1" },
    ], "ofx");
  });

  it("is_left_out_unless_the_user_selects_it", async () => {
    await start("nubank.csv", nubankCsv(SALARY, MARKET));
    expect(await rows()).toEqual([
      "[x] | 01 out | Pix recebido - EMPRESA EXEMPLO | R$ 5.000,00",
      "[ ] | 02 out | Compra no débito - MERCADO EXEMPLO Provável duplicado | -R$ 120,50",
    ]);
    await see(/^1 lançamento parece já estar na conta/);

    await clickRow(2);
    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
    expect(sent()[0].txs.map((t: { ofx_fitid: string }) => t.ofx_fitid)).toEqual(["id-1", "id-2"]);
  });
});

// Before #77 none of these opened: the screen stayed on "Lendo arquivo…".
describe("two rows with one id", () => {
  it("a_purchase_and_its_refund_are_selected_one_by_one", async () => {
    await start("nubank.csv", new Uint8Array(readFileSync("countries/BR/banks/nubank/samples/account-refund-same-id.csv")));
    expect(await rows()).toEqual([
      "[ ] | 02 nov | Compra no débito - LOJA EXEMPLO estornada | -R$ 80,00",
      "[x] | 03 nov | Compra no débito - PADARIA EXEMPLO | -R$ 12,00",
      "[ ] | 04 nov | Estorno - Compra no débito - LOJA EXEMPLO estorno | R$ 80,00",
    ]);
    await clickRow(1);
    expect((await rows()).map((r) => r.slice(0, 3))).toEqual(["[x]", "[x]", "[ ]"]);
    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
    expect(backend.transactions.map((t) => t.amount)).toEqual(["-80.00", "-12.00"]);
  });

  it("identical_rows_are_both_shown_and_only_the_first_can_be_imported", async () => {
    await start("nubank.csv", nubankCsv(MARKET, MARKET, SALARY));
    const marks = async () => (await rows()).map((r) => r.slice(0, 3));
    expect((await rows())[1]).toBe("[-] | 02 out | Compra no débito - MERCADO EXEMPLO Repetida no arquivo | -R$ 120,50");
    expect(await marks()).toEqual(["[x]", "[-]", "[x]"]);
    await clickRow(1);
    expect(await marks()).toEqual(["[ ]", "[-]", "[x]"]);
    await clickAll();
    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
    expect(backend.transactions.map((t) => t.ofx_fitid)).toEqual(["id-2", "id-1"]);
  });
});

describe("what could not be imported", () => {
  it("is_listed_with_the_reason", async () => {
    await start("itau.ofx", ofx(ofxAccount(ITAU, "111",
      OFX_MARKET,
      row("b", "20260230", "-5.00", "CAFE EXEMPLO"),
      row("c", "20261003", "N/D", "LIVRARIA EXEMPLO"),
      row("d", "20261003", "900.00", "SALDO DO DIA"),
    )));
    expect(await rows()).toHaveLength(1);
    await unfold("3 linhas ignoradas");
    expect(screen.getAllByRole("listitem").map((li) => plain(li.textContent))).toEqual([
      "2026-02-30 · CAFE EXEMPLO · -R$ 5,00: sem data válida",
      "2026-10-03 · LIVRARIA EXEMPLO · N/D: sem valor válido",
      "2026-10-03 · SALDO DO DIA · R$ 900,00: é um saldo, não um lançamento",
    ]);
  });

  it("is_listed_by_its_line_when_a_csv_could_not_be_read_there", async () => {
    await start("itau.csv", [
      "data;lançamento;ag./origem;valor (R$);saldos (R$)",
      "02/10/2026;MERCADO EXEMPLO;;-120,50;",
      "31/02/2026;CAFE EXEMPLO;;-5,00;",
      "31/10/2026;LANÇAMENTO FUTURO;;-;",
    ].join("\n"));
    await unfold("2 linhas ignoradas");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Linha 3: sem data válida",
      "2026-10-31 · LANÇAMENTO FUTURO · -: ainda não aconteceu",
    ]);
  });

  it("says_so_when_the_period_has_no_transactions", async () => {
    await start("itau.ofx", ofx(ofxAccount(ITAU, "111")));
    await see("Este extrato não tem lançamentos no período.");
    await reviewReady();
    expect(isDisabled("Importar 0 transações")).toBe(true);
  });

  it("is_an_error_when_nothing_could_be_read", async () => {
    await start("itau.ofx", ofx(ofxAccount(ITAU, "111", row("a", "20260230", "-5.00", "CAFE EXEMPLO"))));
    await see(/^Nenhum lançamento deste extrato pôde ser lido/);
    await isBackAtTheStart();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("is_an_error_when_the_file_is_not_a_statement", async () => {
    await start("page.ofx", "<html><body>Entre na sua conta</body></html>");
    await see("O Finoinc lê extratos .ofx e .csv.");
  });
});

describe("a CSV Finoinc doesn't know", () => {
  const UNKNOWN = "Data;Loja;Quantia\n05/10/2026;FARMACIA EXEMPLO;-77,31\n";

  it("is_refused_with_a_request_that_opens_as_shown", async () => {
    await start("other.csv", UNKNOWN);
    await see("O Finoinc ainda não lê este CSV");
    await unfold("Não tem OFX? Peça suporte para este CSV");
    const text = (await see(/^Finoinc 0\.0\.0-test, CSV statement/)).textContent!;
    expect(text).toContain("Result: not a known layout");
    expect(text).toContain("Rows: 1");
    expect(text).not.toMatch(/FARMACIA|77|05\/10/);
    expect(backend.openedUrls).toEqual([]);

    await click("Abrir pedido no GitHub");
    const [address] = backend.openedUrls.map((u) => new URL(u));
    expect(address.origin + address.pathname).toBe("https://github.com/MateusFonseK/finoinc/issues/new");
    expect(Object.fromEntries(address.searchParams)).toEqual({ template: "bank_check.yml", report: text });
    expect(backend.writes).toEqual([]);
  });

  it("gives_way_to_the_ofx_dropped_next", async () => {
    await start("other.csv", UNKNOWN);
    await see("O Finoinc ainda não lê este CSV");
    await drop("nubank.ofx", ofx(ofxAccount(NUBANK, "111", OFX_MARKET)));
    expect(await rows()).toHaveLength(1);
    expect(screen.queryByText("O Finoinc ainda não lê este CSV")).toBeNull();
  });
});

describe("the account", () => {
  const CSV = nubankCsv(MARKET);

  it("is_the_only_one_of_that_bank", async () => {
    backend.addAccount({ name: "Conta do Itaú", bank: "itau" });
    backend.addAccount({ name: "Minha conta", bank: "nubank" });
    await start("nubank.csv", CSV);
    await see("Minha conta");
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.writes.map(([command]) => command)).toEqual(["insert_transactions"]);
    expect(sent()[0].accountId).toBe(2);
  });

  it("is_proposed_when_there_is_none_and_created_only_on_import", async () => {
    await start("nubank.csv", CSV);
    await see("Nubank · conta");
    await see("conta nova");
    expect(backend.accounts).toEqual([]);
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.accounts.map((a) => a.name)).toEqual(["Nubank · conta"]);
  });

  it("is_asked_when_it_could_be_any_of_several", async () => {
    backend.addAccount({ name: "Conta pessoal", bank: "nubank" });
    backend.addAccount({ name: "Conta da casa", bank: "nubank" });
    await start("nubank.csv", CSV);
    await see("Para qual conta é este extrato?");
    expect(await rows()).toHaveLength(1);
    expect(screen.getAllByRole<HTMLInputElement>("radio").filter((r) => r.checked)).toEqual([]);
    expect(isDisabled("Escolha a conta")).toBe(true);
    expect(isDisabled("Usar esta conta")).toBe(true);

    await pick(/Conta da casa/);
    await click("Usar esta conta");
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(sent()[0].accountId).toBe(2);
    expect(backend.accounts).toHaveLength(2);
  });

  it("can_be_changed_and_the_duplicates_follow_it", async () => {
    const mine = backend.addAccount({ name: "Minha conta", bank: "nubank" });
    backend.addAccount({ name: "Conta do Itaú", bank: "itau" });
    backend.addTransactions(mine, [STORED_MARKET], "csv");
    await start("nubank.csv", CSV);
    expect((await rows())[0]).toContain("duplicada");

    await click("Trocar conta");
    await pick(/Conta do Itaú/);
    await click("Usar esta conta");
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(sent()[0].accountId).toBe(2);
  });

  it("can_be_a_new_one_with_a_name_no_other_has", async () => {
    backend.addAccount({ name: "Minha conta", bank: "nubank" });
    await start("nubank.csv", CSV);
    await click("Trocar conta");
    await pick(/Nova conta/);
    const name = screen.getByRole("textbox", { name: "Nome da conta" });
    await user.clear(name);
    await user.type(name, "minha conta");
    await see(/^Você já tem uma conta com esse nome/);
    expect(isDisabled("Usar esta conta")).toBe(true);
    await user.type(name, " 2");
    await click("Usar esta conta");
    expect(backend.writes).toEqual([]);
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.accounts.map((a) => a.name)).toEqual(["Minha conta", "minha conta 2"]);
    expect(sent()[0].accountId).toBe(2);
  });

  describe("of an OFX that may be one made from a CSV", () => {
    const OFX = ofx(ofxAccount(NUBANK, "111", OFX_MARKET, BAKERY));

    beforeEach(() => {
      const made = backend.addAccount({ name: "Minha conta", bank: "nubank" });
      backend.addTransactions(made, [STORED_MARKET], "csv");
    });

    it("is_kept_and_given_the_number_when_the_user_says_it_is", async () => {
      await start("nubank.ofx", OFX);
      await see("É uma conta que você já tem?");
      expect(isDisabled("Continuar")).toBe(true);
      await pick("Sim, é “Minha conta” Nubank");
      await click("Continuar");
      expect(await rows()).toEqual([
        "[ ] | 02 out | MERCADO EXEMPLO Provável duplicado | -R$ 120,50",
        "[x] | 03 out | PADARIA EXEMPLO | -R$ 12,00",
      ]);
      expect(backend.writes).toEqual([]);
      await click("Importar 1 transação");
      await see(/^1\s+transação importada$/);
      expect(backend.accounts).toMatchObject([{ name: "Minha conta", ofx_acctid: "111" }]);
      expect(sent()).toMatchObject([{ accountId: 1, fromCsv: false, txs: [{ ofx_fitid: "ofx-2" }] }]);

      // The number settles it: the next file doesn't ask.
      await importAgain("nubank.ofx", OFX);
      await rows();
      expect(screen.queryByText("É uma conta que você já tem?")).toBeNull();
    });

    it("is_left_alone_when_the_user_says_it_is_not", async () => {
      await start("nubank.ofx", OFX);
      await pick(/^Não, criar a conta/);
      await click("Continuar");
      await click("Importar 2 transações");
      await see(/^2\s+transações importadas$/);
      expect(backend.accounts).toMatchObject([{ name: "Minha conta", ofx_acctid: null }, { ofx_acctid: "111" }]);
      expect(sent()[0].accountId).toBe(2);
    });
  });
});

describe("cancelling", () => {
  const TWO_ACCOUNTS = ofx(ofxAccount(NUBANK, "111", OFX_MARKET), ofxAccount(NUBANK, "222", BAKERY));

  it.each<[string, string[], string, () => Promise<unknown>]>([
    ["the_review", [], nubankCsv(MARKET), async () => {}],
    ["the_review_after_changing_the_selection", [], nubankCsv(MARKET, SALARY), () => rows().then(() => clickRow(1))],
    ["the_question_about_the_account", ["Conta A", "Conta B"], nubankCsv(MARKET), () => see("Para qual conta é este extrato?")],
    ["an_account_picked_but_not_used", ["Conta A", "Conta B"], nubankCsv(MARKET), () => pick(/Conta A/)],
    ["the_review_after_the_account_was_asked", ["Conta A", "Conta B"], nubankCsv(MARKET), async () => {
      await pick(/Conta A/);
      await click("Usar esta conta");
    }],
    ["the_question_about_an_ofx", ["Conta A"], ofx(ofxAccount(NUBANK, "111", OFX_MARKET)), () => see("É uma conta que você já tem?")],
    ["an_ofx_after_the_answer", ["Conta A"], ofx(ofxAccount(NUBANK, "111", OFX_MARKET)), async () => {
      await pick(/^Sim/);
      await click("Continuar");
    }],
    ["the_first_of_several_accounts", [], TWO_ACCOUNTS, () => screen.findByRole("button", { name: "Pular esta conta" })],
  ])("at_%s_writes_nothing", async (_, accounts, content, upTo) => {
    for (const name of accounts) backend.addAccount({ name, bank: "nubank" });
    await start(content.startsWith("<OFX>") ? "a.ofx" : "a.csv", content);
    await rows();
    await upTo();
    await click("Cancelar");
    await isBackAtTheStart();
    expect(screen.queryByRole("table")).toBeNull();
    expect(backend.writes).toEqual([]);
  });

  it("a_change_of_account_goes_back_to_the_review_as_it_was", async () => {
    backend.addAccount({ name: "Minha conta", bank: "nubank" });
    await start("nubank.csv", nubankCsv(MARKET));
    await click("Trocar conta");
    await pick(/Nova conta/);
    // The question has its own way out, before the one of the whole review.
    await user.click(screen.getAllByRole("button", { name: "Cancelar" })[0]);
    await see("Minha conta");
    expect(isDisabled("Importar 1 transação")).toBe(false);
    expect(backend.writes).toEqual([]);
  });
});

describe("a file with several accounts", () => {
  const FILE = ofx(ofxAccount(NUBANK, "111", OFX_MARKET), ofxAccount(NUBANK, "222", BAKERY), ofxAccount(ITAU, "333", BAKERY));

  it("is_reviewed_one_account_after_another", async () => {
    await start("all.ofx", FILE);
    expect((await rows())[0]).toContain("MERCADO EXEMPLO");
    await click("Importar 1 transação");
    await click("Revisar próxima conta (faltam 2)");
    expect((await rows())[0]).toContain("PADARIA EXEMPLO");
    await click("Pular esta conta");
    await see(/^Itaú · /);
    await click("Importar 1 transação");
    await click("Importar outro arquivo");
    await isBackAtTheStart();
    expect(backend.accounts.map((a) => a.ofx_acctid)).toEqual(["111", "333"]);
    expect(sent().map((s) => [s.accountId, s.txs.length])).toEqual([[1, 1], [2, 1]]);
  });

  it.each([
    ["on_the_result_of_the_first", () => screen.findByRole("button", { name: "Revisar próxima conta (faltam 2)" })],
    ["on_the_review_of_the_second", () => click("Revisar próxima conta (faltam 2)").then(rows)],
  ])("keeps_what_went_in_when_cancelled_%s", async (_, upTo) => {
    await start("all.ofx", FILE);
    await click("Importar 1 transação");
    await upTo();
    await click("Cancelar");
    await isBackAtTheStart();
    expect(backend.accounts.map((a) => a.ofx_acctid)).toEqual(["111"]);
    expect(backend.transactions).toHaveLength(1);
  });
});

describe("files opened from the file manager", () => {
  const open = (...files: [name: string, content: string][]) =>
    openStatementPaths(files.map(([name, content]) => backend.addFile(`/statements/${name}`, content)));
  const FIRST: [string, string] = ["first.csv", nubankCsv(MARKET)];
  const SECOND: [string, string] = ["second.csv", nubankCsv(SALARY)];

  it("two_together_are_reviewed_one_after_the_other", async () => {
    await open(FIRST, SECOND);
    await openScreen(Import);
    await see("first.csv");
    expect((await rows())[0]).toContain("MERCADO EXEMPLO");
    await click("Importar 1 transação");
    await click("Importar outro arquivo");
    await see("second.csv");
    expect((await rows())[0]).toContain("EMPRESA EXEMPLO");
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.transactions.map((t) => t.ofx_fitid)).toEqual(["id-2", "id-1"]);
  });

  it("one_that_can_not_be_read_does_not_hide_the_next", async () => {
    await open(["page.ofx", "not a statement"], SECOND);
    await openScreen(Import);
    await see("O Finoinc lê extratos .ofx e .csv.");
    await click("Ver próximo arquivo (mais 1)");
    await see("second.csv");
  });

  it("one_opened_while_another_is_being_read_leaves_both_to_review", async () => {
    await openScreen(Import);
    const second = backend.addFile("/statements/second.csv", SECOND[1]);
    const release = backend.holdNext("read_file_bytes");
    await drop(...FIRST);
    await see("Lendo arquivo…");
    await openStatementPaths([second]);
    await see("second.csv");
    release();
    expect((await rows())[0]).toContain("EMPRESA EXEMPLO");
    await click("Importar 1 transação");
    await click("Importar outro arquivo");
    await see("first.csv");
    expect((await rows())[0]).toContain("MERCADO EXEMPLO");
  });
});

describe("a failure from the database", () => {
  const CSV = nubankCsv(SALARY, MARKET);

  it.each([
    ["before_the_rows_are_stored", false, /^2\s+transações importadas$/],
    ["after_the_rows_are_stored", true, /^0\s+transações importadas$/],
  ])("%s_shows_and_trying_again_does_not_import_twice", async (_, stored, result) => {
    await start("nubank.csv", CSV);
    await rows();
    backend.failNext("insert_transactions", "database is locked", { stored });
    await click("Importar 2 transações");
    await see("database is locked");
    expect(await rows()).toHaveLength(2);

    await click("Importar 2 transações");
    await see(result);
    expect(screen.queryByText("database is locked")).toBeNull();
    expect(backend.accounts).toHaveLength(1);
    expect(backend.transactions.map((t) => t.ofx_fitid)).toEqual(["id-1", "id-2"]);
  });

  it("when_the_account_is_created_sends_no_rows", async () => {
    await start("nubank.csv", CSV);
    await rows();
    backend.failNext("create_or_get_account", "disk is full");
    await click("Importar 2 transações");
    await see("disk is full");
    expect(sent()).toEqual([]);
    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
    expect(backend.accounts).toHaveLength(1);
  });

  it("when_an_account_gets_its_number_sends_no_rows", async () => {
    backend.addAccount({ name: "Minha conta", bank: "nubank" });
    await start("nubank.ofx", ofx(ofxAccount(NUBANK, "111", OFX_MARKET)));
    await pick(/^Sim/);
    await click("Continuar");
    await rows();
    backend.failNext("fill_account_number", "database is locked");
    await click("Importar 1 transação");
    await see("database is locked");
    expect(sent()).toEqual([]);
    await click("Importar 1 transação");
    await see(/^1\s+transação importada$/);
    expect(backend.accounts).toMatchObject([{ name: "Minha conta", ofx_acctid: "111" }]);
    expect(backend.transactions).toHaveLength(1);
  });

  // Importing would be blind to what is already there.
  it.each(["check_existing_tx_keys", "probable_duplicate_keys"])("in_%s_leaves_nothing_to_import", async (command) => {
    backend.addAccount({ name: "Minha conta", bank: "nubank" });
    backend.failNext(command, "database is locked");
    await start("nubank.csv", CSV);
    await see("database is locked");
    await reviewReady();
    expect(screen.queryByRole("button", { name: /^Importar/ })).toBeNull();
    await click("Cancelar");
    await drop("nubank.csv", CSV);
    await click("Importar 2 transações");
    await see(/^2\s+transações importadas$/);
  });
});
