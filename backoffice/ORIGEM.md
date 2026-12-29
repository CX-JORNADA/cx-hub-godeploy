# Origem desta pasta

Cópia do backend do app GoDeploy `backoffice-hub` (id `0cfbc06e`, `https://backoffice-reenvio-reembolso.devgogroup.com`),
repositório local `C:\Users\Notebook\Documents\backoffice-hub`, commit `a689676` ("papéis editor e admin, o COD NFD
sempre editável e o cancelamento do caso aberto", publicado lá como versão 11 em 2026-11-23). A cópia veio do `40041c1`
(versão 7, 2026-11-11), e a v8 a v11 entraram em 2026-12-03 por mescla em 3 vias (`acesso.ts`, `config.ts`,
`edicoes.ts`, `rotas.ts`, `shared/tipos.ts` e `testes/api.test.ts`).

Desde 2026-12-03 (fila única), a tela do `backoffice-hub` encaminha a `/api` dela para este backend: o worker de lá
confere o login e a proteção de escrita e manda a chamada para `/api/backoffice`, com a `gdk_` deste app, o
`x-usuario-email` de quem está logado e o `x-backoffice-hub-token` (`servidor/cxhub.ts` de lá). As edições de lá entram
na fila deste app. A tela pode ainda virar uma página da Central de Tickets, que chamaria este backend do mesmo jeito.

O que veio (por `git archive 40041c1 servidor shared testes`):

- `servidor/` (20 arquivos): as rotas, as regras de edição, o SQL da gold + raw, o pedido e o catálogo do Data Mart, o
  lote para a DAG e a infraestrutura (banco, Airflow, cron, Slack). O lote, o Airflow, o cron e o Slack saíram depois
  (fila única, abaixo): quem os faz é a fila deste app (`servidor/` da raiz).
- `shared/` (4 arquivos): os campos editáveis, os itens do pedido, as marcas e os tipos da API.
- `testes/` (7 arquivos): os testes de lá, com o Data Mart num Postgres em WASM (PGlite).

O que não veio, porque aqui é só o backend: a tela (`src/`, `index.html`, `vite.config.ts`, `dist/`), o `worker.ts` de lá
(a cola está no `worker.ts` da raiz) e o `scripts/conferir-dist.mjs`.

As regras de negócio estão no `CLAUDE.md` e no `README.md` de lá, e continuam valendo como estão.

## Adaptações ao app cx-hub

- **Rotas em `/api/backoffice`** (`servidor/app.ts`). O `/api/solicitacoes` já é uma rota do CX Hub neste app. Por
  dentro, o caminho continua o de lá (`/api/backoffice/eu` vira `/api/eu`), então o resto do roteamento não mudou. O
  que não é do backoffice responde 404: não há tela para servir. O log mostra o caminho com o prefixo.
- **Tabelas com prefixo `bo_`** em todo SQL do `env.DB`. O banco é o mesmo da fila, que já tem `lotes` e `controle`.
- **Fila única** (decisão de 2026-11-11, esquema 2 do `env.DB`). Lá, a edição ia para uma fila e um lote próprios
  (`edicoes`, `lotes`, `servidor/lote.ts`, com cron a cada 10 min). Aqui ela é uma atualização da fila do app (a tabela
  `atualizacoes`, a mesma das que o CX Hub manda) e sobe no lote dela. Motivo: o caso que o CX Hub acabou de registrar
  ainda está na fila, antes da raw; com a edição na mesma fila, ele já se edita, e o lote leva a criação antes da
  alteração (se o caso está num lote em andamento, a edição espera o resultado dele). O que mudou:
  - `servidor/banco.ts`: o esquema 2 apaga `bo_edicoes` e `bo_lotes` e cria `bo_autoria` (quem fez cada edição e a
    conferência dela na raw). `bo_clientes` e `bo_controle` ficam. O esquema da fila é garantido antes;
  - `servidor/edicoes.ts`: salvar grava a autoria e enfileira a atualização (`servidor/fila.ts`). O que se aplica por
    cima da linha vem da fila: as atualizações do CX Hub pendentes ou no lote (autor `CX Hub`) e as edições do backoffice
    até a raw mostrá-las. `EdicaoVisivel` ganhou `doBackoffice`. Desfazer só vale para a edição do backoffice (a do CX
    Hub responde 403) e apaga a linha da fila;
  - `servidor/gold.ts` e `servidor/fila.ts`: o caso que ainda está na fila (pendente, enviado, ou gravado há menos de
    1 h e ainda fora da réplica) entra na consulta como uma "raw virtual" (`fila_raw`): o mesmo SQL das regras do dbt
    monta a linha, e filtro, busca, contagem e cursor valem para ela;
  - `servidor/conferencia.ts` (novo): a conferência na raw das edições gravadas (6 h, com aviso) e a limpeza da
    autoria. Roda como etapa da rodada da fila (`posRodada`, ligada no `worker.ts`). Lá, a conferência apagava a edição
    do `env.DB`; aqui só marca a autoria, e a fila apaga a linha 7 dias depois, como as dela;
  - saíram `servidor/lote.ts`, `airflow.ts`, `aviso.ts`, `cron.ts` e `cripto.ts`, a rota `POST /api/interno/lote` e,
    do `servidor/config.ts`, o Airflow, o Slack, o `LOTE_MAX` e a chave do cron;
  - `GET /api/estado` mostra as edições pela fila, a fila inteira, o lote e a rodada da fila;
  - o `dag_run_id` é o da fila (`cxhub_lote__…`). O `cxhub_backoffice__…` do lote próprio deixou de existir.
- **Quem chama** (`servidor/acesso.ts`). Lá só o navegador chamava, e o autor era o `x-godeploy-user-email` que o
  gateway põe. Aqui quem chama é sobretudo outro servidor (a Central de Tickets, com a `gdk_` deste app), e o gateway
  poria no cabeçalho o dono da chave. Por isso:
  - o autor é o `x-usuario-email` que quem chama manda, e só sem ele vale o e-mail do gateway;
  - fora do formato de e-mail, a chamada leva 400, em vez de cair no dono da chave em silêncio;
  - a proteção de escrita do navegador (`x-backoffice: 1` e a origem do app) vale só quando há `Origin`. O navegador
    sempre manda `Origin` em POST e DELETE; a chamada de servidor não manda e não carrega a sessão que a proteção
    defende.
- **O admin só pela tela do backoffice-hub** (`servidor/acesso.ts`, `config.ts`, `contexto.ts`, 2026-12-03). Lá, o
  e-mail vem do gateway e quem entra é a lista do app restrito. Aqui o autor é o `x-usuario-email`, que quem chama
  escolhe, e o login deste app deixa entrar qualquer pessoa do grupo: com o `EMAILS_ADMIN` valendo para todos, bastaria
  mandar o e-mail de um admin. Por isso o `papelDe` só dá admin na chamada com o `x-backoffice-hub-token` que confere
  (`BACKOFFICE_HUB_TOKEN`, 32 ou mais caracteres, comparado em tempo constante); o cabeçalho que veio e não confere
  leva 401, para o erro de configuração aparecer. O `Contexto` ganhou `pelaTela`.
- **A importação dos dados do cliente** (`servidor/importacao.ts`, `POST /api/backoffice/interno/clientes`,
  2026-12-03). Os dados do cliente que a tela de lá guardou no `env.DB` de lá (a tabela `clientes`, com o mesmo esquema
  da `bo_clientes`) vêm para cá pelo cron de lá, em páginas de 100, uma vez. Só com o token. A linha só substitui a
  daqui quando é mais nova (`atualizado_em`), e a inválida é recusada sozinha.
- **Motivos pela cache da rota dados** (`servidor/rotaDados.ts`): `usarFonteDaRotaDados`. No app, o corpo do
  `GET /api/v1/form-data` vem da cache do `env.DB` (`api/cacheDaRotaDados.ts`, renovada pelo cron a cada 5 min), a
  mesma que o formulário e o bot do CX Hub usam. Sem fonte, a busca é a de lá. A validação da lista e os 5 min em
  memória ficaram iguais.
- **O pedido da Gocreators** (`servidor/pedido.ts`, 2026-11-27, decisão do usuário). Lá, o `numeroDaLoja` só lia
  `SH<n>XX` e `#n`, e o caso `GC104306BB` ficava "fora do formato da loja", sem os itens. Aqui o GC vai pelo nome
  (`order_name`, com a marca e `created_at >= 2026-09-01`), porque o `order_number` dele é o interno da Shopify e os
  dígitos do GC são os de outro pedido da loja. O GC sem a sigla ganha a da loja. Teste novo em `testes/api.test.ts`; a
  fixture `pedidoShopify` de `testes/ambiente.ts` ganhou o `nome`.
- **As regras do dbt do PR #3262 do Airflow** (`servidor/raw.ts`, 2026-12-09). Não é adaptação ao app: é o dbt que
  mudou, e o `raw.ts` repete o dbt. O `cod_nfd` da linha remontada passa pela `rr_cod_nfd_numero` (só o número da NFD;
  o texto de situação vira `''`), aplicada por cima do valor escolhido, como a gold faz. O `statusExecucao` segue o
  `rr_status_execucao` novo (sem acento; "Realizado com pendência" e "No Prazo"). O `backoffice-hub` de lá não mudou.
  Testes em `testes/raw.test.ts` (as formas da macro, no PGlite).
- **O COD NFD só com o número** (`shared/campos.ts`, formato `nfd`, 2026-12-09, decisão do usuário). Lá o COD NFD era
  texto livre. Aqui o `numeroDaNfd` (a mesma macro, em TS) normaliza ("NF 12.345" vai como 12345) e recusa com 400 o
  texto de situação, a data e o valor, que a gold levaria à `situacao_nfd` e sumiriam da lista. A cópia do `campos.ts`
  na tela de lá ainda aceita texto: quem barra é o servidor daqui, com a mensagem. Testes em `testes/campos.test.ts`,
  `testes/api.test.ts` e `testes/raw.test.ts` (que confere o TS contra o SQL); os "NFD-1"/"NFD-9" dos testes viraram
  números.
- **As observações e a chave Pix decifradas** (`servidor/edicoes.ts`, `gold.ts`, `raw.ts`, `config.ts` e
  `shared/tipos.ts`, v45, 2026-12-11, decisão do usuário). Lá a gold não tinha texto livre. Aqui o CX Hub as manda à fila
  cifradas (veja `cxhub/ORIGEM.md`), e o detalhe do caso as devolve decifradas em `sigilo`, só com o
  `x-backoffice-hub-token` (o `pelaTela`, pelo mesmo motivo do admin) e só no caso do CX Hub:
  - `gold.ts`: `sqlDoSigilo` lê a cifra da raw (o último evento que trouxe o campo, na ordem do `raw.ts`, agora
    exportada como `ORDEM`), com o caso ainda na fila como raw virtual. Não lê a gold, para a cifra nova aparecer sem
    esperar o dbt, e a lista não muda;
  - `edicoes.ts`: `sigiloDoCaso` põe por cima as atualizações ainda na fila (menos a recusada), zera a chave Pix fora do
    reembolso e decifra; nunca lança, e o porquê vai em `sigilo.erro`. Nas `edicoes[]`, a cifra vira `(cifrado)`
    (`MARCA_DA_CIFRA`);
  - `config.ts`: a `CIFRA_CASO_KEY` (32 bytes em base64, a mesma do cliente da fila), conferida como os outros segredos;
  - `shared/tipos.ts`: `Sigilo`, `MARCA_DA_CIFRA` e `DetalheDoCaso.sigilo`. A tela de lá ganha os dois campos no drawer.
  Testes em `testes/sigilo.test.ts` (o SQL no PGlite, a tela e a chamada sem token, a fila por cima, o vazio, a chave
  ausente e a de outra chave).
- **O admin muda o status e a data do reenvio do Cosmos** (`servidor/edicoes.ts`, 2026-12-15, decisão do usuário). Lá,
  nem o admin os mudava (o `DO_COSMOS`, decisão de 23/11): eles vêm do Cosmos. Aqui o admin edita todos os campos
  também nesse reenvio, e o `comoAdmin` avisa que o Cosmos não muda e que o Metabase pode voltar a mostrar os de lá (o
  dbt tira do `-R-n` o status e a data; o Cancelado fica). O editor segue só com o COD NFD, e o `cancelavel` segue falso
  no Cosmos. O `porQueNao` perdeu o caso do Cosmos, que não acontece mais (o editor tem `bloqueio` nele). A tela de lá
  lê os `campos` da resposta, então não muda. Teste em `testes/api.test.ts`.
- **A marca da lista aceita o final do pedido** (`shared/marcas.ts`, `servidor/rotas.ts`, v59, 2026-12-21, pedido do
  usuário). Lá o `marca` da lista só aceitava a sigla da gold, e `marca=DN` (o final de SH433192DN, da Denavita, que na
  gold é DV) levava "Marca desconhecida: DN". Aqui o `siglaDoFiltro` aceita também DN, KS e LC, os finais de pedido que
  não são a sigla (Denavita DV, Kokeshi KO, Lescent LE), sem diferenciar maiúsculas. O que não é nenhum dos dois segue
  com o 400. Teste em `testes/api.test.ts`.
- **A BN Cachos** (`shared/marcas.ts`, `servidor/raw.ts`, `servidor/pedido.ts`, 2026-12-22, decisão do usuário). A
  11ª marca, como a Gobeaute: sigla `BN` na gold (é também o final do pedido, `SH{n}BN`), nome "BN Cachos" e ERP Bling
  na raw remontada, as mesmas regras pedidas ao dbt junto com a DAG. Diferente da Gobeaute, ela está no Data Mart: o
  pedido do drawer vem da loja `bn_cachos` (`LOJA_DA_SIGLA`). Teste em `testes/api.test.ts` (o filtro `BN`).
- **Os dados protegidos e o motivo do atraso, para os robôs do reenvio da Ápice** (2026-12-24, decisão do usuário):
  - `acesso.ts`, `config.ts`, `contexto.ts` e `app.ts`: o `x-backoffice-dados-token` (`BACKOFFICE_DADOS_TOKEN`) liga o
    `veDados`, que a tela também tem. O `sigilo` passa a depender dele, e o `cliente` também: lá, qualquer chamada o lia
    e o editava, e aqui o login deixa entrar qualquer pessoa do grupo. O admin e a importação seguem só com o `pelaTela`;
  - `clientes.ts` (novo): o `lerCliente` e o `salvarCliente` saíram do `edicoes.ts` e da `importacao.ts`. Cada coluna do
    `bo_clientes` guarda a cifra (a linha antiga, em claro, ainda se lê), e a linha sai em 60 dias (`conferencia.ts`).
    Lá, os dados ficavam em claro e de vez. O `guardaDoEnderecoNoBanco` recebe o endereço do registro da Ápice;
  - `shared/campos.ts`, `shared/tipos.ts` e `raw.ts`: o `motivo_atraso` se edita e aparece na lista. A tela de lá ganhou o
    mesmo campo e a coluna.
  Testes em `testes/dados.test.ts`.
- **A integração no reenvio da Ápice** (`shared/tipos.ts`, `shared/campos.ts`, `servidor/acesso.ts`, `servidor/rotas.ts` e
  `servidor/edicoes.ts`, v68, 2026-12-28, decisão do usuário). Lá só há editor e admin; aqui o `quemEdita` separa a chamada
  com o `x-backoffice-dados-token`, que no reenvio da Ápice passa a trava dos 30 dias, muda o status do Realizado e grava o
  `valor` (desde 2026-12-29, até 5% acima do total do pedido). O rótulo do campo virou "Valor", porque ele também vale no
  reenvio. Testes em `testes/dados.test.ts`.

## Testes

- `testes/ambiente.ts`:
  - o `node:sqlite` vem pelo `createRequire`, como no `testes/ambiente.ts` da raiz, porque o `@types/node` deste repo (20)
    não tem os tipos dele;
  - o `chamar` leva o caminho de lá (`/api/...`) para `/api/backoffice/...`;
  - a fila do app roda no mesmo banco: o `cron()` é a rodada dela (`POST /api/v1/interno/lote`, com o token e a etapa do
    backoffice ligada como no `worker.ts`), o `fila()` chama a fila como o CX Hub, e o `edicoes()` lê as edições pela
    fila com a autoria;
  - a DAG falsa grava também os casos do conf na raw;
  - o `chamar` manda o `x-backoffice-hub-token` (o `TOKEN_DA_TELA`, também nos segredos), como a tela de lá chega aqui;
    `semTela` tira o token (a Central, em que ninguém é admin).
- `testes/api.test.ts`:
  - "o que não é /api é a tela" virou "o que não é rota do backoffice é 404";
  - o teste da proteção de escrita manda `Origin`, e ganhou o caso da chamada de servidor, que passa.
- `testes/lote.test.ts`: reescrito sobre a rodada da fila (o `dag_run_id`, o conf com `casos` e `atualizacoes`, a
  conferência em `backoffice`), com os casos novos: o caso que ainda está na fila aparece, se edita e sobe no mesmo
  lote, depois do caso; o caso recusado pela DAG sai da lista e recusa a edição; a atualização do CX Hub aparece por
  cima e não se desfaz aqui (403); as duas sobem na ordem do `atualizado_em`. Com a v11, o caso que o CX Hub cancelou
  ainda edita o COD NFD (e só ele).
- Novo: `testes/cxhub.test.ts`. Cobre o prefixo, o autor pelo `x-usuario-email` (precedência, minúsculas e 400), os
  motivos pela fonte de fora, o admin só com o token (sem ele, o mesmo e-mail é editor; token errado ou app sem o
  segredo, 401; token curto ignorado) e a importação dos clientes (403 sem o token, a mais nova vence, repetir é
  seguro, a linha inválida recusada sozinha e sem o valor, e o cliente importado aparece no detalhe).
- Novo, na raiz: `testes/backoffice.test.ts`. Cobre o backoffice pelo `worker.fetch`, a etapa dele na rodada da fila,
  as tabelas `bo_*` convivendo com as da fila e a subida do banco da v9 para o esquema 2.

## O que o app de origem fazia e este backend ainda não faz

- **A tela.** Continua no `backoffice-hub` (os assets de lá), que encaminha a `/api` para cá. Pode virar uma página da
  Central de Tickets.
- **O cron do lote** não é mais preciso aqui: o da fila (`POST /api/v1/interno/lote`, `*/10 * * * *`) leva as edições e
  roda a conferência. O de lá (`2tr8d04x0j3z`, `*/10` em `POST /api/interno/lote`) continua enquanto o app existir:
  leva à DAG o que sobrou na fila própria de lá (vazia a partir da fila única) e manda para cá os dados do cliente.
  Sem os segredos do cx-hub, a tela de lá volta a usar a fila própria (a v11), e é esse cron que a leva à DAG.
- **Os dados que estão no `env.DB` de lá:**
  - os **dados do cliente** dos reenvios (`clientes`): vêm para cá pela importação, uma vez;
  - as **edições recusadas** de lá (ficam 7 dias para quem editou ver o motivo): não vêm. Com a tela encaminhada, elas
    deixam de aparecer.

## Atualizar a partir do backoffice-hub

Se o app de origem mudar antes de sair do ar, regere a cópia com `git archive <commit> servidor shared testes` numa pasta
vazia e faça a mescla em 3 vias (`git merge-file`), como no `cxhub/ORIGEM.md`, refazendo as adaptações acima.
