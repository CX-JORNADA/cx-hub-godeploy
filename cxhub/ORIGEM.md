# Origem desta pasta

Cópia do backend do CX Hub (repositório `rpaiagogroup/cx-hub`), commit `11cebffcaeb745df32bcb6e7091ff0fec309b462`, feita por
`ferramentas/portar-do-cxhub.mjs`: o fecho de imports das 24 rotas de app/api do CX Hub e os testes que só
dependem dele, com os mesmos caminhos relativos do CX Hub. O script só troca especificadores de import no código
(aliases → caminho relativo; `next/server` → `api/next-server.ts`); as adaptações ao Worker vieram à mão, depois.
Para ver só elas: rode o script com `--saida <pasta vazia>` e compare com `diff -r <pasta>/cxhub cxhub`.

Código (145 arquivos) e testes (102 arquivos). Testes que ficaram de fora (dependem de
código que não roda no servidor):

- __tests__/integration/api-datamart-products.test.ts: shared/lib/datamart/index.ts, shared/lib/datamart/client.ts, shared/lib/auth/index.ts
- __tests__/integration/fila-metabase-falsos.test.ts: scripts/fila-metabase-falsos.mjs
- __tests__/logistica/submitLogistica.test.ts: modules/logistica/actions/submitLogistica.ts
- __tests__/logistica/validateSteps.test.ts: modules/logistica/actions/validateSteps.ts
- __tests__/reembolsos/buildRefundRow.test.ts: modules/reembolsos/actions/index.ts, modules/reembolsos/actions/refundList.ts, modules/reembolsos/actions/refundManagementForm.ts
- __tests__/reembolsos/buildRefundSubmissionData.test.ts: modules/reembolsos/actions/buildRefundSubmissionData.ts, modules/reembolsos/actions/calculateRefundValue.ts
- __tests__/reembolsos/calculateRefundValue.test.ts: modules/reembolsos/actions/calculateRefundValue.ts
- __tests__/reembolsos/casoDoReembolso.test.ts: modules/reembolsos/actions/index.ts, modules/reembolsos/actions/refundList.ts, modules/reembolsos/actions/refundManagementForm.ts
- __tests__/reembolsos/envioDoReembolso.test.ts: modules/reembolsos/actions/index.ts, modules/reembolsos/actions/refundList.ts, modules/reembolsos/actions/refundManagementForm.ts
- __tests__/reembolsos/refundList.test.ts: shared/lib/solicitacoes/index.ts, shared/lib/solicitacoes/client.ts, shared/lib/auth/index.ts
- __tests__/reembolsos/refundManagementClient.test.ts: shared/lib/auth/index.ts, shared/lib/auth/auth-context.tsx, modules/reembolsos/actions/refundManagementClient.ts
- __tests__/reembolsos/refundManagementForm.test.ts: modules/reembolsos/actions/refundManagementForm.ts
- __tests__/reembolsos/validateRefundSteps.test.ts: modules/reembolsos/actions/validateSteps.ts
- __tests__/reenvios/buildResendRow.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/casoDoReenvio.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/cosmosResend.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/envioDoReenvio.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/listaDeReenvios.test.ts: shared/lib/solicitacoes/index.ts, shared/lib/solicitacoes/client.ts, shared/lib/auth/index.ts
- __tests__/reenvios/mimoETroca.test.ts: modules/reenvios/actions/mimoETroca.ts
- __tests__/reenvios/reenvioDaSolicitacao.test.ts: modules/reenvios/actions/reenvioDaSolicitacao.ts
- __tests__/reenvios/resendManagementClient.test.ts: shared/lib/auth/index.ts, shared/lib/auth/auth-context.tsx, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/resendManagementForm.test.ts: modules/reenvios/actions/resendManagementForm.ts
- __tests__/reenvios/resolveCarrierLoose.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/resolveManageableResend.test.ts: modules/reenvios/actions/resolveManageableResend.ts, modules/reenvios/actions/reenvioDaSolicitacao.ts
- __tests__/reenvios/submitResend.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/reenvios/validateSteps.test.ts: modules/reenvios/actions/validateSteps.ts, modules/reenvios/actions/mimoETroca.ts, modules/reenvios/components/ResendStep1.tsx
- __tests__/shared/casoNaPlanilha.test.ts: modules/reenvios/actions/index.ts, modules/reenvios/actions/resendManagementForm.ts, modules/reenvios/actions/resendManagementClient.ts
- __tests__/shared/catalogoDataMart.test.ts: shared/lib/datamart/index.ts, shared/lib/datamart/client.ts, shared/lib/auth/index.ts
- __tests__/shared/cosmosAdapter.test.ts: modules/reembolsos/actions/calculateRefundValue.ts
- __tests__/shared/gestao.test.ts: shared/lib/gestao.ts
- __tests__/shared/gobeaute.test.ts: modules/reembolsos/actions/buildRefundSubmissionData.ts, modules/reembolsos/actions/calculateRefundValue.ts
- __tests__/shared/listarSolicitacoes.test.ts: shared/lib/solicitacoes/index.ts, shared/lib/solicitacoes/client.ts, shared/lib/auth/index.ts
- __tests__/shared/marcasSemCosmos.test.ts: modules/reembolsos/actions/validateSteps.ts, modules/reembolsos/actions/refundList.ts, modules/reembolsos/actions/refundManagementForm.ts
- __tests__/shared/pedidoSemCosmos.test.ts: shared/lib/datamart/index.ts, shared/lib/datamart/client.ts, shared/lib/auth/index.ts
- __tests__/shared/shopifyAdapter.test.ts: modules/reembolsos/actions/calculateRefundValue.ts
- __tests__/shared/solicitacoesClient.test.ts: shared/lib/solicitacoes/index.ts, shared/lib/solicitacoes/client.ts, shared/lib/auth/index.ts
- __tests__/shared/solicitacoesPaginacao.test.ts: shared/lib/solicitacoes/index.ts, shared/lib/solicitacoes/client.ts, shared/lib/auth/index.ts
- __tests__/shared/submissaoSemCosmos.test.ts: modules/reembolsos/actions/buildRefundSubmissionData.ts, modules/reembolsos/actions/calculateRefundValue.ts

## Adaptações ao Worker (à mão, depois da cópia)

O GoDeploy roda no workerd sem `nodejs_compat`: sem `Buffer`, `node:crypto` nem `process`. O que mudou, e por quê:

- `shared/lib/sheets/googleAuth.ts`: o JWT RS256 da conta de serviço é assinado pelo WebCrypto (`crypto.subtle`),
  não pelo `createSign` do `node:crypto`; o resto (leitura tolerante da chave, cache, erros sem a chave) é o mesmo.
- `shared/lib/jwt.ts`: o payload do JWT é lido com `atob` + `TextDecoder`, não com `Buffer`.
- `app/api/reenvio/bot/route.ts`: o `x-bot-secret` é comparado byte a byte em tempo constante com `TextEncoder`, não
  com o `timingSafeEqual` do `node:crypto`; dois comentários citam o Slack no lugar do Google Chat.
- `shared/lib/fila/client.ts`: a chamada sai por um transporte trocável (`usarTransporteDaFila`; o `worker.ts` põe o
  de `api/filaNoWorker.ts`, que entrega à fila deste mesmo Worker sem rede); `randomUUID` é o do `crypto` global.
- `shared/lib/alerts/gchatAlert.ts` (e o comentário de `formatAlert.ts`): o aviso vai ao Slack
  (`SLACK_ALERT_WEBHOOK_URL`, com `&`, `<` e `>` escapados), e a janela é `ALERT_THROTTLE_MS`; o texto é o mesmo.
- Env lida na carga do módulo passou a ser lida na chamada (no Worker o `process.env` só existe depois que a
  requisição chega): `shared/lib/cosmos/server.ts` (`COSMOS_FETCH_BUDGET_MS`) e `gchatAlert.ts`. O
  `app/api/shopify/orders/route.ts` lia assim os `SHOPIFY_TOKEN_*`, até deixar de usá-los (2026-11-17, abaixo).
- `cache: 'no-store'` saiu das chamadas de servidor (o runtime do Worker pode recusar a opção, e não há o cache do Next
  aqui): `processResend.ts`, `formDataApi.ts`, `metabase/client.ts`, `fila/client.ts`, `products/[id]/route.ts`,
  `googleAuth.ts`, `cosmos/http.ts`, `cosmos/server.ts` e `sheets/server.ts`. Os clientes de navegador que os barrels
  trazem (`cosmos/client.ts`, `shopify/client.ts`, `registro/client.ts`) ficaram como estão: não rodam no servidor.
- O `after()` do Next, o `NextRequest`, o `NextResponse` e o `VERCEL_ENV` vêm de `api/` (`next-server.ts`,
  `ambiente.ts`), sem mudança nas rotas.
- `shared/lib/formDataApi.ts` (2026-11-11): a leitura passa por um leitor trocável (`usarLeitorDaRotaDados`). O
  `worker.ts` põe nele a cache do `env.DB` (`api/cacheDaRotaDados.ts`), que o cron renova a cada 5 min. O motivo é
  que cada chamada à rota dados, outro app do GoDeploy, paga o gateway de novo (~0,8 s). A busca de antes virou
  `buscarDadosDoFormularioAoVivo`, que o cron usa. Sem leitor (os testes do CX Hub), tudo fica como no CX Hub.

## Decisões deste app (o comportamento muda em relação ao CX Hub)

- A Rituária lê a Shopify pelo integrations-gateway, porque este app não tem o `SHOPIFY_TOKEN_RITUARIA` (2026-11-10).
  `shared/lib/shopify/gateway.ts` ganhou `MarcaNoGateway` e `lePedidoPeloGateway` (as sem Cosmos e a Rituária), que
  `app/api/shopify/orders/route.ts` usa no lugar do `ehMarcaSemCosmos`, e a Rituária saiu do `SHOPIFY_STORES`. O
  `buscarPedidoNoGateway.ts` e o `nomeDoPedido.ts` aceitam a `MarcaNoGateway`; na Rituária, a busca é só pelos dígitos.
  Ela continua marca do Cosmos em todo o resto, inclusive no `adaptShopifyOrder` e no bot. Em 2026-11-17 as outras 5
  marcas do Cosmos seguiram o mesmo caminho (abaixo).
- O lote da fila roda a cada 10 min (2026-11-11), e não a cada 20 como diz o `docs/fila-cxhub.md` de lá. As mensagens
  do CX Hub que prometem "até 20 min" (`NO_PROXIMO_LOTE` e as de sucesso do registro) ficaram como estão: são resposta
  de sucesso, que o contrato manda manter igual à da Vercel, e continuam verdadeiras. Nenhum arquivo daqui mudou por isso.
- A fila também recebe as edições do backoffice (`backoffice/ORIGEM.md`, fila única). Quem lê as atualizações de um caso
  pela fila (`GET /api/v1/atualizacoes`, o `shared/lib/fila/estado.ts`) passa a ver as do backoffice junto das do CX Hub.
- O pedido das marcas do gateway tem o Data Mart de reserva (2026-11-12). O integrations-gateway só enxerga os últimos
  60 dias (falta o `read_all_orders` nas lojas), e o pedido #1607929 da Ápice, de 64 dias, não pôde ter o reenvio pedido.
  Arquivos novos: `shared/lib/datamart/pedidoDaShopifyServer.ts` (lê `api.vw_shopify_orders` pela chave, com o
  `order_id` da `gold.fct_shopify_orders` pelo índice de marca e número, e devolve o mesmo `ShopifyOrder` do gateway; na
  Ápice, sem telefone na Shopify, vale o do Tiny, pelo `external_erp_id` da Intelipost) e
  `shared/lib/shopify/buscarPedidoNoGatewayOuNoDataMart.ts` (o gateway primeiro; o Data Mart quando ele não acha ou
  falha; sem o pedido nos dois, o desfecho do gateway). `app/api/shopify/orders/route.ts` e a busca do
  `app/api/reenvio/bot/route.ts` chamam a função nova no lugar do `buscarPedidoNoGateway`, e o motivo do
  `ORDER_NOT_FOUND` do bot diz "na Shopify nem no Data Mart". Vale para Ápice, Yenzah, Denavita e Rituária; a Gobeaute
  não está no Data Mart. A tela do CX Hub ainda diz "a busca alcança só os pedidos dos últimos 60 dias" quando nada é
  achado: é texto do navegador, que não está nesta cópia.
- A cópia é do `11cebff` (ADR-018), o último commit do repositório antigo do CX Hub, na branch
  `feat/regras-sem-cosmos-no-servidor`, que nunca foi para a `main` de lá. Em 2026-11-13 o repositório antigo foi
  encerrado e **este passou a ser o CX Hub**: não há mais commit de lá para trazer. O motivo de trazer a ADR-018: o
  `GET /api/datamart/order-context` respondia 404 aqui, e o reembolso da Ápice, da Yenzah e da Denavita chegava à
  planilha com a NF que a Central de Tickets mandava ("-"). A `main` de lá e a Vercel ficaram sem ela: só aqui o reenvio
  e o reembolso dessas três marcas conferem o pedido no Data Mart (NF, CD e valor da NF de reenvio; pedido sem NF ⇒ 422
  até 2026-12-17, quando passou a ser registrado com a nota)
  e validam a chave Pix pelo tipo. O código da ADR-018 entrou sem adaptação ao Worker: nenhum `cache`, `Buffer` ou
  `node:*`, e o `CHAVE_PIX_OBRIGATORIA` é lido a cada chamada.
- A chave Pix em todas as marcas, aceita como vier (2026-11-16, v14). A Maria pediu "coletar chave Pix aceitando qualquer
  valor" em todas as marcas: as agentes digitavam a chave nas Observações à mão, porque nas 6 do Cosmos o servidor nem a
  lia e a coluna "Recebimento - Chave Pix" ficava vazia. Mudou:
  - `chavePixDoReembolso` nunca recusa por formato: com `pixKeyType` e chave válida para ele grava a normalizada (outros
    clientes ainda mandam o tipo); sem tipo, tipo desconhecido ou chave fora do formato, grava o texto com `trim()`.
    A Central de Tickets manda o texto sem tipo. O 422 por chave inválida deixou de existir; o 422 por chave que falta
    continua só na Ápice, Yenzah e Denavita com `CHAVE_PIX_OBRIGATORIA=on`;
  - `processRefund` lê a chave em toda marca com planilha (a Gobeaute não a lê). Nas 6 do Cosmos é sempre opcional: o
    bot e a tela antiga do CX Hub não a mandam;
  - `buildRefundRow` grava a chave na coluna "Recebimento - Chave Pix" (índice 0 = A): Lescent W (22, com um `null` na V,
    "Origem do pedido"), BySamia M (12), Auá L (11), Barbours Q (16), Rituária K (10);
  - **Kokeshi:** a planilha está deslocada. O cabeçalho diz Devolvido(R), Ticket(S), Observações(T), Completo(U),
    Exceção(V) e Chave Pix(W), mas o builder (e as linhas reais, desde antes do CX Hub) põe um `null` a mais, e a coluna
    W guarda a "Exceção". Corrigir muda a planilha da dona: fica para combinar com ela. Até lá, a chave vai no fim da
    célula de Observações da **linha da planilha** (`obs` + quebra de linha + `Chave Pix: <chave>`); o caso da fila e a
    gold seguem sem ela;
  - `COLUNA_DA_CHAVE_PIX` cobre as 9 marcas (na Kokeshi, é a célula de Observações): a linha que falhou vai ao log com
    essa coluna omitida. A chave nunca vai à fila, à gold, ao log nem ao Chat.
- A NF da Ápice só é recusada com prova de que o pedido não foi faturado (2026-11-16). O SH1832330AP, cancelado no ES e
  refeito no RJ no mesmo dia, levou dois 422 ("não tem NF de venda") com a NF já emitida, e a order-context mostrou o CD
  ES. As causas: sem a Intelipost no gold (~1 h depois da NF), a busca no Tiny por data procurava só o `numero_ecommerce`,
  que vem vazio em todo pedido do RJ; o pedido cancelado do ES podia ser o escolhido; e não achar a NF no Data Mart valia
  como prova de que ela não existe. O que mudou:
  - `shared/lib/datamart/pedido.ts`: o `derivarContextoDoPedido` só dá `ausente` com prova (o pedido ativo sem o id da
    NF, a NF achada e cancelada, ou o pedido em lugar nenhum). Na dúvida, dá `desconhecida` com o motivo e o aviso dele:
    `sem_resposta` (como antes), `nf_fora_do_data_mart` (o pedido ativo já tem o id da NF, que ainda não chegou à tabela
    de NFs) ou `pedido_cancelado_no_tiny` (o Tiny só tem o pedido cancelado). O `pedidoEscolhidoNoTiny` prefere o ativo,
    depois o que tem o id da NF, depois o mais recente, depois o ES. O CD e a NF nunca saem de pedido cancelado: dos
    cancelados com NF autorizada, os 20 do RJ de 03 a 07/11 e 42 dos 56 do ES de 05 e 06/11 tinham sido refeitos com
    outra NF. O `notaDeNaoConferido` diz o motivo real, e o `motivosDoNaoConferido` o tira do contexto;
  - `shared/lib/datamart/pedidoServer.ts`: o Tiny lê a `situacao`. A busca por data procura o número no
    `numero_ordem_compra` ou no `numero_ecommerce`, nos dois CDs: no ES, 2,6% dos pedidos só têm o primeiro. A janela do
    RJ vai a 60 dias, e a do ES fica em 12. A NF do pedido cancelado não é lida. As medidas estão nos comentários;
  - `shared/lib/datamart/pedidoTipos.ts`: o `PedidoNoTiny.cancelado`, o `MotivoDoNaoConferido`, o `MotivoPorCampo`, e o
    motivo na NF `desconhecida` e no CD sem conferência;
  - `modules/{reembolsos,reenvios}/actions/conferenciaDo*.ts`: a nota leva o motivo, como
    `[NF NÃO CONFERIDA: AINDA FORA DO DATA MART]` ou `[CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY]`;
  - `app/api/datamart/order-context/route.ts`: o campo novo `nfMotivo`, só com `nfStatus: 'desconhecida'`, para a
    Central de Tickets deixar de dizer "o Data Mart não respondeu" em toda NF desconhecida. O aviso "O Data Mart não
    respondeu a tempo" fica só para o que ficou sem resposta. Nada do que a resposta já tinha mudou.

  Yenzah e Denavita ficaram como estavam: a única prova delas é a Intelipost, e o atraso de ~1 h até a remessa chegar ao
  gold também as bloqueia (a NF fica `ausente`, e o registro, recusado, até lá).
