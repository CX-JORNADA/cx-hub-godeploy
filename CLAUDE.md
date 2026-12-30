# CX Hub no GoDeploy (app `cx-hub`)

Este repositório é o código do app GoDeploy `cx-hub` (id `66edd698`, https://cx-hub.devgogroup.com, visibilidade
`authenticated`). É um Cloudflare Worker com estas partes:

| Caminho | O que é | Código |
|---|---|---|
| `/api/v1/*` | A fila de registro. Guarda casos e atualizações do CX Hub no `env.DB` e manda tudo em lote ao Airflow. | `servidor/` (código deste app) |
| `/api/backoffice/*` | O backoffice de reenvio e reembolso: a lista da gold + raw (+ os casos ainda na fila) e as edições, que sobem no lote da fila. A tela do app `backoffice-hub` encaminha a `/api` dela para cá | `backoffice/` (cópia do app `backoffice-hub`, v11) |
| `/api/interno/rota-dados` | A rodada do cron que renova a cache da rota dados no `env.DB` e, em segundo plano, a cópia do catálogo das marcas sem Cosmos | `api/cacheDaRotaDados.ts` + `api/cacheDoCatalogo.ts` |
| `/api/saude` | A saúde de cada função, para o Monitor da Black | `api/saude/` |
| `/api/*` (o resto) | As 23 rotas que o CX Hub tinha na Vercel, nos mesmos caminhos, métodos e corpos | `cxhub/` (cópia do CX Hub) + `api/` (cola com o Worker) |
| `/docs` | A página da API para quem integra | `api/docs.ts` + `api/docsRotas.ts` |

O CX Hub (o site, a tela) continua no repositório `rpaiagogroup/cx-hub`. Lá estão as regras de negócio das rotas (o
`CLAUDE.md` e os ADRs de lá). Este repositório (`CX-JORNADA/cx-hub-godeploy` no GitHub) registra o que foi
publicado no GoDeploy.

## Mapa

- `worker.ts`: a entrada. Manda `/docs` para `api/docs.ts`, `/api/saude` para `api/saude/rota.ts`, `/api/v1/*` para
  `servidor/app.ts` e o resto para `api/roteador.ts`. Põe o medidor da saúde na frente do `fetch` global e grava o que
  cada requisição anotou para a saúde.
- `servidor/`: a fila. `validacao.ts` (o que entra), `fila.ts` (as rotas), `lote.ts` (a rodada do cron), `airflow.ts`,
  `cron.ts` (quem pode chamar o lote), `aviso.ts` (o Slack) e `config.ts` (os segredos).
- `cxhub/`: a cópia do backend do CX Hub. A origem está em `cxhub/ORIGEM.md` (o commit, o que foi adaptado à mão e por
  quê, e o roteiro para atualizar).
- `backoffice/`: a cópia do backend do app `backoffice-hub` (`servidor/`, `shared/`, `testes/`). A origem, as
  adaptações e o que ainda falta estão em `backoffice/ORIGEM.md`. Usa o mesmo `env.DB` da fila, com as tabelas `bo_*`
  dele; o Airflow, o cron e o Slack são os da fila (fila única). `backoffice/servidor/fila.ts` é o que fala com a fila,
  `conferencia.ts` é a etapa dele na rodada do cron da fila, e `importacao.ts` recebe os dados do cliente que o
  `backoffice-hub` guardou no `env.DB` de lá.
- `api/cacheDaRotaDados.ts`: a cache das listas da rota dados no `env.DB` e a rota do cron que a renova.
- `api/cacheDoCatalogo.ts`: a cópia do catálogo das marcas sem Cosmos no `env.DB` (a guarda que o `catalogoServer` usa)
  e a rodada que a renova, no `waitUntil` do cron da rota dados.
- `api/cacheDaCotacao.ts`: a memória da cotação do bot no `env.DB` (a resposta do site da Gobeaute por marca e CEP,
  3 dias), a guarda que o `cotacaoServer` usa.
- `api/conferenciaDoCosmos.ts`: o "a conferir" dos reenvios da tela resolvido no Cosmos, no `waitUntil` do cron do lote.
- `api/erpDoCosmos.ts`: o reenvio que o Cosmos criou e o ERP recusou, conferido no Cosmos no `waitUntil` do cron do
  lote (`ERP_DO_COSMOS`; as regras em `cxhub/shared/lib/cosmos/erpDoReenvio.ts`).
- `api/esperaDeSaldo.ts`: o reenvio que espera saldo no Cosmos (`esperaDeSaldo`), guardado no `env.DB` e tentado de
  novo no `waitUntil` do cron do lote (as regras e os textos em `cxhub/modules/reenvios/actions/esperaDeSaldo.ts`).
- `api/linhasPendentes.ts`: a linha da planilha que falhou na hora, guardada cifrada no `env.DB` e gravada de novo no
  `waitUntil` do cron do lote (`LINHAS_PENDENTES`; as regras em `cxhub/shared/lib/sheets/linhaPendente.ts`), e a guarda
  que a `GET /api/planilha/linha` lê.
- `api/saude/`: a `/api/saude`. `regras.ts` (puro: o catálogo, os desfechos e os níveis), `registro.ts` (anotar e
  gravar), `medidor.ts` (o envoltório do `fetch`), `pontos.ts` (os pontos de registro das rotas) e `rota.ts`.
- `api/`: a cola com o Worker. `roteador.ts` (as 23 rotas), `next-server.ts` (o pouco do Next que as rotas usam),
  `ambiente.ts` (o `process.env` montado dos segredos), `filaNoWorker.ts` (as rotas falam com a fila sem rede) e a
  página `/docs`.
- `testes/`: os testes da fila, da cola e da página. `cxhub/__tests__`: os testes portados do CX Hub.
- `ferramentas/`: `portar-do-cxhub.mjs` (gera a cópia do CX Hub) e `workerd/conferir.mjs` (roda o Worker empacotado no
  workerd).
- `docs/api.md`: a referência técnica para quem mantém o app. `.env.example`: todos os segredos, com o motivo de cada um.

## Regras de negócio

### A fila (`/api/v1`)

- **Tipos:** `REENVIO`, `REEMBOLSO` e `CANCELAMENTO`.
- **Marcas:** a única lista é `MARCAS`, em `servidor/validacao.ts`. São as 6 do Cosmos (lescent, kokeshi, bysamia, aua,
  barbours, rituaria), as 3 sem Cosmos (apice, yenzah, denavita: ADR-013 do CX Hub), `gobeaute`, o site multimarca, que
  é registrado como marca própria (ADR-014), e `bncachos`, a BN Cachos (2026-12-22, como a Gobeaute). Marca nova entra
  ali, ou a fila recusa o caso; e entra antes na lista `MARCAS` da DAG e no dbt (a sigla da gold), porque um item com
  marca fora do contrato da DAG falha o run inteiro sem retry.
- **Entrada:** cada chamada aceita de 1 a 10 itens, e um item inválido recusa a chamada inteira. O `id_solicitacao`
  segue `^[A-Za-z0-9-]{1,64}$`. Na atualização, o `id_atualizacao` é um UUID e o `atualizado_em` precisa ter fuso.
