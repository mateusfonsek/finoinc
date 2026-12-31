<div align="center">

<sub><a href="README.en.md">Read in English</a></sub>

<img src="src-tauri/icons/icon.png" width="116" alt="Finoinc" />

# Finoinc

### O dinheiro é seu. Os dados também.

**Finanças pessoais para quem tem conta em banco brasileiro, guardadas no seu computador.**
Sem nuvem. Sem conta. Sem telemetria. Um arquivo SQLite que é seu.

<br>

<div>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_universal.dmg"><img src="https://img.shields.io/badge/⬇%20macOS-.dmg-3fa34d?logo=apple&logoColor=white" alt="Baixar para macOS" /></a>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_x64-setup.exe"><img src="https://img.shields.io/badge/⬇%20Windows-.exe-3fa34d?logo=windows&logoColor=white" alt="Baixar para Windows" /></a>
<a href="https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.AppImage"><img src="https://img.shields.io/badge/⬇%20Linux-.AppImage%20·%20.deb-3fa34d?logo=linux&logoColor=white" alt="Baixar para Linux" /></a>
<br>
<img src="https://img.shields.io/badge/macOS%2012%2B%20·%20Windows%2010%2B%20·%20Linux-111111" alt="macOS 12+, Windows 10+, Linux" />
<img src="https://img.shields.io/badge/chamadas%20de%20rede-0%20por%20padrão-3fa34d" alt="Zero chamadas de rede por padrão" />
<img src="https://img.shields.io/badge/licença-MIT-3fa34d" alt="Licença MIT" />
<img src="https://img.shields.io/badge/feito%20com-Tauri%20%2B%20Svelte%20%2B%20Rust-ff3e00" alt="Tauri + Svelte + Rust" />
</div>

<br>

<a href="https://mateusfonsek.github.io/finoinc/"><strong>Site</strong></a> ·
<a href="#-quais-bancos-funcionam">Bancos</a> ·
<a href="#-instalação">Instalação</a> ·
<a href="#-o-que-ele-faz">O que ele faz</a> ·
<a href="#-privacidade">Privacidade</a> ·
<a href="#-pergunte-a-uma-ia-sobre-o-seu-dinheiro">MCP</a> ·
<a href="#-como-contribuir">Contribuir</a> ·
<a href="#-por-dentro">Por dentro</a>

</div>

<br>

O Finoinc é um app de finanças pessoais para quem tem conta em banco brasileiro. Você exporta o
extrato que o banco já oferece, de preferência em OFX, solta no app e revisa antes de salvar. O Finoinc
marca o que você já importou, aponta os estornos que reconhece, aplica as suas regras e mostra o mês
num painel.

Tudo fica num arquivo só, no seu computador. Você sabe onde ele está, pode copiar para onde quiser e
abrir com qualquer cliente SQLite.

<br>

![Dashboard](docs/screenshots/pt/dashboard.png)

<br>

## 🏦 Quais bancos funcionam

| | Conta | Cartão |
|---|---|---|
| Nubank | OFX, CSV | OFX, CSV |
| Inter, C6 Bank | OFX, CSV | CSV |
| Banco do Brasil, Itaú, Santander | OFX, CSV | — |
| Bradesco, Caixa, Sicoob, Sicredi | OFX | — |
| Mercado Pago | CSV | — |

**Conhecemos esses arquivos por exemplos que outros projetos publicaram. Até 31 de dezembro de 2026,
nenhum foi confirmado com um extrato baixado do banco.** Devem funcionar, mas confira a primeira
importação com o app do seu banco. O "—" quer dizer que não achamos exemplos suficientes para afirmar
nada. A [tabela dos bancos](docs/banks.md) traz a situação atual de cada arquivo e de onde veio a
informação.