- Nenhum token de loja da Shopify (2026-11-17). O usuário pediu: "o cx-hub não deve mais usar nenhuma chave da Shopify
  [...] as chaves vão ser trocadas [...] a INTEGRATIONS_GATEWAY_URL já resolve". Lescent, Kokeshi, BySamia, Auá e
  Barbours liam o REST `orders.json` da loja com os `SHOPIFY_TOKEN_*`. Passaram ao integrations-gateway, como a Rituária
  e as sem Cosmos. O gateway conhece as 10 lojas pelo slug do CX Hub (conferido em 2026-11-06, com os mesmos domínios do
  `SHOPIFY_STORES`). O que mudou:
  - `shared/lib/shopify/gateway.ts`: `MarcaNoGateway` é a `MarcaCxHub`, e `lePedidoPeloGateway` é o `ehMarcaCxHub`. A
    URL vem de `urlDoGateway()`: a `INTEGRATIONS_GATEWAY_URL` quando cadastrada, senão a de produção
    (`URL_PADRAO_DO_GATEWAY`, o antigo `URL_DO_GATEWAY`), lida a cada chamada;
  - `app/api/shopify/orders/route.ts`: sem o `SHOPIFY_STORES` e sem o REST. Marca fora do CX Hub continua `400 Unknown
    brand`. Nas 5 marcas, a resposta passou a ter 0 ou 1 pedido, só com os campos que o `adaptShopifyOrder` lê (a cópia
    dele na Central de Tickets, o `cxAdaptarPedidoShopify`, lê os mesmos), e o erro passou a ser o do gateway (`502`,
    não o status da Shopify repassado). O `escolherPedido` confere os dígitos do nome, então o reenvio do Cosmos
    (`SH…-R-1`), que o filtro `name=` do REST devolvia primeiro, deixa de ser candidato;
  - `shared/lib/shopify/nomeDoPedido.ts`: nas 6 do Cosmos a busca é só pelos dígitos, como o `name=` do REST fazia.
    Mudou só o comentário;
  - `shared/lib/datamart/pedidoDaShopifyServer.ts`: a reserva vale para as 9 marcas com planilha. A lista virou o mapa
    `MARCA_NO_DATA_MART`, porque a BySamia é `by_samia` na `gold.fct_shopify_orders`. Conferido em 2026-11-17: as 5
    marcas novas estão lá, desde 2024 ou 2025, com o pedido de 90 dias atrás na `api.vw_shopify_orders` e o nome
    (`SH592465LC`, `SH39996BS`…) com os dígitos do `order_number`. Sem isso, o pedido de mais de 60 dias dessas marcas,
    que o REST achava, deixaria de ser achado.

  Publicado como v15. Os 5 `SHOPIFY_TOKEN_*` foram apagados do app no GoDeploy logo depois, a pedido do usuário, e as
  13 chamadas de conferência ao `/api/shopify/orders` no ar (um pedido de 3 dias por marca do Cosmos e a Ápice, pelo
  gateway; um de 95 dias por marca nova, pelo Data Mart; e uma marca inválida) deram o mesmo resultado sem eles.
- A NF das 6 marcas do Cosmos sai da Intelipost quando não vem (2026-11-17). Desde a virada do Cosmos para o V3 (21/10),
  o pedido criado depois dela vem sem `invoice_number`, e a tela e a Central de Tickets mandavam `"-"`: a planilha e a
  gold ficaram sem NF em 88 a 97% dos reenvios e reembolsos dessas marcas com pedido de 26/10 em diante, e a Intelipost
  tinha a NF em 92% deles. Arquivo novo: `shared/lib/datamart/nfDaIntelipostServer.ts` (`nfAusente`: vazia, `-`, `na`,
  `n/a` ou só zeros; `nfDaIntelipost`: a NF da primeira remessa pelo índice `(shopify_order_number, brand_code)`, sem
  os zeros à esquerda, com a BySamia como `by_samia`; nunca lança). O `processResend` e o `processRefund` a consultam
  junto do dedup, com o teto da conferência, só nas marcas do Cosmos e só quando a NF não veio; sem resposta, fica a
  que veio. A NF que veio nunca é trocada. O Cosmos não recebe a NF, então o reenvio automático não muda.
- A NF é procurada em todas as fontes antes de dar "sem NF" (2026-11-19). O Data Mart leva cerca de 1 h para receber a
  NF da Intelipost, e nessa janela o reenvio e o reembolso da Ápice, da Yenzah e da Denavita de pedido já faturado
  davam 422 (a pergunta do Nai: "só puxa se tiver NF?"). Sem a NF no Data Mart, a conferência e a NF das marcas do
  Cosmos leem, nesta ordem, o metacampo `custom.nf_numero` da Shopify (só nas marcas que o preenchem: as 6 do Cosmos e
  a Yenzah, medido em 19/11) e a Intelipost ao vivo, as duas pelo integrations-gateway, até 4 s cada.
  - Arquivos novos: `shared/lib/nfDaVenda.ts` (puro: `OrigemDaNf`, `normalizarNf`, `MARCAS_COM_NF_NA_SHOPIFY`),
    `shared/lib/intelipost/gateway.ts` (puro: as contas, o SH de cada marca, a leitura da resposta e a NF do envio),
    `shared/lib/intelipost/nfNaIntelipostServer.ts` (`nfNaIntelipostAoVivo`, com a `INTEGRATIONS_GATEWAY_WRITE_KEY`) e
    `shared/lib/datamart/nfForaDoDataMartServer.ts` (`lerNfForaDoDataMart`: o metacampo, depois a Intelipost).
  - `shared/lib/shopify/gateway.ts`: a `CONSULTA_DO_PEDIDO` pede o metacampo, e o `pedidoDoGatewayParaShopify` põe a
    NF dele no `note_attributes` `nf_number` (o atributo `nf_number`, que não existe em nenhum pedido consultado, fica
    de reserva); a `CONSULTA_DA_NF` (só o nome e o metacampo) e o `nfDoMetacampo` são novos.
    `shared/lib/shopify/buscarPedidoNoGateway.ts`: `nfNoMetacampoDaShopify`, e o `consultarGateway` recebe a consulta.
  - `shared/lib/datamart/pedidoTipos.ts` e `pedido.ts`: as `LeiturasDoPedido` ganham `foraDoDataMart`; a NF `achada`
    ganha a `origem`; `dataMartDeuANf` decide se as leituras novas saem; e a NF só fica `ausente` com as fontes de fora
    respondendo sem NF. A que não respondeu deixa a NF `desconhecida` com `sem_resposta` e `foraDoDataMart: true`
    (aviso e nota `[NF NÃO CONFERIDA: CONSULTA AO VIVO SEM RESPOSTA]` próprios, motivo `consulta_ao_vivo_sem_resposta`
    só na nota). `conferenciaServer.ts` faz as leituras novas quando o Data Mart não deu a NF.
  - `app/api/datamart/order-context/route.ts`: o campo `nfOrigem`, só com a NF achada.
  - `modules/*/actions/conferenciaDo*.ts`: a recusa da Yenzah diz "na Intelipost nem na Shopify".
  - `shared/lib/datamart/nfDaIntelipostServer.ts`: `nfDoPedidoDoCosmos` (o Data Mart, o metacampo e a Intelipost ao
    vivo), que o `processResend` e o `processRefund` chamam no lugar do `nfDaIntelipost`.
- O reenvio que o pedido já tem no Cosmos é perguntado antes do `POST /resend` (2026-11-22). Em 19/11 o Cosmos criou
  reenvios de 10 a 50 s depois de o `processResend` desistir do `POST` (no `TIMEOUT`), a resposta "PODE ter sido criado"
  não registrava nada, e a repetição do agente criava outro: 8 pedidos com dois reenvios ativos, um com três. O que
  mudou:
  - arquivo novo `modules/reenvios/actions/reenvioRecenteNoCosmos.ts`: lista os reenvios do pedido no Cosmos
    (`origin=resend`, 5 s por tentativa, duas tentativas) e conta o das últimas 24 h não cancelado, pelo
    `matchResendsOfOrder`; sem resposta, procura a remessa na `gold.fct_intelipost_orders`; sem ela, `indefinido`
    (o Data Mart recebe o reenvio cerca de 1 h depois). Nunca lança;
  - `modules/reenvios/actions/processResend.ts`: a consulta corre junto do dedup, só com automação e marca do Cosmos.
    Com o reenvio, registra como automação sem `POST`, com a nota `[REENVIO JÁ EXISTIA NO COSMOS: …]` nas observações
    e a mensagem dizendo qual (decisão do usuário: registrar, e não recusar como duplicado). Sem dar para saber,
    `API_ERROR` sem criar nem registrar. As mensagens de `SHEETS_ERROR` dizem "já estava no Cosmos" nesse caso.
- A foto da avaria informada pelo cliente vai à fila (2026-11-23, pedido do Alberto: controle de ressarcimento com a
  transportadora). Com o motivo "Avaria informada pelo cliente", a Central de Tickets pergunta se o cliente mandou foto
  da caixa ou do produto e manda a resposta como `data.fotoAvaria` (reenvio) e `data.damagePhotoSent` (reembolso). O
  caso leva `foto_avaria` (booleano), uma coluna nova da gold. Sem o campo, o caso fica igual ao de antes, e a tela do
  CX Hub e o bot não mudam. A DAG ganha o campo como opcional (`CAMPOS_CASO` e `BOOLEANOS_CASO`); antes dela, a criação
  o descarta em silêncio, e nenhuma atualização o manda. Arquivos: `shared/lib/airflow/types.ts` e `contrato.ts` (o
  campo e a régua de booleano, junto do `excecao_politica`), `modules/reenvios/types/sheets.ts`,
  `modules/reembolsos/types/submission.ts`, `modules/reenvios/actions/casoDoReenvio.ts` e
  `modules/reembolsos/actions/casoDoReembolso.ts`. O CX Hub de origem não tem o campo: numa atualização a partir dele,
  mantenha esta adaptação.
- Um gateway por serviço (2026-11-23). O usuário: "o INTEGRATIONS_GATEWAY_URL, INTEGRATIONS_GATEWAY_READ/WRITE_KEY vai
  deixar de existir e ser descontinuado", com a `SHOPIFY_GATEWAY_URL`/`_KEY` e a `INTELIPOST_GATEWAY_URL`/`_KEY` já
  cadastradas no app. Os caminhos (`/shopify/{marca}/graphql` e `/intelipost/{conta}/shipment_order/…`) e o
  `Authorization: Bearer` são os mesmos; o que mudou é de onde vêm a base e a chave. O que mudou:
  - `shared/lib/shopify/gateway.ts`: sem o `URL_PADRAO_DO_GATEWAY` e o `urlDoGateway()`. O `acessoAoGateway(servico)`
    lê a URL e a chave do serviço a cada chamada e diz qual secret falta; o `baseDoServicoNoGateway` (puro) aceita a URL
    com ou sem o `/shopify` ou o `/intelipost` no fim, sem duplicá-lo (a convenção do app extravios-gobeaute-cx, cujo
    secret é `…/v1/intelipost`), e só https. Sem padrão no código: sem a URL, o serviço fica desligado, como sem a chave;
  - `shared/lib/shopify/buscarPedidoNoGateway.ts` e `shared/lib/intelipost/nfNaIntelipostServer.ts`: usam o
    `acessoAoGateway`. A resposta de quem chama não mudou (`500 Shopify gateway key not configured` sem a URL ou a
    chave; o motivo do log e da NF não conferida passa a nomear o secret novo);
  - `shared/lib/intelipost/gateway.ts`: o 403 diz "chave recusada ou sem permissão", porque o gateway novo responde
    `403 invalid_key` à chave ausente ou errada (o antigo, 401). Visto em 23/11, sem chave, em toda rota;
  - `shared/lib/alerts/policy.ts`: o aviso `SHOPIFY_UNAVAILABLE` manda conferir a `SHOPIFY_GATEWAY_URL` e a
    `SHOPIFY_GATEWAY_KEY`; `app/api/reenvio/bot/route.ts`: o motivo diz "gateway da Shopify". Os `reason` não mudaram;
  - comentários que diziam "integrations-gateway" para o que vale hoje (`nfDaVenda.ts`, `cd-utils.ts`,
    `pedidoDaShopifyServer.ts`, `nfForaDoDataMartServer.ts`, `buscarPedidoNoGatewayOuNoDataMart.ts`, `alerts/types.ts`,
    `app/api/shopify/orders/route.ts`). Os que contam uma medição feita nele ficaram.
- Os caminhos do GoAccess (2026-11-23, correção da v21). A v21 manteve os caminhos do gateway antigo, e o GoAccess
  (`https://api.gogroup.cc/v1`) respondeu 400 a toda busca da Shopify em `…/{marca}/graphql`: as rotas caíram no Data
  Mart, e a produção voltou ao código da v20. O contrato que o usuário passou: "Shopify:
  `https://api.gogroup.cc/v1/shopify/{marca}`, com o GraphQL da Shopify direto" e "Intelipost:
  `https://api.gogroup.cc/v1/intelipost/{marca}/...`, com o caminho igual ao da API". O que mudou:
  - `shared/lib/shopify/buscarPedidoNoGateway.ts`: `POST {base}/{marca}`, sem o `/graphql`. A resposta que não é 2xx vai
    ao log com a mensagem de erro do gateway (`mensagemDeErroDoGateway`, novo em `shopify/gateway.ts`: o `error`, o
    `message` ou os `errors[].message`, até 160 caracteres);
  - `shared/lib/intelipost/gateway.ts`: `segmentosDaMarcaNoGateway` (a marca e, se for outra, a conta antiga). O 404
    com o `error` do gateway deixou de ser "não achou": é erro com `rotaDesconhecida`. Antes, um caminho que o gateway
    não conhece daria "sem NF" e a recusa do registro (422 na Yenzah, cuja conta é outra);
  - `shared/lib/intelipost/nfNaIntelipostServer.ts`: o caminho vai pela marca e, com a rota desconhecida, pela conta;
    o envio completo usa o caminho que respondeu. Sem a chave do GoAccess não deu para saber qual dos dois ele conhece:
    o log diz quando a conta foi usada.