- **Observações e chave Pix só cifradas (decisão de 2026-12-09, PR #3262 do Airflow):** a fila recusa (400)
  `observacoes` e `chave_pix` em claro e a `observacoes_cifradas`/`chave_pix_cifrada` fora de `v1.<base64url>`
  (AES-256-GCM, tetos de 20 mil e 1000), com a régua da DAG e sem o valor na mensagem (`servidor/validacao.ts`). Barra
  na entrada porque o `conf` do run fica no `dag_run` e na UI do Airflow: a recusa da DAG chega tarde.
- **O app cifra os dois (v45, decisão de 2026-12-11):** as observações (reenvio, reembolso, cancelamento e o `notes` do
  `refund/update`) e a chave Pix do reembolso vão à fila cifradas com a `CIFRA_CASO_KEY` (`servidor/cifra.ts`, WebCrypto).
  A cifra mora num ponto só, o cliente da fila (`semTextoEmClaro` em `cxhub/shared/lib/fila/client.ts`), antes do
  contrato e do log: os montadores do caso põem o texto em claro, e nenhuma rota cifra por conta própria. Sem a chave,
  os dois ficam fora da fila (nunca em claro) e o resto do caso vai. Só com `PLANILHAS=on` a planilha fica com o
  texto; desligada (o padrão desde 2026-12-11), a fila cifrada é o único lugar dele. Só este app
  decifra, e só para quem manda um dos tokens do backoffice (`sigilo`, abaixo). Perder ou trocar a chave deixa ilegíveis as cifras
  já gravadas: troca de chave pede plano antes.
- **Escrita idempotente:** um `INSERT … ON CONFLICT DO NOTHING` por chamada. Repetir o mesmo id não duplica nem
  sobrescreve, e uma falha no meio não deixa metade gravada. Por isso o 503 da fila diz "repetir é seguro".
- **Lote:** o cron do GoDeploy chama `POST /api/v1/interno/lote` a cada 10 min (era 20 até a v9). Cada rodada:
  1. trata **um** lote por vez, de até `LOTE_MAX` itens (padrão 200), com os casos pendentes antes das atualizações;
  2. dispara a DAG `gobeaute_reenvio_reembolso_etl` com `dag_run_id = cxhub_lote__<aaaammddThhmmss>`;
  3. lê o resultado de cada item no XCom da task `gravar`;
  4. se o run falhou sem XCom, recoloca-o uma vez;
  5. não dispara lote vazio nem com a DAG pausada;
  6. uma vez por hora, apaga o que foi gravado ou recusado há mais de 7 dias;
  7. roda a etapa do backoffice (`posRodada`): a conferência das edições gravadas na raw;
  8. manda um único aviso no Slack com o que a rodada encontrou.
- **Fila única (decisão de 2026-11-11):** as edições do backoffice são atualizações desta fila, na mesma tabela das do
  CX Hub. O caso recém-chegado já se edita, e o lote leva a criação antes da alteração (a atualização de um caso que
  está num lote em andamento espera o resultado dele; a de um caso recusado é recusada).
- **Por que os passos são gravados um a um:** o lote passa por montando → disparado → terminado, cada passo gravado. Se
  uma rodada cair no meio, a seguinte retoma com o mesmo `dag_run_id` (o 409 do Airflow vale como "disparado").
- **Quem pode chamar o lote:** o cron do GoDeploy assina com `X-Godeploy-Cron`. O `servidor/cron.ts` foi escrito
  quando a plataforma não documentava a assinatura: ele tenta esquemas adivinhados, e nenhum confere (o log diz
  "nenhum esquema conferiu"). Por isso valem três travas: o formato exato do cabeçalho, o `t` a menos de 5 min do
  relógio e no máximo uma rodada a cada 30 s. À mão, a chamada usa o `x-cxhub-fila-token`.
- **O esquema documentado** (na descrição da ferramenta `createCronJob`, vista em 2026-11-12) é o HMAC-SHA256 de
  `JSON.stringify(["v1", appId, MÉTODO, url.pathname, t])`, com `t` como número e `appId` = `cx-hub` (o primeiro rótulo
  do host). A chave são os bytes UTF-8 da `GODEPLOY_CRON_KEY`. Conferir por ele ainda não foi feito: pede uma versão
  nova.
- **Airflow em http:** o Airflow de produção só responde em http (decisão de 18/09/2026), então o app aceita http.

### As rotas do CX Hub

O contrato é o da Vercel: os mesmos caminhos, métodos, corpos e respostas de sucesso. As regras que pesam para quem chama:

- **200 com `code` de erro** (`SHEETS_ERROR`, `UNKNOWN_ERROR`) quer dizer "registrado, não repita". Os chamadores
  dependem disso.
- **`testMode: true`** não grava nada. É o jeito de ensaiar, porque o `COSMOS_RESEND_SIMULADO` da Vercel não vale aqui:
  este app é a produção.
- **Duplicatas:** o `/api/sheets/append` e o `/api/refund/submit` bloqueiam a mesma solicitação dentro de 24 h.
- **Editar o reembolso finalizado e o status (`/api/refund/update`, decisão do usuário de 2026-12-15):**
  - nada trava a edição: o reembolso Realizado ou Cancelado (e o Realizado da planilha, com `PLANILHAS=on`) se edita
    como o aberto. O `cancel` e o `complete` seguem com as travas deles;
  - o `changes.status` (Realizado, Cancelado ou Pendente) só vai à fila quando muda o do caso, com o que a ação dele
    levaria: o Realizado do `complete` (a data de hoje e o agente), o Cancelado do `cancel` (o agente), e o Pendente com
    a data apagada. Sozinho e igual ao do caso, responde `200 NO_CHANGE`;
  - a rota não tem papel de admin: basta o token do Cosmos da marca. O Realizado que volta a Pendente pode ser pago de
    novo, e a rota não avisa ninguém.
- **Planilhas desligadas (decisão de 2026-12-11):** as agentes deixaram de usar as planilhas, e o registro termina na
  fila em toda marca, como na Gobeaute. Nenhuma planilha é lida nem gravada, e nenhum erro de planilha volta
  (`SHEET_WRITE_FAILED`, `SHEET_ROW_NOT_FOUND`, `SHEET_READ_FAILED`, nem os avisos). `PLANILHAS=on` religa a regra de
  antes (ADR-010: a linha na planilha da marca junto com a fila) sem deploy, e o código fica dormente até sair numa
  versão própria. Cada ponto que mexe em planilha pergunta `planilhasLigadas() && temPlanilha(marca)`. Os códigos
  `SHEETS_ERROR` e `SUCCESS_SHEETS_ONLY` ficam: são contrato com a Central e o Typebot.
- **A linha da planilha que falhou é gravada de novo (`LINHAS_PENDENTES`, decisão do usuário de 2026-12-16, v56):**
  - com `PLANILHAS=on`, a linha que não entrou na hora (quase sempre o 429 da cota de leitura do Google, que é por
    minuto) vai inteira, cifrada com a `CIFRA_CASO_KEY`, à tabela `linhas_pendentes`, e o cron do lote a grava de novo
    com o mesmo `gravarLinhaNaPlanilha`, que confere antes de anexar (repetir nunca duplica): 1 min depois, e então
    10, 20, 40, 80 min e de 2 em 2 h, por 3 dias. Depois disso, a linha vai inteira ao log e o aviso sai, como antes;
  - a resposta segue `SHEETS_ERROR` + `SHEET_WRITE_FAILED` (contrato); só o texto diz que a linha vai sozinha. O aviso
    no Slack só sai quando a rodada desiste;
  - não guarda a linha sem as fórmulas (ela está na planilha), a da fila que recusou o caso (a resposta manda repetir),
    nem nada sem a chave: aí vale o de antes. O caso que recebe um Cancelado depois da falha não ganha a linha (`fora`);
  - `GET /api/planilha/linha?idSolicitacao=` (só a `gdk_`) lê a tabela, nunca a planilha: `pendente`, `gravada` (com a
    hora e o número da linha), `desistiu`, `fora` ou `sem_registro`. É por ela que o extravios-gobeaute avisa
    "Resolvido" no alerta "precisa de conferência";
  - `LINHAS_PENDENTES=off` volta ao de antes sem deploy.
- **A "Data de Execução" do reenvio que entra Realizado (decisão de 2026-12-14):** com as planilhas ligadas, nas 6
  marcas do Cosmos, a linha que entra Realizado leva o dia do reenvio na coluna (`buildResendRow`, só pelo sucesso do
  `processResend`). As outras linhas deixam a célula para a operação. Até 08/12, quem a preenchia era um Apps Script da
  operação, que parou. No mesmo dia, a Lescent e a Auá deixaram o layout do n8n pelo cabeçalho de produção (o
  "Automação" e os comentários caíam em colunas da operação): não volte à paridade com o n8n nelas.
- **Marcas sem Cosmos:** Ápice, Yenzah e Denavita leem a Shopify pelo gateway, que só enxerga os últimos 60 dias. A
  Gobeaute registra só na fila. As marcas que o bot aceita vêm da rota dados (ADR-015).
- **A BN Cachos (`bncachos`, decisão do usuário de 2026-12-22):** entra como a Gobeaute: sem Cosmos, sem planilha e
  sem a conferência no Data Mart. O reembolso é só registrado (a operação executa); o reenvio, desde 2026-12-30, sai no
  Bling pelo bling-resender, como na Denavita e na Gobeaute (`MARCAS_NO_BLING`, `REENVIO_NO_BLING=on`). O pedido é `SH{n}BN`, do gateway (loja `bncachos`) e do Data Mart (`bn_cachos`, com sublinhado: a fila recusa essa grafia). O
  CD é sempre ES, o ERP é Bling e a sigla da gold é `BN`. Está no Data Mart, então a trava do chargeback vale para ela.
  O bot só a aceita quando a rota dados a lista.
- **A NF nunca impede o registro (decisão do usuário de 2026-12-17: "o banco de dados precisa ser a Shopify"):** o
  pedido existe porque está na Shopify. O reenvio e o reembolso sem NF de venda (a NF `ausente` da conferência no Data
  Mart, na Ápice, na Yenzah e na Denavita, e o reembolso GC sem NF em toda marca) são registrados com a NF que veio,
  vazia inclusive, e a nota `[SEM NF DE VENDA: PEDIDO NÃO FATURADO]` (`NOTA_DO_PEDIDO_SEM_NF`). Não volte a recusar
  por falta de NF: o `422` "não tem NF de venda" e o `ORDER_NOT_INVOICED` saíram. Ficam o reembolso com a NF "0" do
  pedido cancelado antes de faturar e as recusas por fraude e por chargeback, que não são trava de NF.
- **O responsável padrão da Ápice (`RESPONSAVEL_PADRAO`, decisão do usuário de 2026-12-22):** o reenvio e o reembolso da
  Ápice nascem Pendente com o "Grok Bot" (a automação da Ivna, que os trata logo depois do registro) de responsável da
  execução: na fila, numa atualização logo depois do caso (só com o caso aceito), e, com `PLANILHAS=on`, no Status do
  Reenvio e no Responsável Reenvio, ou no Reembolso Feito e no Responsável Reembolso (AF e AG, no mesmo `batchUpdate`
  das fórmulas). O "Responsável :" de quem pediu e o CANCELAMENTO do reembolso do Bot não mudam. A marca, o nome e as
  colunas moram em `cxhub/shared/lib/execucaoPadrao.ts`. O Grok Bot usa o "Pendente" com o nome dele para marcar a
  linha que pegou; se a automação não tratar a linha que já nasce assim, `RESPONSAVEL_PADRAO=off` volta ao de antes
  sem deploy.
- **Nenhuma chave da Shopify (decisão de 2026-11-17):** o app não usa token de loja. No `/api/shopify/orders`, o pedido
  de **toda** marca, inclusive as 6 do Cosmos, vem pelo gateway da Shopify, com o nome da marca na URL, e o Data Mart de
  reserva para o que passa de 60 dias. Não volte a pôr `SHOPIFY_TOKEN_*` nem chamada a `*.myshopify.com`. No Cosmos e no
  bot, as marcas do Cosmos continuam no Cosmos.
- **Um gateway por serviço (decisão de 2026-11-23):** o integrations-gateway (`INTEGRATIONS_GATEWAY_URL`, `_READ_KEY` e
  `_WRITE_KEY`) foi descontinuado. A Shopify usa a `SHOPIFY_GATEWAY_URL` e a `SHOPIFY_GATEWAY_KEY`; a Intelipost ao vivo,
  a `INTELIPOST_GATEWAY_URL` e a `INTELIPOST_GATEWAY_KEY` (`acessoAoGateway`, em `cxhub/shared/lib/shopify/gateway.ts`).
  A URL vale com ou sem o `/shopify` ou o `/intelipost` no fim, só em https, e **não tem padrão no código**: sem ela, o
  serviço fica desligado, como sem a chave. Não volte a ler as `INTEGRATIONS_GATEWAY_*`. O gateway é o GoAccess
  (`https://api.gogroup.cc/v1`): a Shopify é `POST {base}/{marca}`, **sem `/graphql`** (com ele, 400: foi o defeito da
  v21), e a Intelipost é `GET {base}/{marca}/{caminho da API}`, com a conta antiga só se o gateway não conhecer a marca.
- **Bot de reenvio (`/api/reenvio/bot`):**
  - pede a `gdk_` **e** o `x-bot-secret`. O login do GoDeploy deixa entrar qualquer pessoa do grupo, e esta rota cria
    pedido no Cosmos;
  - falha fechada: sem `BOT_RESEND_SECRET` cadastrado, responde 503 para tudo;
  - os valores do `reason` são contrato com o Typebot, que decide a resposta à cliente por eles. Não renomeie;
  - organiza o trabalho para caber em 150 s;
  - `BOT_RESEND_EXECUTE=off` desliga a execução no Cosmos sem deploy, e a linha continua sendo registrada;
  - **a cotação (`COTACAO_NO_BOT`, decisões de 2026-12-08, 2026-12-10 e 2026-12-28):** antes do Cosmos, o frete é
    cotado para o CEP de entrega na Intelipost e na API de cotação do site da Gobeaute (a do checkout), ao mesmo tempo:
    `cxhub/shared/lib/cotacao/`, com a `COTACAO_GOBEAUTE_API_KEY` e as `INTELIPOST_GATEWAY_*`. Em `simular` só vai ao log; em `ligado`:
    - a original dos Correios (Sedex ou PAC) fica sempre, sem cotar (decisão do usuário);
    - a original que uma das duas trouxe segue; a que nenhuma trouxe é trocada, com a anotação nos comentários;
    - nenhuma opção usável registra sem automação (`CARRIER_NO_COVERAGE`), e as duas sem resposta voltam
      `424 CARRIER_QUOTE_UNAVAILABLE`, sem gravar nada;
    - a resposta do site vale 3 dias por marca e CEP no `env.DB` (`api/cacheDaCotacao.ts`); a sem nenhuma opção
      não vale da memória (o site é perguntado de novo, 2026-12-24), e o "sem resposta" nunca é
      guardado. Não ligue antes de saber como o Typebot trata o 424;
  - **a Intelipost e o site juntos (decisão do usuário de 2026-12-28):** sempre os dois, sem secret para escolher (o
    usuário recusou um). O motivo: em 24/12, 14 de 580 reenvios de J&T foram trocados, porque o site só traz a melhor
    opção de cada modalidade:
    - a pedida fica se a Intelipost a cotou **ou** o site a trouxe, mesmo mais cara. Faltar numa lista (a do site ou a da
      conta) nunca prova que ela não atende: só a pergunta à Intelipost pelo id dela, junto com a ausência no site;
    - a troca é pelo menor **custo da Intelipost**. O preço do site é o frete da cliente: nunca compare um com o outro. A
      opção sem custo fica no fim, pelo prazo;
    - a Intelipost falhou: vale o site (a troca pelo menor frete dele), com a falha na saúde. As duas falharam: 424;
    - a `INTELIPOST_GATEWAY_KEY` precisa poder escrever (`quote_by_product` é POST), e o limite é de 10 consultas a cada
      10 s;
    - `reshipment.carrier.fixa: true` nunca troca (sem cobertura, `CARRIER_NO_COVERAGE` sem gravar nada) e
      `carrier.vetadas` nunca são a troca. O valor torto leva 400, de propósito;
  - **o extravios-gobeaute na cotação (decisão de 2026-12-08):** com `"retryNoCoverage": true` no corpo (só o booleano,
    como o `crossDedup`), o "nenhuma atende" responde `200 CARRIER_NO_COVERAGE` sem gravar nada, sem aviso e neutro na
    saúde, e quem chama tenta de novo depois. Sempre que a cotação roda antes da resposta (`ligado`, ou o `testMode`),
    a decisão volta no `cotacao` da resposta (no sucesso, no registro sem automação e no 424; no `testMode`, também no
    `apiPreview.cotacao`), sem o CEP nem a chave. O Typebot e a tela não mandam o campo: para eles nada muda.
- **Transportadora desativada (`SERVICOS_DESATIVADOS`, decisão de 2026-12-08):** a DiasLog SP (`EXPRESSO_DIASLOG_SP` e
  `NORMAL_DIASLOG_SP`, id 21196) não leva mais reenvio, porque o CD SP fechou em 03/2026. A lista mora em
  `cxhub/shared/lib/servicosDesativados.ts`, e serviço novo a desativar entra ali, com a data e o motivo:
  - **na porta do Cosmos (`processResend`)**, das 6 marcas do Cosmos, o reenvio com ela é registrado sem automação,
    com o motivo nos comentários e `reason: CARRIER_DISABLED` (sem aviso), e o Cosmos nunca o recebe;
  - **na cotação**, ela nunca é escolhida (a opção do site com ela fica de fora): a original desativada vai à troca
    (`porque: 'desativada'`);
  - **no bot**, "Diaslog", "Dias Log" e "DiasLog SP" nunca viram a SP. Com o serviço do pedido, vale o dele; sem ele,
    a cotação decide (decisão do usuário: "vai para a cotação");
  - cada reenvio barrado escreve no log `[Serviço desativado] <marca> <pedido>: <serviço> barrado → <destino>`, sem
    CEP. A chave `'Diaslog'` do `CARRIER_MAP` fica só para reconhecer o nome: tire-a quando a linha sumir do log;
  - **a Logan (`LOGAN_EXPRESS`)** ficou na lista de 14 a 24/12/2026 e saiu: voltou a coletar na Unilog em 17/12. Quando
    uma transportadora voltar, tire-a daqui: com ela barrada, o CEP em que só ela atende vira `CARRIER_NO_COVERAGE`;
  - **a Loggi (`LOGGI_STANDARD`, decisão de 2026-12-23)** não coleta mais na Estoca e vale para toda marca. **Na Ápice**,
    que só é registrada, o bot que pede a Loggi (ou não manda nome num pedido dela) passa pela cotação do site, e a linha
    vai com a opção de menor frete. Sem opção, sem resposta, sem o pedido ou sem `COTACAO_NO_BOT=ligado`, vai com
    "Correios Sedex", sem 424. É o único caso em que a cotação roda na Ápice: transportadora ativa segue como veio;
  - a resposta guardada da cotação (3 dias) também perde o serviço desativado ao ser relida, porque a
    `leituraDaCotacao` só filtra a resposta nova.
- **A falha da tela registrada (`REGISTRAR_FALHA_DA_TELA=on`, decisões de 2026-11-27 e 2026-12-07):**
  - só nas 6 marcas do Cosmos no reenvio, e fora da Ápice no reembolso: nas outras, a falha volta sem registro. A falta
    de saldo (`OUT_OF_STOCK`) também volta sem registro (decisão de 2026-12-15);
  - a nova tentativa reaproveita o caso e a linha da que falhou, pelo `idSolicitacao` ou, sem ele, pelo pedido (o caso
    sem execução mais recente dele nas últimas 24 h, `tentativaSemExecucao`). Sem isso, cada formulário novo deixava
    uma linha morta na planilha;
  - a tela espera o Cosmos 40 s e, depois do `POST /resend` sem resposta, pergunta mais 20 s se o reenvio apareceu;
  - o "a conferir" (Pendente com "CX Hub") o cron do lote resolve no Cosmos: achou o reenvio, Realizado; sem ele 1 h
    depois, não realizado (`api/conferenciaDoCosmos.ts`).
- **O reenvio travado no ERP do Cosmos (`ERP_DO_COSMOS`, decisão de 2026-12-15, `simular` por padrão):**
  - o `POST /resend` só cria o `-R-n`; o Cosmos o leva ao ERP no job de 10 em 10 min, e é lá que ele trava
    (`erp_status = integration_error`, o texto no `invoice_error`): sem saldo no CD roteado, produto sem variante na
    Shopify do Cosmos, desconto negativo, telefone em branco. Sem NF nem rastreio, a gold o mostrava "Realizado
    (automação)", porque o dbt casa o `-R-n` sem olhar o ERP. Em 15/12 eram 58 travados, 12 do CX Hub;
  - **a trava (com `on`):** o pedido com um reenvio travado e não cancelado, de qualquer idade, não ganha outro
    (`reenvioRecenteNoCosmos` devolve `travado`): a tela recebe `API_ERROR` com o reenvio e o motivo, e o bot registra
    sem automação com `ERP_REFUSED`. Nenhum `reason` novo para o Typebot;
  - **sem saldo, para quem não pede a espera, não vai à planilha nem ao Metabase (decisão do usuário, 2026-12-15):** o
    travado sem saldo e o `OUT_OF_STOCK` do Cosmos na hora respondem `OUT_OF_STOCK`, sem `reason`, sem fila e sem
    planilha, também com `REGISTRAR_FALHA_DA_TELA=on` (`semRegistroPorFaltaDeSaldo`); o bot não o regrava (só reposta o
    `API_ERROR`). Quem pediu tenta de novo quando o saldo voltar. Com `"esperaDeSaldo": true`, vale a espera de saldo
    (abaixo). O caso que o Cosmos criou e o ERP travou por saldo já está na fila: esse a conferência faz Cancelado, como
    os outros, com o `motivo_atraso` começando por "Esperando Cosmos liberar saldo" (v52);
  - **a conferência (com `on`, no cron do lote, `api/erpDoCosmos.ts`):** o caso do CX Hub cujo reenvio travou vira
    Cancelado com "CX Hub" (só o Cancelado impede o dbt de mostrar Realizado) e o motivo no `motivo_atraso`, numa
    atualização à parte; destravado no Cosmos, volta a Pendente com "Automação". Por até 30 dias, na tabela
    `erp_dos_reenvios`;
  - o Cancelado libera o dedup de 24 h: é a trava que impede o segundo reenvio. Não ligue a conferência sem a trava;
  - **o desconto negativo** vai ao Cosmos como `0.00`, sempre (`descontoDoReenvio`, em `cosmosResend.ts`).
- **O que o ERP do Cosmos recusava, conferido antes do `POST /resend` (decisão de 2026-12-15, v52, sem chave):**
  - **o SKU atual:** a marca renomeia o SKU de uma variante da Shopify, o Cosmos guarda os dois produtos, e o reenvio
    com o antigo travava. Nas 6 marcas do Cosmos, o SKU do item é trocado pelo que a **mesma `variant_id`** tem hoje
    no catálogo da Shopify (`raw.shopify_products` do Data Mart, pela chave primária, desde a v54), só se ele existe
    ativo no Cosmos, com a nota `[CXHub] SKU antigo trocado pelo atual…` (`skuAtual.ts`). Nunca compare pelo texto do
    SKU. Não volte a deduzir o SKU das vendas da variante: a consulta passava de 12 s com o cache frio. Kit e GC ficam
    como vieram; sem resposta em 4 s (o teto da troca inteira, v53), segue como veio;
  - **a entrega completa:** sem o nome, o telefone com DDD, a rua, a cidade e a UF ou o CEP, o Cosmos não é chamado
    (`dadoDeEntregaQueFalta`): a tela recebe `API_ERROR` "Falta <dado>…", e o bot registra sem automação com
    `ERP_REFUSED`.
- **O reenvio que espera saldo (`esperaDeSaldo`, decisão do usuário de 2026-12-15, v52):**
  - só com `"esperaDeSaldo": true` no corpo do `/api/sheets/append` ou do bot (só o booleano, como o `crossDedup`):
    o `OUT_OF_STOCK` do Cosmos na hora vira o caso registrado com `status_execucao` Pendente, "CX Hub" e o
    `motivo_atraso` "Esperando Cosmos liberar saldo: <SKU>" (a linha, só com `PLANILHAS=on`, com o mesmo status), e a
    resposta é `200 WAITING_STOCK` com o `idSolicitacao`, sem `reason` e sem aviso. O travado sem saldo responde
    `WAITING_STOCK` sem `idSolicitacao` e sem gravar nada. O código novo é contrato com a Central, o Typebot e o
    extravios-gobeaute: não renomeie;
  - **as tentativas (no cron do lote, `api/esperaDeSaldo.ts`, tabela `espera_de_saldo`):** até 3, de 6 em 6 h (estoque
    novo leva até 12 h para chegar ao Cosmos). Antes de cada uma, o Cosmos é perguntado se o reenvio já existe (a
    agente pode tê-lo feito à mão; decisão do usuário, para não duplicar): achado ou criado, Realizado (Pendente com
    "Automação"); a 3ª sem saldo fica Pendente com "Sem saldo no Cosmos depois de 3 tentativas", para as agentes; outra
    recusa, Cancelado. O caso que mudou por fora sai da espera sem ser tocado;
  - o "a conferir" (`api/conferenciaDoCosmos.ts`) ignora o caso em espera pelo prefixo do `motivo_atraso`
    (`sqlForaDaEspera`): os dois são Pendente com "CX Hub". Mudou o texto, mude os dois;
  - `ESPERA_DE_SALDO=off` desliga sem deploy (volta o `OUT_OF_STOCK`, e a rodada para).
- **Reenvio × reembolso do mesmo pedido (`crossDedup`, decisão de 2026-11-30):**
  - com `"crossDedup": true` no corpo, o bot barra o pedido que tem reembolso (`REFUND_EXISTS`) e o `/api/refund/submit`
    barra o que tem reenvio (`RESEND_EXISTS`), pela regra do dedup de 24 h e sem gravar nada (`api/checagemCruzada.ts`);
  - é opcional de propósito: a tela, o Typebot e o Portal não conhecem os códigos. Não ligue para todos sem atualizar a
    tela (`rpaiagogroup/cx-hub`) antes.
- **Pedido com chargeback não tem reenvio nem reembolso (`travaChargeback`, decisão de 2026-12-04):**
  - **ligada por padrão (decisão do usuário de 2026-12-30):** no bot, no `/api/sheets/append` e no `/api/refund/submit`,
    o pedido com chargeback (qualquer motivo e situação) responde `CHARGEBACK_EXISTS` (200) e nada é gravado. O motivo:
    desde 01/10, 25 pedidos com chargeback ganharam reenvio ou reembolso porque quem chamava não pedia a trava. Roda no
    registro, depois do dedup e antes de qualquer gravação, também no `testMode`, e só nas marcas do Data Mart (as 9
    Gobeaute e a BN Cachos; `cxhub/shared/lib/datamart/chargebackServer.ts`);
  - só `"travaChargeback": false` a desliga, para o pedido que o time de chargeback liberou, com
    `[TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE <quem pediu>]` nas observações (o `handledBy` ou o `responsavel` do corpo);
  - a consulta: o número do checkout nas tags (tokens de 13 a 20 dígitos), na `gold.cb_unificado_detalhe` e no dossiê
    `raw.cb_dossies`, sem filtro de marca, e o dossiê também pelo `numero_pedido_loja` (`SH{n}{sigla}`), o único jeito de
    achar o Pagar.me. O dossiê sem esse número (67 dos 82 do Pagar.me em 30/12) não é achado. O NF "0" do reembolso usa
    a mesma. O GC é procurado só no dossiê: as tags dele não têm checkout, e lê-las pelo nome passa dos 3 s;
  - Data Mart fora ou lento (3 s) não barra: registra com `[CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA]` nas
    observações. Com `"travaChargebackEstrita": true` (as chamadas automáticas), responde `CHARGEBACK_NOT_CHECKED` (200,
    `retryable: true`) e não grava nada.
- **Dedup com o Data Mart fora (decisão de 2026-12-01):**
  - quando o Metabase falha na raw (`MetabaseError`), o dedup decide só pela fila, com a janela 30 min maior
    (`lerARaw` em `cxhub/shared/lib/fila/estado.ts`). A nova tentativa de um caso sem execução também é validada assim;
  - a regra só é segura porque **todo caso chega à raw pela fila**: só a DAG `gobeaute_reenvio_reembolso_etl` grava em
    `raw.cxhub_reenvio_reembolso_eventos`, e desde 04/11 os casos vêm do lote deste app. O `backoffice-hub` separado
    (0cfbc06e) também dispara a DAG, mas só com edições. Se outro app passar a criar caso direto na DAG, este fallback
    deixa passar duplicado: confira os prefixos do `dag_run_id` na raw antes de aceitar;
  - a gestão do reembolso e o `/api/reenvio/existente` continuam exigindo a raw.
- **O pedido já tem reenvio ou reembolso? (`GET /api/reenvio/existente`, decisões de 2026-11-24 e 2026-12-18):**
  - vale para as 10 marcas, e na Ápice, na Yenzah, na Denavita e na Gobeaute é a única consulta de reenvio, porque
    elas não têm ERP;
  - `tipo=REENVIO|REEMBOLSO` (desde 18/12, para o disparo do devolvido da Gobeaute, que lia o Supabase com atraso).
    Sem ele, o REENVIO de antes; outro valor é 400. A lista vem em `solicitacoes`, e o `reenvios` de antes só no
    REENVIO: a trava de reenvio da Central de Tickets o lê, então não o tire nem o renomeie;
  - o `bloqueiaNovo` sai da mesma função do dedup do POST do tipo (`solicitacaoRecenteNoRegistro`, que o
    `processResend` e o `processRefund` chamam): se mudar a regra do dedup, a rota acompanha sozinha;
  - a lista junta o registro (raw + fila) e a gold fora do `cxhub|` (o histórico do Supabase); a gold que falha não
    derruba a resposta (`historicoLido: false`).
- **Avisos (ADR-005): avisam sistema quebrado, não dado errado da cliente.** Vão ao Slack (`SLACK_ALERT_WEBHOOK_URL`), e
  a mesma causa sai no máximo uma vez a cada 15 min. Um aviso nunca muda o desfecho da chamada. Sem o webhook, vão só
  ao log. Em 2026-11-11 o webhook ainda não estava cadastrado.

### O backoffice (`/api/backoffice`)

As regras vieram do app `backoffice-hub` (v11) sem mudança (`backoffice/ORIGEM.md` lista as adaptações, que são de
infraestrutura e de acesso, não de negócio).

**A tela do `backoffice-hub` usa esta fila (decisão de 2026-12-03).** O worker de lá confere o login e a proteção de
escrita e encaminha a `/api` dele para `/api/backoffice` daqui, com a `gdk_` deste app, o `x-usuario-email` e o
`x-backoffice-hub-token`. Sem os segredos do cx-hub lá (`CX_HUB_URL`, `CX_HUB_GATEWAY_KEY`, `BACKOFFICE_HUB_TOKEN`),
a tela de lá volta à fila própria (a v11); com só parte deles, responde 503. O cron de lá continua: leva à DAG o que
sobrou na fila de lá e manda para cá, uma vez, os dados do cliente (`POST /api/backoffice/interno/clientes`).

**O que se lê**
- **A lista** é a `gold.fct_reenvio_reembolso_gobeaute` com os casos do CX Hub que a raw já mudou e a gold ainda não
  mostra, remontados da raw com **as mesmas regras do dbt** (`backoffice/servidor/raw.ts`). Mudou uma regra no dbt,
  mude lá. Desde o PR #3262 do Airflow, o `cod_nfd` sai só com o número (`rr_cod_nfd_numero`; o texto de situação
  vira `''` e vai à `situacao_nfd` da gold, que o backoffice não lê).