- **Seu banco não está na lista?** O OFX dele ainda pode ser lido, porque o leitor é o mesmo para todos.
- **O que o Finoinc não faz:** não se conecta ao banco nem usa Open Finance, e não lê PDF nem Excel.
- **Você pode ajudar.** Um comando confere o extrato do seu banco
  [sem o arquivo sair do seu computador](CONTRIBUTING.md#conferindo-o-seu-banco). Também dá para
  [acrescentar um banco](CONTRIBUTING.md#acrescentando-um-banco).

<br>

## 📥 Instalação

### macOS 12+ (Apple Silicon e Intel)

**Com Homebrew:**

```sh
brew install --cask mateusfonsek/tap/finoinc
```

**Ou na mão:**

1. Baixe o **[Finoinc_universal.dmg](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_universal.dmg)**, abra e arraste o **Finoinc** para **Aplicativos**.
2. **Primeira abertura.** O app não é assinado com certificado pago da Apple, então o macOS bloqueia uma vez com *"não foi possível verificar se o 'Finoinc' está livre de malware…"*. Clique em **OK** — nunca em *Mover para o Lixo* — e rode no Terminal:

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Finoinc.app"
   ```

   Daí em diante, abra normalmente.

   <details>
   <summary>Prefere não usar o Terminal?</summary>

   **Ajustes do Sistema → Privacidade e Segurança → Segurança → "Abrir Mesmo Assim"**. O
   botão só aparece logo depois que você tenta abrir o app, então tente abrir primeiro.
   </details>

> O navegador marca todo download com o atributo `quarantine`. Sem a notarização da Apple — que
> exige conta paga de desenvolvedor —, o Gatekeeper pede essa confirmação manual uma vez. O
> Homebrew tira essa marca por você. O código está aqui: leia, ou compile você mesmo.

### Windows 10+

1. Baixe o **[Finoinc_x64-setup.exe](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_x64-setup.exe)** e rode. Ele instala só para o seu usuário — não precisa de administrador.
2. **Primeira abertura.** O instalador não é assinado, então o SmartScreen pode dizer *"O Windows protegeu o computador"*. Clique em **Mais informações → Executar assim mesmo**.

### Linux (x86-64)

- **AppImage**, em qualquer distribuição com glibc 2.35 ou mais nova (Ubuntu 22.04+, Debian 12+, Fedora 36+): baixe o **[Finoinc_amd64.AppImage](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.AppImage)** e rode

  ```sh
  chmod +x Finoinc_amd64.AppImage
  ./Finoinc_amd64.AppImage
  ```

- **Debian / Ubuntu**: baixe o **[Finoinc_amd64.deb](https://github.com/MateusFonseK/finoinc/releases/latest/download/Finoinc_amd64.deb)** e rode

  ```sh
  sudo apt install ./Finoinc_amd64.deb
  ```

### Sempre atualizado

**Configurações → Atualizações → Verificar agora** diz se há versão nova e instala no lugar
(macOS, Windows e AppImage; quem instalou pelo `.deb` recebe o link do download). Ligue
**Verificar automaticamente** para ele perguntar quando o app abre e,
enquanto estiver aberto, uma vez por dia — fica desligado até você ligar.

<br>

## ✨ O que ele faz

### Importe o extrato e revise antes de salvar qualquer coisa

Arraste o `.ofx` ou o `.csv`, abra com o Finoinc pelo gerenciador de arquivos, ou aponte uma
pasta e deixe o app achar os extratos novos sozinho. Nada é gravado até você mandar.

**Prefira o OFX.** É um formato padrão e geralmente já diz de qual conta é. Quando uma linha não pode
ser lida, ou é só um saldo, o Finoinc a deixa de fora e mostra qual foi e por quê.

**O CSV só é lido quando o Finoinc conhece o arquivo daquele banco**, e não há nada para configurar:
nenhuma tela pergunta o que é cada coluna. A [tabela dos bancos](docs/banks.md) diz quais ele conhece.
Qualquer outro CSV é recusado: exporte o extrato em OFX, ou peça suporte para o arquivo no GitHub, com
um texto que você lê antes e que não tem nada dos seus lançamentos.

O CSV não diz de qual conta é, e um ou outro OFX também não. Nesses casos, o Finoinc usa a sua única
conta daquele banco e tipo, ou cria uma quando você importa, e pergunta se houver dúvida. Dá para trocar
a conta antes de importar. Se depois você importar um OFX e já tiver uma conta criada por um CSV, que
não tem número, o Finoinc pergunta se é a mesma, para as duas não virarem duas contas.

Reimportar um extrato que se sobrepõe é seguro e esperado: toda linha que você já tem é marcada como
**duplicada** e fica desmarcada, então só o que é realmente novo vem selecionado. Se o mesmo lançamento
já veio de outro arquivo, como um CSV antes do OFX, ele aparece como **provável duplicado**: também fica
desmarcado, e você marca se não for o mesmo. Quando o Finoinc reconhece uma cobrança e o estorno dela no
mesmo extrato, ele marca o par e deixa os dois desmarcados, porque a soma é zero.

![Importar](docs/screenshots/pt/import.png)

### Regras que categorizam por você

Uma regra é *"se a descrição contém X — ou Y, ou Z — joga nessa categoria"*. As regras rodam
em toda importação, e a categoria que você escolhe à mão sempre ganha delas. Dê um dia de
vencimento para uma regra e ela também vira uma conta no calendário.

O app já vem com mais de cem regras para lojas e descrições comuns em extratos brasileiros. O que
elas não reconhecem fica sem categoria até você dizer para onde vai, ou até a consulta de CNPJ, se você
ligar, descobrir o ramo da empresa.

![Regras](docs/screenshots/pt/rules.png)

### Ele te mostra quais regras estão faltando

O Finoinc encontra os gastos repetidos que caíram sem categoria e deixa o trecho da
descrição já preenchido, pronto para virar regra. **A categoria quem escolhe é você** — o app
aponta o padrão, não adivinha o que ele significa. Você escolhe na lista, clica, e a regra vale para as
ocorrências passadas e para as próximas.

![Sugestões](docs/screenshots/pt/suggestions.png)

### Um mês que dá para ler

Renda, gastos, saldo e número de transações. Gastos por categoria. **Fontes de renda**, com
as recorrentes marcadas. Investimentos acompanhados à parte dos gastos, porque mandar
dinheiro para a corretora não é despesa. Os últimos doze meses lado a lado, para perceber se o
gasto está subindo.

Transferências entre contas suas — pagar a fatura, aplicar num investimento — ficam fora dos
totais, então o extrato do cartão e o da conta corrente nunca contam o mesmo dinheiro duas
vezes.

![Transações](docs/screenshots/pt/transactions.png)

### Contas no calendário, não na sua cabeça

Toda regra com dia de vencimento vira uma conta recorrente. O calendário mostra o que está
pago, o que está pendente e o que está vencido, e deixa você amarrar uma ocorrência à
transação que pagou aquela conta — ou marcar como paga fora do extrato, em dinheiro.

![Calendário](docs/screenshots/pt/calendar.png)

### Categorias do seu jeito

Treze já vêm prontas, e toda categoria tem um **tipo** — é ele que decide como ela entra nas
contas:

| Tipo | O que é | O que faz com os números |
|---|---|---|
| **Despesa** | O que você gasta | Soma em Gastos, aparece no gráfico por categoria e derruba o saldo do mês |
| **Receita** | O que você recebe | Soma em Renda e levanta o saldo do mês |
| **Transferência** | Dinheiro só mudando de lugar: fatura do cartão, entre contas suas, aporte em investimento | **Fica fora de tudo** — renda, gastos e saldo |

O terceiro tipo existe para evitar a distorção mais comum de quem junta conta corrente e
cartão no mesmo lugar: o pagamento da fatura sai da corrente como se fosse gasto, enquanto
as compras daquele cartão já foram contadas uma por uma — a mesma despesa entra duas vezes. Marcado
como transferência, o pagamento some dos totais e só as compras contam.

**Investimentos** é uma transferência com tratamento próprio: ganha painel separado no
dashboard, com aplicado no mês, resgatado e saldo — porque mandar dinheiro para a corretora não
é despesa, mas também não é algo que você queira perder de vista. Esse tratamento vem
marcado nas categorias iniciais; as demais transferências apenas ficam de fora.

Renomeie, troque a cor, mude o tipo, apague as que não quer, crie as suas. Apagar uma
categoria deixa as transações dela intactas e sem categoria, e remove as regras que
caíam nela.

![Categorias](docs/screenshots/pt/categories.png)

<br>

## 🔒 Privacidade

Sem conta. Sem login. Sem telemetria. Sem anúncio. Sem rastreamento de uso. Tudo mora num arquivo só:

| | Seus dados |
|---|---|
| macOS | `~/Library/Application Support/app.finoinc/finoinc.db` |
| Windows | `%APPDATA%\app.finoinc\finoinc.db` |
| Linux | `~/.local/share/app.finoinc/finoinc.db` |

**Configurações → Banco de dados** te leva direto lá. Faça backup, copie para outro computador,
abra com qualquer cliente SQLite. É seu.

E a rede? Estes são todos os casos:

| | Faz requisição de rede? |
|---|---|
| Abrir, importar, categorizar, navegar, fazer backup | **Nunca** |
| Consulta de CNPJ **desligada** (o padrão) | **Nunca** |
| Consulta de CNPJ **ligada** (você que liga) | Manda só os **dígitos do CNPJ** — dado público de registro — para a [BrasilAPI](https://brasilapi.com.br), para descobrir o nome da empresa e o ramo dela. Quando o ramo corresponde a uma categoria, o Finoinc cria a regra, que você pode mudar ou apagar. Nunca valores, nunca descrições, nunca nada pessoal. |
| Pedir suporte para um CSV | O app, **nunca**. Ele abre no navegador um formulário do GitHub com a estrutura do arquivo preenchida: nomes das colunas e quantas linhas, nunca os seus lançamentos. Ao abrir, o GitHub recebe esse texto; ele só fica público se você enviar. |
| Servidor MCP **ligado** | O servidor **nunca** chama ninguém: ele só escuta. Veja abaixo. |
| Verificar atualizações | **Nunca**, a não ser que você clique em **Verificar agora** ou ligue a verificação automática. Aí ele lê um arquivo do GitHub e envia só o que qualquer download envia (IP, user agent). Instalar a versão nova, quando você clica, baixa o pacote de lá. |

<br>

## 🔌 Pergunte a uma IA sobre o seu dinheiro

Ligue o **servidor MCP** e um agente de IA rodando neste mesmo computador passa a consultar suas
finanças em português — *quanto gastei com restaurante mês passado, e está subindo?*

Ele escuta só em `127.0.0.1`. Um agente hospedado na nuvem não alcança; a porta não está na
rede. Não existe token, porque não existe superfície remota a proteger: o servidor recusa
qualquer requisição que traga um `Origin` de web, que é o que impede uma página aberta no
seu navegador de conversar com ele.

![Servidor MCP](docs/screenshots/pt/mcp.png)

Você escolhe cada ferramenta, uma por uma. As seis de **leitura** começam ligadas; as três
de **escrita** começam desligadas:

| Leitura | Escrita |
|---|---|
| `list_transactions` · `get_month_summary` · `get_trend` | `categorize_transactions` |
| `list_bills` · `list_categories` · `list_rules` | `create_rule` · `settle_bill` |

Você também escolhe até onde no passado o agente enxerga, e as últimas 50 chamadas que ele fez aparecem
na tela enquanto o app está aberto.

Mas saiba o que você está aceitando. **O servidor não manda nada para lugar nenhum — o agente que
você conecta manda.** Tudo que ele ler, ele repassa para o provedor dele. O acordo é esse, e a
decisão é sua; é exatamente por isso que isso vem desligado, que escrita começa desligada, e
que você liga as ferramentas uma por uma.

<br>

## 🌍 Idiomas

A interface e os nomes das categorias iniciais moram nos [idiomas](locales/README.md) —
pastas de JSON puro, sem código. Já vem com **Português (Brasil)** e **English**.

O idioma só muda o texto. A moeda, o primeiro dia da semana, o CNPJ e as regras de
classificação são do [país](countries/README.md), que é sempre o Brasil. Se o seu banco é de
outro lugar, [há um espaço para outros países](CONTRIBUTING.md#acrescentando-um-país), à espera de
quem possa conferir os bancos de lá.

<br>

## 🪶 Por que ele é tão pequeno

Sem Electron, sem Chromium embutido: a interface é [Svelte 5](https://svelte.dev) rodando na
web view que o seu sistema já tem, e tudo por baixo é Rust.

| | Download | Web view |
|---|---|---|
| macOS `.dmg` | 15 MB | WebKit, que já vem no macOS |
| Windows `.exe` | 5 MB | WebView2, que já vem no Windows 10 e 11 |
| Linux `.deb` | 7 MB | WebKitGTK, instalada como dependência |
| Linux `.AppImage` | 85 MB | WebKitGTK, levada dentro para rodar em qualquer lugar |

O binário do macOS é universal, ou seja, carrega Apple Silicon e Intel no mesmo arquivo. O
código da interface, os dois idiomas e todos os ícones somam cerca de 180 KB
comprimidos — só a imagem do logo pesa mais: são 55 ícones escolhidos a dedo e embutidos como
dado, em vez de uma biblioteca de ~1.500.

<br>

## 🧱 Por dentro

[Tauri 2](https://tauri.app) · [Svelte 5](https://svelte.dev) (runes) · Rust · SQLite via
`rusqlite`. Sem backend, sem ORM, sem biblioteca de gerenciamento de estado.

<details>
<summary><b>Como as peças se encaixam</b></summary>

<br>

```
┌─ Svelte 5 (webview) ────────────────────┐
│  routes/ · components/ · stores         │
│  lib/ofx/ · lib/csv/ — parse, dedupe    │  o extrato é lido no
│  lib/api/ — wrappers tipados            │  frontend; só as linhas
└───────────────┬─────────────────────────┘  chegam no Rust
                │  tauri-specta: tipos do Rust gerados em TypeScript,
                │  então um comando não muda sem quem o chama saber
┌───────────────┴─────────────────────────┐
│  Rust                                   │
│  commands/  — um módulo por feature     │
│  domain/    — Account, Rule, Summary…   │
│  db/        — migrations só para frente  │
│  locale/    — dados de país e idioma    │
│  enrich/    — consulta de CNPJ (opt-in) │
│  mcp/       — servidor, tools, log      │
└───────────────┬─────────────────────────┘
                │
        finoinc.db, na pasta de dados de apps do sistema
```

Algumas decisões que valem conhecer:

- **Dinheiro é `TEXT`, nunca float.** Os valores viram `Decimal` na leitura. Nenhum centavo
  evapora em ponto flutuante binário.
- **A deduplicação é `(conta, FITID, data, valor)`, não só o FITID.** Alguns bancos reusam
  um FITID em transações de fato diferentes — uma compra e o estorno dela, o IOF e o
  principal, as parcelas 3/12 e 4/12. Usar só o FITID descarta metade delas em
  silêncio.
- **As regras apontam para `key` da categoria, nunca para o nome.** É isso que deixa você
  renomear "Mercado" sem quebrar a classificação, e que faz um conjunto de regras funcionar
  em qualquer idioma.
- **Um teste de contrato garante que não sobra texto de interface sem uso.** Toda chave de um
  idioma precisa ser alcançável pelo código, ou o `cargo test` falha.
- **As migrations são só para frente e nunca inserem linhas.** Um banco novo é preenchido a
  partir dos dados do país, com os nomes das categorias no idioma que você escolher.

</details>

### Compile você mesmo

Pré-requisitos: [Rust](https://rustup.rs), [Node 22 (22.22+) ou 24](https://nodejs.org),
[pnpm](https://pnpm.io) e os [pré-requisitos do Tauri](https://tauri.app/start/prerequisites/) de cada sistema:

- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Windows:** Microsoft C++ Build Tools e WebView2 (já vem no Windows 10 e 11).
- **Linux (Debian/Ubuntu):**
  ```sh
  sudo apt install libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev \
    libayatana-appindicator3-dev librsvg2-dev
  ```

```sh
pnpm install
pnpm tauri dev      # desenvolvimento
pnpm tauri build    # os pacotes deste sistema, em src-tauri/target/release/bundle/

# build universal do macOS (Apple Silicon + Intel):
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm tauri build --target universal-apple-darwin
```

```sh
pnpm test        # frontend (vitest)
cargo test       # backend, dentro de src-tauri/
```

<br>

## 🤝 Como contribuir

O que mais ajuda hoje é **conferir um banco**, e não precisa programar:

- **[Confira o seu banco](CONTRIBUTING.md#conferindo-o-seu-banco).** Rode `pnpm bank:check` num extrato
  que você baixou. Ele é lido no seu computador, e o relatório não tem nomes, valores, datas nem números
  de conta.
- **[Acrescente um banco](CONTRIBUTING.md#acrescentando-um-banco).** Um arquivo JSON e um extrato
  inventado.
- **[Traga um país](CONTRIBUTING.md#acrescentando-um-país)** ou um [idioma](locales/README.md) (guia em
  inglês). Também é JSON.
- **Achou um problema ou tem uma ideia?** [Abra uma issue](https://github.com/MateusFonseK/finoinc/issues),
  em português mesmo.

Para mexer no código, o [guia de contribuição](CONTRIBUTING.md) tem o formato de commit, a arquitetura e
como sai uma versão.

<br>

## 📄 Licença

[MIT](LICENSE) © 2026 Mateus Fonseca

<div align="center">
<br>
<sub>Feito com carinho. 🌱</sub>
<br>
<sub>As telas usam dados fictícios.</sub>
</div>
