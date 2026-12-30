# API do app GoDeploy `cx-hub`

Backend do CX Hub em `https://cx-hub.devgogroup.com` (app `66edd698`, visibilidade `authenticated`). Duas partes no
mesmo Worker (além do backoffice, da cache da rota dados e da saúde, mais abaixo):

- `/api/v1/*`: a fila do Metabase, que guarda casos e atualizações e dispara a DAG `gobeaute_reenvio_reembolso_etl`
  em lote a cada 10 min (era 20 até a v9). O contrato está em `docs/fila-cxhub.md`, no repositório do CX Hub. As
  edições do backoffice (abaixo) são atualizações desta fila.
  - **Observações e chave Pix só cifradas (PR #3262 do Airflow, 09/12/2026).** A fila confere a identidade de cada
    item e, além dela, só isto: `observacoes` e `chave_pix` em claro recusam a chamada (400), no caso quando vêm
    preenchidos e na atualização quando vêm (até com `null`), como na DAG. `observacoes_cifradas` (até 20 mil
    caracteres) e `chave_pix_cifrada` (até 1000) precisam estar no formato da cifra do CX Hub: `v1.` + base64url (IV,
    texto cifrado e tag, AES-256-GCM). A fila nunca decifra. O motivo de barrar aqui, se a DAG também recusa: o item vai
    inteiro ao `conf` do run, que fica na tabela `dag_run` e na UI do Airflow, e recusado no lote o texto já teria
    chegado lá. A mensagem de erro nunca traz o valor. Código: `servidor/validacao.ts` (`problemaDeCifra`). Desde a
    v45, as rotas do CX Hub mandam os dois cifrados: veja "Observações e chave Pix cifradas", abaixo.
- O resto: as 23 rotas que o CX Hub tem na Vercel, **nos mesmos caminhos, métodos, corpos e respostas**, o
  `GET /api/datamart/order-context` da ADR-018, que a Vercel não tem, e o `GET /api/reenvio/existente`, que só este app
  tem. O código é o do CX Hub (`cxhub/`, com origem
  em `cxhub/ORIGEM.md`); as regras de negócio estão no `CLAUDE.md` de lá.

Para quem integra: `GET /docs` é uma página HTML (`api/docs.ts`) com o que muda para quem chamava a Vercel, os
exemplos de antes e depois e as rotas. Ela vai no pacote do Worker, porque esta pasta `docs/` não sobe ao GoDeploy.
Mudou rota, header ou resposta: atualize a página também (o `testes/docs.test.ts` cobra as rotas e os métodos).

## Autenticação

Toda chamada passa primeiro pelo gateway do GoDeploy:

| Quem chama | Como passa pelo gateway |
|---|---|
| Servidor (Central de Tickets, Typebot, n8n, outro app) | `Authorization: Bearer gdk_…`, uma chave de API do GoDeploy **para este app** (a de outro app leva 403; sem chave, 302 para o login) |
| Navegador numa página deste app | a sessão do GoDeploy |

Como o `Authorization` é do gateway, o que cada rota confere vai em outro header:

| Rotas | Header da rota |
|---|---|
| `/api/cosmos/*`, `/api/datamart/{products,order-context}`, `/api/refund/{cancel,update,complete,sync}`, `/api/registro`, `/api/solicitacoes` | `x-cosmos-token: <token>`: o `credentials.token` do `/api/auth/login`, com ou sem `Bearer `. Na Vercel ia no `Authorization`. O app o põe no `Authorization` só para a rota, e uma `gdk_` nunca chega ao Cosmos. |
| `/api/reenvio/bot` | `x-bot-secret` (o `BOT_RESEND_SECRET`), **junto da** `gdk_`: um só não passa. Quem chama é o Typebot e, quando for publicado, o Extravios Gobeaute do hub Jornada CX |
| `/api/v1/*` (a fila) | `x-cxhub-fila-token` |
| `/api/auth/login`, `/api/cancellation/submit`, `/api/refund/submit`, `/api/sheets/append`, `/api/logistica/submit`, `/api/resend/data`, `/api/shopify/orders` | nenhum, como na Vercel. Aqui ficam atrás do gateway, e na Vercel estavam abertas. |
| `/api/saude` | nenhum: basta a `gdk_` (é como o Monitor da Black lê) |
| `/api/reenvio/existente` | nenhum: basta a `gdk_`. Só lê, e não devolve dado de cliente (decisão de 2026-11-24) |
| `/api/planilha/linha` | nenhum: basta a `gdk_`. Só lê a guarda das linhas pendentes, sem dado de cliente (2026-12-16) |

Use o `x-cosmos-token` também no navegador. O app ainda aceita o token no `Authorization` quando ele chega até a rota
(e o repassa como veio), mas ninguém conferiu se o gateway deixa passar, junto com a sessão, um `Authorization` que
não é `gdk_`.

## Rotas do CX Hub

| Método | Caminho | O que faz |
|---|---|---|
| POST | `/api/auth/login` | Confere `{ email, password }` com a credencial do CX Hub e devolve o login do usuário de serviço do Cosmos (`credentials.token`) |
| GET | `/api/cosmos/orders?brand=&orderId=` | Pedidos do Cosmos pelo número da loja (repasse) |
| GET | `/api/cosmos/orders/{id}?brand=` | Um pedido do Cosmos pelo id interno (repasse) |
| GET | `/api/cosmos/products?brand=[&sku=]` | Produtos da marca: um SKU, ou o catálogo (até 10 páginas de 100) |
| GET | `/api/cosmos/products/{id}?brand=` | Um produto (repasse) |
| GET | `/api/cosmos/carriers?brand=&shopify_name=` | Transportadora pelo nome da Shopify (repasse) |
| GET | `/api/cosmos/resends?brand=&orderId=` | Os reenvios (`-R-n`) de um pedido |
| PATCH | `/api/cosmos/resends/{id}?brand=` | Edita endereço, transportadora ou cliente de um reenvio; endereço novo vai à gold pela fila, depois da resposta |
| POST | `/api/cosmos/resends/{id}/cancel?brand=` | Cancela um reenvio no Cosmos (sem volta); o cancelamento vai à gold pela fila |
| GET | `/api/shopify/orders?brand=&orderId=` | O pedido na Shopify, pelo gateway da Shopify com o nome da marca (as 10), e o Data Mart de reserva. Sem token de loja |
| GET | `/api/datamart/products?brand=apice\|yenzah\|denavita` | O catálogo de produtos avulsos da marca no Data Mart, no formato dos produtos do Cosmos: o mimo e a troca do reenvio das marcas sem Cosmos. Na Ápice, só o SKU com prova de que existe no Tiny do varejo (ativo na cópia do cadastro ou vendido no varejo em 180 dias; desde 2026-11-30). Sai da cópia do `env.DB`, que o cron renova de hora em hora (ver "Cópia do catálogo") |
| GET | `/api/datamart/order-context?brand=apice\|yenzah\|denavita&order=` | O que o servidor vai gravar para o pedido (ADR-018): `nf` e `nfStatus` (`achada`, com o `nfOrigem`: `datamart`, `shopify` ou `intelipost`; `ausente`; ou `desconhecida`, com o `nfMotivo`: `sem_resposta`, `nf_fora_do_data_mart` ou `pedido_cancelado_no_tiny`), `cd`, `statusSugerido`, `avisos`, a composição dos `kits` e o que ficou em `naoConferidos`. Data Mart fora dá 200 com `desconhecida`, não erro. Sem cache |
| GET | `/api/resend/data?origin=reenvio\|reembolso\|logistica` | Os dropdowns do formulário (app `rota-dados-cxhub`) |
| POST | `/api/sheets/append` | Registra um reenvio da tela: dedup de 24 h (com a conferência no Data Mart junto, nas três sem Cosmos com planilha), Cosmos (`POST /resend`) e fila (a planilha só com `PLANILHAS=on`; veja "Planilhas das marcas desligadas"). `testMode: true` não grava. O `data.fotoAvaria` (booleano, opcional) vai à fila como `foto_avaria`. O pedido com chargeback é barrado (`CHARGEBACK_EXISTS`), a não ser com `travaChargeback: false`; com `travaChargebackEstrita: true`, o não conferido também (`CHARGEBACK_NOT_CHECKED`, veja abaixo). `esperaDeSaldo: true` registra a falta de saldo em espera, com 3 novas tentativas pelo cron (`WAITING_STOCK`, veja "O reenvio que espera saldo") |
| POST | `/api/reenvio/bot` | O reenvio do Typebot: busca o pedido, aplica as guardas e registra; toda dúvida vira registro sem automação. `testMode: true` não grava. `crossDedup: true` barra o pedido com reembolso (`REFUND_EXISTS`, veja abaixo). A trava do chargeback, como no `/api/sheets/append` (`CHARGEBACK_EXISTS`, `CHARGEBACK_NOT_CHECKED`). Com a cotação ligada, `retryNoCoverage: true` faz o "nenhuma transportadora atende" responder `CARRIER_NO_COVERAGE` sem gravar nada, e a decisão da cotação volta no `cotacao`; `reshipment.carrier.fixa` e `.vetadas` limitam a troca (veja "A cotação do reenvio do bot"). `esperaDeSaldo: true`, como no `/api/sheets/append` (`WAITING_STOCK`) |
| POST | `/api/refund/submit` | Registra um reembolso: chave Pix como veio (cifrada na fila), dedup de 24 h com a conferência no Data Mart junto e fila (a planilha só com `PLANILHAS=on`). O `data.damagePhotoSent` (booleano, opcional) vai à fila como `foto_avaria`. `crossDedup: true` barra o pedido com reenvio (`RESEND_EXISTS`, veja abaixo). A trava do chargeback, como no `/api/sheets/append` (`CHARGEBACK_EXISTS`, `CHARGEBACK_NOT_CHECKED`) |
| POST | `/api/cancellation/submit` | Registra um cancelamento junto do reenvio ou do reembolso: fila (a planilha só com `PLANILHAS=on`) |
| POST | `/api/refund/cancel` | Cancela o reembolso mais recente do pedido (fila; depois a planilha, só com `PLANILHAS=on`) |
| POST | `/api/refund/update` | Edita valor, motivo, observações e status do reembolso mais recente do pedido, também o Realizado e o Cancelado (veja "Editar o reembolso finalizado e o status") |
| POST | `/api/refund/complete` | Marca o reembolso como Realizado (pelo `idSolicitacao`) |
| POST | `/api/refund/sync` | Leva à fila o Realizado ou o Cancelado que o backoffice marcou na planilha. Com as planilhas desligadas (o padrão desde 2026-12-11), responde `NO_CHANGE` |
| GET | `/api/solicitacoes?tipo=[&marca=][&pedido=][&pagina=]` | Uma página (20) das solicitações dos últimos 30 dias, raw e fila juntas |
| GET | `/api/registro?ids=` | Onde estão até 20 casos: `gravado`, `aguardando` ou `recusado` |
| GET | `/api/reenvio/existente?marca=&pedido=[&tipo=REENVIO\|REEMBOLSO]` | **Só deste app.** Se o pedido já tem reenvio (o padrão) ou reembolso, nas 11 marcas: `bloqueiaNovo` (o mesmo bloqueio de 24 h do `DUPLICATE_RESEND` ou do `DUPLICATE_REFUND`) e a lista do registro do CX Hub (raw + fila) com o histórico de antes dele (a gold, fora do `cxhub\|`). Veja abaixo |
| POST | `/api/logistica/submit` | Abre o ticket de logística no worker `cx-ticketcreator` |
| GET | `/api/planilha/linha?idSolicitacao=` | **Só deste app.** A linha da planilha que falhou na hora (`SHEET_WRITE_FAILED`) entrou depois? `estado`: `pendente`, `gravada` (com a hora e o número da linha), `desistiu`, `fora` ou `sem_registro`. Veja "A linha da planilha que falhou" |

Os corpos e as respostas são os da Vercel. Um 200 com `code` de erro e `reason` (`SHEETS_ERROR`, `UNKNOWN_ERROR`)
quer dizer "registrado, não repita", e o chamador depende disso.

## O que é diferente da Vercel

- O token do Cosmos de quem chama de servidor vai no `x-cosmos-token` (acima).
- A fila é chamada dentro do próprio Worker, sem rede nem chave `gdk_`.
- Erro não tratado numa rota responde `500 { code: "UNKNOWN_ERROR", message }` (no Next era 500 sem JSON). Caminho que
  não existe responde `404 { code: "NOT_FOUND" }`, e método errado responde `405 { code: "METHOD_NOT_ALLOWED" }` com
  `Allow`.
- Os avisos que iam ao Google Chat vão ao Slack (`SLACK_ALERT_WEBHOOK_URL`, o mesmo canal da fila), com o mesmo texto.
- **Nenhum token de loja da Shopify (2026-11-17).** O `/api/shopify/orders` lê toda marca pelo gateway da Shopify:
  `POST {SHOPIFY_GATEWAY_URL}/{marca}`, com a `SHOPIFY_GATEWAY_KEY` (veja "Um gateway por serviço", abaixo).
  Na Vercel, Lescent, Kokeshi, BySamia, Auá, Barbours
  e Rituária liam o REST `orders.json` da loja com os `SHOPIFY_TOKEN_*`. Aqui a Rituária passou ao gateway em
  2026-11-10, e as outras 5 em 2026-11-17, porque os tokens das lojas vão ser trocados. O que muda para quem chama, nas
  6 marcas do Cosmos:
  - a resposta traz 0 ou 1 pedido e só os campos que o formulário usa (antes, o objeto completo da Shopify, às vezes com
    o reenvio do Cosmos `SH…-R-1` junto e primeiro). O nome é conferido pelos dígitos, então o reenvio não é escolhido no
    lugar do original;
  - o erro do gateway vira `502 { "error": "Shopify gateway error: <status>" }`, e não o status da Shopify repassado;
  - só os últimos 60 dias vêm da Shopify; o resto vem do Data Mart (abaixo).

  No Cosmos e no bot, as marcas do Cosmos seguem iguais. Código: `cxhub/shared/lib/shopify/gateway.ts`.
- **Um gateway por serviço (2026-11-23, decisão deste app).** O integrations-gateway (`INTEGRATIONS_GATEWAY_URL`,
  `INTEGRATIONS_GATEWAY_READ_KEY` e `INTEGRATIONS_GATEWAY_WRITE_KEY`) foi descontinuado. A Shopify e a Intelipost têm
  agora a URL e a chave próprias: `SHOPIFY_GATEWAY_URL` e `SHOPIFY_GATEWAY_KEY` (o pedido e o metacampo da NF),
  `INTELIPOST_GATEWAY_URL` e `INTELIPOST_GATEWAY_KEY` (a Intelipost ao vivo). O gateway novo é o GoAccess
  (`https://api.gogroup.cc/v1`), com o `Authorization: Bearer` de antes e os caminhos do contrato dele:
  - **Shopify:** `POST {SHOPIFY_GATEWAY_URL}/{marca}`, o GraphQL da Shopify direto no endereço da marca. O
    integrations-gateway pedia `…/{marca}/graphql`; com o `/graphql`, o GoAccess responde 400. Foi o defeito da v21
    (publicada em 23/11 às 19:03 UTC): toda busca caiu no Data Mart, e a produção voltou ao código da v20 às 19:20;
  - **Intelipost:** `GET {INTELIPOST_GATEWAY_URL}/{marca}/{caminho da API}`. O antigo pedia a conta (`lescent`,
    `beautyhub`); o app vai pela marca e, se o gateway responder 404 com o `error` dele (rota que não conhece), tenta a
    conta. Esse 404 nunca vale "envio não existe": antes valia, e um caminho errado daria "sem NF" e a recusa;
  - o erro do gateway vai ao log com a mensagem dele (`[Shopify Gateway] apice: HTTP 400 (…)`), só o texto de erro;
  - o cabeçalho `X-On-Behalf-Of` (quem pediu, só para a trilha do GoAccess) é opcional, e o app não o manda;
  - a URL vale com ou sem o nome do serviço no fim (`https://…/v1/shopify` ou `https://…/v1`): o app acrescenta o
    `/shopify` ou o `/intelipost` só quando falta, e nunca o duplica (`baseDoServicoNoGateway`);
  - não há endereço padrão, e só https vale, porque a chave vai no header. Sem a URL ou a chave, o serviço conta como não
    configurado: o `/api/shopify/orders` responde 500 (`Shopify gateway key not configured`), o bot registra com
    `SHOPIFY_UNAVAILABLE` e a NF fora do Data Mart fica `desconhecida`, nunca `ausente`;
  - o gateway novo responde `403 {"error":"invalid_key"}` à chave ausente ou recusada (o antigo respondia 401), antes de
    olhar a rota. Para o app, os dois são erro: o 502 no `/api/shopify/orders` e "sem resposta" na Intelipost;
  - as `INTEGRATIONS_GATEWAY_*` não são lidas por nenhuma rota.

  Código: `acessoAoGateway` em `cxhub/shared/lib/shopify/gateway.ts`, usado por `buscarPedidoNoGateway.ts` e
  `cxhub/shared/lib/intelipost/nfNaIntelipostServer.ts`.
- O pedido que o gateway da Shopify não acha (ele só enxerga os últimos 60 dias) ou com ele fora do ar vem do Data
  Mart (`api.vw_shopify_orders`, pela chave do Metabase), no mesmo formato: no `/api/shopify/orders` (as 9 marcas com
  planilha; a BySamia é `by_samia` lá) e no bot (as sem Cosmos). Na Ápice, quando a Shopify não tem o telefone, vale o
  do Tiny. Na Vercel, o pedido de mais de 60 dias das sem Cosmos voltava como não encontrado e a agente não conseguia
  pedir o reenvio (o #1607929 da Ápice, em 2026-11-12). A Gobeaute não está no Data Mart e continua com o limite; a BN
  Cachos está (`bn_cachos`).
  Código: `cxhub/shared/lib/shopify/buscarPedidoNoGatewayOuNoDataMart.ts` e
  `cxhub/shared/lib/datamart/pedidoDaShopifyServer.ts`.
- **ADR-018 (do `11cebff`, o último commit do repositório antigo do CX Hub, encerrado em 2026-11-13; a Vercel não a
  tem):** o reenvio e o reembolso da Ápice, da Yenzah e da Denavita conferem o pedido no Data Mart, em toda entrada
  (tela, Central de Tickets, bot):
  - a NF de venda (a da primeira remessa da Intelipost; na Ápice, sem ela, a NF não cancelada do pedido ativo no Tiny) e o
    CD (Ápice: a tabela do Tiny do pedido ativo; Yenzah: a UF de origem da Intelipost; Denavita: `CD MG`) entram no lugar
    dos que vieram. A NF que veio e difere vai para o log;
  - o Data Mart prova que o pedido não foi faturado ⇒ ~~`422 UNKNOWN_ERROR`, nada gravado (no bot,
    `reason: ORDER_NOT_INVOICED`)~~ **desde 2026-12-17, registrado com a NF que veio e a nota
    `[SEM NF DE VENDA: PEDIDO NÃO FATURADO]`** (veja "O pedido sem NF não é recusado", abaixo). O que conta como prova
    está nos itens seguintes: desde 2026-11-19, a prova do Data Mart só vale com a Intelipost ao vivo (e, na Yenzah, o
    metacampo da Shopify) respondendo sem NF;
  - o "Valor da NF de reenvio (R$)" é calculado; na Ápice e na Yenzah vai para a coluna da operação (AC), junto com as
    fórmulas;
  - a chave Pix do reembolso **não é mais validada** (v14, 16/11/2026): é gravada como veio (`trim()`), em toda
    marca; só vai normalizada quando vem o `pixKeyType` e a chave vale para ele. É obrigatória só na Ápice, Yenzah e
    Denavita, com `CHAVE_PIX_OBRIGATORIA=on` (desligada neste app); nas outras é sempre opcional. Colunas: Lescent W,
    BySamia M, Auá L, Barbours Q, Rituária K; na Kokeshi, no fim das Observações da linha (a planilha dela está
    deslocada). Desde a v45 ela vai também à fila, só cifrada (na Gobeaute e na BN Cachos, sem planilha, desde
    2026-12-30: até ali era descartada sem aviso);
  - o registro nunca depende do Data Mart: a conferência corre junto do dedup, com teto de 12 s, e o que não foi
    conferido fica com o valor que veio e a nota do motivo (`[… NÃO CONFERIDOS: DATA MART SEM RESPOSTA]` e as do item
    seguinte).

  A leitura usa a mesma chave do Metabase (banco 43): `gold.fct_intelipost_orders`, `gold.fct_shopify_orders`,
  `gold.vw_shopify_order_items_exploded_priced_enriched` e, na Ápice, `api.tiny_pedidos_ap_cosmetics_{es,rj}` e
  `api.tiny_nfe_ap_cosmetics_{es,rj}` (com os `_itens`). Cada registro dessas marcas faz de 3 a 7 consultas. As 6 marcas
  do Cosmos e a Gobeaute não mudam. Código: `cxhub/shared/lib/datamart/{pedidoServer,pedido,conferenciaServer}.ts` e
  `cxhub/modules/*/actions/conferenciaDo*.ts`.
- **A NF da Ápice só é recusada com prova (2026-11-16, decisão deste app):** a ADR-018 recusava como "sem NF" todo pedido
  que o Data Mart ainda não mostrava inteiro. O SH1832330AP, cancelado no ES e refeito no RJ, levou dois 422 com a NF já
  emitida: a Intelipost só chega ao gold cerca de 1 h depois da NF, e a busca no Tiny por data procurava só o
  `numero_ecommerce`, que no RJ vem sempre vazio. Agora:
  - a NF fica `ausente` (422) só com prova de que o pedido não foi faturado: o pedido ativo no Tiny sem o id da NF, a NF
    achada e cancelada, ou o pedido em lugar nenhum;
  - na dúvida, a NF fica `desconhecida`, a tela pede a NF, e o registro grava a que veio com a nota do motivo:
    - `nf_fora_do_data_mart`, `[NF NÃO CONFERIDA: AINDA FORA DO DATA MART]`: o pedido ativo já tem o id da NF no Tiny,
      e a tabela de NFs, que chega em lotes horas depois, ainda não a tem;
    - `pedido_cancelado_no_tiny`, `[CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY]`: o Tiny só tem o pedido cancelado.
      O CD nunca sai dele: vale a UF da Intelipost, se houver.

    A falta de resposta (`sem_resposta`) vem antes dos dois. A `order-context` diz o motivo no `nfMotivo`;
  - o pedido escolhido no Tiny é o ativo antes do cancelado; entre eles, o que tem o id da NF (a cópia "Em aberto"
    importada de novo não derruba o pedido faturado), depois o mais recente, depois o do ES. A NF do pedido cancelado não
    vale, nem é lida: o cancelado com NF autorizada quase sempre foi refeito com outra NF;
  - sem a Intelipost no gold, a busca no Tiny por data procura o número no `numero_ordem_compra` ou no
    `numero_ecommerce`, nos dois CDs. A janela vai de 1 dia antes da criação na Shopify a 12 dias depois no ES e a 60
    no RJ, que recebe os pedidos cancelados no ES e refeitos lá. As medidas estão no comentário de `sqlDoTinyPorData`.
- **A NF procurada em todas as fontes antes de dar "sem NF" (2026-11-19, decisão deste app):** o Data Mart leva cerca
  de 1 h para receber a NF da Intelipost, e nessa janela o reenvio e o reembolso da Ápice, da Yenzah e da Denavita de
  pedido já faturado eram recusados (a pergunta do Nai na thread dos reembolsos de cancelamento: "só puxa se tiver
  NF?"; o portal de cancelamento também chama o CX Hub direto). Agora, sem a NF no Data Mart (nem a da primeira remessa
  da Intelipost, nem, na Ápice, a do Tiny), a conferência lê, nesta ordem e cada uma só se a anterior não deu a NF:
  - o metacampo `custom.nf_numero` da Shopify pelo gateway (`SHOPIFY_GATEWAY_URL` e `SHOPIFY_GATEWAY_KEY`), só nas marcas
    que o preenchem. Medido em 19/11 nos 50 pedidos de 05 a 15/11 de cada marca: 100% dos despachados das 6 do Cosmos
    e da Yenzah, 0% da Ápice (0/42), da Denavita (0/46) e da Gobeaute (0/32), e nenhum dos 71 cancelados. Das três sem
    Cosmos, só a Yenzah o lê;
  - a Intelipost ao vivo pelo gateway (`INTELIPOST_GATEWAY_URL` e `INTELIPOST_GATEWAY_KEY`, desde 2026-11-23):
    `GET {INTELIPOST_GATEWAY_URL}/{marca}/shipment_order/sales_order_number/SH{n}{sigla}` e, se o envio enxuto vier sem
    a NF, `GET …/shipment_order/{order_number}`. Se o gateway não conhecer a marca, vai a conta do gateway antigo:
    `beautyhub` (Yenzah, Barbours, Rituária) ou `lescent` (Kokeshi, BySamia, Auá). O 400 da Intelipost e o 404 sem o
    `error` do gateway são "não achou"; o 404 com o `error` do gateway (rota que ele não conhece), 401, 403, 429 e 5xx,
    erro.

  As duas têm até 4 s cada, dentro do teto da conferência (12 s); com a NF no Data Mart, nenhuma sai. O que conta como
  prova de `ausente` passa a ser a do Data Mart (acima) **com** a Intelipost ao vivo e, na Yenzah, o metacampo
  respondendo sem NF. A leitura nova que falha (sem a chave, chave recusada, limite, gateway fora, prazo) nunca vira
  `ausente`: a NF fica `desconhecida` com `sem_resposta`, o aviso diz que a Shopify ou a Intelipost não responderam, e a
  nota é `[NF NÃO CONFERIDA: CONSULTA AO VIVO SEM RESPOSTA]`. A NF achada fora do Data Mart vale como a dele, e a
  `order-context` diz de onde ela veio no campo novo `nfOrigem` (`datamart`, `shopify` ou `intelipost`); nenhum outro
  campo mudou. A Ápice cancelada no Tiny continua `desconhecida` (`pedido_cancelado_no_tiny`). A recusa da Yenzah dizia
  "não tem NF de venda na Intelipost nem na Shopify" (a recusa saiu em 2026-12-17). Código: `cxhub/shared/lib/datamart/nfForaDoDataMartServer.ts`,
  `cxhub/shared/lib/intelipost/`, `nfNoMetacampoDaShopify` em `cxhub/shared/lib/shopify/buscarPedidoNoGateway.ts` e
  `derivarContextoDoPedido`.

  **Risco que não deu para conferir (19/11):** a chave `INTEGRATIONS_GATEWAY_WRITE_KEY` do `.env` local respondeu 401 no
  gateway (no `/whoami` também), então a Intelipost ao vivo não foi testada daqui em marca nenhuma. O contrato é o que o
  usuário testou com a chave dele em 18/11 para a Central. Em especial, o `sales_order_number` da Ápice (o SH1832330AP,
  com a NF 183916 esperada): a anotação de 16/11 diz que "na Ápice, a Intelipost não acha pelo número da Shopify". Se a
  Intelipost não achar o envio de uma marca pelo SH, ela responde 400, e a marca fica, na prática, só com o Data Mart (e
  o Tiny, na Ápice), como antes. Com a chave do app recusada, nenhum pedido sem a NF no Data Mart dá `ausente`: fica
  `desconhecida` e é gravado com a nota.
- **O reembolso do pedido pago e cancelado antes de faturar vai com a NF "0" (2026-12-04, decisão da Maria):** o
  SH436043DN da Denavita foi pago no cartão e cancelado na Shopify 3 h depois da compra, sem remessa. Ele nunca vai ter
  NF, e o `/api/refund/submit` o recusava como "sem NF"; o forms registrava esses reembolsos com a NF "0" (38 da
  Denavita desde setembro). Agora, na Ápice, na Yenzah e na Denavita, quando a NF está `ausente` (ou, na Ápice,
  `desconhecida` só pelo pedido cancelado no Tiny), a Intelipost respondeu sem remessa do pedido, e a Shopify (gold)
  diz `cancelled_at` preenchido com `financial_status = paid`, o contexto ganha `canceladoAntesDeFaturar`, e o
  reembolso é gravado com a NF `0` e a nota "Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda
  (NF 0)" na frente das observações. Fica de fora o `voided` (a cobrança nem foi feita: 98% dos cancelados), o
  `refunded` (já devolvido) e o `pending`. Com `cancel_reason = fraud` o reembolso continua recusado (422, "cancelado
  por fraude", decisão do usuário); até 04/12 nenhum cancelamento dessas marcas desde novembro tinha esse motivo (só
  `other` e `customer`). Também é recusado (422, "com chargeback") o pedido com chargeback de qualquer motivo, ligado pelo número do
  checkout que a Shopify guarda nas tags: o dinheiro já volta pela contestação, e o "0" pagaria duas vezes. Desde a trava
  do chargeback (abaixo), a consulta é a dela: a `gold.cb_unificado_detalhe` e o dossiê (`raw.cb_dossies`), sem filtro
  de marca; o do dossiê, que não tem motivo, sai como "motivo não informado". A ligação achou os 37 chargebacks da
  Denavita e 267 dos 283 da Ápice desde setembro; nenhum era de pedido cancelado. O reenvio não muda: o pedido sem NF continua recusado. A `order-context` não mudou. Código:
  `canceladoAntesDeFaturar` em `cxhub/shared/lib/datamart/pedido.ts`, `aplicarConferenciaAoReembolso` e o `sqlDaShopify`
  (que passou a ler `cancel_reason` e `financial_status`). Desde 2026-12-17 o pedido sem NF não cancelado também é
  registrado (item seguinte); o "0", a fraude e o chargeback continuam como aqui.
- **O pedido sem NF não é recusado (2026-12-17, decisão do usuário):** "não deveria ser um impeditivo, o banco de dados
  precisa ser a Shopify". Quem diz que o pedido existe é a Shopify (o `/api/shopify/orders` e o bot já o buscam lá), e
  a NF é um dado a mais, nunca uma condição do registro. Agora:
  - no reenvio e no reembolso da Ápice, da Yenzah e da Denavita, a NF `ausente` (a prova acima) não recusa mais: o caso
    vai à fila (e à planilha, com `PLANILHAS=on`) com a NF que veio, vazia, `-` ou digitada, e a nota
    `[SEM NF DE VENDA: PEDIDO NÃO FATURADO]` na frente das observações (`NOTA_DO_PEDIDO_SEM_NF`, em
    `cxhub/shared/lib/datamart/pedido.ts`). A nota é o que separa esses casos no Metabase. O CD e o valor da NF de
    reenvio seguem a conferência, como antes. O log diz `não tem NF de venda — registrado assim mesmo`;
  - o reembolso da Gocreators sem NF, em toda marca, também é registrado (era o `recusaDoReembolsoGcSemNf`, decisão de
    27/11, que saiu);
  - saíram o `422` "não tem NF de venda", o `reason: ORDER_NOT_INVOICED` do bot (do tipo, da política de avisos e da
    rota) e o status "Reembolso/Reenvio não realizado (pedido sem NF)" do `REGISTRAR_FALHA_DA_TELA`. Nenhum código novo;
  - ficam como estavam: o reembolso do pedido pago e cancelado antes de faturar com a NF "0", e as recusas por fraude e
    por chargeback (422), que não são trava de NF;
  - a `order-context` continua dizendo `nfStatus: ausente`, agora com o aviso terminado em "A solicitação é registrada
    sem a NF.". A Central de Tickets deixa de exigir a NF digitada (mudança dela, em outro repositório);
  - no corpo, a NF pode vir vazia: o `/api/refund/submit` só recusa (400 `missing field`) o `invoiceNumber` `null` ou
    ausente, e o `data.numeroNF` do `/api/sheets/append` nunca foi obrigatório.

  Código: `aplicarConferenciaAoReenvio`, `aplicarConferenciaAoReembolso`, `processResend`, `processRefund`,
  `derivarContextoDoPedido` e `cxhub/app/api/reenvio/bot/route.ts`.
- **A NF das marcas do Cosmos pela Intelipost (2026-11-17, decisão deste app):** o pedido do Cosmos V3 (desde 21/10)
  vem sem `invoice_number`, e a NF chegava como `"-"`. No `/api/sheets/append` e no `/api/refund/submit` (e no bot, que
  passa por eles), a NF vazia, `-`, `na` ou só zeros das 6 marcas do Cosmos vira a da primeira remessa da Intelipost
  (`gold.fct_intelipost_orders`, uma consulta pelo índice, teto de 12 s junto do dedup), sem os zeros à esquerda. Desde
  2026-11-19, sem ela no Data Mart, vale a do metacampo `custom.nf_numero` da Shopify e, depois, a da Intelipost ao vivo
  (`nfDoPedidoDoCosmos`). A NF que veio nunca é trocada, e sem resposta fica a que veio. Código:
  `cxhub/shared/lib/datamart/nfDaIntelipostServer.ts`.
- **A NF no `/api/shopify/orders` (2026-11-19):** o `note_attributes.nf_number` que a tela e a Central leem (pelo
  `adaptShopifyOrder`, em `numeroNF`) vem do metacampo `custom.nf_numero` do pedido. O atributo `nf_number` da Shopify,
  que era o lido, não existe em nenhum pedido consultado em 19/11; fica de reserva.
- **O reenvio que o pedido já tem no Cosmos (2026-11-22, decisão deste app):** em 19/11 o Cosmos levou de 10 a 50 s
  para criar reenvios. O `processResend` desiste do `POST /resend` no `TIMEOUT` (12 s, do início da requisição) e
  respondia "o reenvio PODE ter sido criado" sem registrar nada; o Cosmos criava o reenvio mesmo assim, o agente
  repetia, e 8 pedidos ficaram com dois reenvios ativos (o Lescent 716185 com três). O dedup não via o primeiro, que não
  tinha registro. Agora, com automação, o `/api/sheets/append` e o bot perguntam antes ao Cosmos
  (`reenvioRecenteNoCosmos`, junto do dedup e no mesmo prazo do `POST /resend`):
  - `GET /organizations/{org}/orders?external_id=<dígitos, ou o GC inteiro>&per_page=100`, com o token de quem pede,
    até 8 s por tentativa (5 s até 2026-12-07), e uma segunda tentativa quando o Cosmos não responde, cai ou dá 5xx/429 (o `origin=resend`
    saiu em 2026-11-27: veja "Pedidos da Gocreators", abaixo);
  - conta o reenvio do pedido (o mesmo filtro `SH<n><sigla>-R-<k>` / `#SHOPIFY<n>-R-<k>` / `GC<n><sigla>-R-<k>` da
    gestão de reenvios, de qualquer origem)
    criado nas últimas 24 h e não cancelado. Com um, a solicitação é registrada como automação e sem `POST`: `SUCCESS`,
    com a mensagem "O reenvio <SH…-R-n> já estava no Cosmos (nenhum outro foi criado)." e a nota
    `[REENVIO JÁ EXISTIA NO COSMOS: …]` na frente das observações da linha (a fila as leva só cifradas);
  - sem resposta do Cosmos, procura a remessa na `gold.fct_intelipost_orders` (pelo `sales_order_number`, com a marca e
    a data: os reenvios não têm o `shopify_order_number`). Ela só chega lá cerca de 1 h depois da criação (15 min até a
    Intelipost, no SH1585904KS-R-1, mais a cópia ao Data Mart), então acha o reenvio antigo, mas não o de minutos atrás.
    Sem ele lá, nada é criado nem registrado: `API_ERROR` "Não deu para conferir no Cosmos se o pedido já tem reenvio
    (…)". No bot, isso vira a linha sem automação com `ERP_REFUSED`, como a recusa do ERP;
  - a decisão de registrar com o reenvio que já existia (e não recusar como duplicado) é do usuário, em 22/11. O reenvio
    feito à mão no Cosmos nas últimas 24 h, sem registro no CX Hub, também é aproveitado, e a linha sai como automação.

  O `POST /resend` continua sem retentativa. A consulta gasta do mesmo prazo, então, com o Cosmos lento, sobra menos
  tempo para o `POST`; a repetição, que antes duplicava, agora acha o reenvio. Código:
  `cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos.ts`.
- **A tela espera mais o Cosmos (2026-12-07, decisão deste app).** Com o `TIMEOUT` de 12 s, a consulta acima e o
  `POST /resend` dividiam 12 s. Entre 27/11 e 07/12, 28 reenvios da tela não saíram (21 com "o Cosmos não respondeu em
  5000 ms", na consulta) e 8 ficaram "a conferir". Agora:
  - o `/api/sheets/append` passa `timeoutMs` = 40 s (o dedup, a consulta e o `POST`), e a consulta tem até 8 s por
    tentativa. O bot continua com o teto dele;
  - o `POST` sem resposta na tela pergunta ao Cosmos por até mais 20 s, a cada 4 s, se o reenvio do pedido apareceu
    (`reenvioNoCosmosDesde`, só o Cosmos: o Data Mart não vê o reenvio de minutos atrás e não sabe do cancelado). Achou,
    é `SUCCESS`, registrado como automação; não achou, o "a conferir" de antes;
  - o pior caso da rota: 40 + 20 + 16 da fila + 25 da planilha = 101 s, abaixo dos 120 s e dos 125 s da Central.

  Código: `cxhub/app/api/sheets/append/route.ts` e `executarNoCosmos` em `processResend.ts`.
- **O reenvio travado no ERP do Cosmos (2026-12-15, decisão deste app, atrás da chave `ERP_DO_COSMOS`, em `simular` por
  padrão).** O `POST /resend` só cria o `-R-n`, com `erp_status = waiting`. O Cosmos o leva ao ERP depois, no job
  `invoice_paid_orders`, de 10 em 10 min: a loja Shopify que é o ERP do CD-ES (ou o Protheus). É lá que o reenvio trava,
  com `erp_status = integration_error` e o texto no `invoice_error`: o "SKU sem saldo" (a criação confere o saldo no CD do
  pedido original, antes das regras de roteamento; o job confere no CD roteado), o produto sem variante na Shopify, o
  desconto negativo, o telefone em branco e a Shopify sem resposta. O reenvio travado não tem NF, romaneio nem rastreio,
  e a gold o mostrava "Realizado (automação)": o dbt casa o `-R-n` sem olhar o ERP. Em 15/12/2026 eram 58 reenvios
  travados, 12 deles criados pelo CX Hub (o mais velho com 33 dias), e o SH1909662KS tinha o R-1 e o R-2 travados, que
  sairiam juntos se destravados. O retry de 3 em 3 h do Cosmos só pega o sem saldo e o sem variante. Três mudanças:
  - **o desconto nunca vai negativo:** o `buildCosmosResendBody` manda `0.00` no lugar do `discount_amount` < 0
    (`descontoDoReenvio`, com aviso no log). O −0,01 do rateio dos preços travou 4 reenvios do CX Hub. Vale sempre, sem a
    chave;
  - **a trava antes do `POST`:** a consulta do reenvio que o pedido já tem (`reenvioRecenteNoCosmos`) olha também o
    `erp_status` da listagem. Com um reenvio do pedido travado e não cancelado, **de qualquer idade**, nenhum outro é
    criado: o `/api/sheets/append` responde `API_ERROR` "O pedido já tem o reenvio <SH…-R-n>, criado no Cosmos e travado no
    ERP (<motivo>). Nenhum outro foi criado: …", e o bot registra sem automação com `ERP_REFUSED` (o caminho de sempre do
    `API_ERROR`, sem `reason` novo para o Typebot). O motivo sai do `invoice_error`, num `GET /orders/{id}` de até 3 s; sem
    ele, a trava vale igual, sem o motivo. Com `REGISTRAR_FALHA_DA_TELA=on`, a tela registra "Reenvio não realizado (o
    <SH…-R-n> está travado no Cosmos)". O travado vale mais que um reenvio recente que seguiu: os dois sairiam.
    **Travado sem saldo, nada é gravado** (decisão do usuário no mesmo dia: "no caso do sem saldo ele não deve nem ir para
    a planilha e nem para o Metabase"): os dois respondem `OUT_OF_STOCK` (desde a v52, `WAITING_STOCK` com
    `esperaDeSaldo`) ("… travado no ERP (sem saldo no CD: <SKU>).
    Nenhum outro foi criado e nada foi registrado: o Cosmos tenta de novo a cada 3 h …"), sem fila, sem planilha e sem o
    registro da falha da tela, e o bot não o regrava (ele só reposta o `API_ERROR`). O `no_balance` da listagem basta
    para saber que é falta de saldo quando o detalhe não responde;
  - **a conferência no cron do lote:** depois de cada rodada (200 ou 500), em segundo plano (`ctx.waitUntil`, teto de
    25 s, junto do "a conferir"), o cron confere no Cosmos os casos de reenvio do CX Hub que o Cosmos criou (com a
    automação, ou o "a conferir" achado), das 6 marcas, a partir de 5 min depois de criados. Até 15 por rodada, os de
    conferência mais antiga primeiro, cada um no máximo a cada 9 min, por até 30 dias. A tabela `erp_dos_reenvios`, no
    `env.DB`, guarda o que o Cosmos mostrou e o que o caso já diz, e segue depois que a fila apaga o caso (7 dias):
    - **travado:** o caso vira não realizado, com `status_execucao` Cancelado e `responsavel_execucao` "CX Hub" (a marca do
      "não realizado" da tela: só o Cancelado impede o dbt de casar o `-R-n` e mostrar Realizado). O motivo vai ao
      `motivo_atraso` ("Reenvio <SH…-R-n> travado no ERP do Cosmos (<motivo>): <texto do Cosmos>", até 300 caracteres,
      sem e-mail nem sequência de 8 dígitos ou mais), numa atualização à parte: se ela falhar, o status já está certo, e a
      rodada seguinte a refaz. O motivo que muda (o sem saldo virou sem variante) é escrito de novo;
    - **destravado** (o ERP aceitou depois): o caso volta a Pendente com "Automação", como o "a conferir" resolvido, e o
      dbt o mostra Realizado. O `motivo_atraso` diz "… ficou travado no ERP do Cosmos até <dd/mm/aaaa>";
    - **o ERP aceitou sem travar, o reenvio cancelado no Cosmos, ou nenhum reenvio 1 h depois do caso:** a conferência
      termina sem escrever nada. Ainda esperando o ERP, ou o Cosmos sem resposta: a próxima rodada confere de novo.

    O resultado vai ao log (`[ERP do Cosmos] {...}`), uma linha por caso que muda. Com `simular`, a trava e a conferência
    só escrevem no log o que fariam ("simular — barraria…", "simular — viraria não realizado…"); com `off`, nem perguntam
    ao Cosmos. A chave é lida a cada chamada. O Cancelado tira o caso dos indicadores e libera o dedup de 24 h: é a trava
    que impede o segundo reenvio. Código: `cxhub/shared/lib/cosmos/erpDoReenvio.ts`, `reenvioRecenteNoCosmos.ts`,
    `processResend.ts`, `cosmosResend.ts` e `api/erpDoCosmos.ts`.

    Desde a v52, o `motivo_atraso` do travado sem saldo começa com "Esperando Cosmos liberar saldo: o reenvio <SH…-R-n>
    travou no ERP do Cosmos (<motivo>), e o Cosmos tenta de novo a cada 3 h": o caso segue Cancelado (só ele impede o dbt
    de mostrar Realizado), e o Metabase mostra que o reenvio espera.
- **O que o ERP do Cosmos recusava, conferido antes do `POST /resend` (2026-12-15, v52, depois da conversa com o time
  do Cosmos).** Dos motivos que travavam o reenvio no ERP, dois o CX Hub resolve antes de criar:
  - **o SKU antigo trocado pelo atual** ("tem que usar o SKU atualizado"): a marca renomeia o SKU de uma variante da
    Shopify (a do Chuva de Ozônio era KS03009 e virou KS03044 em 17/06/2026), o catálogo do Cosmos guarda os dois
    produtos ativos, e o reenvio que copiava o item do pedido levava o `product_id` do antigo; a loja do CD não tem mais
    variante com aquele SKU, e o `-R-n` travava. Nas 6 marcas do Cosmos, a rota procura no Data Mart
    (`gold.shopify_order_items`, pelo `order_id` do pedido em `gold.fct_shopify_orders`) os itens cuja **variante**
    tem hoje outro SKU no catálogo da Shopify (`raw.shopify_products`, uma linha por variante, a `variant_id` como chave
    primária, extraído todo dia, com as 6 marcas). Nunca pelo texto do SKU. Até a v53, o SKU de hoje era deduzido das
    vendas da variante (a venda mais recente, com pelo menos 2 vendas em 120 dias), e a consulta passava de 12 s com o
    cache frio (as variantes mais vendidas têm dezenas de milhares de linhas na janela): os dois primeiros reenvios com
    automação da v52 estouraram o teto. O catálogo responde em ~20 ms (v54). O SKU errado que a marca põe na variante
    por uns dias (o KS03020, o Sérum Booster, passou 2 dias na do sabonete) vale enquanto estiver no catálogo.
    O SKU atual precisa existir ativo no catálogo do Cosmos (`GET /organizations/{org}/products?sku=`, até 5 s); o
    `product_id` da remessa é trocado, o `produtoReenviar` da linha também, e os comentários levam "[CXHub] SKU antigo
    trocado pelo atual (a variante da Shopify mudou de SKU): <antigo> → <atual>". Roda junto da busca do chargeback,
    com teto de 4 s para a troca inteira (o Data Mart e o Cosmos), contado do início (v53: com o teto da conferência,
    de 12 s, um reenvio da Kokeshi esperou o Data Mart 12 s em 15/12). Sem resposta, o reenvio segue com os SKUs do
    pedido, com o motivo no log (`[SKU atual]`). Fica de fora o que não tem variante própria no pedido: o componente de kit e o pedido GC.
    Código: `cxhub/modules/reenvios/actions/skuAtual.ts`;
  - **o nome, o telefone e o endereço de entrega:** sem o nome, o telefone com DDD (10 dígitos ou mais), a rua, a
    cidade e a UF ou o CEP de 8 dígitos, o ERP recusa ("telefone em branco"). O `executarNoCosmos` confere o corpo antes
    do `POST` (`dadoDeEntregaQueFalta`, em `cosmosResend.ts`) e, sem um deles, responde `API_ERROR` "Falta <dado>: o
    Cosmos criaria o reenvio, mas o ERP dele o recusaria sem isso (ficaria travado, sem NF). Preencha e envie de novo.
    Nenhum reenvio foi criado." O bot o registra sem automação com `ERP_REFUSED`, como toda recusa; com
    `REGISTRAR_FALHA_DA_TELA=on`, a tela registra "Reenvio não realizado (falta <dado>)". O número e o bairro continuam
    opcionais.

  O desconto negativo já ia como `0.00` desde a v51.
- **O reenvio que espera saldo (`esperaDeSaldo`, 2026-12-15, v52, decisão do usuário).** Estoque novo leva até 12 h
  para chegar ao Cosmos (o que o time do Cosmos disse em 15/12), e o `OUT_OF_STOCK` sem registro da v51 deixava a
  agente sem rastro e sem saber quando tentar de novo. Com `"esperaDeSaldo": true` no corpo do `/api/sheets/append` ou
  do bot (só o booleano, como o `crossDedup`), nas 6 marcas do Cosmos, com automação:
  - **o registro:** o `OUT_OF_STOCK` do Cosmos na hora vira o caso registrado sem automação, com `status_execucao`
    Pendente, `responsavel_execucao` "CX Hub" e `motivo_atraso` "Esperando Cosmos liberar saldo: <SKU>" (`execucaoDaEspera`),
    a linha (só com `PLANILHAS=on`) com o status "Esperando Cosmos liberar saldo" e a nota nos comentários, e o corpo do
    `POST /resend` guardado na tabela `espera_de_saldo` do `env.DB`, antes da fila. A resposta é `200 WAITING_STOCK`, com
    o `idSolicitacao` e o `statusRegistrado`, sem `reason` e sem aviso (o bot não o regrava: só reposta o `API_ERROR`). Com
    `REGISTRAR_FALHA_DA_TELA=on`, a nova tentativa da tela reaproveita o caso da que falhou. O caso em espera conta no
    dedup de 24 h: pedir de novo o mesmo pedido volta `DUPLICATE_RESEND`. A guarda que falha, ou a fila que recusa,
    devolve o `OUT_OF_STOCK` de antes, sem registro;
  - **o travado sem saldo** (com `ERP_DO_COSMOS=on`) responde `WAITING_STOCK` sem `idSolicitacao` e sem gravar nada: o
    reenvio já existe, e o Cosmos tenta de novo a cada 3 h;
  - **as tentativas:** depois de cada rodada do lote, em segundo plano (`ctx.waitUntil`, teto de 25 s, até 3 casos), os
    que estão na vez, 6 h depois do registro ou da tentativa anterior. Antes de cada tentativa, o Cosmos é perguntado se
    o pedido já tem um reenvio criado desde o caso (a agente pode tê-lo feito à mão): com ele, o caso vira Realizado com
    o `-R-n` achado, e nenhum outro é criado. Sem ele, o `POST /resend` com o corpo guardado:
    - aceito: Pendente com "Automação" e o `motivo_atraso` "Reenvio criado pelo CX Hub em <dd/mm/aaaa>, depois de esperar
      saldo no Cosmos (<SKU>)"; o dbt casa o `-R-n` e mostra Realizado. O reenvio entra na conferência do ERP do Cosmos;
    - sem saldo de novo: a próxima é 6 h depois; na 3ª, o caso fica Pendente com "CX Hub" e "Sem saldo no Cosmos depois
      de 3 tentativas: …", e a linha diz para conferir o estoque e fazer o reenvio à mão ou cancelar o caso;
    - outra recusa: não realizado (Cancelado com "CX Hub"), com o motivo e o HTTP;
    - sem resposta: a requisição pode ter chegado, e a vez volta em 30 min, começando pela pergunta ao Cosmos.

    Sem dar para perguntar ao Cosmos, fica para a próxima rodada, sem gastar tentativa; depois de 3 dias, o caso fica
    Pendente com o motivo, para as agentes. O caso que mudou por fora (editado ou cancelado no backoffice, refeito pela
    Central, recusado pela DAG) sai da espera sem ser tocado. Cada passo é gravado antes do seguinte
    (`aplicar_realizado`, `aplicar_sem_saldo`, `aplicar_recusado`): a planilha que falha depois do `POST` aceito não leva
    a outro `POST`. A conferência do "a conferir" (`api/conferenciaDoCosmos.ts`) ignora os casos em espera
    (`sqlForaDaEspera`, pelo prefixo do `motivo_atraso`), porque também são Pendente com "CX Hub";
  - **a chave:** `ESPERA_DE_SALDO=off` desliga sem deploy (volta o `OUT_OF_STOCK`, e a rodada não roda; os casos ficam
    onde estão). Ligada por padrão, mas só vale para quem manda a flag: a Central, o Typebot e o extravios-gobeaute não
    conhecem o `WAITING_STOCK`, e quem não manda segue com o `OUT_OF_STOCK` sem registro.

  Código: `cxhub/modules/reenvios/actions/esperaDeSaldo.ts`, `processResend.ts` (`registrarEsperaDeSaldo` e
  `enviarAoCosmos`) e `api/esperaDeSaldo.ts`.
- **Pedidos da Gocreators (2026-11-27, decisão deste app).** Os pedidos da Gocreators estão na Shopify de cada marca
  com o nome `GC{n}{sigla}` (`GC104306BB`, `GC109828LC`), em Aua, Barbour's, Kokeshi, Lescent, Rituária e Yenzah, desde
  13/10/2026. Até a v24 o CX Hub reduzia o pedido aos dígitos em toda parte, e o GC achava o pedido errado: os dígitos
  do GC são os de outro pedido da mesma loja (em 26/11, o `GC104306BB` devolvia o `#104306` de 2024, e o `GC109828LC`, o
  `#109828` de 10/2025). O `order_number` do GC é o interno da Shopify (2901055), e o `external_id` dele no Cosmos é o
  GC inteiro (`origin = gocreators`). Agora há um leitor só, `lerNumeroDaLoja` (`cxhub/shared/lib/pedido/numeroDaLoja.ts`),
  que devolve `{ prefixo: 'SH' | 'GC', digitos, sufixo }`:
  - **GC** é o texto com `GC` seguido de dígito, no formato `GC{n}` com ou sem a sigla (sem ela, vale a da marca). O GC
    fora do formato (`GC107465BB-R-1`, que é um reenvio) não é procurado, em vez de cair nos dígitos;
  - **SH** é o resto com dígito: `SH…XX`, `#n`, `n`, `#SHOPIFYn`. Só os dígitos continuam significando o SH/`#n`;
  - **Shopify:** o GC por `name:GC…` e nome exato; os dígitos nunca escolhem um nome que comece com GC. No Data Mart, o GC
    pelo `order_name`, com a marca e `created_at >= 2026-09-01` (o `order_name` não tem índice: 0,5 a 2,6 s);
  - **Cosmos:** o GC por `external_id=GC…` e casado pelo nome inteiro; os reenvios, `GC…-R-n`. O reenvio criado pelo
    `POST /resend` a partir do GC já sai `GC…-R-n`;
  - **reenvios de qualquer origem:** os reenvios GC criados pela Shopify têm `origin = shopify` (370 da Barbour's em
    25/11, como o `GC107465BB-R-1`), e o filtro `origin = resend` os perdia. Vale o nome, no SH e no GC (nenhum `SH…-R-n`
    teve outra origem desde 01/11). Decisão do usuário em 27/11;
  - **NF:** a Intelipost (Data Mart e ao vivo) pelo `sales_order_number = 'GC…'` e o metacampo pelo nome do GC. O
    `shopify_order_number` do GC na Intelipost é o interno da Shopify, e os dígitos achariam a NF do `#n`. Os GC não
    têm envio na Intelipost e, no Cosmos, estão em `status = erp` sem `invoice_number` desde 21/10, mas têm a NF no
    metacampo `custom.nf_numero` da Shopify (conferido ao vivo na v25, em 27/11: os 4 GC testados tinham);
  - ~~**o reembolso GC precisa da NF** (decisão do usuário em 27/11), em toda marca: sem a NF que veio nem a achada,
    `422` e nada gravado (`recusaDoReembolsoGcSemNf`)~~. Desde 2026-12-17 o reenvio e o reembolso GC sem NF são
    registrados ("O pedido sem NF não é recusado", acima): na Yenzah, a conferência da ADR-018 não o dá como `ausente`,
    e sim `desconhecida` com o motivo `pedido_gocreators` e a nota `[NF NÃO CONFERIDA: PEDIDO DA GOCREATORS SEM NF]`;
  - **dedup e listas:** a fila continua consultada pelos dígitos (o contrato do `/api/v1` não mudou), e o resultado é
    filtrado pelo pedido; a raw, a gold, o histórico e a planilha comparam os dígitos e o lado (GC ou não) com o
    `sqlDoMesmoPedido`. O GC e o SH de mesmos dígitos nunca se barram;
  - **`/api/reenvio/existente`:** o `pedido` da resposta é o GC inteiro no GC (os dígitos no SH, como antes);
  - **backoffice:** os itens do GC vêm pelo `order_name` (`backoffice/servidor/pedido.ts`).
- **A solicitação da tela que não deu certo também é registrada (2026-11-27, decisão deste app, atrás da trava
  `REGISTRAR_FALHA_DA_TELA=on`, desligada por padrão).** Na Black, o Cosmos lento fez o `/api/sheets/append` barrar
  reenvios sem gravar nada. Com a trava:
  - **o que é registrado:** no reenvio das 6 marcas do Cosmos, o dedup do Cosmos sem resposta, a recusa do Cosmos, o
    Cosmos sem resposta depois do `POST /resend` e o dedup fora do ar. A recusa por falta de saldo (`OUT_OF_STOCK`) fica
    de fora desde 2026-12-15, a pedido do usuário ("no caso do sem saldo ele não deve nem ir para a planilha e nem para o
    Metabase"): volta como sem a trava, sem fila nem planilha, e a tentativa anterior que a tela mandou fica como está
    (`semRegistroPorFaltaDeSaldo`). Com `"esperaDeSaldo": true` (v52), vira a espera de saldo, acima. O reenvio das marcas sem Cosmos (Ápice, Yenzah,
    Denavita, Gobeaute) fica de fora (2026-12-07): quem o executa é a operação, e a linha "não realizado" com a nota
    "Envie de novo pela Central" o tirava do fluxo e fazia a agente mandar de novo (o SH1840791AP ficou com 3 linhas).
    Nelas, a falha volta como sem a trava, sem gravar nada. No reembolso, os 422 (cancelado antes de faturar por fraude
    ou com chargeback, chave Pix exigida e ausente; o sem NF e o GC sem NF deixaram de ser falha em 2026-12-17) e o
    dedup fora do ar, menos na Ápice, pelo mesmo motivo (2026-12-07). O caso vai à fila sem automação, com `status_execucao`
    Cancelado e `responsavel_execucao = "CX Hub"` (a DAG só aceita Realizado, Cancelado e Pendente). O "a conferir" (o
    Cosmos sem resposta depois do envio) vai Pendente, e a gold casa o `-R-n` se o reenvio existir. A linha vai à
    planilha com o status na coluna de status e a nota `[CXHub] <status>: <o que fazer>` nos comentários (reenvio, sem os
    campos da automação) ou nas observações (reembolso). As planilhas de reembolso da Yenzah e da Denavita não têm
    observações: lá vai só o status, em "Status Reembolso";
  - **a resposta:** o mesmo `code`, texto e status HTTP de antes, mais `idSolicitacao`, `reason: REGISTRADO_SEM_EXECUCAO`
    e `statusRegistrado` (o texto da coluna de status);
  - **a nova tentativa:** a tela manda o `idSolicitacao` no corpo, e o CX Hub atualiza o mesmo caso (Pendente; "Automação"
    de responsável quando o Cosmos fez o reenvio) e reescreve a mesma linha. O id só vale para um caso sem execução do
    mesmo tipo, marca e pedido. Sem o id, ou com um que não vale, vale o caso mais recente do pedido na fila nas últimas
    24 h, se ele for sem execução (2026-12-07): a agente que abria um formulário novo, em vez do "Enviar de novo", deixava
    uma linha morta por tentativa (22 pedidos de reenvio e 4 de reembolso entre 27/11 e 07/12). As 24 h são a janela do
    dedup e da consulta ao Cosmos. Nada achado, vale o dedup;
  - **o "a conferir" se resolve sozinho (2026-12-07):** depois de cada rodada do lote (200 ou 500), em segundo plano
    (`ctx.waitUntil`, teto de 25 s), o cron pega até 10 reenvios cuja execução atual na fila é Pendente com o "CX Hub"
    (os dos últimos 7 dias, os mais antigos primeiro) e pergunta ao Cosmos, com o token de serviço, se o pedido tem um
    reenvio não cancelado criado desde o caso e antes do caso seguinte do mesmo pedido, se houver (o reenvio do caso
    refeito em outra linha é dele: sem esse limite, a linha velha do SH1751637KS viraria um segundo "Realizado"):
    - achou: a linha vira "Realizado", com "Automação" e o código da NFD "Pendente", e a nota vira
      `[CXHub] Reenvio confirmado no Cosmos: <SH…-R-n>, …`; o caso vai Pendente com "Automação";
    - não achou, 1 h depois do envio: a linha vira "Reenvio não realizado (o Cosmos não criou o reenvio)", com a nota de
      enviar de novo, e o caso vai Cancelado com "CX Hub" (a nova tentativa o reaproveita);
    - o Cosmos sem resposta, ou sem o reenvio antes de 1 h: a próxima rodada pergunta de novo.

    A planilha vai antes da fila (se ela falhar, o caso continua "a conferir"), e só muda o que o CX Hub escreveu: a
    célula de status que ainda diz "a conferir" e a nota `[CXHub]`. O resultado vai ao log
    (`[A conferir no Cosmos] {...}`). Código: `api/conferenciaDoCosmos.ts`;
  - **a fila que recusa:** a linha vai assim mesmo, e a resposta é a da fila incerta (não repita);
  - **o cancelamento:** o do mesmo pedido em 24 h é barrado com `DUPLICATE_CANCELLATION`;
  - **antes de ligar:** a Central precisa mandar o `idSolicitacao` na nova tentativa e mostrar o `statusRegistrado`; o
    texto do status do reembolso precisa ser alinhado com o financeiro (a planilha é de onde ele paga), e os indicadores
    (Monitor da Black, backoffice) precisam ignorar o Cancelado do "CX Hub".

  Código: `cxhub/shared/lib/fila/semExecucao.ts`, `processResend.ts`, `processRefund.ts`, `processCancellation.ts`,
  `cxhub/shared/lib/sheets/gravarLinha.ts` e `api/conferenciaDoCosmos.ts`.
- **Reenvio e reembolso do mesmo pedido não andam juntos, para quem pede (2026-11-30, `crossDedup`).**
  - **O problema:** o dedup de 24 h só via o mesmo tipo. O extravios-gobeaute (o lote de extravio, roubo, avaria e
    devolvido) confere a base de tratativas do Supabase, que só carrega às 07:00 e às 14:00. Com isso, um reembolso
    registrado à tarde deixava passar, no mesmo dia, um reenvio do mesmo pedido.
  - **O que faz:** com `"crossDedup": true` no corpo, o `POST /api/reenvio/bot` procura um **reembolso** do pedido, e o
    `POST /api/refund/submit` procura um **reenvio**. A regra é a do dedup (`solicitacaoRecenteNoRegistro`): fila + raw,
    24 h, a mesma marca e o mesmo pedido, sem o cancelado nem o recusado pela DAG.
  - **A resposta:** com um, `200` com `REFUND_EXISTS` ou `RESEND_EXISTS` e a mensagem de quem pediu e quando, sem
    gravar nada. Sem conseguir ler a fila, `503 UNKNOWN_ERROR`; no bot, com `reason: RECORD_UNAVAILABLE`. Repetir é
    seguro. Com o Data Mart fora, vale só a fila, como no dedup (abaixo).
  - **Quando roda:** antes de qualquer ERP, gateway ou gravação, também no modo de teste. No bot, roda antes do
    interruptor `executeResend: false`.
  - **Por que é opcional (decisão do usuário):** a tela do CX Hub (`rpaiagogroup/cx-hub`) não conhece código novo. No
    reenvio ela mostraria o resultado em branco, e no reembolso "erro de conexão". O Typebot e o Portal também não os
    conhecem. Quem manda o campo é o extravios-gobeaute.
  - **Código:** `api/checagemCruzada.ts`, chamado pelas duas rotas.
- **Pedido com chargeback não tem reenvio nem reembolso (2026-12-04, `travaChargeback`; ligada por padrão desde 2026-12-30).**
  - **O problema:** a operadora do cartão devolve o dinheiro à cliente pela contestação; reenviar ou reembolsar paga
    duas vezes. A Central de Tickets (v509) já barra na tela dela; faltava quem chama o CX Hub direto (o
    extravios-gobeaute e, no futuro, outros clientes).
  - **O que faz:** no `POST /api/reenvio/bot`, no `POST /api/sheets/append` e no
    `POST /api/refund/submit`, o registro consulta o chargeback do pedido no Data Mart e, com um (qualquer motivo,
    qualquer situação), responde `200` com `CHARGEBACK_EXISTS` e a mensagem com a operadora, o motivo e a data, sem
    gravar nada (nem a tentativa sem execução). No reenvio, `sentToAPI: false`.
  - **A consulta (a da Central):** as tags do pedido pelo índice da `gold.fct_shopify_orders`; delas, os tokens de 13 a
    20 dígitos (o número do checkout; o CPF e o id da cliente têm 11). Com eles, a `gold.cb_unificado_detalhe` (com o
    motivo) e o dossiê `raw.cb_dossies`, que tem o pedido do Mercado Pago (na unificada, o MP lança o caso na marca da
    conta e quase sempre sem o pedido). Sem filtro de marca. ~15 ms no banco. O dossiê
    casa também pelo `numero_pedido_loja` (`SH{n}{sigla}`, 2026-12-30): o código do Pagar.me é alfanumérico e não fica
    nas tags. Medida em 30/12 com um pedido de cada uma das 9 marcas: de 15 a 35 ms no banco. O dossiê sem o número da
    loja (67 dos 82 do Pagar.me, quase todos anteriores a 25/11) não é achado. O GC é procurado só no dossiê: as tags
    dele nunca têm o número do checkout, e lê-las pelo nome, sem índice, levou de 7 a 64 s.
  - **Quando roda:** dentro do registro (`processResend`, `processRefund`), começa junto do dedup e responde depois
    dele: o `DUPLICATE_*` e o `*_EXISTS` do `crossDedup` vêm antes. Vem antes de qualquer gravação (fila, planilha,
    Cosmos, registro sem execução) e da recusa por falta de NF. Também no modo de teste. Só nas marcas do Data Mart (`MARCA_NO_DATA_MART`: as 9 Gobeaute e,
    desde 2026-12-22, a BN Cachos): a `gobeaute` não está lá.
  - **Data Mart fora ou lento (teto de 3 s):** não barra, como na Central. O log diz `chargeback não conferido`, e a
    nota `[CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA]` vai na frente das observações da linha.
  - **O modo estrito (`"travaChargebackEstrita": true`, 2026-12-30):** para as chamadas automáticas. Sem conferir (Data
    Mart fora, lento ou número ilegível), responde `200` com `CHARGEBACK_NOT_CHECKED` e `retryable: true`, sem gravar
    nada. No bot, a exceção é a linha garantida depois de o Cosmos não confirmar o reenvio (`ERP_REFUSED`): a trava já
    tinha deixado passar, e o reenvio pode existir, então ela vai com a nota.
  - **Ligada por padrão (decisão do usuário de 2026-12-30):** até ali era opcional, e desde 01/10 25 pedidos com
    chargeback ganharam reenvio ou reembolso. Só `"travaChargeback": false` a desliga, para o pedido que o time de
    chargeback liberou, e as observações levam `[TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE <quem pediu>]` (o `handledBy`
    ou, no `/api/sheets/append`, o `data.responsavel`).
  - **Na saúde:** o `CHARGEBACK_EXISTS` e o `CHARGEBACK_NOT_CHECKED` são neutros, como o `REFUND_EXISTS`.
  - **Código:** `cxhub/shared/lib/datamart/chargebackServer.ts` (`travaDoChargeback`), a consulta em `pedidoServer.ts`
    (`sqlDoChargebackDoPedido`, que o NF "0" também usa) e `pedeTravaChargeback` em `api/checagemCruzada.ts`.
- **A transportadora do reenvio do bot sai do serviço do pedido (2026-12-07).**
  - **O problema:** em 06 e 07/12, 9 reenvios do Typebot de pedidos DiasLog Standard saíram pela DiasLog SP, outro
    serviço, que não está cadastrado em nenhuma conta da Intelipost. O Typebot manda "Diaslog", e o nome casava com a
    chave da DiasLog SP. No Cosmos o pedido diz só "Dias Log"; quem diz qual é o `service_name`.
  - **A regra (`escolherTransportadora`):**
    - sem `reshipment.carrier.name`, com o nome da mesma transportadora do pedido ("Diaslog", "Dias Log", "Loggi") ou
      com um nome fora do mapa, vale o serviço do pedido na modalidade Expresso: `NORMAL_DIASLOG_STANDARD` vira
      `EXPRESSO_DIASLOG_STANDARD`, com o id da marca;
    - com o nome de outra transportadora ("J&T Express" num pedido Loggi, como no reenvio em massa do Norte, ou
      "DiasLog SP" por extenso), vale a que o bot pediu;
    - com o serviço do pedido fora do mapa (DiasLog RJ, Rede Sul), segue como antes: o nome e, sem ele, o par do pedido.
  - **O mapa:** ganhou DiasLog Standard, Anjun Express e Log Serviços nas 6 marcas. A Rituária passou aos ids da
    organização 9 (até a v36 eram os da Barbour's, e o Cosmos gravava o reenvio com o carrier do pedido original).
  - **Código:** `cxhub/modules/reenvios/actions/carrierMap.ts` e `buildBotResendData.ts`.
- **A cotação do reenvio do bot (`COTACAO_NO_BOT`, 2026-12-08; o site desde 2026-12-10, e a Intelipost junto desde
  2026-12-28).** Este item é a parte do site; a decisão com as duas fontes está no item seguinte.
  - **O problema:** o reenvio saía pela transportadora do pedido sem saber se ela atende o CEP de entrega (o endereço
    novo do bot pode ser de outra região). A Central de Tickets já cota assim.
  - **A fonte (decisão do usuário em 10/12/2026):** de 08 a 10/12 a cotação era na Intelipost, pelo GoAccess (o cadastro
    da conta e um `quote_by_product` por transportadora). Saiu por inconsistência: desde 06/12 ela não cotava nenhuma
    transportadora do CD ES para parte de São Paulo, e em 10/12 o GoAccess passou a dar 403 na chave. No lugar entrou a
    API de cotação do site da Gobeaute, a mesma do checkout e a mesma que é reserva na Central ("a api de cotação
    funciona normal em todos os casos"). A Intelipost saiu inteira da cotação e voltou, ao lado do site, em 28/12.
  - **O secret:** `COTACAO_NO_BOT` = `desligado` (ou ausente: nada muda, nenhuma chamada), `simular` ou `ligado`. Outro
    valor vale desligado, com a linha no log. A chave do site é a `COTACAO_GOBEAUTE_API_KEY` (a mesma da Central); sem
    ela, toda cotação fica "sem resposta" (em `ligado`, 424).
  - **Quando:** só no reenvio que iria ao Cosmos, depois das guardas e antes do dedup do registro. Em `simular`, roda
    depois da resposta (`after()`, teto de 25 s), sem atrasar o bot; no `testMode`, roda antes e a decisão vem na
    resposta (veja "A decisão na resposta"). Em `ligado`, roda antes do Cosmos, com teto de 25 s dentro do que sobra da
    fase do Cosmos, sem tocar na reserva das postagens.
  - **Os Correios ficam (decisão do usuário em 10/12):** a original Sedex ou PAC nunca é trocada e nem chega a ser
    cotada (`original_atende` com `fonte: 'correios'`). Os Correios atendem todo CEP, e o site não devolve a modalidade
    que não vende no checkout.
  - **A pergunta:** `POST https://cotacao.gobeaute.com.br/api/v1/quote/{marca}`, com o `x-api-key`. O corpo é o da
    Central: `zipcode` (o CEP do reenvio, com hífen), `skus` (SKU, quantidade, preço e peso de cada item do reenvio,
    15 × 15 × 15 cm) e `cart: { promocode: null }`. O peso sai da remessa mais recente do pedido com peso em
    `gold.fct_intelipost_orders` (teto de 4 s), repartido pelas unidades; sem ela, 1 kg (`pesoEstimado`). O preço é o de
    cada item (sem itens, um só com o valor da remessa). O site escolhe o CD sozinho. Cada chamada tem teto de 8 s; a falha de rede, de tempo, 5xx ou 429 tem uma nova tentativa (só o 429
    espera, o `Retry-After` até 3 s).
  - **A leitura:** o 200 com `quotes` é a resposta. Cada opção traz o serviço (`service_code`, ex.: `NORMAL_J&T`, ou o
    `service`), a modalidade (`name`), o frete do checkout (`price`) e o prazo (`days`). O serviço sai sem a modalidade
    (`J&T`) e com as filiais juntas (`J&T_SP` = `J&T`); a DiasLog SP desativada fica de fora; no mesmo serviço em duas
    modalidades vale a mais barata. O site devolve só o que o checkout venderia: a melhor opção de cada modalidade, e
    não todas as transportadoras. O resto (401, 403, 4xx, 5xx, tempo, corpo sem `quotes`) é "sem resposta".
  - **A decisão só com o site (desde 28/12, quando a Intelipost não responde):**
    - a original está na resposta do site: segue com ela;
    - não está, ou é desativada: troca pela opção **de menor frete** do site que tem chave no `CARRIER_MAP` da marca
      (empate: o menor prazo, depois a ordem da resposta). O frete é o preço do checkout, e não o custo da
      transportadora: é o que o site tem. A troca vai ao `carrierId` e ao `carrierServiceName`, à coluna da
      transportadora do reenvio e aos comentários: `[CXHub] Original X não atende o CEP 01310-xxx na cotação do site;
      reenvio por Y (cotação: frete R$ 6,90, 3 dias)` (pedido do usuário em 07/12);
    - nenhuma opção usável (o site não trouxe nenhuma, ou só transportadoras sem chave no mapa): registro sem automação,
      `reason: CARRIER_NO_COVERAGE`, sem aviso (é dado do endereço). Com `"retryNoCoverage": true` no corpo (só o
      booleano `true`; a string `"true"` não vale, como no `crossDedup`), nada é gravado:
      `200 { code: "CARRIER_NO_COVERAGE", reason: "CARRIER_NO_COVERAGE", sentToAPI: false, message, cotacao }`, com a
      mensagem `Nenhuma transportadora atende o CEP na cotação do site — nada foi registrado nem reenviado (<detalhe>)`
      (o detalhe é o da linha do registro: o CEP mascarado, a original e o que o site trouxe). Sem aviso ao Slack e
      neutro na saúde. A resposta sai antes do registro, então o dedup de 24 h e a trava do chargeback não chegam a
      rodar (o `crossDedup` roda antes da cotação e vale). Quem manda o campo é o extravios-gobeaute (pedido de
      08/12/2026), que tenta de novo depois, e a nova tentativa pergunta ao site de novo (2026-12-24). O Typebot e a tela não mandam o campo, e para eles nada muda;
    - o site sem resposta, também na nova tentativa (e, desde 28/12, a Intelipost também sem): `424 CARRIER_QUOTE_UNAVAILABLE`, nada gravado, com aviso ao Slack.
      Exceção deliberada à garantia da linha: reenviar sem saber se a transportadora atende é o que a cotação evita, e
      a nova tentativa resolve.
  - **A decisão na resposta (`cotacao`, 2026-12-08, pedido do extravios-gobeaute):** sempre que a cotação roda antes da
    resposta (`ligado`, ou o `testMode` em `simular` ou `ligado`), a resposta traz `cotacao`: `modo`, `decisao`
    (`original_atende`, `troca`, `nenhuma_atende` ou `sem_resposta`), `original`, `transportadora` e `porque` (na
    troca: `nao_atende` ou `desativada`), `porque` (em `nenhuma_atende`), `motivo` (em `sem_resposta`), `fonte` (`site`,
    `memoria`, `correios` ou `nenhuma`), `atendem` (as opções do site: `nome`, `modalidade`, `preco`, `prazoDias`) e
    `pesoEstimado`. Até 10/12 trazia também `naoAtendem`, `semResposta`, `cadastro` e `origemEstimada`, que eram da
    Intelipost e saíram; o `preco` passou a ser o frete do checkout. Vem em toda resposta que sai depois da
    cotação: o sucesso, o registro sem automação (o `CARRIER_NO_COVERAGE`, com ou sem o `retryNoCoverage`, e também o
    `ERP_REFUSED` depois de uma troca), o `DUPLICATE_RESEND` e o 424. No `testMode` vem também no `apiPreview.cotacao`,
    como antes. Só a recusa do chargeback (`CHARGEBACK_EXISTS`, `CHARGEBACK_NOT_CHECKED`) volta sozinha, sem ela. Nunca leva o CEP nem a chave (a
    mensagem do site que repetir o CEP sai mascarada). Em `simular` fora do `testMode` não vem, porque a cotação roda
    depois da resposta; nas marcas sem Cosmos também não, porque não há cotação.
  - **A memória (`env.DB`, `api/cacheDaCotacao.ts`):** a resposta do site vale 3 dias por marca e CEP
    (`cache_cotacao_site`): o mesmo CEP em outro pedido não pergunta de novo (pedido do usuário em 07/12). O peso não
    entra na chave, então o frete guardado é o do primeiro pedido e só serve para escolher. A resposta sem nenhuma opção
    não vale da memória: o site é perguntado de novo (2026-12-24). O "sem resposta" nunca é guardado. A poda apaga o que passou de 3 dias,
    no máximo uma vez por hora. A guarda fora do ar vale como sem memória. As tabelas da Intelipost
    (`cache_cotacao_cadastro` e `cache_cotacao_veredito`) são apagadas na primeira leitura.
  - **Log e saúde:** uma linha por cotação, `[Cotação no bot] <marca> <pedido> (<modo>): original X <atende | fora da
    cotação | dos Correios (fica sem cotar) | desativada (nunca usada) | sem resposta>; fonte <fonte>; N opções do site
    (J&T Normal frete R$ 6,90, 3 dias; …); [faria: ]<decisão>; CEP 01310-xxx[; peso de 1 kg]; N ms [notas]`, sem o CEP
    inteiro e sem a chave. A opção sem `quote_id` (a contingência do site) vale igual e só ganha "sem quote_id" no log.
    O componente `cotacao_bot` (não crítico) conta a cotação sem resposta como erro, fora do `testMode`; o
    `dep_cotacao_site` (2026-12-10) mede as chamadas ao site.
  - **Código:** `cxhub/shared/lib/cotacao/cotacao.ts` (as regras puras), `cotacaoServer.ts` (a chamada, a remessa e a
    memória), `cxhub/modules/reenvios/actions/cotacaoDoBot.ts` (a ligação com o reenvio e a `previaDaCotacao`),
    `cotarNoBot` e `recusarSemCotacao` na rota do bot, `pedeRetentarSemCobertura` em `api/checagemCruzada.ts` e
    `api/cacheDaCotacao.ts`. Até 10/12 as regras moravam em `cxhub/shared/lib/intelipost/`.
- **A cotação com a Intelipost e o site juntos (2026-12-28).**
  - **O problema:** no lote de 24/12/2026 (580 reenvios, quase todos pedidos pela J&T), o bot trocou 14: 9 para Sedex, 4
    para Logan e 1 para a Anjun Express, que o lote proibia. A Intelipost cotava a J&T nos 580. O site só devolve a
    melhor opção de cada modalidade, e "não veio no site" foi lido como "não atende o CEP". O preço dele também não é o
    custo: é o frete cobrado da cliente, que pode ser R$ 0.
  - **Quando:** sempre que a cotação roda (`COTACAO_NO_BOT`). Não há secret para escolher a fonte (decisão do usuário).
  - **As perguntas:** o site (com a memória de 3 dias) e a Intelipost saem ao mesmo tempo, no mesmo prazo. À Intelipost
    vão duas: uma só pela transportadora pedida (o `delivery_method_id` dela) e uma sem id, com as opções da conta. Depois,
    uma segunda rodada pergunta pelo id o custo de cada opção que veio só no site, também quando a original fica (é o que
    preenche o `custo` da resposta).
  - **O GoAccess:** `POST {INTELIPOST_GATEWAY_URL}/{marca}/quote_by_product`, com a `INTELIPOST_GATEWAY_KEY`, que precisa
    poder escrever (é um POST; a chave só de leitura leva 403 `write_not_allowed`). No máximo 10 consultas a cada 10 s,
    por isolate do Worker; o 429 espera o `Retry-After`, e a rede e o 5xx têm uma nova tentativa. O que não couber no prazo
    fica sem custo. A origem é o CEP da última remessa do pedido no Data Mart; sem ela, a do CD. Nada da Intelipost é
    guardado.
  - **A decisão:**
    - os Correios ficam sem cotar, e a desativada nunca atende, como antes;
    - a pedida atende se a Intelipost a cotou **ou** o site a trouxe, e então fica, mesmo mais cara;
    - só troca quando a Intelipost, perguntada por ela, diz que não atende **e** o site não a trouxe. As opções das duas
      viram uma lista só, por transportadora, do menor custo da Intelipost para o maior (empate: o menor prazo). A que
      ficou sem custo vai ao fim, pelo prazo. O preço do site nunca é comparado com o custo;
    - a Intelipost não disse se a pedida atende: vale só o site, com a falha no log e no `cotacao_bot` (erro);
    - só o site falhou: decide a Intelipost. Sem a resposta dela pela pedida, é `sem_resposta`, e não uma troca: faltar
      na lista da conta não prova que ela não atende;
    - as duas falharam: o 424, com o motivo das duas.
  - **`reshipment.carrier` no corpo:** `fixa: true` nunca troca; sem cobertura, responde
    `200 CARRIER_NO_COVERAGE` sem gravar nada, como o `retryNoCoverage`. `vetadas: ["ANJUN_EXPRESS"]` nunca são a troca. O
    valor torto (`"true"`, serviço desconhecido) leva 400, porque ignorado o lote sairia pela transportadora proibida. Na
    Ápice, valem quando a pedida é um serviço desativado, inclusive contra a reserva "Correios Sedex".
  - **A resposta:** os campos de antes não mudam (o `preco` segue o do site). Entram `fontes`, `originalAtendePor` e, em
    cada `atendem[]`, `fonte`, `custo`, `custoPeloId`, `semCustoIntelipost` e `precoSite`. A `fonte` do topo ganha o
    valor `intelipost` (o site não respondeu, e a Intelipost sim).
  - **O log:** a linha `[Cotação no bot]` ganha `(Intelipost: ok; site: memoria)`, a fonte e o custo de cada opção.
  - **Código:** `cxhub/shared/lib/cotacao/cotacaoDaIntelipost.ts` (a pergunta, a leitura e o ritmo do GoAccess),
    `opcoesDaCotacao` e `decidirCotacao` em `cotacao.ts`, `cotarReenvio` em `cotacaoServer.ts`, e `lerEscolha` em
    `cotacaoDoBot.ts`.
- **A DiasLog SP desativada (2026-12-08).**
  - **O problema:** o CD SP fechou em 03/2026, e a DiasLog SP (`EXPRESSO_DIASLOG_SP`, id 21196 na Intelipost) saiu do
    cadastro das contas (o `GET /info` de 04/12). Mesmo assim, o CX Hub criou cerca de 169 reenvios por ela desde 13/11:
    91 ficaram em "Etiqueta criada" e 76 em "Falha ao criar pedido". Eles entravam por três caminhos:
    - no bot, um nome que não batia caía no `resolveCarrierLoose`, e a chave `'Diaslog'` do `CARRIER_MAP` é a SP;
    - o pedido antigo `NORMAL_DIASLOG_SP` virava `EXPRESSO_DIASLOG_SP`;
    - o formulário da Central mandava `EXPRESSO_DIASLOG_SP`.
  - **A lista:** `SERVICOS_DESATIVADOS`, em `cxhub/shared/lib/servicosDesativados.ts`, guarda cada serviço sem o
    `NORMAL_`/`EXPRESSO_`, com a data, o motivo e os nomes da família. Um serviço novo a desativar entra ali.
  - **A porta (`processResend`):** a tela, o bot e quem mais chegar passam por ela. O reenvio que vem com automação,
    numa das 6 marcas do Cosmos e com um `carrierServiceName` desativado, não vai ao Cosmos:
    - perde a automação (`stripAutomation`);
    - os comentários ganham `[CXHub] DiasLog SP desativada (CD SP fechado em 03/2026): escolha outra transportadora
      (EXPRESSO_DIASLOG_SP barrado)`;
    - a resposta é `SUCCESS_SHEETS_ONLY` com `reason: CARRIER_DISABLED`, e a mensagem começa pelo motivo;
    - no `testMode`, o `SUCCESS_TEST_MODE` traz o mesmo motivo e o mesmo `reason`;
    - não há aviso no Slack (severidade `nenhuma`), porque nenhum sistema quebrou.
  - **A cotação:** a desativada nunca é escolhida (a opção do site com ela fica de fora). Quando ela é a original, vai à
    troca com `porque: 'desativada'`, mesmo que o site a traga. A anotação não leva o CEP: `Original Diaslog: DiasLog SP
    desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação: …)`. Se nenhuma outra serve, a resposta é
    `CARRIER_NO_COVERAGE`, e o detalhe diz que a original está desativada.
  - **Os nomes no bot:** "Diaslog", "Dias Log" e "DiasLog SP" são comparados sem acento, espaço nem pontuação.
    - Se o pedido tem serviço, vale o dele, a menos que seja a SP.
    - Se não tem, a chave da SP segue para a cotação, que a troca (decisão do usuário em 08/12).
    - Com a cotação desligada, a porta registra o reenvio sem automação.
  - **O log:** cada reenvio barrado gera uma linha `[Serviço desativado] <marca> <pedido>[ (ensaio)]: <serviço> barrado →
    <destino>`, sem CEP e sem dado da cliente. O destino é um destes:
    - `registro sem automação` (a porta);
    - `troca por X (frete R$ …, N dias) (cotação)`;
    - `nenhuma atende o CEP: registro sem automação (cotação)`;
    - `cotação sem resposta: 424, nada gravado`.
  - **O formulário e a chave `'Diaslog'`:** a lista de transportadoras de reenvio do `form-data` do rota-dados-cxhub,
    lida em 08/12 sem mudar nada, só tem J&T Express, PAC e Sedex nos três CDs. A chave `'Diaslog'` do `CARRIER_MAP`
    fica só para reconhecer o nome no histórico e no bot. Tire-a quando o log passar alguns dias sem
    `[Serviço desativado]`. A Central monta o serviço com o `CX_CARRIER_MAP` dela e terá a mesma trava num PR próprio.
    Até lá, a porta daqui barra o que ela mandar.
  - **Código:** `cxhub/shared/lib/servicosDesativados.ts`, a porta em `processResend.ts`, `decidirCotacao` e
    `anotacaoDaTroca` em `cotacao.ts`, `chaveDoNomeDesativado` em `carrierMap.ts` e `escolherTransportadora` em
    `buildBotResendData.ts`.
- **A Logan de volta (2026-12-24).**
  - **O problema:** a Logan voltou a operar na Gobeaute em 17/12 (SP e MG), confirmado pelo time de transportes em 18/12, e
    o bloqueio de 14/12 ficou. A cotação descartava a opção dela, a lista ficava vazia e a resposta era
    `CARRIER_NO_COVERAGE`: 43 casos do extravios-gobeaute ficaram parados. Nas regiões de CEP deles, a Logan era a única
    opção em 107 de 133 cotações de 21 a 23/12 (`gold.fct_intelipost_quote_options`).
  - **O que mudou:** a `LOGAN_EXPRESS` saiu de `SERVICOS_DESATIVADOS`, e a resposta guardada sem nenhuma opção deixou de
    valer: a vazia de antes barraria o CEP por mais 3 dias.
- **A Logan desativada (2026-12-14, desfeita em 2026-12-24).**
  - **O aviso:** o time de transportes avisou que a Logan não coleta mais na Unilog e só segue coletando na Estoca, para
    a Ápice (CD ES). Pediu que os times e as automações não fizessem mais reenvio por ela.
  - **O que os dados mostram (14/12, só leitura):** na Intelipost (`gold.fct_intelipost_orders`), as 6 marcas do Cosmos
    e a Yenzah saem da Unilog ("LESCENT/KOKESHI ES" e "BEAUTY HUB VAREJO LTDA ES"). Lá, as remessas pela Logan pararam
    entre 06 e 09/12, e só 6 da Barbour's apareceram depois de 10/12. A Ápice sai da Estoca ("AP COSMETICS") e segue
    pela Logan (2.332 remessas de 10 a 14/12). No Cosmos, foram 570 reenvios pela Logan de 14/11 a 08/12, e nenhum
    depois.
  - **A regra:** a Logan (`LOGAN_EXPRESS`) entrou em `SERVICOS_DESATIVADOS` e segue tudo o que vale para a DiasLog SP:
    - a porta do Cosmos registra sem automação, com `reason: CARRIER_DISABLED`;
    - a cotação nunca a escolhe, e o pedido que foi por ela vai à troca;
    - o bot pedindo "Logan" num pedido de outra transportadora fica com a do pedido.

    O motivo nos comentários é `Logan desativada (não coleta mais na Unilog desde 14/12/2026): escolha outra
    transportadora`.
  - **Por que vale para toda marca:** a lista não tem marca nem CD, e o app só executa reenvio nas 6 marcas do Cosmos,
    que saem todas da Unilog. A Ápice não tem Cosmos e não passa por nenhuma das barreiras: a operação executa o
    reenvio dela, e a Logan segue valendo lá. A Yenzah também é executada pela operação. Na Denavita e na Gobeaute (o
    Bling), não houve remessa pela Logan. Desde 23/12, a
    exceção da Ápice está na própria entrada (`menosEm`), porque a cotação passou a rodar nela (a Loggi, abaixo).
  - **A memória da cotação:** a `leituraDaCotacao` tira os desativados só da resposta nova. A resposta guardada (3 dias)
    também perde o serviço desativado ao ser relida (`cotarReenvio`). Sem isso, uma resposta com a Logan, guardada
    antes do deploy, faria dela a troca, e a porta do Cosmos registraria o reenvio sem automação, em vez de ele ir à
    próxima opção.
  - **A chave `'Logan'`** do `CARRIER_MAP` fica, como a `'Diaslog'`: sem ela, o pedido que foi pela Logan não teria a
    original para a cotação trocar.
  - **Os reenvios já criados pela Logan** antes do bloqueio não são tratados pelo app.
- **A Loggi desativada, e a cotação na Ápice (2026-12-23).**
  - **O problema:** a Loggi não coleta mais na Estoca, de onde sai a Ápice. Dos 65 envios da Ápice criados por ela desde
    29/11, nenhum foi despachado. Dos 49 que a operação listou em 22/12, 22 tinham sido pedidos pelo bot com "Loggi",
    porque o extravios-gobeaute manda a transportadora do pedido original. Nas 6 marcas do Cosmos isso não acontecia: o
    site não oferece a Loggi, e a cotação a trocava. A Ápice, só registrada, não passava pela cotação.
  - **A regra:** a Loggi (`LOGGI_STANDARD`) entrou em `SERVICOS_DESATIVADOS`. Na Ápice, o bot que a pede (ou que não manda
    nome num pedido dela) vai à cotação do site, e a linha sai com a opção de menor frete, com a anotação nos comentários
    e o `cotacao` na resposta (`decisao: troca`, `porque: desativada`).
  - **A reserva:** sem opção do site, sem resposta, sem o pedido ou sem `COTACAO_NO_BOT=ligado`, a linha vai com
    "Correios Sedex", que atende todo CEP. Não há 424 nem `CARRIER_NO_COVERAGE` na Ápice.
  - **O que não muda:** a transportadora ativa segue como veio, sem cotar, e a tela não passa por aqui.
  - **O que não resolve:** quem cria o reenvio da Ápice é o Grok Bot ou a operação, no Olist. Eles precisam usar a
    `transportadora_reenvio` do caso; a cópia do pedido mantém a original.
- **O dedup de 24 h com o Data Mart fora decide só pela fila (2026-12-01).**
  - **O problema:** o dedup lê a fila (o `env.DB`) e a raw (o Data Mart, pelo Metabase). Com a réplica do Data Mart
    saturada, a raw não respondia em 5 s, e o reenvio e o reembolso eram recusados: `503` na checagem cruzada, linha
    "não realizado (erro de comunicação com o registro)" na tela. Em 01/12, foi isso a tarde toda.
  - **O que faz:** quando o Metabase falha na raw (`MetabaseError`), o dedup decide só pela fila, com a janela 30 min
    maior. A raw conta as 24 h da hora do lote, que é até ~20 min depois da criação, e a fila conta da criação. O log
    registra `[Fila] dedup de <TIPO> <marca>: a raw não respondeu (…); vale só a fila`. A falha que não passa sozinha
    (chave, permissão, SQL) vai ao log como erro. Erro da fila continua recusando.
  - **Por que a fila basta:** desde 04/11 todo caso chega à raw pelo lote da fila, que guarda o gravado por 7 dias e o
    pendente até gravar (conferido na raw em 01/12: fora a fila, só houve o disparo direto de 30/10 a 03/11 e 3 edições
    do `backoffice-hub` separado). O que só a raw sabe são as edições desse app, que não passam pela fila. Um
    cancelamento feito lá só deixa o pedido barrado até a raw voltar.
  - **Onde vale:** o dedup do `POST /api/sheets/append`, do `POST /api/refund/submit`, do bot e do cancelamento, e a
    checagem do `crossDedup`. A nova tentativa de um caso sem execução (`idSolicitacao` da que falhou) também é
    validada só pela fila. Continuam exigindo o Data Mart: a gestão do reembolso (concluir, cancelar, atualizar,
    sincronizar) e o `GET /api/reenvio/existente`, que lê a lista do registro na raw.
  - **Código:** `cxhub/shared/lib/fila/estado.ts` (`lerARaw`) e `semExecucao.ts`.
- **O reenvio da Denavita, da Gobeaute e da BN Cachos criado no Bling (2026-12-08; a BN Cachos, 2026-12-30;
  `REENVIO_NO_BLING=on`, desligado por padrão).**
  - **O que muda:** antes, essas marcas só registravam, e a operação emitia a NFD de devolução e criava o reenvio à mão. Agora o
    `/api/sheets/append` e o bot chamam o app bling-resender (`BLING_RESENDER_URL`, `BLING_RESENDER_API_KEY`), que faz
    as duas coisas. O caminho fica no `processResend`, fora do modo de teste, depois do dedup e da trava do chargeback e
    antes da fila. O que sai vai como executado (`SUCCESS`, `sentToAPI: true`).
  - **As escolhas (do usuário, 2026-12-08):**
    - vão os SKUs do "produto a reenviar" como vieram, com o substituto e o mimo. O bling-resender não recebe
      quantidade, e o 422 dele leva o caso à operação;
    - a transportadora do reenvio só vai quando a agente trocou a do pedido;
    - o reenvio que o Bling ainda não aceita porque a NFD não foi autorizada (o 202) é tentado de novo por até 25 s.
      Depois disso, a solicitação é registrada pendente, e o cron do lote termina o reenvio;
    - vale para a tela e para o bot. O `X-On-Behalf-Of` é o `x-usuario-email` ou, sem ele, o
      `x-godeploy-user-email` do gateway (no bot, o dono da `gdk_`).
  - **O registro depois do Bling (2026-12-22):** os 16 s da entrega à fila contam de quando ela começa. Até a v62, o bot
    os contava desde antes do Bling, e a etapa com mais de ~15 s deixava o reenvio criado e sem registro.
  - **Na dúvida, não cria:**
    - a busca vem sempre antes. Ela diz se a NFD já existe (e não emite outra) e quantos reenvios o pedido tem;
    - **a NFD é pedida uma vez só por solicitação (decisão do usuário, 2026-12-09):** o pedido fica anotado no `env.DB`
      (`nfd_pedida_em`) antes do POST, e o reenvio sai logo em seguida, também quando o pedido da NFD fica sem
      resposta. Nem a chamada nem o cron pedem outra, mesmo quando a busca não mostra a NFD. O motivo: em 08 e
      09/12, o bling-resender respondeu 502 (com o 429 do Bling) depois de criar a nota, a busca dele não a via, e o cron
      pedia a NFD de novo a cada rodada, sem chegar ao reenvio (até 19 pedidos num só pedido, e notas a cancelar). Se o
      env.DB não guarda a anotação, a NFD não é pedida (fica pendente). As pendências de antes da mudança contam como
      já pedidas;
    - a contagem de antes do primeiro POST fica no `env.DB`, e o POST sem resposta só é repetido depois de a busca
      mostrar que ela não subiu;
    - o pedido que já tem reenvio no Bling antes da primeira tentativa vai para a operação;
    - a reserva do pedido no `env.DB` (`reenvios_no_bling`) impede duas solicitações juntas: a segunda volta
      `DUPLICATE_RESEND`. O reenvio criado vale 24 h para outra solicitação do pedido, que registra com ele;
    - o registro que o bot degradou (o pedido não achado, a Shopify fora) não vai ao Bling.
  - **O que fica registrado:**
    - na Denavita, a linha do reenvio criado sai com o Reenvio Feito marcado, a Data de Execução, o Executor, a Data
      NFD e o Responsável Reenvio "Automação", e um comentário nos Comentários Gerais. A Data NFD só vai quando o
      bling-resender confirmou a NFD; sem a confirmação, o comentário e a resposta dizem "a NFD de devolução foi pedida
      ao Bling uma vez, sem confirmação: confira no Bling";
    - o caso vai à fila Realizado. O pendente vai Pendente com "Automação", com a nota "NÃO crie à mão";
    - o que não sai leva a nota "faça à mão" e fica para a operação: vai à fila Pendente, sem responsável (v60,
      2026-12-21; até a v59 ia sem status e saía do filtro de pendentes), com o motivo na nota das observações e nos
      Comentários Gerais. O SKU renomeado na Shopify (o KLAR03 da Denavita) é um desses motivos: a troca de SKU antigo
      do Cosmos não vale aqui, por decisão do usuário. O 409 da emissão da NFD vai com o texto do
      bling-resender, porque desde a v43 dele (2026-12-10) quer dizer o pedido com mais de um pedido no Bling **ou** a
      NFD que já existe; sem texto, o motivo diz os dois. O 409 da busca e do reenvio continua "o pedido da Shopify tem
      mais de um pedido no Bling";
    - a NFD criada no Bling e **não transmitida**, porque a natureza de operação da conta está errada (o 422 com
      `stage: natureza`, 2026-12-30), vai à operação com o id da nota no Bling: ela corrige essa nota, sem emitir outra.
      Sai também o aviso `BLING_UNAVAILABLE`, porque a causa é a conta, não o pedido. O 202 do reenvio leva o motivo do
      bling-resender ao pendente, e as tentativas param em 24 h;
    - a Gobeaute e a BN Cachos não têm planilha: o desfecho fica no caso e na resposta;
    - o COD NFD fica vazio, porque o bling-resender devolve o id da NF no Bling, não o número.
  - **O cron** (`api/reenviosNoBling.ts`, no `waitUntil` do lote, com teto de 25 s): pega até 10 pendentes por rodada,
    cada um a cada 9 min no máximo.
    - Para sem escrever nada se alguém já cuidou: outra execução na fila, ou na planilha o Reenvio Feito marcado ou o
      Status do Reenvio cancelado.
    - Para também se o caso não está na fila.
    - Devolve à operação depois de 24 h, com o aviso `BLING_UNAVAILABLE`.
    - O desfecho é guardado antes da planilha e da fila: se uma delas falhar, a rodada seguinte refaz só a anotação.
    - A chamada que caiu no meio (`em_andamento` há 10 min) vira manual, com o pedido no log.
  - **Código:** `cxhub/shared/lib/bling/blingResender.ts` (o cliente), `cxhub/modules/reenvios/actions/reenvioNoBling.ts`
    (o plano, `levarAoBling`, a chamada e os textos), `api/reenviosNoBling.ts` (a guarda e o cron) e `api/quemChama.ts`.
- **O responsável padrão da Ápice (decisão do usuário de 2026-12-22, `RESPONSAVEL_PADRAO`, ligado por padrão).**
  - **O que muda:** o reenvio e o reembolso da Ápice nascem Pendente, com o "Grok Bot" de responsável da execução.
    O Grok Bot é a automação que trata os casos da Ápice logo depois do registro: ele marca "Pendente" com o nome dele
    quando pega a linha e "Realizado" quando termina. Até a v60, o caso nascia sem status nem responsável da execução.
    O "Grok Bot" está na lista de responsáveis da rota dados.
  - **Onde vale:** no `/api/sheets/append`, no bot (que registra pelo `processResend`) e no `/api/refund/submit`,
    também no reembolso do Bot. O caso CANCELAMENTO que acompanha o reembolso do Bot não muda, nem as outras marcas.
    A Ápice nunca executa no Cosmos nem no Bling e não tem a nova tentativa da falha da tela, então o padrão vale para
    todo registro dela.
  - **Na fila:** o caso entra como sempre, e logo depois entra uma atualização da execução (`status_execucao`
    Pendente, `responsavel_execucao` "Grok Bot"), como a do reenvio no Bling. O lote leva a criação antes da
    atualização. Ela só vai quando a fila aceitou o caso: com a fila incerta, não vai, e com a recusa nada é gravado.
    A falha da atualização vai ao log ("o caso entrou na fila sem a atualização da execução" no reenvio, "o reembolso
    entrou na fila sem o responsável padrão" no reembolso) e não muda a resposta.
  - **Na planilha (só com `PLANILHAS=on`):** a linha sai com "Pendente" e "Grok Bot" nas colunas da operação: no
    reenvio, o Status do Reenvio (AF) e o Responsável Reenvio (AG); no reembolso, o Reembolso Feito (AF) e o
    Responsável Reembolso (AG). As letras saem do cabeçalho esperado (`colunaDoCabecalho`). Os dois valores vão no
    mesmo `values:batchUpdate` das fórmulas, sem leitura a mais (a leitura é o que leva o 429 da cota do Google). A
    linha que falhou e vai ao cron (`LINHAS_PENDENTES`) leva os dois junto. A linha que entrou sem as fórmulas também
    fica sem eles (a fila os tem).
  - **O que não muda:** o "Responsável :" de quem pediu (o `data.responsavel` do reenvio, o `data.handledBy` do
    reembolso) e as respostas.
  - **O risco:** o Grok Bot usa o "Pendente" com o nome dele como a marca de que pegou a linha. Se as outras
    instâncias ("Grok Bot 2", "Grok Bot RJ") pularem a linha que já nasce assim, só o "Grok Bot" a trata. Se a
    automação não tratar a linha, `RESPONSAVEL_PADRAO=off` volta ao de antes sem deploy.
  - **Código:** `cxhub/shared/lib/execucaoPadrao.ts` (a marca, o nome e as colunas), `processResend.ts` e
    `processRefund.ts`.
- O `COSMOS_RESEND_SIMULADO` não vale aqui: este app é a produção. Para ensaiar, use o `testMode`.
- Não existe `maxDuration`. O bot continua calculando o orçamento dele para 150 s, então quem chama precisa esperar
  pelo menos isso.
- Log: cada requisição às rotas deixa uma linha `MÉTODO caminho → status em N ms` (sem a query string) no
  `getAppLogs` do GoDeploy, além do que as rotas já logavam.

## A BN Cachos (`bncachos`, 2026-12-22)

A 11ª marca, decisão do usuário de 2026-12-22: entra **como a Gobeaute** (sem Cosmos, sem planilha, sem a
conferência no Data Mart). O reembolso é só registrado na fila, e a operação executa. O reenvio também era, até o
bling-resender aceitar a marca: desde 2026-12-30, com `REENVIO_NO_BLING=on`, ele é criado no Bling.

- **O pedido:** `SH{n}BN` (desde 26/11/2026). Vem do gateway da Shopify (a loja `bncachos`) e, depois de 60 dias ou com
  o gateway fora, do Data Mart, onde a marca é `bn_cachos` (`MARCA_NO_DATA_MART`). A grafia do Data Mart não é a marca:
  a fila recusa `bn_cachos`.
- **O que foi conferido no Data Mart (2026-12-21/22):** 6.364 pedidos na `gold.fct_shopify_orders`, nenhum no Cosmos, e
  os 6.464 envios da Intelipost (`brand_code = bn_cachos`) saídos todos de Serra (ES), pelo Bling-ERP.
- **O CD de origem** é sempre ES (`resolveCdOrigem`); o **ERP** que o dbt dá ao caso é Bling.
- **A sigla na gold** é `BN`, a mesma do final do pedido (`SIGLA_DA_MARCA` e `backoffice/shared/marcas.ts`).
- **A trava do chargeback** vale para ela, porque ela está no Data Mart.
- **O bot** só a aceita quando a rota dados (`rota-dados-cxhub`) a lista no reenvio: é o interruptor, sem deploy.
- **Dependências fora deste app:** a lista `MARCAS` e a sigla `BN` na DAG `gobeaute_reenvio_reembolso_etl` e no dbt
  (`rr_brand_shopify`, nome "BN Cachos", ERP Bling). A versão do app que aceita a marca só sobe depois da DAG: um item
  com marca fora do contrato da DAG falha o run inteiro sem retry.
- **O que fica de fora:** a NF de venda não é procurada (vale a que veio, como na Gobeaute), a Intelipost não é
  consultada, e o catálogo do mimo (`/api/datamart/products`) não a atende.

## O reenvio ou o reembolso que o pedido já tem (`GET /api/reenvio/existente`)

Rota nova (2026-11-24), para quem quer saber se o pedido já tem reenvio antes de pedir outro. O
`GET /api/cosmos/resends` só responde nas 6 marcas do Cosmos, e o `GET /api/solicitacoes` pede o token do Cosmos.
Esta rota vale para as 10 marcas, e basta a `gdk_`. Na Ápice, na Yenzah, na Denavita e na Gobeaute, ela é a única
consulta de reenvio que existe: essas marcas não têm ERP para consultar, e o reenvio é feito pela operação a partir do
registro.

**O reembolso (`tipo=REEMBOLSO`, 2026-12-18).** Pedido do usuário: o disparo da mensagem de devolvido da Gobeaute
(Ivna) consultava o Supabase (`centralizacao.base_reenvio_reembolso`), que só recebe o CX Hub em duas cargas por dia,
e precisa saber também do reembolso, sem atraso. Com `tipo=REEMBOLSO`, as três leituras são as do reembolso. Sem o
parâmetro, vale o REENVIO, como antes; outro valor (vazio inclusive) é 400. A resposta ganhou `tipo` e `solicitacoes`
(a lista), e o `reenvios` de antes continua, igual, só no REENVIO: a trava de reenvio da Central de Tickets o lê. No
REEMBOLSO ele não vem, porque um `reenvios: []` diria "nenhum reenvio" a quem lesse o campo errado.

Três leituras em paralelo, todas do tipo pedido (`cxhub/modules/reenvios/actions/reenviosDoPedido.ts`):

| Leitura | De onde | O que dá |
|---|---|---|
| O bloqueio | `solicitacaoRecenteNoRegistro(tipo, …)`, a mesma função do dedup do `POST /api/sheets/append` e do bot (reenvio) e do `POST /api/refund/submit` (reembolso) | `bloqueiaNovo` e `bloqueadoPor`: a solicitação das últimas 24 h, do mesmo tipo, da mesma marca e do mesmo pedido (pelos dígitos e pelo lado: o GC só com o GC), não cancelada, na fila ou na raw. É o `DUPLICATE_RESEND` ou o `DUPLICATE_REFUND` que uma nova levaria agora |
| O registro do CX Hub | `listarSolicitacoesNoRegistro` com o tipo e o pedido: raw + fila, todo o histórico | `solicitacoes[]` com `fonte: "cxhub"`, sem o caso que a DAG recusou |
| O histórico | `gold.fct_reenvio_reembolso_gobeaute`, do tipo, só a `chave_unica` fora do `cxhub\|` | `solicitacoes[]` com `fonte: "historico"`: as linhas do Supabase, de antes do CX Hub |

- **O `bloqueiaNovo` do reembolso é exatamente o `DUPLICATE_REFUND`:** o `processRefund` só deixa passar o caso que
  barra quando ele é a tentativa anterior sem execução da tela (`REGISTRAR_FALHA_DA_TELA`), e no reembolso essa
  tentativa é sempre `Cancelado` (o desfecho `nao_realizado`), que o dedup já ignora.
- **O `statusExecucao` do reembolso:** no registro do CX Hub, `Realizado`, `Cancelado` ou `Pendente` (a DAG não aceita
  outro), e `null` no registrado que ainda não foi pago; no histórico, o texto da planilha (`Realizado`, `Cancelado`,
  `Pendente`, `Não Realizado`, `Enviado financeiro`…). No reenvio, a raw também tem `Realizado Com Pendência` e
  `No Prazo` (contados em 18/12/2026).
- **Só as 24 h barram:** o `bloqueiaNovo` é o dedup. Quem quer saber se o pedido tem reembolso de qualquer data lê a
  lista (`solicitacoes`, sem os cancelados, se for o caso).

- **Por que a gold só pelo histórico:** as linhas `cxhub|…` dela são a raw copiada de hora em hora, então o registro já
  as tem, e mais novas. Em 24/11/2026 o histórico só existia nas 6 marcas do Cosmos (Supabase, de 11/2025 a
  28/10/2026); na Ápice, na Yenzah, na Denavita e na Gobeaute a gold é só do CX Hub, e essa consulta volta vazia. Ela é
  feita assim mesmo: leva 25 ms, e um histórico que a DAG trouxer depois aparece sem mudar o código.
- **O que pode faltar:** sem a raw ou a fila, a rota responde erro (502, 503 ou 504), porque o `bloqueiaNovo` depende
  delas. Sem a gold, responde 200 com `historicoLido: false` e só o registro.
- **O que ela não vê:** o reenvio feito fora do CX Hub (a linha digitada direto na planilha, o pedido criado à mão na
  loja). Nas marcas do Cosmos, o reenvio criado lá (`-R-n`) se confere no `GET /api/cosmos/resends`, e o POST do
  reenvio com automação também pergunta ao Cosmos (v19). Esta rota não pergunta.

## Editar o reembolso finalizado e o status (`POST /api/refund/update`, 2026-12-15)

Decisão do usuário: a rota de edição do reembolso passa pelo caso fechado e muda o status. Até ali, o reembolso
Realizado ou Cancelado (no registro ou, com `PLANILHAS=on`, o Realizado da planilha) respondia `422 ALREADY_EXECUTED`,
e o status só mudava pelo `cancel`, pelo `complete` e pelo `sync`. É o caminho para reabrir um cancelado ou desfazer
um Realizado marcado por engano. O código está em `cxhub/modules/reembolsos/actions/refundGold.ts`
(`editarReembolsoNaGold`).

- **Nada trava a edição.** A planilha não é lida antes da fila. O `cancel` e o `complete` continuam com as travas deles.
- **`changes.status`:** `Realizado`, `Cancelado` ou `Pendente` (maiúsculas e espaços nas pontas são aceitos; outro valor
  responde 400). Só vai à fila quando muda o do caso, e leva o que a ação dele levaria:

  | Status | Na fila | Na planilha (só com `PLANILHAS=on`) |
  |---|---|---|
  | Realizado | o status, a data de hoje (fuso de São Paulo) e o `handledBy` como responsável, como o `complete` | o status, a data e o responsável |
  | Cancelado | o status e o `handledBy` como responsável, como o `cancel` (a gold deixa a data vazia) | só o status |
  | Pendente | o status e a data apagada (`data_execucao: ""`, como a data apagada no backoffice); o responsável fica | o status e a data em branco |

- **O mesmo status do caso não vai:** junto com outro campo, só o outro vai (a data de um Realizado não é reescrita);
  sozinho, responde `200 NO_CHANGE` ("O reembolso já está <status>: nada foi alterado."), sem enfileirar nada.
- **Quem pode:** quem tem o token do Cosmos da marca, como antes. A rota não tem papel de admin. O backoffice continua
  com a regra dele: o caso finalizado só o admin edita.
- **O risco:** o Realizado que volta a Pendente pode ser pago de novo por quem acompanha a fila de pagamento. A rota não
  avisa ninguém sozinha.

## Planilhas das marcas desligadas (2026-12-11)

As agentes deixaram de usar as planilhas de reenvio, reembolso e cancelamento das marcas. Por isso, o app não lê nem
grava nenhuma delas, a não ser com `PLANILHAS=on`. A env é lida a cada chamada, então religar não pede deploy. O código
das planilhas fica dormente, e tirá-lo é trabalho de outra versão.

- **O registro termina na fila**, como sempre foi na Gobeaute (ADR-014).
  - O interruptor é `planilhasLigadas()`, em `cxhub/shared/lib/sheets/targets.ts`.
  - Cada ponto que decidia pela marca passa a perguntar `planilhasLigadas() && temPlanilha(marca)`. O `temPlanilha` é o
    antigo `registraNaPlanilha`: ele diz só se a marca tem planilha, não se ela é usada.
- **Nenhum erro de planilha volta:**
  - `SHEET_WRITE_FAILED`, `SHEET_ROW_NOT_FOUND` e `SHEET_READ_FAILED` só existem com `PLANILHAS=on`, e os avisos de
    planilha no Slack também;
  - na `/api/saude`, o `dep_sheets` (que não é crítico) fica `ok`, com "sem chamadas".
- **Os códigos de contrato ficam:**
  - o reenvio sem execução continua `SUCCESS_SHEETS_ONLY`;
  - a fila que recusa continua `SHEETS_ERROR` (no reenvio, com `RECORD_UNAVAILABLE`);
  - a fila incerta continua `SHEETS_ERROR` + `ROW_UNCERTAIN` no reenvio, e `API_TIMEOUT` no reembolso e no
    cancelamento, sempre com o `idSolicitacao`. A Central de Tickets trata esses desfechos como registrados, sem
    repetir.
- **A gestão do reembolso:**
  - no `/api/refund/cancel` e no `complete`, a planilha não trava ("a planilha vence" só vale com `PLANILHAS=on`; o
    `update` não trava desde 2026-12-15, com ou sem planilha), e a mensagem do incerto não fala de planilha;
  - o `/api/refund/sync`, depois de achar o caso, responde `NO_CHANGE` ("As planilhas não são mais usadas…") sem
    enfileirar nada.
- **`/api/solicitacoes`:** o `naPlanilha` vem sempre `null`, e nenhuma planilha é lida.
- **Os crons:** nenhuma linha é lida nem reescrita, nem no "a conferir" do Cosmos (`api/conferenciaDoCosmos.ts`) nem no
  reenvio no Bling (`api/reenviosNoBling.ts`).
- **A trava `REGISTRAR_FALHA_DA_TELA`:** o caso sem execução continua indo à fila. A linha com a nota `[CXHub]` só existe
  com `PLANILHAS=on`.
- **O orçamento de tempo** do bot e das rotas continua reservando os 25 s da planilha. É conservador, e assim nada muda
  ao religar.
- **O que só a planilha guardava**, e que deixa de ser guardado:
  - no reenvio: o nome, o telefone, o endereço e o CEP da cliente. A fila leva só a UF, e o `bo_clientes` só recebe
    as edições do backoffice, a importação e, desde 24/12/2026, o endereço e o CEP do reenvio da Ápice;
  - no reembolso e no cancelamento: o nome da cliente;
  - sem a `CIFRA_CASO_KEY`, também as observações e a chave Pix.
- **Quem lia as planilhas de fora** deixa de receber os casos novos por elas:
  - o Portal de Reembolso, cujo "sincronizar" lê as planilhas de reembolso;
  - a base centralizada de MC&Dados: a carga das planilhas no Supabase e a regra R34, que completa com os casos do
    CX Hub.

### A "Data de Execução" do reenvio que entra Realizado (2026-12-14)

Com `PLANILHAS=on`, a linha do reenvio que entra Realizado traz a "Data de Execução": nas 6 marcas do Cosmos, quando o
Cosmos criou o reenvio ou o pedido já tinha um.

- **Por quê:** o CX Hub nunca escreveu essa coluna. Quem a preenchia era um Apps Script da operação, de 5 em 5 minutos,
  que parou em 08/12 às 10:52 (dá para ver no histórico de edições da célula). Desde então, as linhas da Automação
  saíam Realizado sem data, e a operação preencheu 921 delas à mão.
- **A data** é o dia em que o reenvio saiu (`dd/MM/yyyy`, Brasília), gravada no mesmo append da linha. Num caso novo,
  é o dia do carimbo. Na nova tentativa de um caso sem execução, o carimbo continua o da primeira, e a data é a do
  reenvio que saiu agora.
- **A coluna**, lida do cabeçalho de produção em 14/12: AI na Lescent e na Kokeshi, AF na By Samia, Z na Auá, AD na
  Barbour's e AB na Rituária (`buildResendRow.ts`).
- **Sem data:** a linha sem automação, a sem execução e o "a conferir" que o cron resolve depois. Nesses casos, quem
  preenche a coluna é a operação, como antes. As marcas sem Cosmos não mudam: a Denavita com o Bling já recebia a data
  pelas colunas da operação.

### A linha do reenvio da Lescent e da Auá no cabeçalho atual (2026-12-14)

Os layouts das duas marcas eram a cópia do n8n, e as planilhas mudaram de colunas depois dele. Com `PLANILHAS=on`:

- **Lescent:** o "Automação" vai ao "Responsável Reenvio" (AJ). Antes caía no "Status do Reenvio" (AP), que só aceita
  "No Prazo", "Em atraso" ou "-".
- **Auá:** os comentários vão aos COMENTÁRIOS GERAIS (AE) e o "Automação" ao "Responsável Reenvio" (AI). Antes caíam
  na "Data NFD" e no "Ano", porque o n8n não conhecia a coluna "Data NFD" (AD).
- **O cron** que resolve o "a conferir" tira as colunas do mesmo layout e acompanha sozinho. As linhas antigas,
  gravadas fora do lugar, ficam como estão.
- **As outras 4 marcas do Cosmos** conferem com o cabeçalho de produção lido no mesmo dia, e um teste
  (`cxhub/__tests__/reenvios/buildResendRow.test.ts`) fixa as colunas da automação das 6.

### A linha da planilha que falhou (`GET /api/planilha/linha`, v56, 2026-12-16)

Com `PLANILHAS=on`, a gravação confere a planilha antes de anexar, para não duplicar a linha. Desde 11/12, essa leitura
esbarra no `429` da cota de leitura do Google ("Read requests per minute per user"), e a linha se perdia: o caso estava
na fila, a planilha não, e alguém a repunha à mão a partir do log. A cota é por minuto, então a mesma gravação minutos
depois quase sempre passa. Decisão do usuário: o app grava de novo sozinho.

- **Na hora:** a linha que não entrou fica na tabela `linhas_pendentes` do `env.DB`, inteira e cifrada com a
  `CIFRA_CASO_KEY` (tem nome, telefone, endereço e, no reembolso, a chave Pix). A resposta continua
  `SHEETS_ERROR` + `SHEET_WRITE_FAILED` com o `idSolicitacao` (o código é contrato: "registrado, não repita"). Só o texto
  muda: "…mas a linha da planilha ficou para daqui a pouco: o CX Hub a grava sozinho nos próximos minutos". O log leva
  o motivo sem a linha, e o aviso no Slack só sai se a rodada desistir.
- **Ficam de fora:** a linha que entrou sem as fórmulas (ela está na planilha), a da fila que recusou o caso (a resposta
  manda repetir, e a linha guardada ficaria sem caso), e qualquer linha sem a chave da cifra, com `LINHAS_PENDENTES=off`
  ou com o `env.DB` fora. Para elas, vale o de antes: a linha inteira no log ("linha não gravada") e o aviso na hora.
- **A rodada** (`api/linhasPendentes.ts`) roda no `waitUntil` do cron do lote, a cada 10 min, depois da resposta:
  - até 6 linhas por rodada, com 1 s entre elas e teto de 25 s; a primeira tentativa espera 1 min;
  - o mesmo `gravarLinhaNaPlanilha` da hora, que confere antes de anexar: a linha que alguém repôs à mão é achada, e
    nada se duplica;
  - gravada ou achada: `gravada`, com o número da linha, e a cifra sai da tabela;
  - falhou: tenta de novo em 10, 20, 40 e 80 min e, daí em diante, de 2 em 2 h;
  - passados 3 dias (o Portal de Reembolso ignora carimbo mais velho): `desistiu`. A linha vai inteira ao log ("linha
    não gravada", com a chave Pix omitida) e o aviso `SHEET_WRITE_FAILED` sai, como antes desta versão;
  - o caso que recebeu um Cancelado na fila depois da falha (o backoffice, a conferência do ERP do Cosmos) não ganha a
    linha: `fora`;
  - a linha terminada fica 30 dias na tabela, sem a cifra, para a rota.
- **`GET /api/planilha/linha?idSolicitacao=<id>`:** basta a `gdk_`. Lê só a tabela, nunca a planilha (a cota é o que
  falta). O id é o que a resposta do envio devolveu; no reembolso do bot, ele também acha a linha do cancelamento, que
  tem outro id. Responde `200 SUCCESS` com o `estado` e as `linhas` (fluxo, marca, pedido, tentativas, horários, número
  da linha, motivo e `fila`, nada da cliente). A `fila` é o que a fila respondeu na hora da falha: `enfileirado` ou
  `incerto`. A linha gravada com a fila incerta não completa o registro sozinha, e quem pergunta não deve dar o caso por
  resolvido por ela. Com mais de uma linha, o estado é o primeiro destes que alguma tiver: `pendente`,
  `desistiu`, `fora`, `gravada`. Sem nenhuma linha guardada, `sem_registro`. Fora do formato do id, `400`; sem a guarda,
  `503`; com o `env.DB` fora, `502`. Quem a chama é o extravios-gobeaute, para avisar "Resolvido" no Slack.
- **Desligar sem deploy:** `LINHAS_PENDENTES=off` (a guarda e a rodada param). Com `PLANILHAS` desligada, a rodada não
  roda, e nada é guardado porque nada é gravado.

## Observações e chave Pix cifradas (v45, 2026-12-11)

Até a v44, as observações e a chave Pix ficavam só na planilha: a gold não guardava texto livre. Com o PR #3262 do
Airflow, a DAG passou a aceitar os dois, só cifrados (`observacoes_cifradas` e `chave_pix_cifrada`), e a gold os
guarda assim. Só este app tem a chave e decifra.

- **A cifra:** AES-256-GCM pelo WebCrypto, com a `CIFRA_CASO_KEY` (32 bytes em base64), no formato do contrato da DAG:
  `v1.` + base64url(IV de 12 bytes + texto cifrado + tag de 16 bytes), com um IV novo a cada cifra. Código:
  `servidor/cifra.ts`, o único lugar que conhece a chave e o formato (a fila, o cliente da fila e o backoffice o usam).
- **Um ponto só de cifra:** o cliente da fila (`semTextoEmClaro`, em `cxhub/shared/lib/fila/client.ts`) cifra o que
  vier em claro em todo `enfileirarCasos` e `enfileirarAtualizacao`, antes da conferência do contrato e antes de
  qualquer log. Assim nenhuma rota manda texto em claro por esquecimento, e a recusa da fila (400) fica de rede de
  segurança. Os montadores do caso (`casoDoReenvio`, `casoDoReembolso`, `casoDoCancelamento`) só põem o texto.
- **O que vai:** as observações (os comentários) do reenvio, do reembolso e do cancelamento, com as notas que o
  servidor põe na frente, e a chave Pix do reembolso (já normalizada). Com `PLANILHAS=on`, a planilha recebe os dois em
  claro, como antes; desde 2026-12-11, com as planilhas desligadas, a fila cifrada é o único lugar deles. A chave Pix
  vai em **toda** marca: até 2026-12-30, a Gobeaute e a BN Cachos a descartavam.
- **Teto:** o texto que passa do teto da DAG cifrado (20 mil caracteres nas observações, ~14,9 mil bytes de texto) é
  cortado na fila, com aviso no log (com `PLANILHAS=on`, a planilha fica com ele inteiro).
- **Vazio:** no caso, fica de fora. Na atualização (o `notes` do `POST /api/refund/update`), vai como cifra vazia
  (`""`), que apaga o campo na gold.
- **Sem a chave:** nada vai em claro. As observações e a chave Pix ficam fora da fila, o resto do caso vai, e o log diz
  "fora da fila (o app está sem a CIFRA_CASO_KEY)". No `POST /api/refund/update`, a mensagem avisa que as observações
  não foram guardadas; só elas no corpo dão 422.
- **Perder a chave** deixa ilegíveis as cifras já gravadas na gold. Trocar a chave, idem para as antigas: o backoffice
  responde, no `sigilo.erro`, que a cifra não abre com a chave deste app.

## Backoffice (`/api/backoffice/*`)

O backend do app `backoffice-hub` está portado em `backoffice/` (as regras da v11 de lá). A origem e as adaptações estão
em `backoffice/ORIGEM.md`; as regras de negócio, no `CLAUDE.md` deste repositório. Desde 2026-12-03, a tela do
`backoffice-hub` encaminha a `/api` dela para cá (fila única): as edições de lá entram na fila deste app.

| Método | Caminho | O que faz |
|---|---|---|
| GET | `/api/backoffice/eu` | Quem chama, a janela de edição (30 dias) e o tamanho da página (50) |
| GET | `/api/backoffice/solicitacoes?tipo=REENVIO\|REEMBOLSO[&marca=<sigla>][&status=][&busca=][&cursor=][&contar=1]` | Uma página da gold + raw, com os casos ainda na fila, por cursor (`proximo` leva à seguinte; `contar=1` traz o `total`). A `marca` é a sigla da gold ou o final do pedido da loja (DN = DV, KS = KO, LC = LE; v59) |
| GET | `/api/backoffice/solicitacoes/{chave}` | A linha com o que a fila guarda por cima, as edições (e as atualizações do CX Hub ainda na fila), os dados do cliente e, se ela se edita, os motivos, o pedido e o catálogo do mimo |
| POST | `/api/backoffice/solicitacoes/{chave}/edicoes` | `{ campos?, cliente?, itens? }`: põe a edição na fila (vai à DAG no próximo lote) e/ou guarda os dados do cliente |
| DELETE | `/api/backoffice/edicoes/{id}` | Desfaz uma edição pendente ou dispensa uma recusada (a enviada não volta: 409; a do CX Hub: 403) |
| GET | `/api/backoffice/estado` | Diagnóstico: as edições por situação, a fila, o lote em andamento, os últimos lotes e a última rodada |
| POST | `/api/backoffice/interno/clientes` | `{ clientes: [...] }`, de 1 a 100: os dados do cliente que o `backoffice-hub` guardou no `env.DB` dele. Só com o `x-backoffice-hub-token`; a linha só troca a daqui quando é mais nova |

- **Quem chama:** o autor de cada edição vem do `x-usuario-email`, a pessoa na tela de quem chama, como na Central.
  Sem ele, vale o e-mail que o gateway põe no login do navegador. Sem nenhum dos dois, a chamada leva 401; com um
  `x-usuario-email` fora do formato, 400.
- **A tela do `backoffice-hub`** manda também o `x-backoffice-hub-token` (`BACKOFFICE_HUB_TOKEN`, o mesmo valor nos dois
  apps). Só com ele o `EMAILS_ADMIN` vale: o `x-usuario-email` é de quem chama, e o login deste app deixa entrar qualquer
  pessoa do grupo, então sem o token bastaria mandar o e-mail de um admin. O token que veio e não confere leva 401.
- **A integração que lê dado de cliente (decisão de 2026-12-24)** manda o `x-backoffice-dados-token` (o segredo
  `BACKOFFICE_DADOS_TOKEN`, 32 ou mais caracteres e diferente do `BACKOFFICE_HUB_TOKEN`). Os robôs do reenvio da Ápice
  são a primeira. Ele abre o `sigilo` (observações e chave Pix) e o `cliente`, e deixa editar o `cliente`; não dá admin
  nem a importação. Sem um dos dois tokens, o `sigilo` e o `cliente` vêm null, e editar o `cliente` leva 403: até ali,
  qualquer login do grupo lia e trocava o endereço da entrega. O que veio e não confere leva 401.
- **Os dados do cliente (`bo_clientes`)** ficam cifrados, coluna a coluna, com a `CIFRA_CASO_KEY` (sem ela, 503 e nada se
  grava), e saem 60 dias depois da última gravação (`GUARDA_DO_CLIENTE_DIAS`, na limpeza de hora em hora). Na Ápice, o
  registro do reenvio guarda ali o endereço da entrega e o CEP (`cxhub/shared/lib/enderecoDoReenvio.ts`), sem nome nem
  telefone, do `data.enderecoEntrega` ou, sem ele, da linha única inteira no `logradouro`. Se a guarda falhar, o
  registro vale do mesmo jeito, e o log diz só o id.
- **O motivo do atraso (`motivo_atraso`, 2026-12-24)** se edita nos dois tipos, até 300 caracteres, e aparece na lista. É
  por ele que o robô devolve o caso: Pendente, `responsavel_execucao` vazio e o porquê. A DAG e o dbt já o tratavam. Vai
  em claro ao Metabase: sem dado de cliente.
- **O que se edita** (`editabilidade`, regras da v11 do `backoffice-hub`): cada linha diz em `campos` o que quem chama
  edita nela, em `cancelavel` se ainda se cancela e em `comoAdmin` a trava que o admin está passando. Com trava (Cosmos,
  Cancelado, reembolso Realizado, mais de 30 dias), o editor edita só o COD NFD; o admin passa as travas. Campo fora de
  `campos`: 422.
- **A integração no reenvio da Ápice (v68, decisão de 2026-12-28):** quem manda o `x-backoffice-dados-token` é editor, menos
  no reenvio da Ápice. Lá, edita o caso com mais de 30 dias, muda o status do Realizado e grava o `valor` (o
  `valor_nf_tratado`, que os robôs punham na coluna AC da planilha e só chegava ao Metabase pela carga final). O Cancelado
  segue travado. O `valor` vai até 5% acima do total do pedido, ou R$ 1 (decisão de 2026-12-29; era só R$ 1): a NF do
  reenvio copia a NFD, e o Olist a emite com outro desconto quando o SKU se repete em linhas de preço diferente. Em 7.036
  reenvios de dezembro, 36 passaram de R$ 1 até 5%, e 7 de 17% ou mais. O pedido que o Data Mart ainda não tem não segura o valor, porque a NF já saiu. O app não confere o ERP: quem
  volta um Realizado a Pendente confere antes se o reenvio já existe. O `/api/backoffice/eu` segue dizendo `editor`.
- **O admin no reenvio do Cosmos (decisão de 2026-12-15, deste app):** até ali, nem o admin mudava o status e a data de
  execução do reenvio que o Cosmos registrou. Agora muda. O Cosmos não muda com isso, e com o `-R-n` lá o dbt volta a
  mostrar o status e a data dele; o que fica é o Cancelado, o mesmo que a conferência do ERP grava (`api/erpDoCosmos.ts`,
  que com `ERP_DO_COSMOS=on` também pode reescrever o status depois). O editor segue só com o COD NFD, e o botão
  "Cancelar solicitação" (`cancelavel`) segue fora do Cosmos: o admin cancela pelo status.
- **Escrita pelo navegador** (chamada com `Origin`): exige `x-backoffice: 1` e a origem do app. A chamada de servidor,
  sem `Origin`, não exige.
- **Fila única:** a edição é uma atualização da fila do app (a tabela `atualizacoes`, a mesma das do CX Hub), e quem
  editou fica em `bo_autoria`. Ela sobe no lote da fila (`cxhub_lote__…`), depois do caso, se ele ainda estiver lá. O
  caso que ainda está na fila entra na lista como uma raw virtual, montado pelo mesmo SQL do dbt. A rodada da fila
  confere na raw as edições gravadas (`backoffice/servidor/conferencia.ts`); o backoffice não tem lote nem cron
  próprios. As outras tabelas dele no `env.DB` têm o prefixo `bo_`.
- **O COD NFD só com o número (PR #3262 do Airflow, 09/12/2026):** a gold aplica a macro `rr_cod_nfd_numero` em todas
  as origens, e a remontagem da raw (`backoffice/servidor/raw.ts`, `codNfdNumero`) aplica a mesma, por cima do valor
  escolhido. Só dígitos fica como veio; ponto de milhar sai; rótulo e número ("NF 12345") vira o número; uma lista de
  NFDs com 4 ou mais dígitos cada fica como veio. O resto (texto de situação, data, valor) sai `''`: a gold o leva à
  `situacao_nfd`, que o backoffice não lê. O `status_execucao` segue o `rr_status_execucao` novo: sem diferença de
  acento, com "Realizado com pendência" e "No Prazo".
- **A edição do COD NFD aceita só o número (decisão de 2026-12-09):** o texto de situação digitado ali sumiria da lista
  depois do lote (a gold o leva à `situacao_nfd`). O `numeroDaNfd` (`backoffice/shared/campos.ts`, formato `nfd`) é a
  mesma macro em TypeScript (o `testes/raw.test.ts` confere as duas na mesma tabela de formas): "NF 12.345" vai à DAG
  como 12345, e "Pendente", data ou valor levam 400. Vazio apaga. A situação da NFD ganha campo próprio no backoffice
  depois do deploy da DAG que aceita a `situacao_nfd`.
- **As observações e a chave Pix decifradas (v45):** o detalhe do caso (`GET /api/backoffice/solicitacoes/{chave}`)
  traz `sigilo` (`observacoes`, `chavePix` e `erro`), só na chamada com o `x-backoffice-hub-token`
  (a tela do `backoffice-hub`) ou o `x-backoffice-dados-token` (as integrações) e só no caso do CX Hub. A cifra vem da raw, não da gold
  (`sqlDoSigilo`, em `backoffice/servidor/gold.ts`: o último evento que trouxe o campo, como o int do dbt, com o caso
  ainda na fila como raw virtual), e as atualizações ainda na fila vão por cima, a mais nova vencendo. A chave Pix só
  vale no reembolso. Qualquer falha (Metabase, sem a chave, cifra de outra chave) vem em `sigilo.erro` e não impede o
  resto do caso. Nas `edicoes[]`, a cifra aparece como `(cifrado)`. Os dois não se editam no backoffice, e o texto
  decifrado nunca vai ao log.

## Cache da rota dados (`POST /api/interno/rota-dados`)

As listas do app `rota-dados-cxhub` ficam guardadas no `env.DB` (tabela `cache_rota_dados`). Quem lê por ela: o
`/api/resend/data`, as marcas que o bot aceita e os motivos do backoffice.

| Situação | O que acontece |
|---|---|
| Cache com menos de 15 min | Serve a cache, sem chamar a rota dados |
| Cache mais velha | Busca ao vivo e guarda a resposta |
| Rota dados fora | Serve a última resposta boa até 24 h, com aviso no log |
| Rota `POST /api/interno/rota-dados` | Renova as três origens. Chamada pelo cron ou à mão, com o `x-cxhub-fila-token`. Responde 200, ou 502 quando nenhuma origem renovou |

## Cópia do catálogo (`GET /api/datamart/products`)

Decisão de 2026-12-01. Naquela manhã, a réplica do Data Mart ficou sem folga de disco. A consulta das vendas no varejo da
Ápice (180 dias das 3 tabelas do Tiny do varejo) passou de ~2,3 s para ~27 s, e a tela recebia 502 em quase toda chamada,
porque espera só 15 s. A cópia em memória não segurava: cada isolate do Worker tem a sua, e ela começa vazia.

Agora o catálogo de cada marca sem Cosmos fica no `env.DB` (tabela `cache_catalogo`: `marca`, `produtos` em JSON,
`lido_em` e `tentou_em`), com a regra em `cxhub/shared/lib/datamart/catalogoServer.ts` e a guarda e a renovação em
`api/cacheDoCatalogo.ts`.

| Situação | O que acontece |
|---|---|
| Cópia na memória do isolate há menos de 5 min | Serve a memória |
| Cópia do `env.DB` com menos de 6 h | Serve a cópia, sem chamar o Metabase |
| Cópia mais velha, ou nenhuma | Lê o Data Mart ao vivo (5 s; nas vendas da Ápice, 15 s) e guarda |
| Data Mart fora | Serve a cópia velha até 7 dias, com aviso no log. Sem ela, 502, como antes |
| `env.DB` fora | Lê o Data Mart ao vivo, como antes |
| Rodada do cron da rota dados (200 ou 502) | Em segundo plano (`ctx.waitUntil`), renova a marca com cópia de mais de 1 h, com teto de 25 s nas vendas e 20 s nas outras consultas. A marca que falhou espera 15 min. Catálogo vazio não substitui a cópia. O resultado vai ao log (`cache do catálogo: {...}`) |

A cópia velha continua valendo a regra do Olist: foi montada com a prova do varejo do dia em que foi lida. Por que em
segundo plano: a rodada da fila trabalha com prazo de 25 s, e o cron não deve esperar o Data Mart. O `waitUntil` dá
cerca de 30 s depois da resposta, e os tetos cabem nisso.

## Saúde (`GET /api/saude`)

Pedido do Monitor da Black (17/11/2026): saber se cada função está de pé, e não só se o app responde. O contrato é o
mesmo da `/api/saude` da Central de Tickets: 19 componentes (o `cotacao_bot` e o `dep_bling` entraram em 08/12/2026, e o
`dep_cotacao_site` em 10/12/2026), cada um com `nivel` (`ok`, `alerta`, `erro`),
`ultimo_sucesso`, `ultima_tentativa`, `erros_ultima_hora`, `pendentes`, `detalhe`, `critico` e `tipo`. Responde 503
só quando um componente crítico está em `erro`, em até ~4 s. O `HEAD` responde o mesmo status, sem corpo.

| Componente | Crítico | Vira erro | Alerta |
|---|---|---|---|
| `app` | sim | o `env.DB` não responde em 1,5 s | |
| `fila_rodada` | sim | 30 min sem rodada do lote com sucesso | 15 min, ou uma etapa falhou |
| `fila_entrega` | sim | um item na fila há mais de 60 min | 30 min, ou um lote sem resultado na última hora |
| `reenvio`, `reembolso`, `cancelamento` | sim | 3 falhas na hora sem nenhum registro | 1 falha na hora |
| `bot_reenvio` | sim | idem (no bot, 401 e 503 contam) | idem, ou registrou sem a automação porque o Cosmos ou a Shopify caiu |
| `consulta_pedido` | sim | 5 buscas na hora sem achar nenhum pedido | 1 falha na hora |
| `cache_rota_dados` | não | 30 min sem renovar | 15 min |
| `backoffice` | não | 3 falhas ao salvar ou desfazer na hora | 1 falha |
| `cotacao_bot` | não | 3 cotações do bot sem resposta do site da Gobeaute ou da Intelipost na hora, nenhuma com resposta | 1 sem resposta |
| `dep_airflow`, `dep_cosmos`, `dep_sheets`, `dep_datamart`, `dep_gateway`, `dep_rota_dados`, `dep_bling`, `dep_cotacao_site` | não | 2 falhas seguidas | 1 falha, ou resposta lenta |

Como cada desfecho é medido (código em `api/saude/`):

- **Onde a função termina, nunca pelo HTTP da rota.** Os envios e o bot pelo `code` do corpo, com a mesma régua do
  `desfechoEnvioCxHub` da Central (`SHEET_WRITE_FAILED` é registro, porque a fila guardou). O que é dado de quem chama
  (400, 409, 422, duplicado, estoque, os `*_EXISTS`, o `CHARGEBACK_EXISTS`, o `CHARGEBACK_NOT_CHECKED` e o `CARRIER_NO_COVERAGE` do bot) é neutro, e o ensaio (`testMode`) não conta. O `WAITING_STOCK` (v52) conta como registro quando traz o caso (`idSolicitacao`) e é neutro sem ele (o reenvio travado sem saldo, nada gravado). A busca pelo pedido achado. A rodada
  do lote e a da cache pelo resumo que devolvem. O backoffice pelo status (o 4xx é a regra de edição).
- **A `fila_entrega` não grava nada:** é lida de `casos`, `atualizacoes`, `lotes` e `controle.ultima_rodada` a cada
  chamada. O item mais antigo esperando pega qualquer causa de fila parada, inclusive a rodada que "dá certo" sem
  entregar nada (o Airflow sem resposta, a DAG pausada). Nos logs de 17/11, cada caso chega à raw em até ~20 min.
- **As dependências pelo `fetch` global:** o `worker.ts` põe um envoltório na frente dele (`api/saude/medidor.ts`), que
  olha só o host e anota o desfecho, sem mudar a chamada. Assim o `cxhub/` não foi editado. O 401/403 do Cosmos é o token
  de quem chama, e não conta. O `dep_gateway` mede os hosts da `SHOPIFY_GATEWAY_URL` e da `INTELIPOST_GATEWAY_URL`
  (desde 2026-11-23; antes, o do integrations-gateway inteiro): a Shopify e, desde 2026-11-19, a Intelipost ao vivo (de
  08 a 10/12/2026, também a cotação do bot); o 400/404 da Intelipost (envio que não existe) não é falha, e a chave
  recusada (401 ou 403) é. O `dep_cotacao_site` (2026-12-10) mede o host da API de cotação do site da Gobeaute
  (`cotacao.gobeaute.com.br`, fixo no código, como na Central): o 4xx de dado (um CEP que o site recusa) não é falha; a
  chave recusada, o 429, o 5xx e o tempo esgotado são, e acima de 3 s é lento. O `dep_bling` (2026-12-08) mede o host
  da `BLING_RESENDER_URL`: o 4xx de negócio do bling-resender (o 422 dos SKUs, o pedido que ele não acha) e o 202 da NFD
  pendente não são falha; a chave recusada, o 429, o 5xx e o tempo esgotado são, e acima de 10 s é lento (a emissão da
  NFD passa pela Sefaz). Sem nenhuma chamada há 15 min, a rota faz uma sonda só de leitura: a DAG no Airflow (que
  também diz se ela está pausada) e `select 1` no Data Mart. O Cosmos e o bling-resender não têm sonda: com o
  `REENVIO_NO_BLING` desligado, o `dep_bling` fica em `ok`, "sem uso registrado ainda".
- **Gravação:** `anotarSaude` guarda em memória; o `worker.ts` grava no fim de cada requisição e de cada tarefa do
  `after()`, no `ctx.waitUntil`. A falha do registro só vai ao log (`[saude] registro não gravado`). Tabelas no `env.DB`:
  `saude_estado`, `saude_janela` (blocos de 5 min, apagados depois de 48 h) e `saude_meta`.
- **Custo:** a rodada do lote e a da cache gravam sempre (~430 rodadas por dia, 2 escritas cada); a dependência com
  sucesso grava no máximo uma vez por minuto; a leitura lê ~250 linhas.

## Crons

| Rota | Agenda | Situação |
|---|---|---|
| `POST /api/v1/interno/lote` (a fila e as edições do backoffice e, em segundo plano, o "a conferir" no Cosmos, o reenvio travado no ERP do Cosmos, os reenvios pendentes no Bling e as linhas da planilha que falharam) | `*/10 * * * *` | Existe em `*/20`; passa a `*/10` com a versão da fila única |
| `POST /api/interno/rota-dados` (a cache da rota dados e, em segundo plano, a cópia do catálogo) | `*/5 * * * *` | Existe (v9) |

Sem assinatura conferida, cada rota aceita no máximo uma chamada a cada 30 s. A trava é uma por rota, então os crons
podem disparar no mesmo minuto.

## Segredos

Todos estão em `.env.example`, com o motivo de cada um e o que acontece sem ele.

## Antes de publicar

```bash
npm run checar   # tsc com os tipos do Node e tsc do Worker sem eles
npm test         # a fila, a cola (testes/api.test.ts) e os testes do CX Hub (cxhub/__tests__)
npm run workerd  # o worker.ts empacotado rodando no workerd, sem nodejs_compat (ferramentas/workerd/)
```

Sobem para o GoDeploy `worker.ts`, `servidor/`, `api/` (inclusive a página `api/docs.ts`), `cxhub/` (sem
`cxhub/__tests__` e sem o `ORIGEM.md`) e `backoffice/servidor/` e `backoffice/shared/` (sem `backoffice/testes/` e sem o
`ORIGEM.md`).