- **A paginação é por cursor** (`data_solicitacao desc, chave_unica desc`), porque o Metabase não pagina SQL nativo, e
  OFFSET num filtro que muda pula ou repete linha.
- **O caso que ainda está na fila** (pendente, enviado, ou gravado há menos de 1 h e fora da réplica) entra na consulta
  como uma "raw virtual" (`backoffice/servidor/gold.ts`), montado pelo mesmo SQL do dbt: aparece, filtra, conta e se
  edita antes de o lote levá-lo à raw.
- **Por cima da linha** vem o que a fila ainda guarda: as atualizações do CX Hub pendentes ou no lote (autor `CX Hub`) e
  as edições do backoffice até a raw mostrá-las.
- **As observações e a chave Pix decifradas (`sigilo`, v45):** só no detalhe do caso do CX Hub e só na chamada com o
  `x-backoffice-hub-token` ou o `x-backoffice-dados-token` (as integrações, 2026-12-24; não dá admin). A cifra vem da raw (`sqlDoSigilo`, em
  `backoffice/servidor/gold.ts`), com as atualizações da fila por cima; nas `edicoes[]`, aparece como `(cifrado)`. O
  texto decifrado nunca vai ao log nem à lista, e os dois não se editam no backoffice.

**O que se edita** (`editabilidade`, em `backoffice/servidor/edicoes.ts`, decisões de 11/11 e 23/11/2026). Cada linha
diz em `campos` o que quem chama edita nela; campo fora dessa lista leva `422 NOT_EDITABLE`:
1. Só caso do CX Hub (`chave_unica` = `cxhub|<id>`), reenvio ou reembolso. O resto não se edita.
2. As travas, a primeira que vale: o reenvio que o Cosmos já registrou (`automacao = true` na criação), o caso
   Cancelado, o reembolso `Realizado` e a solicitação com mais de 30 dias.