- A rota nova `GET /api/reenvio/existente?marca=&pedido=` (2026-11-24, pedido do Alberto: "para as marcas fora do
  cosmos como a gente verifica? [...] criar um get dessa rota para que outras pessoas possam verificar"). O
  `GET /api/cosmos/resends` só responde nas marcas do Cosmos, e o `GET /api/solicitacoes` pede o token do Cosmos. Esta
  rota vale para as 10 marcas, e basta a `gdk_` (decisão do usuário: só lê e não devolve dado de cliente). Ela lê três
  coisas: o bloqueio de 24 h, pela mesma função do dedup do POST (`solicitacaoRecenteNoRegistro`), para o GET e o POST
  nunca discordarem; o registro do CX Hub (raw e fila); e, por decisão do usuário, também a gold, só nas linhas fora do
  `cxhub|`, que são o histórico do Supabase. Arquivos novos: `modules/reenvios/actions/reenviosDoPedido.ts` e
  `app/api/reenvio/existente/route.ts`. Nenhum arquivo vindo do CX Hub mudou. A rota não existe no repositório antigo,
  então não entra na lista `ROTAS` do `ferramentas/portar-do-cxhub.mjs`.
- Os pedidos da Gocreators (`GC{n}{sigla}`, 2026-11-27, pedido do usuário para tirar a trava `MOTIVO_DO_GC` do
  extravios-gobeaute; decisões dele no mesmo dia). O CX Hub reduzia o pedido aos dígitos em toda parte, e os dígitos do
  GC são os de outro pedido da mesma loja: em 26/11, o `/api/shopify/orders` devolvia o `#104306` de 2024 para o
  `GC104306BB`. O GC agora é sempre o pedido inteiro, e o SH/`#n`/só dígitos nunca acham um GC. Arquivo novo:
  `shared/lib/pedido/numeroDaLoja.ts` (o leitor `lerNumeroDaLoja`, a régua `mesmoPedido`/`sqlDoMesmoPedido` e as regras
  do Cosmos). Mudaram:
  - Shopify: `shared/lib/shopify/nomeDoPedido.ts` (o GC por `name:GC…`), `shopify/gateway.ts` (`escolherPedido`: o GC por
    nome exato, os dígitos nunca escolhem um GC), `shopify/client.ts` (o navegador manda o GC inteiro) e
    `datamart/pedidoDaShopifyServer.ts` (o GC pelo `order_name`, com `created_at >= 2026-09-01`, e o SH nunca aceita um GC);
  - Cosmos: `cosmos/server.ts` e `cosmos/client.ts` (o GC por `external_id=GC…` e casado pelo nome),
    `modules/reenvios/actions/resendManagement.ts` (`matchResendsOfOrder` pelo nome, **sem o filtro `origin = resend`**:
    os reenvios GC criados pela Shopify têm `origin = shopify`), `resendCosmos.ts`, `reenvioRecenteNoCosmos.ts` (sem o
    `&origin=resend` na URL; no Data Mart, `GC…-R-k`) e `app/api/cosmos/resends/route.ts` (aceita o GC; GC fora do formato
    é 400);
  - NF: `intelipost/gateway.ts` (`pedidoNaIntelipost` devolve o GC inteiro), `datamart/nfDaIntelipostServer.ts` (o GC
    pelo `sales_order_number`), `datamart/pedido.ts` (`numeroDasLeituras`, `pedidoDaPlanilha`, e o GC sem NF em fonte
    nenhuma vira `desconhecida` com o motivo `pedido_gocreators`, e não `ausente`), `datamart/pedidoTipos.ts`,
    `datamart/pedidoServer.ts` (as 3 consultas da ADR-018 pelo nome do GC), `datamart/conferenciaServer.ts` e
    `app/api/datamart/order-context/route.ts`;
  - reembolso: `modules/reembolsos/actions/conferenciaDoReembolso.ts` (`recusaDoReembolsoGcSemNf`) e `processRefund.ts`:
    o reembolso GC sem NF é recusado com 422 em toda marca (o usuário: "pra reembolso precisa da NF"). O reenvio GC é
    registrado sem a NF. **Desfeito em 2026-12-17** ("O pedido sem NF não é recusado", abaixo): o reembolso GC sem NF
    também é registrado;
  - dedup e listas: `fila/client.ts` (a fila continua pelos dígitos, e o resultado é filtrado pelo pedido),
    `airflow/raw.ts`, `airflow/listarCasos.ts`, `airflow/atualizarCaso.ts`, `modules/reenvios/actions/reenviosDoPedido.ts`,
    `sheets/casoNaPlanilha.ts` e `registro/enviadas.ts` (os dígitos e o lado, GC ou não);
  - `app/api/reenvio/existente/route.ts`: o `pedido` da resposta é o GC inteiro no GC; GC fora do formato é 400.

  Testes mudados: os SQLs esperados (`rawEventos`, `atualizarCasoNaGold`, `reenviosDoPedido`), a URL sem o
  `origin=resend` (`api-cosmos-resends`, `reenvioRecenteNoCosmos`), o reenvio de outra origem, que passou a contar
  (`resendManagement`, `reenvioRecenteNoCosmos`), e a mensagem do 400 (`api-reenvio-existente`). Testes novos:
  `shared/pedidosGocreators.test.ts` (com o predicado SQL rodando no PGlite) e os casos GC em `pedidoDaShopifyNoDataMart`,
  `processNfForaDoDataMart` e `api-reenvio-existente`.

- A solicitação da tela que não deu certo também é registrada (2026-11-27, pedido do usuário depois da Black: com o Cosmos
  lento, o `/api/sheets/append` barrou reenvios sem gravar nada, e o SH1753209KS e o SH1748696KS só foram achados no log).
  Tudo atrás da trava `REGISTRAR_FALHA_DA_TELA=on`, desligada por padrão, lida a cada chamada; sem ela, nada muda.
  Arquivo novo: `shared/lib/fila/semExecucao.ts` (a trava, a marca de sem execução, a validação da nova tentativa e a
  atualização que leva o caso por cima da anterior). Decisões do usuário:
  - a DAG só aceita Realizado, Cancelado e Pendente no `status_execucao`: o "não realizado" vai **Cancelado** com
    `responsavel_execucao = "CX Hub"` (o dedup já libera o cancelado, os indicadores o deixam fora e o backoffice trava a
    linha), e o "a conferir" (o Cosmos sem resposta depois do `POST /resend`) vai **Pendente**, para a gold casar o `-R-n`
    se o Cosmos o criou. O texto do status ("Reenvio não realizado (erro de comunicação com o Cosmos)", …) vai na
    planilha, na coluna de status, e a causa nos comentários (`[CXHub] <status>: <o que fazer>`);
  - nada é gravado **antes** do Cosmos: o `automacao` é identidade do caso e a DAG o ignora na atualização, então um caso
    gravado "em andamento" não viraria "com automação" depois;
  - a nova tentativa manda o `idSolicitacao` da que falhou e reescreve **o mesmo caso e a mesma linha** (uma linha por
    pedido): uma atualização do caso, com Pendente e "Automação" de responsável quando o Cosmos fez o reenvio (o
    `automacao` do caso fica `false`), e a linha achada pelo carimbo da tentativa anterior, reescrita no lugar. O id só
    vale para um caso do mesmo tipo, marca e pedido com a marca de sem execução; outro id é ignorado e vale o dedup;
  - a resposta mantém o `code`, o texto e o status HTTP (a Central reconhece "Nenhum reenvio foi criado e nada foi
    registrado" para oferecer "Enviar de novo com os mesmos dados") e ganha `idSolicitacao`, `reason:
    REGISTRADO_SEM_EXECUCAO` (no `AlertReason`, sem aviso) e `statusRegistrado`;
  - a fila que recusa não tira mais a linha da planilha: ela é o único registro, e a resposta diz para não repetir;
  - só a tela: o bot já reposta sem automação, e o reembolso do Bot fica de fora.

  Mudaram: `modules/reenvios/actions/processResend.ts` (cada saída sem sucesso passa por `registrarSemExecucao`; o
  `executarNoCosmos` devolve também o que a linha diz), `postResendWebhook.ts` e `types/sheets.ts`;
  `modules/reembolsos/actions/processRefund.ts` (os 422 de NF, GC e Pix, o 503 do dedup e a fila recusada; o status vai
  na coluna de status das 6 do Cosmos e em "Status Reembolso" na Yenzah e na Denavita, e na Ápice só nas observações) e
  `types/submission.ts`; `shared/lib/sheets/gravarLinha.ts` (`sobrescrever`, que reescreve a linha achada, e
  `valoresPorCabecalho`, a coluna achada pelo nome no cabeçalho, onde o texto vazio limpa); `shared/lib/cancellation/
  processCancellation.ts` e `types.ts` (com a trava, o cancelamento do mesmo pedido em 24 h é barrado com
  `DUPLICATE_CANCELLATION`: o SH698919LC ficou com dois na gold); `shared/lib/alerts/types.ts` e `policy.ts`; e as rotas
  `app/api/sheets/append`, `app/api/refund/submit` e `app/api/cancellation/submit` (leem a trava e o `idSolicitacao`).

  Testes novos: `shared/semExecucao.test.ts`, os blocos "sem execução" em `processResend`, `processSemCosmos`,
  `processCancellation` e `gravarLinhaSemCosmos`, e os casos da trava nas rotas. Testes mudados: o que a rota repassa ao
  `processResend`, ao `processRefund` e ao `processCancellation`.

- O catálogo da Ápice só oferece o SKU que existe no Tiny do varejo (2026-11-30). O robô que cria o reenvio da Ápice no
  Olist do varejo (empresas `AP COSMETICS`) devolvia a linha quando a coluna O trazia um SKU que não existe lá: 6 linhas
  de 05 a 24/11, todas por mimo (10533 quatro vezes, 01354 e 15516). O 10533 (Necessaire Verde) está no
  `gold.dim_produto_gobeauty` e no Tiny só nas empresas de atacado. O `comOTiny` só tirava o SKU **inativo** na cópia
  do cadastro do Tiny; o que **faltava** nela passava. E essa cópia (`api.vw_tiny_cadastro_produtos`) parou em
  16/09/2025: ela sozinha cortaria o produto lançado depois, como o Noor Elixir (20922), vendido milhares de vezes no
  varejo. O que mudou:
  - `shared/lib/datamart/catalogo.ts`: o `comOTiny` só deixa o SKU com prova no varejo (`existeNoVarejo`): ativo na cópia
    do cadastro **ou** vendido no varejo nos últimos dias. O `montarCatalogo` ganhou o parâmetro `vendidosNoVarejo` (só
    vale na Ápice);
  - `shared/lib/datamart/catalogoServer.ts`: a consulta `SQL_VENDIDOS_NO_VAREJO_DA_APICE` (os códigos dos itens dos
    pedidos do Tiny do ES, do RJ e de SP nos últimos `DIAS_DE_VENDA_NO_VAREJO` = 180 dias, que o Data Mart atualiza todo
    dia), em paralelo com as outras duas, com teto de 15 s (`TETO_DAS_VENDAS_NO_VAREJO_MS`; ~2,3 s medidos com o banco
    aquecido). A falha dela sobe como a das outras: 502, e nada fica guardado;
  - conferido no banco 43 em 30/11: dos 60 SKUs usados como mimo ou troca na planilha de 05 a 24/11, saem só os 3 que o
    robô recusou. O catálogo da Ápice perde ~108 SKUs sem prova no varejo (94 deles só existem no atacado).

  A Central de Tickets repete o mesmo filtro no proxy dela (segunda trava). Testes: o bloco "Ápice: só fica o SKU com
  prova de que existe no Tiny do varejo" em `integration/api-datamart-products.test.ts`, e o primeiro caso de lá passou a
  esperar as 3 consultas.

- Reenvio e reembolso do mesmo pedido não andam juntos, para quem pede com `"crossDedup": true` (2026-11-30, pedido do
  usuário pelo extravios-gobeaute: "um reenvio não pode ser feito para um pedido com reembolso e vice-versa").
  - **O que fazem as rotas:** o `app/api/reenvio/bot/route.ts` procura um reembolso do pedido e responde
    `REFUND_EXISTS`. O `app/api/refund/submit/route.ts` procura um reenvio e responde `RESEND_EXISTS`.
  - **A regra:** a do dedup (`solicitacaoRecenteNoRegistro`), com o outro tipo. As duas rotas checam antes de qualquer
    ERP, gateway ou gravação. Registro fora dá 503, sem gravar.
  - **Por que é opcional (decisão do usuário):** a tela do CX Hub, o Typebot e o Portal não conhecem os códigos novos. A
    tela mostraria branco no reenvio e "erro de conexão" no reembolso.
  - **Arquivo novo, fora da cópia:** `api/checagemCruzada.ts`.
- Pedido com chargeback não tem reenvio nem reembolso, para quem pede com `"travaChargeback": true` (2026-12-04,
  decisão do usuário: "se o pedido tem chargeback ele não deve ter reenvio ou reembolso"; a Central de Tickets v509 já
  barra na tela dela). Vale no bot, no `/api/sheets/append` e no `/api/refund/submit`.
  - **Arquivo novo:** `shared/lib/datamart/chargebackServer.ts` (`travaDoChargeback`): a consulta com teto de 3 s; nunca
    lança, e sem resposta volta `nao_conferido` (o envio segue com `[CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA]`
    nas observações). Só nas 9 marcas do Data Mart.
  - **O que mudou em `shared/lib/datamart/pedidoServer.ts`:** a consulta da Central (`sqlDosChargebacks`): os tokens de
    13 a 20 dígitos das tags, a `gold.cb_unificado_detalhe` e o dossiê `raw.cb_dossies`, sem filtro de marca. A trava a
    usa (`sqlDoChargebackDoPedido`, as tags pelo índice da `fct_shopify_orders`), e o `sqlDaShopify` também: o
    `chargeback` do NF "0" deixou de filtrar a marca e passou a achar o do dossiê ("motivo não informado"). O
    `filtroNaShopify` aceita a marca do Data Mart (`by_samia`). `pedidoDaShopifyServer.ts` exporta o `MARCA_NO_DATA_MART`.
  - **O que mudou em `modules/reenvios/actions/processResend.ts` e `modules/reembolsos/actions/processRefund.ts`:** a
    opção `travaChargeback`. A consulta começa junto do dedup e responde depois dele, antes da conferência que recusa e
    de qualquer gravação: com chargeback, `CHARGEBACK_EXISTS` (200), sem passar pelo registro sem execução.
  - **O que mudou nas rotas:** `app/api/reenvio/bot/route.ts`, `app/api/sheets/append/route.ts` e
    `app/api/refund/submit/route.ts` leem a flag (`api/checagemCruzada.ts`; não existe mais desde a v74) e a repassam
    (`postResendWebhook.ts` também). No bot, o `CHARGEBACK_EXISTS` volta sozinho: sem a causa da degradação, sem aviso,
    sem itens nem `apiPreview`. Os tipos `WebhookResponseCode` e `RefundWebhookResponseCode` ganharam o código.
  - **Testes:** `shared/travaDoChargeback.test.ts` (novo), o bloco `travaChargeback` em
    `integration/api-checagem-cruzada.test.ts`, os montadores de SQL em `shared/pedidoNoDataMart.test.ts` (o do
    `sqlDaShopify` mudou, com o ok do usuário) e as chamadas esperadas em `integration/api-refund-submit.test.ts` e
    `integration/api-sheets-append.test.ts` (com `travaChargeback: false`).
  - **Mudaram, só com a chamada a ele:** as duas rotas; os tipos `WebhookResponseCode` (`modules/reenvios/types/
    sheets.ts`) e `RefundWebhookResponseCode` (`modules/reembolsos/types/submission.ts`), que ganharam os códigos.
    `processResend` e `processRefund` não mudaram.
  - **Testes:** `testes/checagemCruzada.test.ts` e `integration/api-checagem-cruzada.test.ts`. Na saúde, os dois
    códigos são neutros, como o duplicado.

- O catálogo das marcas sem Cosmos sai de uma cópia no `env.DB`, que o cron renova (2026-12-01).
  - **O problema:** com a réplica do Data Mart sem folga de disco, as vendas no varejo da Ápice levaram ~27 s (25 s só
    lendo disco; ~2,3 s em 30/11, com o banco aquecido). A tela recebia 502 em quase toda chamada, porque espera 15 s.
    A cópia de 6 h em memória não segurava: cada isolate do Worker tem a sua, e ela começa vazia.
  - **O que mudou em `shared/lib/datamart/catalogoServer.ts`:**
    - a leitura ao vivo saiu para `lerCatalogoNoDataMart(marca, tetos)`, com tetos opcionais para o cron esperar mais;
    - o `catalogoDaMarca` lê, nesta ordem: a memória (5 min), a guarda instalada por `usarGuardaDoCatalogo`, o Data Mart
      quando a cópia passa de 6 h e, se ele falhar, a cópia velha até 7 dias, com aviso no log;
    - sem guarda (os testes daqui e o CX Hub), vale só a memória, com os mesmos 6 h de antes;
    - a cópia velha foi montada com a prova do varejo do dia em que foi lida, então a regra do Olist continua.
  - **A guarda e a renovação são do app** (`api/cacheDoCatalogo.ts`): a tabela `cache_catalogo` e a rodada que o
    `worker.ts` põe no `waitUntil` do cron da rota dados.
  - **Testes:** `testes/cacheDoCatalogo.test.ts` e `testes/cacheDoCatalogoNoWorker.test.ts`. Os de
    `integration/api-datamart-products.test.ts` não mudaram.

- O dedup de 24 h com o Data Mart fora decide só pela fila (2026-12-01).
  - **O problema:** em 01/12, com a réplica do Data Mart saturada, a leitura da raw passava dos 5 s. O dedup recusava
    reenvio e reembolso: 503 na checagem cruzada e "não realizado (erro de comunicação com o registro)" na tela.
  - **Por que a fila basta:** conferido na raw em 01/12, pelo prefixo do `dag_run_id`. Desde 04/11, todo caso chegou
    pelo `cxhub_lote` (a fila). Fora dele, só houve o disparo direto `cxhub` de 30/10 a 03/11 e 3 atualizações do
    `backoffice_lote` (o app `backoffice-hub` separado, em 23/11). A fila guarda o gravado por 7 dias, mais que as 24 h.
  - **O que mudou em `shared/lib/fila/estado.ts`:**
    - `lerARaw`: com `MetabaseError` na raw, vale só a fila, com aviso no log (erro, quando o Metabase diz que a falha
      não passa sozinha). Outro erro sobe;
    - `solicitacaoRecenteNoRegistro` usa sempre, com a janela da fila 30 min maior quando a raw falhou: a raw conta do
      `disparado_em` (a hora do lote), a fila do `criado_em`;
    - `casoNoRegistro` ganhou `opcoes.rawOpcional`, desligado por padrão: a gestão do reembolso continua recusando.
  - **O que mudou em `shared/lib/fila/semExecucao.ts`:** `tentativaSemExecucao` chama `casoNoRegistro` com
    `rawOpcional`. O caso sem execução e a atualização que o marca estão na fila.
  - **O que não muda:** a fila fora continua recusando. O `reembolsoMaisRecenteNoRegistro` e o `/api/reenvio/existente`
    (a lista do registro) continuam exigindo a raw. Um cancelamento feito no `backoffice-hub` separado só é visto pela
    raw, então com ela fora o pedido segue barrado.
  - **Testes:** `testes/dedupSoComAFila.test.ts`. Os de `shared/filaEstado.test.ts` não mudaram.
- **O reembolso do pedido pago e cancelado antes de faturar vai com a NF "0" (2026-12-04, decisão da Maria):** o
  SH436043DN da Denavita (pago no cartão, cancelado na Shopify 3 h depois, sem remessa) era recusado como "sem NF", e o
  forms registrava esses reembolsos com a NF "0". Vale para a Ápice, a Yenzah e a Denavita (decisão do usuário).
  - **O que mudou em `shared/lib/datamart/pedidoServer.ts`:** o `sqlDaShopify` lê também `cancel_reason`,
    `financial_status` e o motivo do chargeback mais recente (pelo número do checkout nas tags; desde a trava do
    chargeback, com a consulta dela, acima), e o `PedidoNaShopify` ganhou `motivoDoCancelamento`, `pagamento` e
    `chargeback`.
  - **O que mudou em `shared/lib/datamart/pedido.ts` e `pedidoTipos.ts`:** `canceladoAntesDeFaturar` marca o contexto
    quando a NF está `ausente` (ou `desconhecida` só pelo pedido cancelado no Tiny), a Intelipost respondeu sem remessa,
    e a Shopify diz cancelado e `paid`; `porFraude` quando o `cancel_reason` é `fraud`, e `chargeback` com o motivo dele.
  - **O que mudou em `modules/reembolsos/actions/conferenciaDoReembolso.ts` e `processRefund.ts`:** com a marca, o
    reembolso é gravado com a NF `0` e a nota na frente das observações; com fraude ou chargeback, 422 e o status
    "Reembolso não realizado (pedido cancelado por fraude)" ou "(pedido com chargeback)". A recusa ganhou o `motivo`
    (`sem_nf`, `cancelado_por_fraude` ou `com_chargeback`).
  - **O que não muda:** o reenvio sem NF continua recusado, a `order-context` responde igual, e `voided`, `refunded` e
    `pending` continuam como antes.
  - **Testes:** `reembolsos/conferenciaDoReembolso`, `reembolsos/processSemCosmos`, `shared/pedidoSemCosmos` e
    `shared/pedidoNoDataMart`.
- **O reenvio das marcas sem Cosmos nunca é registrado sem execução (2026-12-07, pedido do usuário):** na Ápice, a
  falha da tela gravava "Reenvio não realizado (erro de comunicação com o registro)" no "Status do Reenvio" e a nota
  "Envie de novo pela Central" nos comentários. Só que o reenvio dessas marcas é executado pela operação (backoffice ou
  Grok), não pelo CX Hub: o status tirava a linha do fluxo e a agente mandava de novo (o SH1840791AP ficou com 3 linhas,
  limpas à mão).
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** a trava `REGISTRAR_FALHA_DA_TELA` vale só com
    `temOrganizacaoNoCosmos` (as 6 do Cosmos). Na Ápice, na Yenzah, na Denavita e na Gobeaute, o dedup fora (503) e o
    pedido sem NF (422) voltam como sem a trava: nada na fila nem na planilha, e repetir é seguro. O `statusNaOperacao`
    (o "Status do Reenvio" dessas marcas) saiu, porque ninguém mais o escreve.
  - **O reembolso da Ápice também (no mesmo dia, pedido do usuário):** a nota ia às observações da linha, com o mesmo
    efeito. Em `modules/reembolsos/actions/processRefund.ts`, a trava não vale na Ápice: os 422 (sem NF, GC sem NF, chave
    Pix) e o dedup fora voltam sem registro. Na Yenzah e na Denavita o reembolso continua registrado sem execução, com o
    status em "Status Reembolso" (as planilhas delas não têm observações, então a nota nunca foi à linha).
  - **Testes:** `reembolsos/processSemCosmos` (a trava nas marcas sem Cosmos; os casos do reembolso sem execução
    passaram da Ápice para a Yenzah).
- **As linhas mortas nas planilhas das marcas do Cosmos (2026-12-07, pedido do usuário depois do relato da Maria):**
  entre 27/11 e 07/12, 22 pedidos de reenvio e 4 de reembolso ficaram com linhas "não realizado" ou "a conferir" e mais
  uma linha nova, porque a agente abria um formulário novo em vez do "Enviar de novo" da Central (que manda o
  `idSolicitacao`). Os 12 s do `TIMEOUT` também barravam reenvios (28 "não realizado", 21 deles com "o Cosmos não
  respondeu em 5000 ms"), e 9 "a conferir" seguiam abertos sem ninguém voltar a eles.
  - **O que mudou em `shared/lib/fila/semExecucao.ts` e `estado.ts`:** sem o id, ou com um que não vale,
    `tentativaSemExecucao` procura o caso mais recente do pedido na fila nas últimas 24 h (`casoRecenteDoPedidoNaFila`) e
    o reaproveita se for sem execução.
  - **O que mudou em `app/api/sheets/append/route.ts`, `postResendWebhook.ts` e `processResend.ts`:** a tela passa
    `timeoutMs` = 40 s e `confirmarNoCosmosMs` = 20 s; o `POST /resend` sem resposta pergunta ao Cosmos até o fim da
    confirmação se o reenvio apareceu e, achando, é sucesso. O texto do "a conferir" virou `A_CONFERIR_NO_COSMOS`, e o
    `ENVIE_DE_NOVO` foi exportado, para o cron.
  - **O que mudou em `modules/reenvios/actions/reenvioRecenteNoCosmos.ts`:** o teto de cada consulta passou de 5 s a 8 s
    (a busca levou até 8,5 s em 19/11), e há `reenvioNoCosmosDesde`, só o Cosmos, com o `desde`, o `ate` (o reenvio
    criado depois é do caso seguinte do mesmo pedido) e as perguntas repetidas.
  - **O que mudou em `modules/reenvios/actions/buildResendRow.ts`:** `colunasDaAutomacao`, as colunas do status, da NFD,
    da automação e dos comentários de cada marca, tiradas do próprio layout.
  - **Fora do `cxhub/`:** `api/conferenciaDoCosmos.ts`, no `waitUntil` do cron do lote (`worker.ts`), resolve o "a
    conferir" (veja `docs/api.md`).
  - **Testes:** `shared/semExecucao`, `reenvios/reenvioRecenteNoCosmos` (o prazo do teste passou a 20 s, para caberem as
    duas consultas de 8 s), `reenvios/processResend`, `integration/api-sheets-append` e `testes/conferenciaDoCosmos`.
- **A transportadora do bot sai do serviço do pedido (2026-12-07, pedido do usuário):** em 06 e 07/12, 9 reenvios do
  Typebot de pedidos `NORMAL_DIASLOG_STANDARD` saíram como `EXPRESSO_DIASLOG_SP` (SH1577787RT-R-1, SH1890909KS-R-1).
  O Typebot manda `reshipment.carrier.name` "Diaslog", que casava com a chave `Diaslog` (a DiasLog SP). O nome do pedido
  no Cosmos é "Dias Log" (a família, que não casa com chave nenhuma); quem diz qual DiasLog é o `service_name`.
  - **O que mudou em `modules/reenvios/actions/carrierMap.ts`:**
    - entraram DiasLog Standard, Anjun Express e Log Serviços nas 6 marcas, com os ids "(Expresso)" da tabela `carriers`
      do Cosmos (banco 38), os mesmos do `CX_CARRIER_MAP` da Central;
    - a Rituária passou aos ids da organização 9. Até a v36 ela tinha os da Barbour's (organização 8), e o Cosmos
      gravava o reenvio com o carrier do pedido original e o `service_name` pedido (um par trocado). O
      `CX_CARRIER_MAP` da Central tem o mesmo defeito nas 10 chaves antigas;
    - `chaveDoServico` (o serviço do pedido na chave EXPRESSO_ da marca) e `nomeCabeNoServico`.
  - **O que mudou em `modules/reenvios/actions/buildBotResendData.ts` (`escolherTransportadora`):** o serviço do pedido
    vale quando o bot não manda nome, manda um da mesma transportadora ("Diaslog", "Dias Log", "Loggi") ou um que o mapa
    não reconhece. O nome do bot vale quando pede outra transportadora: o reenvio em massa do Norte (07/12) pediu
    "J&T Express" em pedidos da Loggi. Sem o serviço do pedido no mapa (DiasLog RJ, Rede Sul), segue como antes.
  - **Testes:** `reenvios/buildBotResendData` (o exemplo de nome fora do mapa passou da Anjun Express à Rede Sul, e um
    teste confere que nenhum id se repete entre marcas).
- **A cotação do reenvio do bot na Intelipost (2026-12-08, pedido do usuário, `COTACAO_NO_BOT`):** antes do Cosmos, a
  transportadora do reenvio é cotada para o CEP de entrega, como a Central de Tickets faz. Em `simular` só vai ao log;
  em `ligado`, a original que não atende é trocada pela de menor custo, nenhuma atendendo registra sem automação e a
  Intelipost sem resposta volta 424 sem gravar nada. As regras estão em `docs/api.md`. Desde 2026-12-10, a cotação é no
  site da Gobeaute, e os arquivos estão em `shared/lib/cotacao/` (veja "A cotação do bot no site da Gobeaute").
  - **Arquivos novos:** `shared/lib/intelipost/cotacao.ts` (as regras puras: o cadastro, a leitura de cada resposta, a
    fila de 10 a cada 10 s do GoAccess e a decisão), `shared/lib/intelipost/cotacaoServer.ts` (as chamadas, a remessa no
    Data Mart e a memória, pela guarda `usarGuardaDaCotacao`, que o `worker.ts` instala com `api/cacheDaCotacao.ts`) e
    `modules/reenvios/actions/cotacaoDoBot.ts` (o pedido para cotar, a troca no `apiData`, a prévia e a linha do log).
  - **O que mudou em `app/api/reenvio/bot/route.ts`:** `cotarNoBot` (o modo, o segundo plano do `simular` pelo
    `after()`, o log e a saúde) e `recusarSemCotacao` (o 424 com o aviso); a chamada vem depois das guardas e antes do
    `postResendWebhook`; o `postarSemAutomacao` aceita a prévia da cotação; o `apiPreview` do `testMode` leva a
    `cotacao`. A rota passou a importar `anotarSaude` de `api/saude/registro` (código de fora do `cxhub/`, como o
    `api/next-server` e o `api/checagemCruzada`): a cotação não é um `fetch` que o medidor veja inteiro, e o
    `anotarSaude` não lança nem espera.
  - **O que mudou em `shared/lib/alerts/types.ts` e `policy.ts`:** `CARRIER_NO_COVERAGE` (sem aviso: é dado do
    endereço) e `CARRIER_QUOTE_UNAVAILABLE` (alta, agrupado).
  - **O que mudou em `modules/reenvios/types/sheets.ts`:** `CARRIER_QUOTE_UNAVAILABLE` no `WebhookResponseCode`, e a
    `cotacao` no `ResendApiPreview` e no `SheetsAppendResponse`.
  - **O pedido do extravios-gobeaute (2026-12-08, mesma decisão):** com `"retryNoCoverage": true` no corpo
    (`pedeRetentarSemCobertura`, em `api/checagemCruzada.ts`), o "nenhuma atende" do `ligado` responde
    `200 CARRIER_NO_COVERAGE` sem chamar o `postResendWebhook` nem avisar; e o `cotarNoBot` passou a montar a prévia
    sempre, para a rota devolvê-la no `cotacao` da resposta quando a cotação roda antes dela (o sucesso, o
    `postarSemAutomacao` da cotação e o do `ERP_REFUSED`, o 424 e, no `testMode`, ao lado do `apiPreview.cotacao`). O
    `WebhookResponseCode` ganhou o `CARRIER_NO_COVERAGE`, e o comentário da `previaDaCotacao` deixou de dizer "só no
    `testMode`". Fora do `cxhub/`, a saúde conta o `code: CARRIER_NO_COVERAGE` como neutro (`api/saude/regras.ts`).
  - **Testes:** novos `shared/cotacao.test.ts` (27 casos) e `integration/api-reenvio-bot-cotacao.test.ts` (15 casos: a
    rota com a Intelipost falsa no `fetch`, nos 6 casos pedidos e no log sem o CEP inteiro nem a chave); fora do
    `cxhub/`, `testes/cacheDaCotacao.test.ts` (12 casos: a guarda no `env.DB` e a memória de 6 h e de 3 dias).
- **O reenvio da Denavita e da Gobeaute criado no Bling (2026-12-08, pedido do usuário):** com `REENVIO_NO_BLING=on`,
  o reenvio dessas marcas é criado pelo app bling-resender, que emite a NFD de devolução e cria o pedido de reenvio, em
  vez de só registrado para a operação fazer à mão. As escolhas do usuário foram quatro: os SKUs como vieram (com troca
  e mimo), a transportadora só quando a agente trocou, a NFD pendente esperada 25 s e depois terminada pelo cron, e a
  tela e o bot. O resto está em `docs/api.md`.
  - **Arquivos novos:** `shared/lib/bling/blingResender.ts` (o cliente: busca, NFD e reenvio, com o desfecho em
    `recusado`, `sem_resposta` ou o sucesso) e `modules/reenvios/actions/reenvioNoBling.ts`. Este segundo tem o plano,
    `levarAoBling` (a etapa comum à chamada e ao cron), `reenviarNoBling`, a interface da guarda no `env.DB`
    (`GuardaDoBling`, injetada pelo `worker.ts`) e os textos da linha e da resposta.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:**
    - a etapa 2b, depois do dedup e do ensaio e antes da fila;
    - o reenvio criado vale como executado (`automacao` do caso, `sentToAPI`, `SUCCESS`) e vai à fila com a execução
      (Realizado, ou Pendente com "Automação" no pendente);
    - o que não sai no Bling (o `manual`) vai à fila Pendente, sem responsável (v60, 2026-12-21, decisão do usuário: a
      operação faz à mão, com o motivo na nota das observações). Até a v59 ia sem status, e o SH433192DN, recusado pelo
      SKU KLAR03 em 11/12, ficou 10 dias fora do filtro de pendentes. O usuário decidiu também **não** levar a troca de
      SKU antigo (`skuAtual.ts`) ao caminho do Bling;
    - na Denavita, as colunas da operação entram na linha nova pelo `valoresDaOperacao`;
    - outra solicitação do pedido no Bling agora ⇒ `DUPLICATE_RESEND`, sem registro;
    - a fila que recusa o caso pendente encerra a pendência;
    - a resposta da fila recusada passou a `respostaDaFilaRecusada(executado, textoDaExecucao, motivo)`.
  - **O que mudou em `postResendWebhook.ts`:** repassa `emNomeDe`, `shopifyOrderId`, `prazoDoBling` e `foraDoBling`.
  - **O que mudou em `app/api/sheets/append/route.ts`:** manda o e-mail de quem chama (`api/quemChama.ts`).
  - **O que mudou em `app/api/reenvio/bot/route.ts`:**
    - na marca sem Cosmos, manda o id do pedido na Shopify, o e-mail e um prazo de duas postagens, porque essa marca
      nunca faz a segunda;
    - o registro degradado manda `foraDoBling`: não vai ao Bling (INV-05).
  - **O que mudou em `shared/lib/alerts/types.ts` e `policy.ts`:** a causa `BLING_UNAVAILABLE` (sem configuração, chave
    recusada ou pendente há 24 h).
  - **Fora do `cxhub/`:** `api/reenviosNoBling.ts` (a guarda na tabela `reenvios_no_bling` e o cron, no `waitUntil` do
    lote), `api/quemChama.ts` e o componente `dep_bling` da saúde (`api/saude/`, o host da `BLING_RESENDER_URL`).
  - **Testes:** `shared/blingResender`, `reenvios/reenvioNoBling` e `reenvios/processResendNoBling` (novos), e
    `testes/reenviosNoBling`.
- **A DiasLog SP desativada (2026-12-08, pedido do usuário):** o CD SP fechou em 03/2026, e o reenvio pela DiasLog SP
  (`EXPRESSO_DIASLOG_SP` e `NORMAL_DIASLOG_SP`) nunca chega ao Cosmos. Na porta do Cosmos, ele vira registro sem
  automação, com o motivo e `reason: CARRIER_DISABLED`; na cotação, conta como "não atende" e nunca é escolhido. Os
  nomes "Diaslog", "Dias Log" e "DiasLog SP" do bot nunca resolvem para ela. As regras estão em `docs/api.md`.
  - **Arquivo novo:** `shared/lib/servicosDesativados.ts`, puro: a lista `SERVICOS_DESATIVADOS` (o serviço, a data, o
    motivo e os nomes), `servicoDesativado`, `desativadoPeloNome` e a linha do log `[Serviço desativado]`.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** no começo, o reenvio com automação numa marca do
    Cosmos e com o serviço desativado passa por `semAutomacaoPeloServico` (o `stripAutomation` e a nota nos
    comentários) e escreve a linha do log. A resposta de sucesso e a do ensaio ganham o motivo no começo da mensagem e
    o `reason: CARRIER_DISABLED`.
  - **O que mudou em `shared/lib/intelipost/cotacao.ts`:**
    - `candidatosDoCadastro` tira os desativados;
    - `decidirCotacao` trata a original desativada como "não atende" (`PorqueDaOriginal` ganhou `desativada`) e nunca
      a escolhe, nem como "atende, fora do mapa";
    - `anotacaoDaTroca` recebe o `carrierServiceName` da original e, quando ela está desativada, diz o motivo sem o CEP.
  - **O que mudou em `modules/reenvios/actions/cotacaoDoBot.ts`:** a troca passa o serviço da original à anotação; o
    detalhe do `semCobertura` e o estado da original no log dizem "desativada".
  - **O que mudou em `app/api/reenvio/bot/route.ts`:** com a cotação ligada e a original desativada, escreve a linha
    `[Serviço desativado]` com o destino da cotação (`destinoDaCotacao`).
  - **O que mudou em `modules/reenvios/actions/carrierMap.ts`:** `chaveDoNomeDesativado` (o nome da família vira a
    chave da SP, que a cotação ou a porta tratam). A chave `'Diaslog'` fica só para reconhecer o nome.
  - **O que mudou em `modules/reenvios/actions/buildBotResendData.ts` (`escolherTransportadora`):** o nome da família
    passa por `chaveDoNomeDesativado` quando o `resolveCarrierLoose` não o acha; com o serviço do pedido, o nome do bot
    que aponta para um serviço desativado vale como "a mesma transportadora", e fica o serviço do pedido.
  - **O que mudou em `shared/lib/alerts/types.ts` e `policy.ts`:** a causa `CARRIER_DISABLED`, sem aviso.
  - **Testes:** `shared/cotacao` (5 casos novos, e a SP como original passou de `fora_do_cadastro` a `desativada`),
    `reenvios/processResend` (a porta), `reenvios/buildBotResendData` (o "DiasLog SP" por extenso passou da SP à
    Standard, mais os nomes da família) e `integration/api-reenvio-bot-cotacao` (4 casos com a SP no cadastro).
- **A NFD do Bling pedida uma vez só (2026-12-09, decisão do usuário: "basta pedir pra emitir a nfd uma vez e já faz o
  reenvio"):** em 08 e 09/12, o bling-resender respondeu 502 (com o 429 do Bling) depois de criar a NFD, e a busca
  dele não a mostrava. O CX Hub tratava o 5xx como "sem resposta", e o cron pedia a NFD de novo a cada rodada, sem
  nunca chegar ao reenvio. Agora cada solicitação pede a NFD no máximo uma vez, e o reenvio sai logo depois, também
  quando o pedido da NFD fica sem resposta. As regras estão em `docs/api.md`.
  - **O que mudou em `modules/reenvios/actions/reenvioNoBling.ts`:**
    - `EstadoNoBling` ganhou `nfdPedida`, e `OpcoesDaEtapa`, `aoPedirNfd`: a anotação roda antes do POST da NFD, e se
      ela falhar a NFD não é pedida (pendente);
    - `levarAoBling` pede a NFD só sem a NFD na busca e sem `nfdPedida`; a recusa (4xx) e a NFD que não sai continuam
      levando à operação, e o "sem resposta" segue para o reenvio;
    - `GuardaDoBling` ganhou `anotarNfdPedida`;
    - os textos: sem a NFD na resposta, a mensagem e a nota da planilha levam `NFD_SEM_CONFIRMACAO`, e a Data NFD só
      vai com a NFD confirmada.
  - **Fora do `cxhub/`:** `api/reenviosNoBling.ts` ganhou a coluna `nfd_pedida_em` (acrescentada na tabela que já
    existe; as linhas de antes contam como pedidas), a anotação e o `nfdPedida` da pendência para o cron.
  - **Testes:** `reenvios/reenvioNoBling` (a anotação antes da emissão, o 502 da NFD seguido do reenvio, o
    `nfdPedida` que pula a emissão, a anotação que falha e o 409 da NFD), `reenvios/processResendNoBling` e
    `testes/reenviosNoBling` (a anotação, a migração da tabela, o cron e o texto sem a NFD).
- **O 409 da NFD com o texto do bling-resender (2026-12-10):** a v43 do bling-resender (PR goca-se/bling-resender#9) grava
  a NFD logo depois de criá-la, e a nova emissão do mesmo pedido responde 409. Antes, o 409 só queria dizer o pedido da
  Shopify com mais de um pedido no Bling, e o CX Hub escrevia sempre esse motivo. Na emissão, o motivo passou a ser o
  texto do bling-resender (`a emissão da NFD: HTTP 409 (…)`); sem texto, `NFD_EM_CONFLITO` diz os dois sentidos. O
  desfecho não mudou: vai à operação, sem o reenvio. Na busca e no reenvio, o 409 continua com o texto de antes.
  - **O que mudou:** `shared/lib/bling/blingResender.ts` (`falha` com o texto padrão, `NFD_EM_CONFLITO`) e
    `modules/reenvios/actions/reenvioNoBling.ts` (`manualPelaRecusa` com `naEmissaoDaNfd`).
  - **Testes:** `shared/blingResender` (o 409 da emissão com e sem texto) e `reenvios/reenvioNoBling` (o 409 da NFD com
    o texto dele e o 409 do reenvio com o texto de antes).
- **A cotação do bot no site da Gobeaute, no lugar da Intelipost (2026-12-10, decisão do usuário: "A intelipost da muita
  inconsistencia, enquanto a api de cotação funciona normal em todos os casos"):** a cotação do `COTACAO_NO_BOT` passou
  à API de cotação do site (a do checkout, a mesma que é reserva na Central de Tickets). A Intelipost saiu inteira da
  cotação (continua na NF). Escolhas do usuário: só o site, sem a Intelipost como reserva; a original dos Correios (Sedex
  ou PAC) fica sempre, sem cotar; na troca, a opção de menor frete do site, com o prazo no empate. O resto está em
  `docs/api.md`.
  - **Arquivos movidos e reescritos:** `shared/lib/intelipost/cotacao.ts` e `cotacaoServer.ts` foram para
    `shared/lib/cotacao/`, porque não são mais da Intelipost. O `cotacao.ts` tem o serviço do nome
    (`servicoDoNome`, `MESMO_METODO`), os Correios sem cotar (`originalSemCotar`), o corpo da Central
    (`corpoDaCotacao`), a leitura do `quotes` (`leituraDaCotacao`: sem a modalidade, as filiais juntas, a desativada
    fora, a mais barata por serviço) e a decisão (`decidirCotacao`, com `site` no lugar do cadastro e dos vereditos).
    Saíram o cadastro da conta, a fila de 10 a cada 10 s do GoAccess e o `porque: 'fora_do_cadastro'`. O
    `cotacaoServer.ts` faz um POST por cotação, com uma nova tentativa (só o 429 espera), teto de 25 s
    (`PRAZO_DA_COTACAO_MS`, eram 60) e a memória por marca e CEP.
  - **O que mudou em `modules/reenvios/actions/cotacaoDoBot.ts`:** o pedido para cotar sem o CD (o site escolhe), o
    `semCobertura` e a linha do log com as opções do site e a fonte, e a `previaDaCotacao` com `fonte` e a `modalidade`
    em cada opção; saíram `naoAtendem`, `semResposta`, `cadastro` e `origemEstimada`.
  - **O que mudou em `app/api/reenvio/bot/route.ts`:** os imports de `shared/lib/cotacao/`, o `precoEPrazo` no destino
    da linha `[Serviço desativado]` e as mensagens do 424, do aviso e do `CARRIER_NO_COVERAGE`, que falam do site.
  - **O que mudou em `shared/lib/alerts/policy.ts` e `types.ts` e em `modules/reenvios/types/sheets.ts`:** o playbook do
    `CARRIER_QUOTE_UNAVAILABLE` (a `COTACAO_GOBEAUTE_API_KEY` e o site) e os comentários.
  - **Fora do `cxhub/`:** `api/cacheDaCotacao.ts` (a tabela `cache_cotacao_site`, por marca e CEP, que apaga as duas da
    Intelipost), o `worker.ts` (o import), e a saúde: o componente `dep_cotacao_site` (o host fixo do site, em
    `api/saude/medidor.ts`) e o nome do `cotacao_bot`.
  - **Testes:** `shared/cotacao` (27 casos) e `integration/api-reenvio-bot-cotacao` (23 casos, com o site falso no
    `fetch`) reescritos; fora do `cxhub/`, `testes/cacheDaCotacao` (13 casos) e `testes/saudeRegras` (19 componentes).
- **As observações e a chave Pix na fila, só cifradas (v45, 2026-12-11, decisão do usuário: "cifra as observações e a
  chave pix no app"):** o PR #3262 do Airflow fez a DAG aceitar `observacoes_cifradas` e `chave_pix_cifrada` e recusar
  os dois em claro. No CX Hub de origem, as observações e a chave Pix nunca iam à fila (só à planilha), e a edição das
  observações no `refund/update` respondia "não são mais guardadas". Aqui os montadores do caso põem o texto em claro,
  e o cliente da fila o cifra antes de qualquer outra coisa. O resto está em `docs/api.md` ("Observações e chave Pix
  cifradas").
  - **O que mudou em `shared/lib/fila/client.ts`:** `semTextoEmClaro` (o único ponto de cifra, em `enfileirarCasos` e
    `enfileirarAtualizacao`, antes da conferência do contrato e do log; sem a `CIFRA_CASO_KEY`, tira os dois e avisa no
    log, sem o valor) e `cifraConfigurada`, exportada pelo `index.ts`. A cifra, a chave e o formato moram fora do
    `cxhub/`, em `servidor/cifra.ts`, que a fila (`servidor/validacao.ts`) e o backoffice também usam.
  - **O que mudou em `shared/lib/airflow/types.ts` e `contrato.ts`:** o `CasoCxhub` ganha `observacoes`/`chave_pix` (em
    claro, só até o cliente da fila) e as duas cifradas; o contrato acompanha a DAG do PR #3262 (`responsavel_avaria`,
    `metodo_pagamento`, `prazo_execucao`, `motivo_atraso`, `situacao_nfd`, `data_nfd`; os status "Realizado com
    pendência" e "No Prazo", comparados sem acento, caixa e espaço a mais) e confere a cifra (`problemaDeCifra`, com as
    mensagens sem o valor), antes do resto.
  - **Os montadores:** `modules/reenvios/actions/casoDoReenvio.ts` (`comentarios`), `modules/reembolsos/actions/
    casoDoReembolso.ts` (`notes` e `pixKey`) e `shared/lib/cancellation/casoDoCancelamento.ts` (`Observações`): o texto
    só vai quando não está vazio.
  - **`modules/reembolsos/actions/processRefund.ts`:** sem planilha (a Gobeaute), a chave Pix ia como `null` (até
    2026-12-30: veja "A chave Pix em toda marca").
  - **`modules/reembolsos/actions/refundGold.ts` e `refundGestaoDeps.ts`:** as `notes` do `refund/update` vão à fila
    (vazio apaga); a planilha continua mudando só o valor e o motivo. Sem a chave da cifra, a mensagem avisa que não
    foram guardadas, e só elas no corpo dão 422 (`SEM_A_CIFRA`). As deps ganharam `cifraConfigurada`.
  - **Testes:** os que garantiam que o caso não levava observações nem Pix passaram a esperá-las em claro no montador;
    os que conferem o caso no contrato da DAG tiram antes o texto em claro (`helpers/texto-em-claro.ts`, o
    `semOTextoEmClaro`); `shared/airflowContrato` ganhou os status e a cifra, e `reembolsos/refundGold` e
    `integration/api-refund-management` reescreveram as `notes`. Fora do `cxhub/`, `testes/cifra.test.ts` (a chave, o
    formato conferido pelo `node:crypto`, a adulteração, o teto e os corpos que vão à rede) e
    `backoffice/testes/sigilo.test.ts`.
- **O endereço da entrega do reenvio da Ápice guardado neste app (2026-12-24, decisão do usuário):** os robôs que executam
  o reenvio deixam a planilha, e o endereço não ia a lugar nenhum. O `shared/lib/enderecoDoReenvio.ts` (novo) o entrega à
  guarda que o `worker.ts` registra (o `bo_clientes`, cifrado e por 60 dias), depois de a fila aceitar o caso; nunca
  lança. `modules/reenvios/actions/processResend.ts` o chama, `types/sheets.ts` ganhou o `enderecoEntrega` (opcional) e
  `buildSubmissionData.ts` o preenche no bot. Só a Ápice. Testes em `shared/enderecoDoReenvio` e
  `reembolsos/processSemCosmos`.
- **As planilhas das marcas desligadas (2026-12-11, decisão do usuário: "as agentes pararam de utilizar as planilhas
  […] nenhum erro de escrever nas planilhas deve retornar mais"):** o registro termina na fila em toda marca, como já
  era na Gobeaute (ADR-014), e nenhuma planilha é lida nem gravada. `PLANILHAS=on` religa tudo sem deploy (o usuário
  escolheu desligar com volta pela env, não apagar o código). O resto está em `docs/api.md` ("Planilhas das marcas
  desligadas").
  - **O interruptor:** `planilhasLigadas()` em `shared/lib/sheets/targets.ts` (exportada pelo `index.ts`), lida a cada
    chamada. O `registraNaPlanilha` de `shared/lib/constants.ts` virou `temPlanilha`, um type guard puro (a marca tem
    planilha). Cada ponto de uso pergunta `planilhasLigadas() && temPlanilha(marca)`, para o estreitamento do tipo no
    ramo falso continuar correto.
  - **`shared/lib/backendDireto.ts`:** `configuracaoQueFalta` só exige o Google com as planilhas ligadas (o padrão do
    `comPlanilha` é `planilhasLigadas()`).
  - **`modules/reenvios/actions/processResend.ts`:** a resposta de sucesso é montada uma vez, antes de saber se há
    planilha, e o caminho sem planilha (`respostaSemPlanilha`) a devolve quando a fila aceitou. Assim o reenvio sem
    planilha mantém o `SUCCESS_SHEETS_ONLY`, o `CARRIER_DISABLED`, o "já no Cosmos" e o texto do Bling. A fila incerta
    responde `SHEETS_ERROR` + `ROW_UNCERTAIN` sem falar de planilha. O `registrarSemExecucao` só grava linha com as
    planilhas ligadas.
  - **`modules/reembolsos/actions/processRefund.ts`:** o mesmo interruptor no registro, na configuração e no
    `registrarSemExecucao`. A chave Pix continua lida pelo `temPlanilha` (vai cifrada à fila com as planilhas
    desligadas; a Gobeaute segue sem ela).
  - **`shared/lib/cancellation/processCancellation.ts`:** sem planilha, a fila aceita responde `SUCCESS`, e a incerta
    `504 API_TIMEOUT` com o `idSolicitacao`, sem falar de planilha.
  - **A gestão do reembolso:** `refundGestaoDeps.ts` passa `planilha: null` com as planilhas desligadas.
    `refundGestaoComum.ts` lê `desligada` (a leitura) e `{ ok: true, desligada: true }` (a escrita), e a trava da
    planilha deixa passar. `refundExecucao.ts` faz o `sync` responder `NO_CHANGE` (`SEM_PLANILHA`), e o incerto do
    `complete` e do `refundGold.ts` (cancelar e editar) só fala de planilha quando há uma (`planilhaAcompanha`).
  - **`shared/lib/sheets/presencaNaPlanilha.ts`:** com as planilhas desligadas, todo `naPlanilha` é `null`, sem ler.
  - **Fora do `cxhub/`:** `api/conferenciaDoCosmos.ts` e `api/reenviosNoBling.ts` não leem nem reescrevem linha, e o
    `.env.example` ganhou a `PLANILHAS`.
  - **Testes:** `helpers/registro-env.ts` liga a `PLANILHAS`, porque os testes de antes conferem a planilha. A gestão
    do reembolso e a presença ligam no `beforeEach` e ganharam o caso desligado. `shared/planilhasDesligadas.test.ts`
    (novo) cobre o caminho desligado do reenvio, do reembolso, do cancelamento e da gestão, sem rede do Google, sem
    gravação e sem aviso `SHEET_*`. Fora do `cxhub/`, `testes/conferenciaDoCosmos` e `testes/reenviosNoBling` ganharam o
    caso desligado.
- **A "Data de Execução" na linha do reenvio que entra Realizado (2026-12-14, pedido do usuário: "só começa a passar a
  data de escrita na planilha quando o caso entra como resolvido"):** nas 6 marcas do Cosmos, o CX Hub (e o n8n antes
  dele) nunca escreveu a coluna. Quem a preenchia era um Apps Script da operação, de 5 em 5 minutos, que parou em
  08/12 às 10:52 (visto no histórico de edições da célula). A operação preencheu à mão 921 linhas (Kokeshi, Barbour's,
  Rituária e By Samia; a Lescent e a Auá ficaram de fora do filtro dela). Só vale com `PLANILHAS=on`.
  - **O que mudou em `modules/reenvios/actions/buildResendRow.ts`:** `buildResendRow` ganhou o `dataDeExecucao`
    (opcional). Ele vai à coluna "Data de Execução" (AI na Lescent e na Kokeshi, AF na By Samia, Z na Auá, AD na
    Barbour's, AB na Rituária, lidas do cabeçalho de produção em 14/12) só quando o `status` da linha é `Realizado`. Nas
    outras linhas fica `null`: a célula é da operação, e nem a reescrita da nova tentativa a toca.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** só o sucesso passa a data, e ela é o dia do reenvio
    (`hoje`), não o do carimbo: na nova tentativa de um caso sem execução, o carimbo é o da primeira. A linha sem
    execução (`registrarSemExecucao`) nunca leva data. No mesmo append da linha, sem chamada nova ao Google (a cota de
    leitura já leva 429).
  - **Fora daqui:** o "a conferir" que o cron resolve como Realizado (`api/conferenciaDoCosmos.ts`) continua sem a data.
    O pedido foi só para a linha que já entra resolvida.
  - **Testes:** `reenvios/buildResendRow` (a coluna de cada marca, só com Realizado) e `reenvios/processResend` (o
    sucesso leva a data de hoje).
- **O layout do reenvio da Lescent e da Auá no cabeçalho de produção (2026-12-14, pedido do usuário: "corrige o layout
  da Auá e da Lescent também"):** visto ao conferir a Data de Execução. Os dois layouts eram a cópia do n8n, e as
  planilhas mudaram de colunas depois dele. Só vale com `PLANILHAS=on`.
  - **Lescent:** o "Automação" caía no "Status do Reenvio" (AP), cuja lista é "No Prazo / Em atraso / -", e o
    "Responsável Reenvio" (AJ), que tem "Automação" na lista, ficava vazio. Agora vai ao AJ, e a linha termina nos
    COMENTÁRIOS GERAIS (AO).
  - **Auá:** a planilha tem a "Data NFD" (AD) entre o Executor e os COMENTÁRIOS GERAIS, e o n8n não. Os comentários
    caíam na "Data NFD" e o "Automação" no "Ano" (AH). Agora vão aos COMENTÁRIOS GERAIS (AE) e ao "Responsável
    Reenvio" (AI); a cópia dos comentários nas "Observações - Extra Caso" (R) não mudou.
  - **O que mudou em `modules/reenvios/actions/buildResendRow.ts`:** só os builders `lescent` e `aua`. As outras 4
    marcas do Cosmos conferem com o cabeçalho de produção lido no mesmo dia.
  - **Fora do `cxhub/`:** o cron (`api/conferenciaDoCosmos.ts` e `api/reenviosNoBling.ts`) tira as colunas do layout
    (`colunasDaAutomacao`) e acompanha sozinho. Numa linha "a conferir" gravada antes do deploy, ele põe o "Automação"
    na coluna certa; o comentário só é reescrito onde a nota "a conferir" está, então a cópia que caiu na "Data NFD"
    da Auá fica como estava. As linhas antigas gravadas fora do lugar não são corrigidas pelo app.
  - **Testes:** `reenvios/buildResendRow`: a paridade da Lescent e da Auá passou ao layout novo, e um teste novo
    confere as colunas da automação das 6 marcas contra o cabeçalho de produção.
- **A Logan desativada (2026-12-14, pedido do usuário: "precisamos barrar o reenvio com a LOGAN"):** o time de
  transportes avisou que a Logan não coleta mais na Unilog, de onde saem as 6 marcas do Cosmos, e só segue na Estoca, para
  a Ápice. A Logan (`LOGAN_EXPRESS`) entrou na lista da DiasLog SP e segue as mesmas regras: a porta do Cosmos, a
  cotação e os nomes do bot. Vale para toda marca porque o app só executa reenvio nas 6 do Cosmos. A Ápice segue com
  ela, porque a operação executa o reenvio da Ápice. O porquê e os números estão em `docs/api.md`.
  - **O que mudou em `shared/lib/servicosDesativados.ts`:** a entrada `LOGAN_EXPRESS`, com os nomes `logan` e
    `loganexpress`.
  - **O que mudou em `shared/lib/cotacao/cotacaoServer.ts` (`cotarReenvio`):** a resposta lida da memória (3 dias) perde
    o serviço desativado, como a nova já perdia na `leituraDaCotacao`. Sem isso, uma resposta com a Logan guardada
    antes do deploy faria dela a troca.
  - **O que mudou em `modules/reenvios/actions/carrierMap.ts`:** só o comentário. A chave `'Logan'` fica para
    reconhecer o pedido que foi por ela.
  - **Testes:** `shared/cotacao` (a Logan passou a ser desativada, e a Anjun Express a substituiu como "outra opção"
    nos casos que não falam dela), `reenvios/processResend` (a porta), `reenvios/buildBotResendData` (os nomes e o
    pedido da Logan), `integration/api-reenvio-bot-cotacao` (a troca) e, fora do `cxhub/`, `testes/cacheDaCotacao` (a
    Logan guardada na memória).
- **A Loggi desativada, e a cotação na Ápice (2026-12-23, pedido do usuário: "o cxhub já deveria estar bloqueando a loggi e
  fazendo a troca pela api de cotação"):** o porquê e os números estão em `docs/api.md`.
  - `shared/lib/servicosDesativados.ts`: a entrada `LOGGI_STANDARD`, e o `menosEm` (a Logan e a DiasLog seguem na Ápice), que o
    `servicoDesativado` e o `desativadoPeloNome` aplicam quando recebem a marca;
  - `shared/lib/cotacao/cotacao.ts` e `cotacaoServer.ts`: a leitura e a memória passam a marca, e a Ápice cota com 1 kg;
  - `modules/reenvios/actions/cotacaoDoBot.ts` e `app/api/reenvio/bot/route.ts`: a troca na linha da Ápice, no
    `registrarMarcaSemCosmos`. O `cotarNoBot` recebe o pedido montado por quem chama;
  - **Testes:** `integration/api-reenvio-bot-sem-cosmos` (a Loggi na Ápice) e `reenvios/buildBotResendData` (a J&T no
    lugar da Loggi como "outra transportadora" ativa).
- **A Logan de volta (2026-12-24, pedido do usuário):** ela voltou a coletar na Unilog em 17/12. Desfaz a entrada de 14/12
  acima; o porquê e os números estão em `docs/api.md`.
  - `shared/lib/servicosDesativados.ts`: sai a entrada `LOGAN_EXPRESS`;
  - `shared/lib/cotacao/cotacaoServer.ts` (`cotarReenvio`): a resposta guardada sem nenhuma opção não vale, e o site é
    perguntado de novo;
  - `modules/reenvios/actions/carrierMap.ts`: só o comentário;
  - **Testes:** `shared/cotacao`, `reenvios/processResend`, `reenvios/buildBotResendData`,
    `integration/api-reenvio-bot-cotacao` e, fora do `cxhub/`, `testes/cacheDaCotacao`.
- **O reenvio travado no ERP do Cosmos (2026-12-15, pedido do usuário: "fazer o bloqueio … quando o cosmos retorna sem
  saldo, mostra que não foi realizado com o motivo do problema, ao invés de retornar 'Realizado' pelo cxhub"):** o
  SH1909662KS aparecia "Realizado (automação)" sem NF, romaneio nem rastreio. O Cosmos cria o `-R-n` no `POST /resend`
  e só o leva ao ERP no job de 10 em 10 min, onde ele travou (o R-1 no desconto de −0,01; o R-2, pedido 4 dias depois,
  no sem saldo). Em 15/12 eram 58 reenvios travados, 12 do CX Hub. O CX Hub não sabe do ERP na resposta, então a trava
  vai antes do `POST` e a correção do status vai ao cron. Atrás da chave `ERP_DO_COSMOS` (`simular` por padrão). As
  regras, os números e o porquê estão em `docs/api.md`.
  - **Arquivo novo:** `shared/lib/cosmos/erpDoReenvio.ts`: a chave (`modoDoErpDoCosmos`), os `erp_status` travados e
    aceitos, o motivo curto do `invoice_error` (`motivoDoErp`, com os erros vistos em 15/12), o texto sem dado de
    cliente (`semDadoPessoal`), a mensagem da trava, o `motivo_atraso` e a leitura do detalhe do pedido
    (`lerErroDoReenvio`, `GET /orders/{id}`). Server-only, fora do barrel.
  - **O que mudou em `modules/reenvios/actions/reenvioRecenteNoCosmos.ts`:** a listagem lê o `id` e o `erp_status`, e a
    consulta antes do `POST` devolve `travado` (o tipo `ReenvioAntesDoPost`) quando o pedido tem um reenvio travado e não
    cancelado, de qualquer idade, com o motivo lido em até 3 s. O travado vale mais que o `existe`. Em `simular`, só o
    log; em `off`, nada. Também a `reenviosDoPedidoNoCosmos`, a listagem para o cron. O `reenvioNoCosmosDesde` não mudou.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** o `travado` não chega ao `POST`: `API_ERROR` sem
    envio, com a mensagem da trava, pelo `semExecucao` (com `REGISTRAR_FALHA_DA_TELA=on`, "Reenvio não realizado (o
    <SH…-R-n> está travado no Cosmos)"). No bot, o `API_ERROR` sem envio já vira o registro sem automação com
    `ERP_REFUSED`: nenhum `reason` novo para o Typebot.
  - **A falta de saldo sem registro (no mesmo dia, pedido do usuário: "no caso do sem saldo ele não deve nem ir para a
    planilha e nem para o Metabase também"):** o `MotivoDoErp` ganhou o `semSaldo` (o `no_balance` da listagem basta
    quando o detalhe não responde), e o `erpDoReenvio.ts`, a `mensagemDoReenvioSemSaldo`. No `processResend.ts`, o
    travado sem saldo e o `OUT_OF_STOCK` do Cosmos na hora voltam pela `semRegistroPorFaltaDeSaldo`: o `OUT_OF_STOCK` sem
    `reason`, sem fila nem planilha, também com `REGISTRAR_FALHA_DA_TELA=on` (antes, a tela registrava "Reenvio não
    realizado (Cosmos recusou: sem saldo)"; o status da recusa agora diz só o HTTP). No bot, o `OUT_OF_STOCK` já voltava
    sem regravar, e o travado sem saldo passa a voltar assim também. A conferência do cron não muda: o caso que o Cosmos
    criou já está na fila desde a criação, e o travado sem saldo vira Cancelado como os outros.
  - **O que mudou em `modules/reenvios/actions/cosmosResend.ts`:** o `discount_amount` negativo vai `0.00`
    (`descontoDoReenvio`, com aviso no log). Vale sempre, sem a chave.
  - **Fora do `cxhub/`:** a conferência no cron do lote (`api/erpDoCosmos.ts`, ligada no `worker.ts`), com a tabela
    `erp_dos_reenvios` no `env.DB`: o caso travado vira Cancelado com "CX Hub" e o motivo no `motivo_atraso`, e o
    destravado volta a Pendente com "Automação".
  - **Testes:** `reenvios/reenvioRecenteNoCosmos` (a trava nos três modos, o cancelado, os `erp_status` que não travam, o
    detalhe sem resposta, o `no_balance` sem detalhe e a listagem para o cron), `reenvios/processResend` (o `API_ERROR`
    sem `POST`, o registro sem execução e a falta de saldo sem registro), `reenvios/cosmosResend` (o desconto),
    `integration/api-reenvio-bot-alertas` (o `OUT_OF_STOCK` sem repostar) e, fora do `cxhub/`, `testes/erpDoCosmos` (a
    rodada do cron e as regras puras).
- **O SKU atual, a entrega completa e a espera de saldo (2026-12-15, v52, depois da conversa com o time do Cosmos e por
  decisão do usuário: "pode implementar"):** dos motivos que travavam o reenvio no ERP do Cosmos, o CX Hub resolve dois
  antes do `POST /resend` (o SKU que a marca renomeou na Shopify e o telefone ou o endereço que faltam), e a falta de
  saldo deixa de sumir para quem pede a espera: o reenvio fica registrado "Esperando Cosmos liberar saldo", e o cron do
  lote tenta de novo 3 vezes, conferindo antes se o reenvio já existe. As regras, os números e o porquê estão em
  `docs/api.md`.
  - **Arquivos novos:** `modules/reenvios/actions/skuAtual.ts` (a busca no Data Mart pela `variant_id`, a conferência
    do SKU atual ativo no Cosmos, a troca no corpo e na linha) e `modules/reenvios/actions/esperaDeSaldo.ts` (a chave
    `ESPERA_DE_SALDO`, os textos, a execução do caso em espera e a guarda que o `api/esperaDeSaldo.ts` implementa no
    `env.DB`). Os dois são server-only, fora do barrel.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** o campo `esperaDeSaldo` na entrada; a busca das
    trocas de SKU junto do dedup e a troca antes do `executarNoCosmos`; o `OUT_OF_STOCK` na hora, com o campo, vai à
    `registrarEsperaDeSaldo` (a guarda antes da fila, a fila, a planilha só com `PLANILHAS=on`, o `WAITING_STOCK`), e o
    travado sem saldo responde `WAITING_STOCK` sem registro; a conferência da entrega antes do `POST`; o `POST` e o
    `cosmosSimulado` saíram para a `enviarAoCosmos` (exportada: o cron a usa).
  - **O que mudou em `modules/reenvios/actions/cosmosResend.ts`:** a `dadoDeEntregaQueFalta` (o nome, o telefone com
    DDD, a rua, a cidade e a UF, o CEP) e o `sku` no `FalhaCosmos` do `OUT_OF_STOCK`.
  - **O que mudou em `modules/reenvios/actions/postResendWebhook.ts` e `types/sheets.ts`:** o `WAITING_STOCK` no
    `WebhookResponseCode` e nos sucessos de produção, e o `esperaDeSaldo` passado adiante.
  - **O que mudou em `app/api/sheets/append/route.ts` e `app/api/reenvio/bot/route.ts`:** passam o
    `esperaDeSaldo: pedeEsperaDeSaldo(body)` (só o booleano `true`, `api/checagemCruzada.ts`). No bot, o `WAITING_STOCK`
    não é `API_ERROR` e não é repostado.
  - **O que mudou em `shared/lib/cosmos/erpDoReenvio.ts`:** o `motivo_atraso` do travado sem saldo começa com
    "Esperando Cosmos liberar saldo", para o Metabase mostrar que o reenvio espera (o caso segue Cancelado).
  - **O teto da troca do SKU (v53, no mesmo dia):** a troca inteira (o Data Mart e as leituras no Cosmos) ganhou teto
    próprio de 4 s, contado do início (`TETO_DA_TROCA_DE_SKU_MS`, em `skuAtual.ts`), dentro do da conferência. Na v52,
    um reenvio da Kokeshi esperou o Data Mart 12 s.
  - **O SKU atual pelo catálogo (v54, no mesmo dia):** o `sqlDosSkusRenomeados` lê o SKU de hoje da variante em
    `raw.shopify_products` (a `variant_id` como chave primária, ~20 ms), no lugar da regra das vendas de 120 dias, que
    passava de 12 s com o cache frio nos dois primeiros reenvios com automação da v52.
  - **Fora do `cxhub/`:** a guarda e a rodada do cron (`api/esperaDeSaldo.ts`, com a tabela `espera_de_saldo`, ligadas no
    `worker.ts`), o `acompanharNoErp` (`api/erpDoCosmos.ts`: o reenvio criado depois da espera entra na conferência do
    ERP), o `sqlForaDaEspera` e a reescrita da linha de outra origem (`api/conferenciaDoCosmos.ts`: o "a conferir" não
    pega o caso em espera) e o `WAITING_STOCK` na saúde (`api/saude/regras.ts`).
- **Editar o reembolso finalizado e o status (2026-12-15, decisão do usuário: "a rota deve poder mudar também"):** o
  `POST /api/refund/update` respondia `422 ALREADY_EXECUTED` ao reembolso Realizado ou Cancelado (e, com
  `PLANILHAS=on`, ao Realizado da planilha), e não mexia no status. Agora a edição passa pelo caso fechado e aceita o
  `changes.status`. As regras e o risco estão em `docs/api.md` ("Editar o reembolso finalizado e o status").
  - **O que mudou em `modules/reembolsos/types/management.ts`:** o `StatusDoReembolso` e o `status` no `RefundChanges`.
  - **O que mudou em `modules/reembolsos/actions/refundManagement.ts`:** o `status` entra no corpo estrito (Realizado,
    Cancelado ou Pendente, sem caixa nem espaço nas pontas, por um `Map`, para o `"constructor"` não passar), e as
    mensagens do 400 o citam.
  - **O que mudou em `modules/reembolsos/actions/refundGold.ts`:** o `alterarNaGold` saiu. O cancelar segue com as
    travas de antes, e a edição não trava nem lê a planilha antes da fila; as duas dividem o `acharOReembolso` e o
    `enfileirarELevarAPlanilha`. O status só vai à fila quando muda o do caso, com o que a ação dele levaria
    (`execucaoDoStatus`: o Realizado do `complete`, o Cancelado do `cancel`, e o Pendente com a data apagada), e sozinho,
    igual ao do caso, responde `200 NO_CHANGE`.
  - **O que mudou em `modules/reembolsos/actions/refundGestaoComum.ts`:** o `alteracoesDaExecucao` aceita o Pendente, e o
    texto vazio apaga a célula (antes, só o `null` era pulado, e o vazio também). E o comentário do `lerExecucaoDoCaso`.
  - **O que mudou em `app/api/refund/update/route.ts`:** só o comentário.
  - **Testes:** `reembolsos/refundGold` (a edição do finalizado e o status; as travas que eram do cancelar e da edição
    ficaram só no cancelar), `reembolsos/refundManagement` (o `status` no corpo) e `integration/api-refund-management` (o
    status até o `refundGold`).
- **A linha da planilha que falhou é gravada de novo pelo cron (2026-12-16, v56, decisão do usuário: "faz a v56"):**
  desde 11/12, a conferência que o `gravarLinhaNaPlanilha` faz antes de anexar esbarra no `429` da cota de leitura do
  Google (por minuto), e a linha se perdia: o caso ia à fila, a planilha não, e alguém a repunha à mão a partir do log
  (só em 16/12, mais de dez). Agora a linha que falhou fica guardada, cifrada, no `env.DB`, e a rodada do
  cron do lote a grava de novo com o mesmo `gravarLinhaNaPlanilha`, que confere antes de anexar (repetir não duplica).
  A resposta segue `SHEETS_ERROR` com `SHEET_WRITE_FAILED` (contrato); só o texto muda. As regras e os prazos estão em
  `docs/api.md` ("A linha da planilha que falhou").
  - **Arquivos novos:** `shared/lib/sheets/linhaPendente.ts` (os tipos, a guarda trocável `usarGuardaDasLinhas`, a
    chave `LINHAS_PENDENTES` e o `TEXTO_DA_LINHA_PENDENTE`) e `app/api/planilha/linha/route.ts` (a
    `GET /api/planilha/linha`, que lê a guarda; só deste app).
  - **O que mudou em `shared/lib/sheets/gravarLinha.ts`:** o `gravarNasPlanilhas` entrega à guarda as linhas que não
    entraram (as sem fórmulas, não: essas estão na planilha), menos com a fila que recusou o caso (a resposta manda
    repetir, e a linha guardada ficaria sem caso). Guardadas, o log leva o motivo sem a linha, o aviso fica para a rodada
    que desistir, e o resultado ganha `linhasPendentes: true`. Sem guarda, desligada ou com ela falhando, vale o de antes.
    O `gravarLinhaNaPlanilha` ganhou o 9º parâmetro opcional `aoAchar` (o número da linha, para a rota), e o
    `linhaParaOLog` e o aviso (`avisarAsFalhas`) foram exportados para a rodada.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`, `modules/reembolsos/actions/processRefund.ts` e
    `shared/lib/cancellation/processCancellation.ts`:** com `linhasPendentes`, a mensagem diz "a linha da planilha ficou
    para daqui a pouco…" no lugar de "a planilha não foi atualizada". O código e o `reason` não mudam.
  - **Fora do `cxhub/`:** a guarda no `env.DB` e a rodada (`api/linhasPendentes.ts`, tabela `linhas_pendentes`, ligadas
    no `worker.ts`) e a rota em `api/roteador.ts`.
  - **Testes:** `shared/linhaPendente` (o lado do `gravarNasPlanilhas`), um caso em `reenvios/processResend` (o texto) e,
    fora do `cxhub/`, `testes/linhasPendentes` (a guarda, a rodada e a rota).
- **O pedido sem NF não é recusado (2026-12-17, decisão do usuário: "não deveria ser um impeditivo, o banco de dados
  precisa ser a Shopify"):** desfaz a recusa da ADR-018 (o `422` do pedido sem NF de venda na Ápice, na Yenzah e na
  Denavita, no reenvio e no reembolso) e a do reembolso GC sem NF (decisão de 27/11). O pedido existe porque está na
  Shopify; a NF é um dado a mais. A NF `ausente` continua sendo derivada igual (a mesma prova), mas o caso é registrado
  com a NF que veio e a nota `[SEM NF DE VENDA: PEDIDO NÃO FATURADO]` na frente das observações. As regras estão em
  `docs/api.md` ("O pedido sem NF não é recusado").
  - **O que mudou em `shared/lib/datamart/pedido.ts`:** a constante nova `NOTA_DO_PEDIDO_SEM_NF`, e o aviso do `ausente`
    e o do GC sem NF dizem que a solicitação é registrada sem a NF. `pedidoTipos.ts`: só os comentários.
  - **O que mudou em `modules/reenvios/actions/conferenciaDoReenvio.ts`:** o `ConferenciaDoReenvio` deixou de ser uma
    união (o `recusado` saiu, e com ele o `tipo`) e ganhou `semNf`; o `ONDE_A_NF_FOI_PROCURADA` saiu. O `ausente` não
    entra em `naoConferidos` (a NF foi conferida: não há).
  - **O que mudou em `modules/reembolsos/actions/conferenciaDoReembolso.ts`:** o motivo `sem_nf` da recusa saiu (ficam
    `cancelado_por_fraude` e `com_chargeback`), o resultado aplicado ganhou `semNf`, e o `recusaDoReembolsoGcSemNf` e o
    `ONDE_A_NF_FOI_PROCURADA` saíram. O cancelado antes de faturar segue com a NF "0" e a nota dele, sem a nota nova.
  - **O que mudou em `modules/reenvios/actions/processResend.ts` e `modules/reembolsos/actions/processRefund.ts`:** a
    recusa e o registro sem execução do pedido sem NF ("… não realizado (pedido sem NF)") saíram; o log diz
    `não tem NF de venda — registrado assim mesmo`. No reembolso, o bloco do GC sem NF saiu.
  - **O que mudou em `app/api/reenvio/bot/route.ts`, `shared/lib/alerts/types.ts` e `policy.ts`:** o
    `ORDER_NOT_INVOICED` saiu do tipo, da política de avisos e do atalho de resposta do bot (fica só o do
    `CHARGEBACK_EXISTS`). `app/api/datamart/order-context/route.ts`: só os comentários.
  - **Testes:** `reenvios/conferenciaDoReenvio`, `reembolsos/conferenciaDoReembolso`, `reembolsos/processSemCosmos` (o
    gatilho do registro sem execução passou a ser a fraude), `reembolsos/processNfForaDoDataMart`,
    `shared/pedidosGocreators`, `shared/pedidoSemCosmos` (os avisos), `integration/api-datamart-order-context` e
    `integration/api-reenvio-bot-sem-cosmos`.
- **O `GET /api/reenvio/existente` também diz do reembolso (2026-12-18, pedido do usuário):** o disparo da mensagem de
  devolvido da Gobeaute (Ivna) para de mandar quando o pedido já tem reenvio ou reembolso, e lia o Supabase, que só
  recebe o CX Hub duas vezes por dia. A rota (só deste app) aceita `tipo=REENVIO|REEMBOLSO`; sem ele, o REENVIO de
  antes, e outro valor é 400. As regras estão em `docs/api.md` ("O reenvio ou o reembolso que o pedido já tem").
  - **O que mudou em `modules/reenvios/actions/reenviosDoPedido.ts`:** o tipo vai às três leituras (o
    `solicitacaoRecenteNoRegistro`, que é o dedup do `processRefund` no reembolso; o `listarSolicitacoesNoRegistro`; e o
    SQL do histórico, que tinha `tipo = 'REENVIO'` fixo). Nomes novos: `solicitacoesDoPedido`, `sqlDoHistorico`,
    `mensagemDoPedido` (a frase fala do tipo) e os tipos `SolicitacaoDoPedido`, `BloqueioDoPedido`,
    `SolicitacoesDoPedido` e `DepsDoPedido`. O arquivo guarda o nome de quando só havia o reenvio.
  - **O que mudou em `app/api/reenvio/existente/route.ts`:** lê o `tipo` e responde com `tipo` e `solicitacoes`; o
    `reenvios` de antes só no REENVIO (a trava de reenvio da Central de Tickets o lê).
  - Nenhum arquivo vindo do CX Hub mudou.
- **O responsável padrão da Ápice (2026-12-22, decisão do usuário: "td que for gerado como reenvio/reembolso na apice,
  planilha e metabase deve criar como responsável padrão o "Grok Bot" e status para ainda ser feito"):** a automação
  da Ivna (o Grok Bot) trata os casos da Ápice logo depois do registro. O reenvio e o reembolso da Ápice nascem
  Pendente com o "Grok Bot" de responsável da execução: na fila, numa atualização logo depois do caso, e, com
  `PLANILHAS=on`, nas duas colunas da operação da linha. O "Responsável :" de quem pediu não muda, nem o caso
  CANCELAMENTO do reembolso do Bot. `RESPONSAVEL_PADRAO=off` volta ao de antes sem deploy. As regras estão em
  `docs/api.md` ("O responsável padrão da Ápice").
  - **Novo `shared/lib/execucaoPadrao.ts`:** a marca, o nome e as colunas de cada fluxo (o Status do Reenvio e o
    Responsável Reenvio; o Reembolso Feito, que é o status do reembolso da Ápice, e o Responsável Reembolso). O
    `execucaoPadrao` devolve a atualização da fila, e o `valoresDaExecucaoPadrao` os valores por letra, tiradas do
    `CABECALHO_ESPERADO`. Marca nova com padrão entra no `EXECUCAO_PADRAO`.
  - **O que mudou em `modules/reenvios/actions/processResend.ts`:** o padrão é a execução que a fila leva quando nada
    executou (nem o Cosmos, nem a nova tentativa da falha da tela, nem o Bling), pelo mesmo `entregarAFila`, e os
    valores vão nos `valoresDaOperacao` da linha.
  - **O que mudou em `modules/reembolsos/actions/processRefund.ts`:** o reembolso não mandava atualização da execução.
    Agora, com o caso aceito pela fila (`enfileirado`) e fora da nova tentativa, o `enfileirarAtualizacao` leva o
    padrão; a falha vai ao log e não muda a resposta. A linha ganha os `valoresDaOperacao`.
- **A BN Cachos, a 11ª marca (2026-12-22, decisão do usuário):** entra como a Gobeaute (sem Cosmos, sem planilha, sem a
  conferência no Data Mart): o reenvio e o reembolso são só registrados, e a operação executa (o reenvio, até
  2026-12-30: veja "A BN Cachos no Bling"). O
  pedido é `SH{n}BN`, do gateway da Shopify (loja `bncachos`) e do Data Mart (`bn_cachos`). As regras e o que foi
  conferido estão em `docs/api.md` ("A BN Cachos").
  - **O que mudou em `shared/lib/constants.ts`:** `bncachos` em `MarcaSemCosmos`, `MARCAS_SEM_COSMOS`,
    `MarcaSemPlanilha`, `MARCAS_SEM_PLANILHA`, `SUFIXO_DO_PEDIDO` (`BN`) e nos dois mapas do nome ("BN Cachos"). Por
    tabela, ela entra na `VALID_RESEND_BRANDS`, na `MarcaNoGateway` e no `ehMarcaCxHub`, e fica fora da
    `MarcaSemCosmosComPlanilha` (conferência, Pix, layout).
  - **O que mudou em `shared/lib/airflow/contrato.ts` e `gold.ts`:** a marca no contrato da DAG e a sigla `BN` da gold.
  - **O que mudou em `shared/lib/pedido/numeroDaLoja.ts`:** a sigla `BN` do pedido na loja.
  - **O que mudou em `shared/lib/datamart/pedidoDaShopifyServer.ts`:** `bncachos` → `bn_cachos` no
    `MARCA_NO_DATA_MART`. Com isso, o pedido de mais de 60 dias vem do Data Mart, e a trava do chargeback
    (`chargebackServer.ts`, só o comentário mudou) roda para ela.
  - **O que mudou em `shared/lib/shopify/cd-utils.ts`:** o CD de origem da BN Cachos é sempre ES (todos os envios dela
    na Intelipost saem de Serra, ES).
- **O prazo da fila do bot começa na entrega (2026-12-22):** a rota do bot fixava o `prazoFila` (16 s) antes da postagem,
  e a etapa do Bling (de 14 a 30 s) o consumia inteiro. O reenvio saía e o caso ficava sem registro, com
  `RECORD_UNAVAILABLE` "sem tempo para entregar à fila". Foram 4 da Denavita: SH436675DN, SH440951DN, SH445041DN e
  SH426881DN.
  - **O que mudou em `app/api/reenvio/bot/route.ts`:** nenhuma das três postagens passa o `prazoFila`. Vale o padrão do
    `processResend`, contado de quando a entrega começa. O orçamento não muda: a `JANELA_FILA_MS` já estava na reserva.
  - Em `modules/reenvios/actions/postResendWebhook.ts`, só o comentário.
- **A cotação do bot com a Intelipost e o site juntos (2026-12-28, pedido do usuário):** no lote de
  24/12, o bot trocou 14 de 580 reenvios de J&T que a Intelipost cotava, porque o site só devolve a melhor opção de cada
  modalidade. Com a Intelipost fora, vale só o site, como antes. A regra está em `docs/api.md`.
  - **Novo:** `shared/lib/cotacao/cotacaoDaIntelipost.ts` (a pergunta, a leitura e o ritmo do GoAccess; os
    `delivery_method_id` são os da Central de Tickets, `src/cxhub/cotacao.ts`).
  - **O que mudou:** `shared/lib/cotacao/cotacao.ts` (a lista única e a decisão), `cotacaoServer.ts` (as duas perguntas e
    a segunda rodada), `modules/reenvios/actions/cotacaoDoBot.ts` (`fixa`, `vetadas`, a prévia e o log),
    `adaptBotPayload.ts` (os dois campos), `app/api/reenvio/bot/route.ts`, `modules/reenvios/types/sheets.ts` (só
    comentário) e os textos de dois avisos em `shared/lib/alerts/policy.ts`.
- **A chave Pix em toda marca (2026-12-30, decisão do usuário):** o `/api/refund/submit` descartava, sem aviso, a chave
  Pix da Gobeaute e da BN Cachos, porque ela só existia para ir à planilha. Desde a v45 o lugar dela é a fila cifrada, e
  as duas passam a guardá-la como as outras. Continua opcional nelas (a `CHAVE_PIX_OBRIGATORIA` só vale na Ápice, na
  Yenzah e na Denavita).
  - **O que mudou em `modules/reembolsos/actions/processRefund.ts`:** saiu o `temPlanilha` da leitura da chave. Em
    `constants.ts`, `conferenciaDoReembolso.ts`, `types/submission.ts` e `types/refund.ts`, só os comentários.
- **A trava do chargeback em toda chamada, com o modo estrito e o número da loja (2026-12-30, decisão do usuário):** nada
  no corpo a desliga (o `false`, que a desligava na v72 e na v73, saiu na v74, e a função da rota passou a se chamar
  `modoDaTravaDoChargeback`); `"travaChargebackEstrita": true` troca o registro sem conferência pelo `CHARGEBACK_NOT_CHECKED`, sem gravar nada.
  - **O que mudou em `shared/lib/datamart/`:** em `pedidoServer.ts`, o `sqlDosChargebacks` acha o dossiê também pelo
    `numero_pedido_loja` (e com ele o `sqlDaShopify`, do NF "0"), e o `sqlDoChargebackDoPedido` não lê as tags do GC; em
    `pedido.ts`, o `pedidoDaPlanilha` aceita toda marca; em `chargebackServer.ts`, o `ModoDaTrava` e a
    resposta do modo estrito.
  - **O que mudou em `processResend.ts`, `processRefund.ts`, `postResendWebhook.ts` e nas três rotas:** a opção
    `travaChargeback` virou o `ModoDaTrava` (ausente ⇒ ligada). No bot, a linha garantida depois de o Cosmos não
    confirmar o reenvio não usa o modo estrito. Os dois tipos de `code` ganharam o `CHARGEBACK_NOT_CHECKED`, e as
    respostas, o `retryable`.
- **A BN Cachos no Bling e a NFD não transmitida (2026-12-30, novidades do bling-resender):** a `bncachos` entrou na
  `MARCAS_NO_BLING`. A emissão da NFD pode responder 422 com `stage: natureza`: a nota foi criada no Bling, mas não
  transmitida, porque a natureza de operação da conta está errada. Ela já ia à operação sem repetir; agora o motivo diz
  o id da nota e para não emitir outra, e sai o aviso no Slack (a causa é a conta, não o pedido). O motivo do 202 do
  reenvio passou a ir ao pendente; o limite de 24 h continua o mesmo.
  - **O que mudou:** `shared/lib/bling/blingResender.ts` (`emitirNfdNoBling`, `Recusado.avisar` e a mensagem vazia do 202
    sem texto), `modules/reenvios/actions/reenvioNoBling.ts` (`MARCAS_NO_BLING`, `manualPelaRecusa` e o motivo do
    pendente) e `shared/lib/alerts/policy.ts` (o texto do aviso).
  - **Testes:** `shared/blingResender`, `reenvios/reenvioNoBling` e `reenvios/processResendNoBling`.

## Testes

- Mudados para o contrato novo: `shared/gchatAlert.test.ts` e `shared/gravarLinhaAviso.test.ts` (Slack, e dois casos
  novos: o escape do `<!channel>` e o erro do Slack no log sem a URL), `integration/api-resend-data.test.ts` (sem a
  opção `cache`) e um comentário de `integration/api-reenvio-bot-alertas.test.ts`.
- Trazidos à mão, trocando só o import do barrel de actions pelo arquivo da função (o barrel arrasta código de tela):
  `reenvios/buildResendRow`, `reenvios/casoDoReenvio`, `reenvios/cosmosResend`, `reembolsos/buildRefundRow`,
  `reembolsos/casoDoReembolso` e `shared/casoNaPlanilha`. O `reenvios/resolveCarrierLoose` testa o próprio barrel e
  ficou de fora.
- `helpers/relogio-falso.ts`: o `ateTerminar` só anda o relógio falso quando há timer falso pendente; sem nenhum, espera
  a vez de verdade (`setImmediate`). Aqui o JWT do Google é assinado pelo WebCrypto, assíncrono de verdade (no CX Hub, o
  `createSign` é síncrono). Enquanto ele assinava, o relógio andava à toa e a primeira chamada ao Google saía segundos
  depois do instante zero: 8 testes de `shared/sheetsServer` e `shared/gravarLinha` falhavam assim.
- Trazido à mão do mesmo jeito: `integration/api-datamart-products`. O `fnv1a32` vem de `shared/lib/datamart/catalogo`,
  e não do barrel `shared/lib/datamart`, que traz o cliente do navegador.
- Ficam de fora por dependerem de código de tela: `shared/shopifyAdapter` e `shared/cosmosAdapter` (usam o
  `calculateRefundValue`), e `shared/catalogoDataMart` (testa também o cliente do navegador). O `adapter.ts` daqui é
  idêntico ao do CX Hub, e a suíte de lá o cobre.
- Novos: dois casos da Rituária pelo gateway em `integration/api-marcas-sem-cosmos.test.ts`. O caso do REST passou a
  dizer "as outras 5 marcas do Cosmos".
- Novos (o Data Mart de reserva, 2026-11-12): `shared/pedidoDaShopifyNoDataMart.test.ts` e
  `shared/buscarPedidoNoGatewayOuNoDataMart.test.ts`, um caso em `integration/api-marcas-sem-cosmos.test.ts` (o pedido
  fora dos 60 dias vem do Data Mart) e um em `integration/api-reenvio-bot-sem-cosmos.test.ts` (o bot registra com os
  dados do pedido do Data Mart). O caso do `ORDER_NOT_FOUND` do bot passou a esperar "na Shopify nem no Data Mart".
- Trazido à mão (ADR-018): `shared/pedidoSemCosmos`, as regras puras de `shared/lib/datamart/pedido.ts` (com o pedido
  real SH1731559AP). Só o import mudou: o barrel `shared/lib/datamart`, que traz o cliente do navegador, deu lugar a
  `shared/lib/datamart/pedido` e `shared/lib/datamart/pedidoTipos`.
- Novos (2026-11-16, a NF da Ápice só recusada com prova), 35 casos:
  - `shared/pedidoSemCosmos`: o pedido real SH1832330AP, sem e com a Intelipost, só com o ES cancelado, cancelado nos
    dois CDs, com a NF autorizada de um pedido cancelado, com o pedido ativo sem NF, com a NF cancelada, com a falta de
    resposta antes dos outros motivos, e o desempate pela NF. Também a escolha do pedido no Tiny e a nota com o motivo;
  - `shared/pedidoNoDataMart`: a busca pelo `numero_ordem_compra`, a `situacao`, a janela de 60 dias do RJ e a NF do
    pedido cancelado, que não é lida;
  - `reembolsos/conferenciaDoReembolso`, `reenvios/conferenciaDoReenvio` e `reembolsos/processSemCosmos`: a NF que veio
    é gravada com a nota do motivo, e o `ausente` continua recusado;
  - `integration/api-datamart-order-context`: o `nfMotivo`, e o aviso de sem resposta só quando foi falta de resposta.

  Mudaram: os testes do `ausente` usam um pedido do Tiny sem o id da NF (com o id, agora é `nf_fora_do_data_mart`), e as
  fixtures da NF `desconhecida` e do CD sem conferência levam o motivo.
- Sem token de loja (2026-11-17):
  - `integration/api-shopify-orders` foi reescrito: testava o REST com os `SHOPIFY_TOKEN_*`, e agora testa as 6 do
    Cosmos pelo gateway (o nome da marca na URL, só os dígitos, nenhum token de loja nem `myshopify.com` nas chamadas
    mesmo com os tokens no ambiente, o reenvio `SH…-R-1` que não é escolhido, a `INTEGRATIONS_GATEWAY_URL`, a reserva
    com `by_samia`, o 500 sem a chave, o 502 do gateway e os 400);
  - `integration/api-marcas-sem-cosmos`: saiu o caso "as outras 5 marcas do Cosmos seguem no REST", e o `beforeEach`
    não estuba mais o token;
  - `shared/pedidoDaShopifyNoDataMart`: as 5 marcas novas na reserva, e a BySamia como `by_samia` no SQL.
- O reenvio que o pedido já tem no Cosmos (2026-11-22):
  - novo `reenvios/reenvioRecenteNoCosmos.test.ts` (28 casos): a URL e o token da listagem, os dois formatos do pedido,
    o mais recente, o cancelado, o de mais de 24 h, o de número parecido e o que não é reenvio fora da conta, a 2ª
    tentativa, o teto de cada tentativa (relógio falso), o Data Mart achando e não achando, o 401 sem repetição, sem
    prazo, sem token, pedido ou URL, e o SQL por igualdade com a sigla de cada marca;
  - `reenvios/processResend.test.ts`: a consulta passa a ser substituída (por padrão, `nenhum`), e 9 casos novos: o que
    ela recebe e que corre antes do `POST`, o registro sem `POST` com a nota e a mensagem, o achado pelo Data Mart, a
    fila recusando depois, o `API_ERROR` sem registro, e que não roda sem automação, no teste, na marca sem Cosmos nem
    antes da duplicata da fila.
- Um gateway por serviço (2026-11-23): os testes que estubavam as `INTEGRATIONS_GATEWAY_*` estubam as
  `SHOPIFY_GATEWAY_*` e as `INTELIPOST_GATEWAY_*`, com a base de teste `https://api.gateway.test/v1` (as URLs esperadas
  não mudaram de forma). Casos novos:
  - `integration/api-shopify-orders`: a URL com e sem o `/shopify` no fim, as `INTEGRATIONS_GATEWAY_*` no ambiente sem
    ser lidas, a URL ausente, em http ou sem esquema (500 sem chamar nada) e o 403 `invalid_key` do gateway novo (502);
  - `shared/nfForaDoDataMart`: o `baseDoServicoNoGateway` e o `acessoAoGateway` (cada serviço com os secrets dele, o
    motivo com o nome do que falta), a Intelipost com a URL sem o `/intelipost` e sem a URL ou em http (sem chamar nada,
    nunca "sem NF"). O motivo do 403 mudou de texto.
- Os caminhos do GoAccess (correção da v21): as URLs esperadas da Shopify perderam o `/graphql`, e a Yenzah na
  Intelipost vai por `/yenzah`. Casos novos: o POST no endereço da marca e o erro do gateway no log
  (`integration/api-shopify-orders`); o 404 com o `error` do gateway como erro, a conta tentada depois da marca (e o
  envio completo pelo caminho que respondeu), nenhuma das duas conhecida (sem resposta, nunca "sem NF"), a marca sem
  conta diferente (uma tentativa só) e o 400 da Intelipost sem nova tentativa (`shared/nfForaDoDataMart`).
- O reenvio que o pedido já tem, em qualquer marca (2026-11-24):
  - novo `reenvios/reenviosDoPedido.test.ts` (10 casos): o registro e o histórico juntos na ordem, o bloqueio do dedup,
    o recusado de fora, as páginas do registro (até 5), a gold que falha sem derrubar a resposta, o bloqueio e o
    registro que falham subindo, a linha do histórico sem chave ou data, o SQL (a Denavita como `DV`) e as mensagens;
  - novo `integration/api-reenvio-existente.test.ts` (7 casos): a rota com a fila e o Metabase falsos, a marca sem
    Cosmos com o bloqueio, o histórico da Kokeshi, o caso ainda na fila, a gold fora, os 400, o 503 sem o Metabase, o
    504 da raw e o 502 da fila.
- O reenvio travado no ERP do Cosmos (2026-12-15):
  - `reenvios/reenvioRecenteNoCosmos.test.ts`, 14 casos novos: o travado de qualquer idade com o motivo do detalhe (a
    URL e o token), o travado acima de um recente que seguiu, o detalhe sem resposta (travado sem motivo, e o
    `no_balance` sem detalhe, que já é sem saldo), o cancelado e o `canceled_at` fora, os `erp_status` que não travam, o
    `simular` (como antes, com o log) e o `off`; e a `reenviosDoPedidoNoCosmos` (o cancelado inclusive, o original fora,
    o 503);
  - `reenvios/processResend.test.ts`, 5 casos novos: o `API_ERROR` com o motivo, sem `POST` e sem registro, o registro
    sem execução com o status do travado, e a falta de saldo sem registro mesmo com a trava (o `OUT_OF_STOCK` na hora, a
    nova tentativa sem saldo e o travado sem saldo). O caso da recusa do Cosmos registrada passou a usar uma recusa que
    não é de saldo;
  - `reenvios/cosmosResend.test.ts`, 7 casos: o −0,01 vira `0.00` com o aviso, e o resto passa como veio;
  - `integration/api-reenvio-bot-alertas.test.ts`, 1 caso: o `OUT_OF_STOCK` volta como veio, sem repostar nem avisar.
- O SKU atual, a entrega completa e a espera de saldo (2026-12-15, v52):
  - novo `reenvios/skuAtual.test.ts` (17 casos na v52, mais 2 na v53: o teto de 4 s com um prazo maior, e o Data Mart
    que gasta o teto sem perguntar ao Cosmos; na v54, o caso do SQL passou a conferir o catálogo pela variante): o SQL pela variante, os pares do Data Mart sem repetir, a By Samia como
    `by_samia`, o GC sem consulta, o Data Mart fora e o prazo acabado (segue como veio), o SKU atual ativo no Cosmos (e
    o inativo, o de outro SKU, o Cosmos fora, sem token), a troca no corpo e no texto da linha (palavra inteira) e a
    `dadoDeEntregaQueFalta` (o número e o bairro opcionais, o telefone com +55);
  - novo `reenvios/esperaDeSaldo.test.ts` (15 casos): o `WAITING_STOCK` com a guarda, o caso e a linha; a nova
    tentativa da tela no mesmo caso; sem o campo, com a chave em `off` e sem a guarda (o `OUT_OF_STOCK` de antes); a
    guarda que falha e a fila que recusa; o travado sem saldo; outra recusa; o modo de teste; o telefone e o CEP que
    faltam sem chamar o Cosmos; e a troca do SKU no `POST`;
  - ajustados: `integration/api-sheets-append` e `reenvios/cosmosResend` (os campos novos), `shared/travaDoChargeback`
    (o Data Mart agora também é lido pelo SKU atual: o teste olha só o SQL do chargeback) e, fora do `cxhub/`,
    `testes/erpDoCosmos` (o motivo novo do travado sem saldo), `testes/saudeRegras` (o `WAITING_STOCK`) e o novo
    `testes/esperaDeSaldo` (14 casos: a vez, as 3 tentativas, o já feito à mão, a planilha que falha depois do `POST`, o
    `POST` sem resposta, o Cosmos sem conferir por 3 dias, o caso cancelado por fora e o "a conferir" que não o pega).
- O reembolso no `GET /api/reenvio/existente` (2026-12-18):
  - `reenvios/reenviosDoPedido.test.ts`: os nomes novos, e 4 casos novos: o tipo nas três leituras do reembolso, o SQL
    do histórico que só muda o tipo, as frases do reembolso e as do reenvio no plural;
  - `integration/api-reenvio-existente.test.ts`: a fila falsa filtra pelo `tipo` da URL e devolve atualizações. O
    primeiro caso confere o `tipo` e o `reenvios` igual ao `solicitacoes`; 3 casos novos do reembolso (o da fila que
    barra, sem o reenvio do mesmo pedido nem o campo `reenvios`; o cancelado na fila que não barra; maiúsculas e
    espaços) e 3 mensagens novas no caso dos 400 (o `CANCELAMENTO`, outro texto e o `tipo=` vazio).
- O responsável padrão da Ápice (2026-12-22):
  - novo `shared/execucaoPadrao.test.ts` (5 casos): a Ápice com Pendente e "Grok Bot", aceita pelo contrato da fila;
    nenhuma outra marca com padrão; o `RESPONSAVEL_PADRAO=off` (com maiúsculas e espaços) e o `on`; as letras AF e AG
    do reenvio e do reembolso;
  - `reembolsos/processSemCosmos.test.ts`: 10 casos novos (o reenvio e o reembolso com o caso antes da atualização e
    o mesmo id, o reembolso do Bot, as planilhas desligadas, a Yenzah e a Denavita sem padrão, a chave em `off`, a fila
    incerta, a fila que recusa, a atualização que falha e o modo de teste), e 4 ajustados (o reembolso da Ápice agora
    manda a atualização e leva AF e AG na linha).
- A BN Cachos (2026-12-22):
  - `shared/brandToOrgId.test.ts`: as 5 sem Cosmos, o nome "BN Cachos", o sufixo `BN`, e um caso novo (sem Cosmos, sem
    planilha, sem a conferência);
  - `integration/api-marcas-sem-cosmos.test.ts` (as 11 marcas, e o `/api/sheets/append` com `bncachos`),
    `reenvios/marcasDoBot.test.ts` (11) e `shared/cdUtils.test.ts` (sempre ES);
  - fora do `cxhub/`: `testes/fila.test.ts` (a fila aceita `bncachos` e recusa `bn_cachos`) e
    `backoffice/testes/api.test.ts` (o filtro `BN`).
- O prazo da fila do bot (2026-12-22): um caso novo em `reenvios/processResendNoBling.test.ts` (o prazo começa depois do
  Bling), e 3 ajustados, que agora exigem a rota sem o `prazoFila` (`integration/api-reenvio-bot-cosmos.test.ts`,
  `integration/api-reenvio-bot-sem-cosmos.test.ts` e `integration/gold-dispatch.test.ts`).
- As duas fontes da cotação (2026-12-28): a tabela de `shared/cotacao.test.ts` (com os casos do lote de 24/12), os casos de
  `integration/api-reenvio-bot-cotacao.test.ts` (as duas juntas, a Intelipost fora, `fixa`, `vetadas`) e de
  `integration/api-reenvio-bot-sem-cosmos.test.ts` (a Ápice); fora do `cxhub/`, `testes/cotacaoDasDuasFontes.test.ts` (a
  ordem das perguntas, o prazo e o limite do GoAccess).
- A chave Pix em toda marca (2026-12-30): em `reembolsos/processGobeaute.test.ts`, o caso que exigia a chave fora da fila
  virou o contrário, na Gobeaute e na BN Cachos: ela vai, só cifrada, e a cifra abre com a chave do app.
- A trava do chargeback por padrão (2026-12-30): `helpers/sem-chargeback.ts` (novo, no `setupFiles` do vitest) deixa todo
  pedido sem chargeback, e só o `shared/travaDoChargeback.test.ts` usa a trava real. Mudaram também
  `integration/api-checagem-cruzada`, `api-refund-submit`, `api-sheets-append` e `shared/pedidoNoDataMart`.

## Atualizar para um commit novo do CX Hub

Do `e8fe51c` para o `8a1b1a9`, em 2026-11-11, foi feito assim:

1. Regere o porte cru do commit atual (o do cabeçalho) com o script como ele era naquele commit. A lista de rotas pode
   ter mudado: esse porte é a **base**.
2. Gere o porte cru do commit novo com o script do repo, com rota nova em `ROTAS`: esse é o **novo**.
3. Mescle arquivo a arquivo, em 3 vias (`git merge-file <cxhub/arquivo> <base> <novo>`):
   - o que não mudou no CX Hub fica como está aqui;
   - o que não foi adaptado aqui entra como veio;
   - o que mudou dos dois lados é mesclado, e os conflitos são resolvidos à mão.
4. Refaça os testes trazidos à mão a partir das versões novas.
5. Confira o código novo ou mudado contra o Worker: `cache`, env lida na carga do módulo, `Buffer`, `node:*`.
6. Ponha a rota nova em `api/roteador.ts`, em `docs/api.md` e na página `/docs` (`api/docs.ts`, com o commit novo no
   cabeçalho dela), e a env nova no `.env.example`.

Nessa atualização houve um conflito só, em `shared/lib/sheets/server.ts`: o CX Hub renomeou a variável do `catch` e
este app tinha tirado o `cache: 'no-store'`. Ficaram as duas mudanças.

Do `8a1b1a9` para o `11cebff` (ADR-018), em 2026-11-13, pelo mesmo roteiro, com a rota
`app/api/datamart/order-context/route.ts` acrescentada ao `ROTAS` do script:
- 9 arquivos de código novos e 14 mudados. Três deles tinham adaptação daqui e mesclaram sem conflito:
  `shared/lib/metabase/client.ts` e `modules/reenvios/actions/processResend.ts` (sem o `cache: 'no-store'`) e
  `app/api/reenvio/bot/route.ts` (o `x-bot-secret` sem `node:crypto`, o Slack e o Data Mart de reserva da v11);
- 7 testes novos e 6 mudados. Um conflito, em `integration/api-reenvio-bot-sem-cosmos.test.ts`: a ADR pôs dois casos
  novos (`ORDER_NOT_INVOICED`) logo antes do caso do `ORDER_NOT_FOUND`, que a v11 tinha renomeado. Ficaram os dois casos
  novos e o título daqui;
- o `shared/pedidoSemCosmos` foi trazido à mão (acima);
- a rota nova entrou em `api/roteador.ts`, `testes/api.test.ts`, `docs/api.md` e na página `/docs`, e o
  `CHAVE_PIX_OBRIGATORIA` no `.env.example`.
