# Brazilian bank statements

What Brazilian banks export and how each file is shaped, gathered on 2026-12-30 from public
repositories. Nothing here was checked against a file downloaded from a bank, so every layout
starts as **from public examples** (see [GLOSSARY.md](../../GLOSSARY.md)).

The linked files are references for structure. Do not copy them: some may hold real data and
many have no license. Samples in this repo are written from scratch.

## OFX

| Bank | Bank code as written | Seen in |
|---|---|---|
| Banco do Brasil | `001`, `1` | [apyb/financeiro](https://github.com/apyb/financeiro/tree/HEAD/extratos), [hadagalberto/ofx-br](https://github.com/hadagalberto/ofx-br/tree/HEAD/test/fixtures) |
| Santander | `033` | [libofx-rs](https://github.com/jonasmalacofilho/libofx-rs/blob/HEAD/docs/samples/santander.ofx), ofx-br |
| Inter | `077` | [lenilsonjr/means](https://github.com/lenilsonjr/means/blob/HEAD/crates/means-core/tests/fixtures/inter.ofx), ofx-br |
| Caixa | `0104`, `104` | [ofx-reader](https://github.com/leogregianin/ofx-reader), ofx-br |
| Bradesco | `0237`, `237` | [americofreitasjr/statement-parser](https://github.com/americofreitasjr/statement-parser/tree/HEAD/fixtures/ofx), ofx-br |
| C6 | `336` | [leandrojtv/Bolsiq](https://github.com/leandrojtv/Bolsiq/tree/HEAD/packages/finance/src/importacao/fixtures), ofx-br |
| Itaú | `0341`, `341` | statement-parser, ofx-br |
| Nubank | `0260`, `260` | statement-parser, ofx-br |
| Sicredi | `748` | ofx-reader, ofx-br |
| Sicoob | `756`, `0756` | [Fabioaugustmp/financeiro-condominio](https://github.com/Fabioaugustmp/financeiro-condominio/tree/HEAD/src/test/resources/ofx), [PuzlPlace/PzOfx](https://github.com/PuzlPlace/PzOfx/tree/HEAD/tests/Fixtures/ofx) |

Card statements often carry no bank code, only an organization name, and sometimes neither.

Quirks a reader has to survive:

- The declared character set can be wrong: Banco do Brasil and Nubank files declare Windows-1252
  and are UTF-8.
- Tags may be closed or not, in the same file. A whole statement may sit on one line, and lines
  may end in CR alone. Files may open with a BOM.
- Transactions may sit outside the usual list wrapper, as in a Nubank card statement in ofx-reader.
- Amounts may use a decimal comma, group thousands, or repeat the point (`-1.061.52`, Caixa).
- A transaction may have no date (Sicoob) or no description.
- Banco do Brasil and Itaú list balance lines as transactions. Banco do Brasil: `Saldo Anterior`,
  `Saldo do dia`, `S A L D O`, often with an empty id. Itaú: `SALDO ANTERIOR`, `SALDO DO DIA`,
  `SALDO TOTAL DISPONÍVEL DIA`, `SALDO BLOQUEADO`, `SALDO TOTAL`, `SALDO FINAL`. Real transactions may
  start with the same word, as in `Saldo Aplic Aut Resgate` (Banco do Brasil).
- One transaction id may repeat across distinct transactions.
- Transactions may have no id at all, as in a C6 card statement in Bolsiq.

## CSV

| Layout | Delimiter | Before the header | Header | Date | Amount |
|---|---|---|---|---|---|
| Nubank, account | `,` | nothing | `Data,Valor,Identificador,Descrição` | `dd/mm/yyyy` | signed, decimal point |
| Nubank, card | `,` | nothing | `date,title,amount` | `yyyy-mm-dd` | purchases positive |
| Inter, account | `;` | account, period, balance | `Data Lançamento;Histórico;Descrição;Valor;Saldo`; also without `Histórico` | `dd/mm/yyyy` | signed, decimal comma |
| Inter, card | `,` | nothing, BOM | `Data,Lançamento,Categoria,Tipo,Valor` | `dd/mm/yyyy` | `R$ 15,00`; purchases positive |
| C6, account | `,` | title, account, dates, BOM | `Data Lançamento,Data Contábil,Título,Descrição,Entrada(R$),Saída(R$)`; also with `Saldo do Dia(R$)` | `dd/mm/yyyy` | two unsigned columns, decimal point; two files use `;` and a decimal comma |
| C6, card | `;` | nothing | `Data de Compra;Nome no Cartão;Final do Cartão;Categoria;Descrição;Parcela;Valor (em US$);Cotação (em R$);Valor (em R$)` | `dd/mm/yyyy` | last column, decimal point; purchases positive |
| Banco do Brasil, account | `,` | nothing, Windows-1252 | `Data,Lançamento,Detalhes,N° documento,Valor,Tipo Lançamento` (`N°` or `Nº`) | `dd/mm/yyyy` | decimal comma; signed, but not in every file |
| Santander, account | `;` | title, holder, account, period | `Data;Descrição;Valor;Saldo` | `dd/mm/yyyy` | signed, decimal comma |
| Itaú, account | `;` | nothing | `data;lançamento;ag./origem;valor (R$);saldos (R$)` | `dd/mm/yyyy` | signed, decimal comma |
| Mercado Pago, account | `;` | a totals header and its row | `RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE` | `dd-mm-yyyy` | signed, decimal comma |

Notes per layout:

- **Inter, account.** `Histórico` is the kind of movement (`Compra no débito`); the merchant is in
  `Descrição`. Descriptions can hold literal quotes.
- **Inter, card.** The payment row's sign differs between the 2025 and 2026 files. It reads
  `PAGAMENTO ON LINE`, `PAGAMENTO DE FATURA` or `PAGTO DEBITO AUTOMATICO`. `Tipo` holds the
  installment (`Parcela 3/12`, or `Parcela 3/12 da compra` in 2025), and the date is the purchase's.
- **C6, account.** `Título` says the kind of movement and, for a Pix, who it was with; for a card
  purchase the merchant is in `Descrição`. The variant with no `Saldo do Dia(R$)` has one source,
  pulodogato, so Finoinc does not recognize it yet.
- **C6, card.** An older header reads `Data;Nome Cartão;Final Cartão;…`, with a decimal comma. It has
  one source, c6bank-transactions, so Finoinc does not recognize it yet.
  Every file with the current header uses a decimal point, except one its author calls unconfirmed.
- **Banco do Brasil.** The counterparty is in `Detalhes`. Balance lines have no `Tipo Lançamento`,
  and some are dated `00/00/0000`. In ofx-reader and in
  [mohit-1710/fecho](https://github.com/mohit-1710/fecho/tree/HEAD/fixtures/statements) money out has no
  minus sign, and only `Tipo Lançamento` says `Saída`. `N° documento` repeats across transactions.
- **Santander.** Descriptions span two lines inside quotes. The file lists the newest first.
- **Itaú.** Balance lines leave `valor (R$)` empty. A `LANÇAMENTO FUTURO` line, in treasury, has not
  happened yet; in Itaú's spreadsheet and PDF those lines come under a `lançamentos futuros` title.
- **Mercado Pago.** `REFERENCE_ID` is the operation's id. It is unique in the three files found.
  The bank code, 323, is the one [bank lists](https://www.remessaonline.com.br/blog/codigo-mercado-pago/) give.

Sources: [B0RGESdaniel/dnheiro](https://github.com/B0RGESdaniel/dnheiro/tree/HEAD/src/features/import/parsers/__fixtures__),
[hhenriqu/pulodogato](https://github.com/hhenriqu/pulodogato/tree/HEAD/scripts/fixtures),
[danilopopeye/c6bank-transactions](https://github.com/danilopopeye/c6bank-transactions/tree/HEAD/internal/parser/testdata),
[lucasherrerods/hds-finance](https://github.com/lucasherrerods/hds-finance/tree/HEAD/api/tests/samples),
[gustavoz65/Fyapp](https://github.com/gustavoz65/Fyapp/tree/HEAD/backend/test/fixtures),
[nerdrico2025/finapp](https://github.com/nerdrico2025/finapp/tree/HEAD/src/lib/import/__fixtures__),
[knuppe/treasury](https://github.com/knuppe/treasury/tree/HEAD/crates/treasury-core/src/import/fixtures),
[leandrojtv/Bolsiq](https://github.com/leandrojtv/Bolsiq/tree/HEAD/packages/finance/src/importacao/fixtures),
[YagoOliveira852/FinanceTracker](https://github.com/YagoOliveira852/FinanceTracker/tree/HEAD/backend/tests/fixtures/csv_mercadopago),
[aishiteirai/yipe-personal-finance](https://github.com/aishiteirai/yipe-personal-finance/tree/HEAD/backend/src/test/resources/extratos),
[davilucas156/app-financeiro-2.0](https://github.com/davilucas156/app-financeiro-2.0/blob/HEAD/src/features/upload/ler-arquivo/amostras.ts),
[gustavocomin/ConversorFaturas](https://github.com/gustavocomin/ConversorFaturas/tree/HEAD/Financeiro/Faturas).

## Not available

- Mercado Pago exports the account as [PDF, XLSX or CSV](https://www.mercadopago.com.br/blog/como-obter-extrato-mercado-pago),
  not OFX (checked on 2026-12-31).

## Not found

- No usable public sample for PicPay, PagBank, Neon, Safra, BTG (account) or Banrisul.
- Only one source for a card statement in OFX from Banco do Brasil, C6, Inter and Itaú: anonymized files
  in Bolsiq, with rewritten ids. Nothing else found shows C6 exporting it. For Banco do Brasil and Inter, other projects say the bank offers
  [TXT](https://github.com/eliezermmurca/controle-financeiro#readme) and
  [PDF](https://github.com/moonshinerd/trokim/blob/HEAD/docs/guia-de-uso.md) instead. Finoinc publishes
  all four as "no sample yet", and still reads such a file.
- Only one source each for the Sicredi account CSV and the BTG card CSV.
- No card statement other than PDF for Bradesco, Santander and Caixa.