3. Com trava, o **editor** edita só o `cod_nfd` (a NFD chega quando a devolução volta ao CD).
4. Cancelar (`cancelavel`) vale até o status ficar final, mesmo depois dos 30 dias, e nunca no Cosmos.
5. No reenvio `Realizado`, os outros campos se editam, e só o admin muda o status.
6. O **admin** (`EMAILS_ADMIN`) passa as travas, e no reenvio do Cosmos edita também o status e a data de execução
   (decisão de 2026-12-15; até ali, eram só do Cosmos). Isso não muda o Cosmos, e com o `-R-n` lá o dbt volta a mostrar
   o status e a data dele: o que fica é o Cancelado.
   Só vale na chamada da tela do `backoffice-hub` (`x-backoffice-hub-token`): sem o token, o mesmo e-mail é editor,
   porque o `x-usuario-email` é de quem chama e o login deste app deixa entrar qualquer pessoa do grupo.
7. A **integração** (`x-backoffice-dados-token`, os robôs), só no reenvio da Ápice (decisão de 2026-12-28): edita o caso com
   mais de 30 dias, muda o status do Realizado e grava o `valor`. O Cancelado segue travado, e no resto ela é editor.

As travas olham o caso **com as edições guardadas por cima**: marcar Cancelado aqui já trava a linha. Os dados do
cliente seguem a `uf`.

