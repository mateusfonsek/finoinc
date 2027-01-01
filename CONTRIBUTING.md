<sub><a href="CONTRIBUTING.en.md">Read in English</a></sub>

# Contribuindo

Issues e pull requests podem ser em português. O código, os commits e a documentação técnica são em
inglês; se isso atrapalhar, escreva em português mesmo e a gente acerta na revisão.

## Por onde começar

- **Confira o seu banco.** É o que mais ajuda hoje. Um comando diz se o Finoinc lê o seu
  extrato, e [ninguém mais vê o arquivo](#conferindo-o-seu-banco). Não precisa programar.
- **Acrescente um banco.** É [um arquivo JSON e um extrato inventado](#acrescentando-um-banco),
  também sem programar.
- **Traga o seu país.** Por enquanto só existe o Brasil, mas há
  [um lugar para outros](#acrescentando-um-país).
- **Traga o seu idioma.** Um [idioma](locales/README.md) é JSON puro: textos da interface e
  nomes das categorias.
- **Pegue uma tarefa pequena.** Issues com a label
  [`good first issue`](https://github.com/MateusFonseK/finoinc/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
  foram recortadas para serem feitas sem conhecer o código inteiro. Nem sempre há uma aberta.
- **Algo maior?** Abra uma issue antes, para combinar a abordagem antes de escrever.

Todo mundo que participa segue o [código de conduta](CODE_OF_CONDUCT.md). Problemas de
segurança vão pelo [SECURITY.md](SECURITY.md), nunca por issue pública.

## Formato de commit

O repo usa [conventional commits](https://www.conventionalcommits.org/). Não é
preferência de estilo: **a mensagem de commit é o que decide a versão da próxima
release**. O CI reprova PR cujo título ou commits fujam do formato.

```
tipo(escopo opcional): descrição
```

| Tipo | Efeito na versão | Exemplo |
|---|---|---|
| `feat` | minor — `0.2.0` → `0.3.0` | `feat(watch): watched folder` |
| `fix` | patch — `0.2.0` → `0.2.1` | `fix: fix the SETTLE guard` |
| `perf` | patch | `perf: scan outside the mutex` |
| `i18n` | patch | `i18n: translate the language picker` |
| `docs`, `chore`, `test`, `ci`, `refactor`, `build`, `style`, `revert` | nenhum | `docs: tweak README` |

Mudança incompatível: `!` depois do tipo, ou `BREAKING CHANGE:` no corpo. Vai
para **major** (`0.2.0` → `1.0.0`). O Finoinc ainda está na `0.x`, então por enquanto
não use nenhum dos dois.

```
feat!: remove the legacy OFX parser
```

## Como uma release acontece

Não existe passo manual. Mergear na `main` é o que lança:

1. Você abre a PR → o CI roda tipos, testes, build e valida o formato dos commits.
2. Você mergeia → o CI roda a suíte de novo, calcula a versão nova pelos commits,
   escreve nos três arquivos de versão, builda os pacotes de macOS, Windows e Linux, cria a tag e
   **publica a release**.
3. Se os commits forem só `docs`/`chore`/`test`/`ci`/`refactor`, nenhuma release é
   criada — e isso é o comportamento correto, não uma falha.

Os pacotes saem em `https://github.com/MateusFonseK/finoinc/releases/latest`.

## Rodando localmente

```sh
pnpm install
pnpm tauri dev          # desenvolvimento
pnpm check              # tipos
pnpm test               # testes do frontend
pnpm banks:table        # reescreve docs/banks.md e docs/banks.en.md a partir dos dados dos bancos
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml contract::   # valida todos os países e idiomas
.github/scripts/next-version.test.sh          # testes dos scripts de CI
.github/scripts/check-commit-format.test.sh
.github/scripts/release-notes.test.sh
.github/scripts/set-version.test.sh
.github/scripts/latest-json.test.sh
.github/scripts/render-cask.test.sh
```

## Conferindo o seu banco

A maioria dos layouts só é conhecida por exemplos públicos. Conferir com um extrato que você baixou
é o que torna um layout **confirmado**. O arquivo não sai do seu computador: ele é lido ali mesmo,
sem nenhuma requisição de rede, e nada é gravado em disco.

1. Baixe o extrato do seu banco, em OFX ou CSV.
2. Compare os totais com o app do banco. Esta parte tem valores e datas, então é só para você:

   ```sh
   pnpm install
   pnpm bank:check "caminho/do/extrato.ofx" --totals
   ```

3. Gere o relatório e cole o que está entre as linhas numa
   [issue de conferência de banco](https://github.com/MateusFonseK/finoinc/issues/new?template=bank_check.yml):

   ```sh
   pnpm bank:check "caminho/do/extrato.ofx"
   ```

O relatório traz o banco, o layout, o encoding, os nomes das colunas e quantas transações foram
lidas, ignoradas, de entrada e de saída. Nunca traz descrições, nomes, valores, datas, ids, números
de conta nem o nome do arquivo. Uma coluna com uma palavra que o Finoinc não conhece como nome de
coluna aparece como `(not shown)`: se não for pessoal, escreva o nome na issue você mesmo. **Nunca
anexe o extrato**, nem com os nomes trocados.

### Do relatório à data de confirmação

Um layout passa a `confirmed` quando o relatório de um arquivo baixado do banco mostra que:

- o resultado é um layout conhecido;
- nenhuma linha tem data ou valor ilegível;
- os totais e o número de transações são os do app do banco.

Quem cuida da issue então muda, naquele layout do `bank.json` do banco, `status` para `confirmed` e
`confirmedOn` para o dia do relatório, acrescenta o link da issue em `sources` e
roda `pnpm banks:table` para atualizar [a tabela publicada](docs/banks.md). Um relatório
confirma um layout: a conta não diz nada sobre o cartão, nem o CSV sobre o OFX.

Um relatório que não bate é igualmente útil: ele diz quais colunas mudaram. A correção é um layout
novo e uma amostra inventada, como explica o [guia dos bancos](countries/BR/banks/README.md), e a
confirmação vem de rodar a conferência de novo.

## Acrescentando um banco

Comece pela [tabela](docs/banks.md). Mesmo que o banco não esteja lá, o OFX dele talvez já seja lido,
porque o leitor é o mesmo para todos: rode a [conferência](#conferindo-o-seu-banco) antes.

1. Crie uma pasta em [`countries/BR/banks/`](countries/BR/banks/README.md) com um `bank.json`: o nome
   do banco, o código, como os extratos o chamam e o layout de cada extrato que ele exporta.
2. Escreva em `samples/` um extrato **inventado**, com a mesma estrutura do que o banco gera, e ao
   lado dele o resultado que o Finoinc precisa ler. Nunca parta de um extrato real, nem trocando os
   nomes.
3. Atualize a tabela e rode os testes. Eles passam por todos os bancos, então não há teste para
   escrever:

   ```sh
   pnpm banks:table
   pnpm vitest run src/lib/statement/samples.test.ts src/lib/banks.test.ts src/lib/bankTable.test.ts
   ```

O [guia dos bancos](countries/BR/banks/README.md) (em inglês) explica cada campo. Se preferir não
fazer você mesmo, abra uma
[issue de conferência de banco](https://github.com/MateusFonseK/finoinc/issues/new?template=bank_check.yml)
com o relatório.

## Acrescentando um país

O app só tem o Brasil, sem opção de trocar, porque o mantenedor só consegue conferir bancos
brasileiros. Um país é uma pasta em [`countries/`](countries/README.md) com moeda, documento fiscal,
categorias, regras e bancos. Quem trouxer o primeiro traz também amostras inventadas dos bancos de lá,
e a opção de escolher o país vem junto. Abra uma issue antes, para combinarmos essa parte; o
[guia dos países](countries/README.md) (em inglês) tem o passo a passo.

## Arquitetura

O diagrama e as principais decisões de design estão no
[README](README.md#-por-dentro). O que você precisa saber para mexer:

| Você quer… | Onde |
|---|---|
| Mudar como um extrato é lido | `src/lib/ofx/` — parsing, encoding, normalização, pareamento de estornos. O OFX é parseado no frontend; só as linhas chegam ao Rust |
| Adicionar ou corrigir um banco | seu `bank.json`, uma amostra e o resultado esperado em [`countries/BR/banks/`](countries/BR/banks/README.md), depois `pnpm banks:table` para atualizar [a tabela publicada](docs/banks.md) |
| Mudar o que a conferência de um banco diz | `src/lib/statement/report.ts`, e `columns.ts` para os nomes das colunas — montado só com o que é seguro publicar, nunca tirando coisas do arquivo |
| Adicionar uma funcionalidade no backend | um módulo em `src-tauri/src/commands/`, registrado no `collect_commands!` de `src-tauri/src/lib.rs` |
| Chamar isso da interface | um wrapper tipado em `src/lib/api/` sobre `src/lib/bindings.ts` |
| Adicionar uma tela | `src/routes/` e `src/routes/routes.ts`; os componentes ficam em `src/lib/components/<feature>/` |
| Mudar o schema | um novo arquivo numerado em `src-tauri/migrations/`, listado em `src-tauri/src/db/migrations.rs` |
| Adicionar texto na interface | uma chave em **todos** os `locales/*/strings.json` |
| Mudar uma regra ou categoria padrão | `countries/BR/` — o nome da categoria fica em `locales/*/categories.json` |
| Testar uma tela | um teste ao lado dela em `src/routes/`, como `Import.test.ts`; `src/lib/testing/backend.ts` faz o papel do lado em Rust |
| Mexer no servidor MCP | `src-tauri/src/mcp/` — `protocol.rs` (HTTP + JSON-RPC), `tools/read.rs`, `tools/write.rs` |

Regras que mantêm o código coerente:

- **`src/lib/bindings.ts` é gerado — nunca edite à mão.** Um build de debug
  (`pnpm tauri dev`) o reescreve a partir das assinaturas dos comandos Rust; commite o
  arquivo regenerado junto com a sua mudança.
- **Migrações só avançam e nunca inserem linhas.** Nunca edite uma migração que já foi
  lançada; escreva uma nova. Categorias e regras padrão vêm de `countries/BR/`.
- **Dinheiro nunca é float.** Valores trafegam como string e são lidos como `Decimal`.
- **Regras apontam para a `key` da categoria, nunca para o nome.**
- **Nenhuma requisição de rede nova, a não ser opcional** e listada na tabela de
  privacidade do README.
- Código, comentários, mensagens de commit e documentação técnica são em inglês. O README, este
  guia e a tabela dos bancos existem nos dois idiomas: mude `X.md` e `X.en.md` juntos.

## Depuração

> ⚠️ `pnpm tauri dev` usa o **mesmo banco** do app instalado:
> `~/Library/Application Support/app.finoinc/finoinc.db`. Se você também usa o Finoinc
> para o seu dinheiro, faça backup antes (**Configurações → Backup**) ou copie o arquivo.

- **Frontend:** num build de dev, clique com o botão direito na janela → **Inspecionar
  Elemento** para abrir o inspetor do WebKit (console, rede, DOM).
- **Rust:** panics e erros aparecem no terminal que roda `pnpm tauri dev`.
- **Banco:** abra o arquivo acima com `sqlite3` ou qualquer cliente SQLite. Feche o app
  antes se for escrever nele.
- **Problemas de importação:** adicione um extrato inventado e o resultado esperado na pasta
  do banco em [`countries/BR/banks/`](countries/BR/banks/README.md) — um teste só roda
  todos, e é mais rápido que clicar.
- **Servidor MCP:** escuta em `127.0.0.1:7717` (ou numa porta aleatória se essa estiver
  ocupada — a tela do MCP mostra qual). A mesma tela lista cada chamada que o agente faz
  enquanto o app está aberto.
- **Um teste só:** `pnpm vitest run src/lib/ofx/parse.test.ts` ou
  `cargo test --manifest-path src-tauri/Cargo.toml mcp::protocol`.