**Como cada campo se edita**
- **Campos:** a lista é fechada no contrato da DAG (`backoffice/shared/campos.ts`); campo fora dele faz a DAG recusar.
- **Motivo:** só um da lista da rota dados.
- **COD NFD (decisão de 2026-12-09):** só o número, na forma da gold (`numeroDaNfd`, a macro `rr_cod_nfd_numero` em TS);
  texto de situação leva 400, porque sumiria da lista. A situação da NFD vira campo próprio depois do deploy da DAG que
  aceita a `situacao_nfd`.
- **SKUs:** nunca se digitam. Saem dos itens do pedido no Data Mart; do kit, sempre os itens.
- **Valor do reembolso:** sai dos mesmos itens e nunca passa do total do pedido. Só se digita com exceção à política.
- **Valor do reenvio:** só a integração, na Ápice. É o da NF de reenvio, até 5% acima do total do pedido, ou R$ 1 (2026-12-29:
  a NF copia a NFD, que o Olist emite com outro desconto quando o SKU se repete), e o pedido fora do Data Mart não o segura.
- **Mimo:** só do catálogo da marca, de 1 a 10 unidades.
- **Dados do cliente** do reenvio: ficam **só** no `env.DB` (`bo_clientes`), porque o Metabase não guarda dado pessoal.
  Desde 2026-12-24, cifrados, por 60 dias, e só se leem ou editam com um dos dois tokens. Na Ápice, o registro do reenvio
  põe ali o endereço da entrega (`cxhub/shared/lib/enderecoDoReenvio.ts`), para os robôs que o executam. Outra marca só
  entra se alguém for ler o endereço.
- **Motivo do atraso (`motivo_atraso`, 2026-12-24):** texto de até 300 caracteres, em claro no Metabase (sem dado de
  cliente). O robô devolve o caso com ele, Pendente e sem responsável.

**A edição na fila** (`backoffice/servidor/edicoes.ts`, `fila.ts` e `conferencia.ts`):
- salvar grava quem editou em `bo_autoria` e enfileira a atualização na fila; o lote dela a leva à DAG, com as do CX Hub,
  na ordem do `atualizado_em` (a mais nova vence);
- a gravada deixa de ser aplicada por cima quando a conferência (na rodada da fila) a vê na raw; se não aparecer em
  6 h, sai da tela com aviso;
- na segunda falha sem resultado, a edição é recusada (regra da fila); a recusada fica 7 dias, para quem editou ver
  o motivo;
- desfazer só vale para a edição do backoffice, pendente ou recusada: a atualização do CX Hub responde 403.

**Quem chama:** o autor é o `x-usuario-email` (a pessoa na tela de quem chama). Sem ele, vale o e-mail do gateway. O
`x-backoffice-hub-token` ou o `x-backoffice-dados-token` que veio e não confere leva 401.

### A cache da rota dados

As listas da rota dados (marcas, responsáveis, motivos, transportadoras) ficam no `env.DB`. O motivo é que cada chamada
a outro app do GoDeploy paga o gateway de novo, cerca de 0,8 s medidos em 2026-11-11.

| Situação | O que acontece |
|---|---|
| Cache com menos de 15 min | Vale a cache |
| Cache mais velha | Busca ao vivo e guarda |
| Rota dados fora | Vale a última resposta boa até 24 h |
| Cron | Renova a cache a cada 5 min, para quem lê quase sempre acertar |

### A cópia do catálogo (`/api/datamart/products`, decisão de 2026-12-01)

O catálogo da Ápice, da Yenzah e da Denavita (o mimo e a troca do reenvio) fica numa cópia por marca no `env.DB`
(`cache_catalogo`). O motivo: em 01/12/2026 a réplica do Data Mart ficou sem folga de disco, e as vendas no varejo da
Ápice levaram ~27 s. A tela recebia 502, e a cópia em memória não segurava, porque cada isolate tem a sua.

| Situação | O que acontece |
|---|---|
| Cópia com menos de 6 h | Vale a cópia (a memória do isolate confia nela por 5 min) |
| Cópia mais velha, ou nenhuma | Lê o Data Mart ao vivo e guarda |
| Data Mart fora | Vale a cópia velha até 7 dias; sem ela, 502 |
| Cron da rota dados | Em segundo plano (`waitUntil`), renova a marca com cópia de mais de 1 h, com teto de 25 s; a que falhou espera 15 min |

A regra da leitura mora no `cxhub/shared/lib/datamart/catalogoServer.ts` (adaptação registrada no `ORIGEM.md`); a guarda
e a renovação, no `api/cacheDoCatalogo.ts`. O cron não espera o Data Mart: a rodada roda depois da resposta. Não crie um
cron só para o catálogo sem o usuário pedir.

### A saúde (`/api/saude`)

Pedido do Monitor da Black (17/11/2026), no mesmo contrato da `/api/saude` da Central de Tickets. São 19 componentes,
fechados com o usuário: 8 críticos (`app`, `fila_rodada`, `fila_entrega`, `reenvio`, `reembolso`, `cancelamento`,
`bot_reenvio`, `consulta_pedido`) e 11 que só informam (`cache_rota_dados`, `backoffice`, `cotacao_bot`, desde
2026-12-08, e as 8 dependências `dep_*`, com o `dep_bling` desde 2026-12-08 e o `dep_cotacao_site` desde 2026-12-10). A
rota responde 503 só com um crítico em `erro`. O leitor de fora chama com a `gdk_` do app. Regras e limites em
`api/saude/regras.ts` e `docs/api.md`.

- **O desfecho vem de onde a função termina, nunca do HTTP da rota.** Nos envios, é o `code` do corpo, com a régua da
  Central. O que é dado de quem chama (400, 409, 422, duplicado) é neutro, e o `testMode` não conta. Rota de envio ou de
  busca nova entra em `COMPONENTE_DO_ENVIO` ou `ROTAS_DE_BUSCA`.
- **A `fila_entrega` é lida das tabelas da fila**, sem gravação própria. O item mais antigo esperando (erro com mais de
  60 min) pega qualquer causa de fila parada.
- **As dependências são medidas pelo `fetch` global**, com o envoltório que o `worker.ts` instala. Assim nenhum arquivo
  do `cxhub/` mudou. Serviço novo entra em `dependenciaDaUrl` e no catálogo.
- **O registro nunca muda a função:** `anotarSaude` não lança nem espera, e a gravação roda no `ctx.waitUntil`. Se ela
  falhar, só vai ao log.
- **O `detalhe` nunca leva dado de cliente:** só contagens, horários de Brasília e códigos HTTP.

### Os crons

| Rota | Agenda |
|---|---|
| `POST /api/v1/interno/lote` (a fila, as edições do backoffice e, em segundo plano, o "a conferir", o reenvio travado no ERP do Cosmos, o que espera saldo e a linha da planilha que falhou) | `*/10 * * * *` |
| `POST /api/interno/rota-dados` (a cache e, em segundo plano, a cópia do catálogo) | `*/5 * * * *` |

O backoffice daqui não tem cron próprio (fila única); o do app `backoffice-hub` continua lá (veja "A tela do
`backoffice-hub` usa esta fila"). A cada 10 min, o Airflow recebe no máximo 6 runs por hora, e só quando há
o que mandar: o lote vazio não dispara, e nunca há dois ao mesmo tempo.

O app ainda não confere a assinatura do cron (veja "Quem pode chamar o lote"), então vale a trava de 30 s. Ela é **uma
por rota**, porque os horários coincidem. Criar ou mudar cron é mudar o GoDeploy: só quando o usuário pedir.

### Autenticação

O app é `authenticated`: o gateway do GoDeploy confere a chave `gdk_` (emitida **para este app**; a de outro app leva
403) ou a sessão do navegador. Sem nenhuma das duas, responde 302 para o login.

Como o `Authorization` passou a ser do gateway, a credencial de cada rota foi para outro header:

| Rota | Header |
|---|---|
| Rotas que usam o token do Cosmos | `x-cosmos-token` (o roteador o põe no `Authorization` só para a rota) |
| Bot | `x-bot-secret` |
| Fila | `x-cxhub-fila-token` |
| Saúde | nenhum: basta a `gdk_` |
| `/api/reenvio/existente` | nenhum: basta a `gdk_` (só lê, e não devolve dado de cliente; reenvio ou reembolso) |
| `/api/planilha/linha` | nenhum: basta a `gdk_` (só lê a guarda das linhas pendentes, sem dado de cliente) |
| `/api/backoffice/*` | `x-usuario-email`; da tela do `backoffice-hub`, também o `x-backoffice-hub-token` (só com ele vale o admin); da integração que lê dado de cliente, o `x-backoffice-dados-token` |
| `/api/backoffice/interno/clientes` | `x-backoffice-hub-token` (o cron do `backoffice-hub`) |

A `gdk_` é tirada antes da rota e nunca chega ao Cosmos.

## Como rodar os testes

Não há Node no Windows desta máquina. Tudo roda no WSL `Ubuntu-24.04`, com o Node v24 do nvm (os testes usam
`node:sqlite`, que exige Node ≥ 22). Rode sempre por um script `.sh`, e não por `bash -c`: o Git Bash estraga os
caminhos `/mnt/...` e o `wsl.exe` divide de novo os argumentos.

```bash
# script.sh, chamado com: wsl.exe -d Ubuntu-24.04 -- bash /mnt/c/.../script.sh
export PATH=/home/ubuntu-24/.nvm/versions/node/v24.20.0/bin:$PATH
rsync -a --delete --exclude node_modules --exclude .git --exclude .env /mnt/c/Users/Notebook/Documents/cx-hub-godeploy/ ~/cxfila/
cd ~/cxfila && [ -d node_modules ] || npm install
npm run checar   # tsc com os tipos do Node, e tsc do Worker sem eles
npm test         # a fila, a cola, a página /docs e os testes do CX Hub
npm run workerd  # o worker.ts empacotado no workerd, sem nodejs_compat
```

O `npm run workerd` usa o miniflare e o esbuild de `~/cx-workerd` (fora do repositório: `npm install miniflare@4
esbuild@0.25`). Os três precisam passar antes de publicar.

**O Worker roda sem `nodejs_compat`.** Por isso, no código que sobe:
- não use `Buffer`, `node:crypto` nem `process` na carga do módulo (o env é lido na chamada);
- não use `cache: 'no-store'` no `fetch`.

## Como publicar

Publicar é mexer em produção: só quando o usuário pedir.

1. Os três checks passaram.
2. Ninguém publicou desde a última versão: confira `version` e `updatedAt` no `getApp`. O código no ar é o do último
   commit: compare os tamanhos do `getApp` com `include: ["manifest"]` com os de `git cat-file -s HEAD:<caminho>`.
3. Envie para o upload: `worker.ts`, `servidor/`, `api/`, `cxhub/**/*.ts` sem `cxhub/__tests__`, e
   `backoffice/servidor/` e `backoffice/shared/` (178 arquivos na v10). A lista sai do comando abaixo. Contra a lista
   da versão anterior, só podem mudar os arquivos que a mudança criou ou apagou.

   ```bash
   { echo worker.ts; find servidor api backoffice/servidor backoffice/shared -type f; find cxhub -type f -name '*.ts' -not -path 'cxhub/__tests__/*'; } | LC_ALL=C sort
   ```

   Use `getUploadToken` e depois, pelo Git Bash, um único `curl` com um `-F "<caminho>=@./<caminho>"` por arquivo e
   `-H "Authorization: Bearer <uploadToken>"`. Os 4 caminhos com `[id]` passam como estão. Um `internal_error` avulso
   do upload foi passageiro: tente de novo com um token novo.
4. Rode `updateApp` com o `uploadId`, `entrypoint: "worker.ts"` e a descrição revista para o que mudou.
5. Confira: a `version` nova no `getApp`, e no `getAppLogs` a fila com 200 e a rodada seguinte do cron sem erro.

**Não sobem:** `docs/`, `testes/`, `ferramentas/`, `tipos-do-worker/`, `.env*`, `package.json`, os `tsconfig*`,
`vitest.config.ts`, `cxhub/__tests__`, `cxhub/ORIGEM.md`, `backoffice/testes/`, `backoffice/ORIGEM.md` e este arquivo.
O que a página `/docs` precisa mostrar mora em `api/`, por isso.

## Git

- O remoto `origin` é `git@github.com:CX-JORNADA/cx-hub-godeploy.git` (até 10/12/2026 o repositório era
  `albertoneto-dev/cx-hub-godeploy`; o GitHub redireciona o endereço antigo). A `main` espelha as versões publicadas:
  **um commit por versão** (`feat(fila): … (v5)`), e só quando o usuário pedir.
- Quando o usuário pede, o trabalho vai num branch: a v9 e a v10 foram feitas no `feat/melhorias-cx-godeploy`. Quando
  ele pede o merge, a `main` avança por fast-forward, sem commit de merge.
- **Push só quando o usuário pedir**, nunca com `--force`, e **pelo WSL**, porque a chave SSH do GitHub só funciona lá.
  Use um script `.sh` com `cd /mnt/c/Users/Notebook/Documents/cx-hub-godeploy && git push origin main`, chamado com
  `wsl.exe -d Ubuntu-24.04 -- bash <script>.sh`.
- `core.autocrlf=false` de propósito: os arquivos ficam em LF.

## Atualizar a partir do CX Hub

O `cxhub/` é a cópia de um commit do CX Hub (o commit está em `cxhub/ORIGEM.md`). Não edite esses arquivos sem
registrar a adaptação no `ORIGEM.md`: é ele que separa o que veio do CX Hub do que foi mudado aqui.

- **Ver se o CX Hub mudou:** rode `git fetch` no clone `C:\Users\Notebook\Documents\cx-hub` **pelo WSL** (a chave SSH
  do GitHub só funciona lá). Compare o `origin/main` com o commit do `ORIGEM.md`. Para ter certeza, regere a cópia crua
  (`node ferramentas/portar-do-cxhub.mjs --cxhub <clone> --rev origin/main --saida <pasta vazia>`) e rode
  `diff -rq <pasta>/cxhub cxhub`. As diferenças precisam ser exatamente as adaptações listadas no `ORIGEM.md`.
- **Trazer um commit novo:** siga o roteiro "Atualizar para um commit novo do CX Hub" do `ORIGEM.md` (mescla em 3
  vias). Rota nova entra em `api/roteador.ts`, em `docs/api.md` e na página `/docs`; env nova entra no `.env.example`.

## Segredos

- Todo segredo que o código lê ou que é criado entra no `.env.example`, com o motivo dele e o que acontece sem ele. Só
  os valores de configuração que não são segredo vão preenchidos.
- O `.gitignore` barra `.env` e `.env.*` e deixa passar o `.env.example`.
- Quem cadastra os valores no console do GoDeploy é o usuário. Passe a ele a lista de nomes, em ordem, e confirme
  depois com `listAppSecrets`, que mostra só os nomes. Nunca leia um `.env` para dentro da conversa nem ponha um valor
  em log, mensagem, commit ou ticket.

## A página `/docs`

- **Arquivos:** `api/docsRotas.ts` tem a especificação de cada endpoint (headers, parâmetros, corpo, respostas por status
  e exemplos), levantada do código das rotas. `api/docs.ts` a transforma em HTML e soma o guia da migração.
- **Regra obrigatória: a página `https://cx-hub.devgogroup.com/docs` reflete sempre o estado atual da API.** Toda
  mudança numa rota atualiza a página **na mesma mudança**:
  - rota adicionada, removida ou renomeada;
  - parâmetro, header, corpo, resposta ou status que mudou;
  - mudança de lógica no funcionamento da rota (o que ela grava, quando recusa, prazos, regras de edição, cache, cron).

  O que atualizar:
  - a especificação em `api/docsRotas.ts`, com exemplos fictícios;
  - os textos do guia em `api/docs.ts`, quando a regra aparece lá (autenticação, crons, backoffice).

  O `testes/docs.test.ts` exige que as rotas da página e as que o app atende sejam as mesmas, mas não confere a lógica:
  essa parte é responsabilidade de quem muda. Mudança de rota sem a página atualizada não está pronta para publicar.
- **Visual:** o da marca Gogroup (azul `#2659a5` como cor principal, acento lima `#d7d900`, Poppins, cantos
  arredondados, blocos de cor chapada).
- **Sem logos:** o usuário decidiu em 2026-11-11 que eles não sobem ao GoDeploy. Não escreva "Gogroup" estilizado no
  lugar do logo.
- **Sem script:** a CSP só libera a Poppins do Google Fonts.
- **Exemplos fictícios:** nada de dado de cliente, token ou segredo.

## Como trabalhar neste repositório

- **Subagentes:** só depois de perguntar ao usuário e ele aprovar. Diga quantos, o que cada um faria e por que é melhor
  que fazer direto. Aprovado, rode em **Sonnet** (`model: "sonnet"`), nunca em Opus: quem orquestra já é o modelo
  principal, e vários Opus abaixo dele só multiplicam o custo. O `fork` herda o modelo principal, então não serve:
  use um agente `general-purpose` com `model: "sonnet"`. Por padrão, faça o trabalho direto.
- **Idioma:** português do Brasil no código, nos comentários, nas mensagens de erro e na documentação. Os comentários
  explicam o porquê; o quê, o código já mostra.
- **Mudança de comportamento** em relação ao CX Hub entra no `cxhub/ORIGEM.md` ("Decisões deste app") e em
  `docs/api.md`.
- **Mudou qualquer rota (adição, remoção, edição ou lógica): atualize a página `/docs` na mesma mudança**, como diz a
  seção "A página `/docs`". Ela é o contrato que quem integra lê, e tem de mostrar o estado atual da API.
