// A especificação de cada endpoint que a página /docs (api/docs.ts) mostra no estilo Swagger: parâmetros, corpo da
// requisição e respostas por status, com exemplos. Levantada do código das rotas (cxhub/app/api, servidor/) em
// 2026-11-11, com o CX Hub no commit 8a1b1a9, revista em 2026-11-13 para o 11cebff (ADR-018: o order-context e a
// conferência no Data Mart), em 2026-11-16 (a NF da Ápice só é recusada com prova, e o nfMotivo) e em 2026-11-19 (a NF
// fora do Data Mart: o metacampo da Shopify e a Intelipost ao vivo, e o nfOrigem), e em 2026-11-24 (a rota nova
// GET /api/reenvio/existente, só deste app) e em 2026-11-27 (a solicitação da tela sem execução, atrás da trava
// REGISTRAR_FALHA_DA_TELA) e em 2026-12-01 (o dedup decide só pela fila com o Data Mart fora) e em 2026-12-03 (o
// backoffice com as regras da v11 do backoffice-hub, o admin pela tela de lá e a importação dos clientes) e em 2026-12-15
// (o reenvio travado no ERP do Cosmos, e a falta de saldo sem registro) e em 2026-12-16 (a linha da planilha que falhou,
// gravada de novo pelo cron do lote, e a rota nova GET /api/planilha/linha) e em 2026-12-17 (o pedido sem NF de venda
// registrado com a nota, sem o 422 nem o ORDER_NOT_INVOICED, e o reembolso GC sem NF também) e em 2026-12-18 (o
// tipo=REEMBOLSO do GET /api/reenvio/existente); "sources" diz de onde veio cada uma, para conferir quando a rota mudar.
// Os exemplos são fictícios: nenhum dado de cliente, token ou segredo. O testes/docs.test.ts cobra que toda rota do
// roteador e da fila esteja aqui, e que nada aqui seja rota que não existe.

/** Campo de um corpo JSON. O nome é o caminho: "itens[].sku" é o sku de cada item do array itens. */
export type CampoDoCorpo = {
  name: string;
  type: string;
  required: boolean | "condicional";
  description: string;
  enum?: string[];
};

export type Parametro = CampoDoCorpo & { in: "query" | "path" | "header" };

export type Resposta = {
  status: number;
  description: string;
  fields?: CampoDoCorpo[];
  example?: unknown;
};

export type HeaderDaRota = "x-cosmos-token" | "x-bot-secret" | "x-cxhub-fila-token" | "x-usuario-email" | "x-backoffice-hub-token";

export type Endpoint = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  tag: string;
  summary: string;
  description: string;
  routeHeader: HeaderDaRota | null;
  params: Parametro[];
  requestBody: { contentType: string; fields: CampoDoCorpo[]; example: unknown } | null;
  responses: Resposta[];
  notes?: string[];
  sources?: string[];
};

/** Os grupos da navegação, nesta ordem, com a frase que abre cada um. */
export const GRUPOS: ReadonlyArray<{ tag: string; descricao: string }> = [
  { tag: "Autenticação", descricao: "O login do usuário de serviço do Cosmos. O token devolvido vai no `x-cosmos-token` das outras rotas." },
  { tag: "Cosmos", descricao: "Leitura de pedidos, produtos e transportadoras no Cosmos." },
  { tag: "Reenvios no Cosmos", descricao: "Lista, edita e cancela os reenvios (`-R-n`) já criados no Cosmos." },
  { tag: "Shopify e Data Mart", descricao: "O pedido na Shopify e o catálogo do Data Mart, para as marcas sem Cosmos e a Rituária." },
  { tag: "Formulário", descricao: "As opções dos formulários do CX Hub." },
  { tag: "Reenvio", descricao: "O registro do reenvio, pela tela do CX Hub e pelo bot (Typebot)." },
  { tag: "Reembolso", descricao: "O registro do reembolso e a gestão depois dele: cancelar, editar, concluir e sincronizar." },
  { tag: "Cancelamento", descricao: "O registro do cancelamento junto do reenvio ou do reembolso." },
  { tag: "Logística", descricao: "A abertura do ticket de logística." },
  { tag: "Consultas", descricao: "A lista de solicitações, a situação do registro de cada caso e os reenvios que um pedido já tem." },
  { tag: "Fila", descricao: "A fila de registro (`/api/v1`), que manda os casos e as atualizações em lote ao Airflow a cada 10 min (as edições do backoffice vão no mesmo lote). O contrato não mudou na migração." },
  { tag: "Backoffice", descricao: "O backoffice de reenvio e reembolso, que era o app `backoffice-hub`: a lista da gold + raw (+ os casos ainda na fila) por cursor, o caso e as edições com as regras de lá. A edição entra na fila do app e sobe no lote dela, a cada 10 min. Rotas novas, só no GoDeploy. Toda chamada leva o `x-usuario-email` de quem está na tela." },
  { tag: "Cache da rota dados", descricao: "A rodada do cron que renova as listas da rota dados guardadas no `env.DB`. Rota nova, só no GoDeploy." },
  { tag: "Saúde", descricao: "O estado de cada função do app (o registro, o bot, a busca de pedido, a fila e os serviços de que ele depende), para monitores como o Monitor da Black. Rota nova, só no GoDeploy." },
];

export const ENDPOINTS: Endpoint[] = [
  {
    "method": "POST",
    "path": "/api/auth/login",
    "tag": "Autenticação",
    "summary": "Confere a credencial do CX Hub e devolve o token do Cosmos",
    "description": "Compara email e senha com a credencial única do CX Hub (segredos do app) e, se baterem, faz o signin no Cosmos (POST /auth/signin) com o usuário de serviço e repassa a resposta dele com o mesmo status. Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": null,
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "email",
          "type": "string",
          "required": true,
          "description": "E-mail da credencial do CX Hub, comparado exatamente."
        },
        {
          "name": "password",
          "type": "string",
          "required": true,
          "description": "Senha da credencial do CX Hub, comparada exatamente."
        }
      ],
      "example": {
        "email": "agente@exemplo.com",
        "password": "senha-ficticia"
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "Credencial certa e signin aceito: o JSON do Cosmos, repassado como veio.",
        "fields": [
          {
            "name": "credentials",
            "type": "object",
            "required": true,
            "description": "Credenciais do usuário de serviço do Cosmos."
          },
          {
            "name": "credentials.token",
            "type": "string",
            "required": true,
            "description": "JWT do Cosmos: é o valor a mandar no x-cosmos-token das outras rotas."
          }
        ],
        "example": {
          "credentials": {
            "token": "eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjE3OTU0MDAwMDB9.assinatura-ficticia"
          }
        }
      },
      {
        "status": 401,
        "description": "Email ou senha diferentes da credencial do CX Hub (o Cosmos nem é chamado). O 401 do signin no Cosmos também volta como 401, com o corpo do Cosmos.",
        "example": {
          "error": "Credenciais inválidas"
        }
      },
      {
        "status": 500,
        "description": "Segredo de autenticação ausente no app. Também {\"error\": \"Internal Server Error\"} na falha de rede até o Cosmos, e {\"code\": \"UNKNOWN_ERROR\", \"message\": \"Erro interno. Veja o log do app.\"} (do roteador) quando o corpo não é um objeto JSON.",
        "example": {
          "error": "Server configuration error"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do signin do Cosmos; o CX Hub só lê credentials.token. Não confirmado o que mais vem no corpo.",
      "Qualquer outro status do signin (ex.: 404, 422, 5xx) volta igual, com o corpo do Cosmos; se o corpo do Cosmos não for JSON, vem {\"error\": \"Invalid response from upstream server\"} com o status dele (inclusive 200).",
      "O token é um JWT com exp: quando as rotas do Cosmos responderem 401, faça o login de novo.",
      "O corpo precisa ser um objeto JSON: JSON inválido ou null derruba a rota no 500 do roteador."
    ],
    "sources": [
      "cxhub/app/api/auth/login/route.ts",
      "cxhub/shared/lib/auth/auth-utils.ts",
      "cxhub/shared/lib/cosmos/server.ts",
      "cxhub/__tests__/integration/api-auth-login.test.ts",
      "api/roteador.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/orders",
    "tag": "Cosmos",
    "summary": "Busca pedidos no Cosmos pelo número da loja",
    "description": "Repassa ao Cosmos GET /organizations/{org}/orders?external_id={orderId} com o token de quem chama e devolve a lista como veio. Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub, que vira a organização no Cosmos (sem diferenciar maiúsculas).",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      },
      {
        "name": "orderId",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Número do pedido na loja, só os dígitos (ex.: 123456). O pedido da Gocreators vai inteiro (GC104306BB): é o external_id dele no Cosmos, e os dígitos dele são os de outro pedido."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Pedidos que o Cosmos achou para o número (lista vazia quando nenhum).",
        "fields": [
          {
            "name": "[].id",
            "type": "number",
            "required": true,
            "description": "Id interno do pedido no Cosmos: o {id} de GET /api/cosmos/orders/{id}."
          },
          {
            "name": "[].external_id",
            "type": "string",
            "required": true,
            "description": "Número do pedido na origem (ex.: SH123456LC, #SHOPIFY123456, ou SH123456LC-R-1 num reenvio)."
          },
          {
            "name": "[].status",
            "type": "string",
            "required": true,
            "description": "Situação do pedido no Cosmos (ex.: pending, delivered, cancelled)."
          },
          {
            "name": "[].origin",
            "type": "string",
            "required": true,
            "description": "Origem do pedido (ex.: shopify; resend num reenvio)."
          },
          {
            "name": "[].total_amount",
            "type": "string",
            "required": true,
            "description": "Valor total do pedido, em texto decimal."
          },
          {
            "name": "[].shipping_cost",
            "type": "string",
            "required": true,
            "description": "Valor do frete, em texto decimal."
          },
          {
            "name": "[].erp_status",
            "type": "string",
            "required": true,
            "description": "Situação no ERP (ex.: waiting, invoicing, invoiced)."
          },
          {
            "name": "[].logistic_status",
            "type": "string",
            "required": true,
            "description": "Situação logística no Cosmos."
          },
          {
            "name": "[].invoice_number",
            "type": "string | null",
            "required": true,
            "description": "Número da nota fiscal, quando já emitida."
          },
          {
            "name": "[].created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora de criação no Cosmos."
          },
          {
            "name": "[].customer",
            "type": "object",
            "required": true,
            "description": "Cliente: name, email, phone, document."
          },
          {
            "name": "[].shipping",
            "type": "object",
            "required": true,
            "description": "Resumo do destino: state e postal_code."
          },
          {
            "name": "[].carrier",
            "type": "object",
            "required": true,
            "description": "Transportadora do pedido, no formato de GET /api/cosmos/carriers."
          },
          {
            "name": "[].distribution_center",
            "type": "object",
            "required": true,
            "description": "Centro de distribuição: id, name, code, state_code e outros."
          }
        ],
        "example": [
          {
            "id": 987654,
            "external_id": "SH123456LC",
            "status": "delivered",
            "origin": "shopify",
            "total_amount": "189.90",
            "shipping_cost": "15.00",
            "erp_status": "invoiced",
            "invoice_number": "000123",
            "created_at": "2026-10-20T14:32:00Z",
            "customer": {
              "name": "Maria Exemplo",
              "email": "maria@exemplo.com",
              "document": "00000000000"
            },
            "shipping": {
              "state": "SP",
              "postal_code": "01001-000"
            },
            "carrier": {
              "id": 161,
              "name": "J&T Express",
              "shopify_name": "NORMAL_J&T"
            }
          }
        ]
      },
      {
        "status": 400,
        "description": "Falta brand ou orderId. Marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) também dá 400, com {\"error\": \"A marca apice não tem organização no Cosmos\"} (a marca como veio), sem chamar o Cosmos.",
        "example": {
          "error": "Missing brand or orderId parameter"
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do próprio Cosmos (token inválido ou expirado) volta como {\"error\": \"Cosmos API error: 401\"}.",
        "example": {
          "error": "Missing authorization header"
        }
      },
      {
        "status": 500,
        "description": "Falha de rede ou resposta do Cosmos que não é JSON. Também {\"error\": \"Cosmos API URL not configured\"} quando falta o COSMOS_API_URL no app.",
        "example": {
          "error": "Failed to fetch from Cosmos"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do Cosmos (tipo CosmosOrder em cxhub/shared/types/cosmos.ts), sem filtro nem transformação.",
      "A busca do Cosmos por external_id é por semelhança: a lista pode trazer pedidos de número parecido e os reenvios (-R-n). A tela fica com o primeiro cujo external_id casa ^SH{n}[A-Za-z]{2}[0-9]*$ ou é #SHOPIFY{n}; no pedido da Gocreators, o que é exatamente o GC (GC104306BB, origin gocreators).",
      "Qualquer outro erro do Cosmos (403, 404, 422, 5xx...) volta com o mesmo status e {\"error\": \"Cosmos API error: <status>\"}; a mensagem do Cosmos não é repassada.",
      "Pedido inexistente pode vir como 200 com lista vazia ou como 404 do Cosmos; a tela trata os dois como não encontrado.",
      "O orderId vai ao Cosmos sem codificação: mande só os dígitos (a tela tira #, SH e o sufixo), ou o GC inteiro no pedido da Gocreators.",
      "Uma brand fora da lista (e que não seja sem Cosmos) vai crua como id da organização: brand=3 consulta a org 3."
    ],
    "sources": [
      "cxhub/app/api/cosmos/orders/route.ts",
      "cxhub/shared/types/cosmos.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/shared/lib/constants.ts",
      "cxhub/__tests__/integration/api-cosmos-orders.test.ts",
      "cxhub/__tests__/integration/api-marcas-sem-cosmos.test.ts",
      "api/roteador.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/orders/{id}",
    "tag": "Cosmos",
    "summary": "Detalha um pedido do Cosmos pelo id interno",
    "description": "Repassa ao Cosmos GET /organizations/{org}/orders/{id} com o token de quem chama e devolve o pedido completo como veio. Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "Id interno do pedido no Cosmos (o id da lista de GET /api/cosmos/orders)."
      },
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub, que vira a organização no Cosmos (sem diferenciar maiúsculas).",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O pedido detalhado, como o Cosmos devolveu.",
        "fields": [
          {
            "name": "id",
            "type": "number",
            "required": true,
            "description": "Id interno do pedido no Cosmos."
          },
          {
            "name": "external_id",
            "type": "string",
            "required": true,
            "description": "Número do pedido na origem (ex.: SH123456LC)."
          },
          {
            "name": "status",
            "type": "string",
            "required": true,
            "description": "Situação do pedido no Cosmos (ex.: pending, delivered, cancelled)."
          },
          {
            "name": "origin",
            "type": "string",
            "required": true,
            "description": "Origem do pedido (ex.: shopify; resend num reenvio)."
          },
          {
            "name": "total_amount",
            "type": "string",
            "required": true,
            "description": "Valor total do pedido, em texto decimal."
          },
          {
            "name": "items_amount",
            "type": "string",
            "required": true,
            "description": "Soma dos itens antes do desconto."
          },
          {
            "name": "discount_amount",
            "type": "string",
            "required": true,
            "description": "Desconto do pedido."
          },
          {
            "name": "shipping_cost",
            "type": "string",
            "required": true,
            "description": "Valor do frete."
          },
          {
            "name": "erp_status",
            "type": "string",
            "required": true,
            "description": "Situação no ERP (ex.: waiting, invoicing, invoiced)."
          },
          {
            "name": "invoice_number",
            "type": "string | null",
            "required": true,
            "description": "Número da nota fiscal, quando já emitida."
          },
          {
            "name": "invoice_access_key",
            "type": "string | null",
            "required": true,
            "description": "Chave de acesso da nota fiscal."
          },
          {
            "name": "tracking_code",
            "type": "string | null",
            "required": true,
            "description": "Código de rastreio."
          },
          {
            "name": "tracking_url",
            "type": "string | null",
            "required": true,
            "description": "Link de rastreio."
          },
          {
            "name": "created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora de criação no Cosmos."
          },
          {
            "name": "customer",
            "type": "object",
            "required": true,
            "description": "Cliente: name, email, phone, document e type (CPF ou CNPJ)."
          },
          {
            "name": "shipping.name",
            "type": "string",
            "required": true,
            "description": "Nome do destinatário."
          },
          {
            "name": "shipping.phone",
            "type": "string",
            "required": true,
            "description": "Telefone do destinatário."
          },
          {
            "name": "shipping.address",
            "type": "object",
            "required": true,
            "description": "Endereço de entrega: street, number, complement, neighborhood, city, state, postal_code."
          },
          {
            "name": "shipping.service_name",
            "type": "string",
            "required": true,
            "description": "Serviço de frete (o título do frete na Shopify, ex.: NORMAL_J&T)."
          },
          {
            "name": "shipping.cost",
            "type": "string",
            "required": true,
            "description": "Valor do frete na entrega."
          },
          {
            "name": "billing",
            "type": "object",
            "required": true,
            "description": "Cobrança: name, phone e address (mesmo formato da entrega)."
          },
          {
            "name": "line_items[]",
            "type": "array",
            "required": true,
            "description": "Itens do pedido: id, product_id, sku, name, quantity, unit_price."
          },
          {
            "name": "carrier",
            "type": "object",
            "required": true,
            "description": "Transportadora do pedido, no formato de GET /api/cosmos/carriers."
          },
          {
            "name": "distribution_center",
            "type": "object",
            "required": true,
            "description": "Centro de distribuição: id, name, code, state_code e outros."
          },
          {
            "name": "erp_payload",
            "type": "object",
            "required": false,
            "description": "O que foi ao ERP: items (Protheus, com desconto por item) ou lineItems (ERP Shopify do Cosmos)."
          }
        ],
        "example": {
          "id": 987654,
          "external_id": "SH123456LC",
          "status": "delivered",
          "origin": "shopify",
          "total_amount": "189.90",
          "items_amount": "199.80",
          "discount_amount": "24.90",
          "shipping_cost": "15.00",
          "erp_status": "invoiced",
          "invoice_number": "000123",
          "tracking_code": "JT0000000000000",
          "created_at": "2026-10-20T14:32:00Z",
          "customer": {
            "name": "Maria Exemplo",
            "email": "maria@exemplo.com",
            "phone": "11900000000",
            "document": "00000000000",
            "type": "cpf"
          },
          "shipping": {
            "name": "Maria Exemplo",
            "phone": "11900000000",
            "address": {
              "street": "Rua das Flores",
              "number": "100",
              "complement": "Ap 12",
              "neighborhood": "Centro",
              "city": "São Paulo",
              "state": "SP",
              "postal_code": "01001-000"
            },
            "service_name": "NORMAL_J&T",
            "cost": "15.00"
          },
          "line_items": [
            {
              "id": 5551,
              "product_id": 4321,
              "sku": "LC01020",
              "name": "Sérum Facial 30ml",
              "quantity": 2,
              "unit_price": "99.90"
            }
          ],
          "carrier": {
            "id": 161,
            "name": "J&T Express",
            "shopify_name": "NORMAL_J&T"
          }
        }
      },
      {
        "status": 400,
        "description": "Falta brand. Marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) também dá 400, com {\"error\": \"A marca apice não tem organização no Cosmos\"}, sem chamar o Cosmos.",
        "example": {
          "error": "Missing brand parameter"
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do próprio Cosmos (token inválido ou expirado) volta como {\"error\": \"Cosmos API error: 401\"}.",
        "example": {
          "error": "Missing authorization header"
        }
      },
      {
        "status": 500,
        "description": "Falha de rede ou resposta do Cosmos que não é JSON. Também {\"error\": \"Cosmos API URL not configured\"} quando falta o COSMOS_API_URL no app.",
        "example": {
          "error": "Failed to fetch from Cosmos"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do Cosmos (tipo CosmosDetailedOrder em cxhub/shared/types/cosmos.ts); o exemplo mostra só os campos principais.",
      "Qualquer outro erro do Cosmos volta com o mesmo status e {\"error\": \"Cosmos API error: <status>\"}; id inexistente na organização da marca chega como 404 assim.",
      "O id não é validado pela rota: vai como veio para o Cosmos.",
      "Uma brand fora da lista (e que não seja sem Cosmos) vai crua como id da organização."
    ],
    "sources": [
      "cxhub/app/api/cosmos/orders/[id]/route.ts",
      "cxhub/shared/types/cosmos.ts",
      "cxhub/shared/lib/cosmos/adapter.ts",
      "cxhub/__tests__/integration/api-cosmos-order-detail.test.ts",
      "api/roteador.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/products",
    "tag": "Cosmos",
    "summary": "Lista o catálogo de produtos da marca no Cosmos, ou busca um SKU",
    "description": "Sem sku, lê GET /organizations/{org}/products página a página (100 por página, até 10 páginas, no máximo 1.000 produtos) e devolve tudo num array; com sku, faz uma consulta só (products?sku=) e repassa a resposta. Não grava nada; todas as páginas dividem um prazo único de 10 s por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub, que vira a organização no Cosmos (sem diferenciar maiúsculas).",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      },
      {
        "name": "sku",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "SKU a buscar; sem ele, vem o catálogo inteiro."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Os produtos da marca (ativos e inativos), ou o resultado da busca pelo SKU.",
        "fields": [
          {
            "name": "[].id",
            "type": "number",
            "required": true,
            "description": "Id do produto no Cosmos: o {id} de GET /api/cosmos/products/{id}."
          },
          {
            "name": "[].name",
            "type": "string",
            "required": true,
            "description": "Nome do produto."
          },
          {
            "name": "[].sku",
            "type": "string",
            "required": true,
            "description": "SKU do produto."
          },
          {
            "name": "[].price",
            "type": "string",
            "required": true,
            "description": "Preço de catálogo, em texto decimal."
          },
          {
            "name": "[].gtin",
            "type": "string",
            "required": true,
            "description": "Código de barras (EAN)."
          },
          {
            "name": "[].ncm",
            "type": "string",
            "required": true,
            "description": "NCM fiscal."
          },
          {
            "name": "[].active",
            "type": "boolean",
            "required": true,
            "description": "Se o produto está ativo."
          },
          {
            "name": "[].is_kit",
            "type": "boolean",
            "required": true,
            "description": "Se é kit; os componentes saem em GET /api/cosmos/products/{id} (kit_skus)."
          },
          {
            "name": "[].created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora de criação no Cosmos."
          },
          {
            "name": "[].updated_at",
            "type": "string",
            "required": true,
            "description": "Data e hora da última alteração no Cosmos."
          }
        ],
        "example": [
          {
            "id": 4321,
            "name": "Sérum Facial 30ml",
            "price": "99.90",
            "sku": "LC01020",
            "gtin": "7890000000000",
            "ncm": "33049990",
            "active": true,
            "is_kit": false
          },
          {
            "id": 4400,
            "name": "Kit Rotina Facial",
            "price": "189.90",
            "sku": "LC09001",
            "gtin": "7890000000017",
            "ncm": "33049990",
            "active": true,
            "is_kit": true
          }
        ]
      },
      {
        "status": 400,
        "description": "Falta brand. Marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) também dá 400, com {\"error\": \"A marca yenzah não tem organização no Cosmos\"}, sem chamar o Cosmos.",
        "example": {
          "error": "Missing brand parameter"
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do próprio Cosmos (token inválido ou expirado) volta como {\"error\": \"Cosmos API error: 401\"}.",
        "example": {
          "error": "Missing authorization header"
        }
      },
      {
        "status": 500,
        "description": "Falha de rede ou resposta do Cosmos que não é JSON. Também {\"error\": \"Cosmos API URL not configured\"} quando falta o COSMOS_API_URL no app.",
        "example": {
          "error": "Failed to fetch from Cosmos"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo (somando todas as páginas).",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do Cosmos (tipo CosmosProduct em cxhub/shared/types/cosmos.ts). O isGift do tipo não vem daqui: a tela o calcula.",
      "Erro do Cosmos em qualquer página volta com o mesmo status e {\"error\": \"Cosmos API error: <status>\"}, e o que já foi lido se perde.",
      "Página que não vem como array encerra a leitura sem erro: a rota devolve o que juntou até ali.",
      "Catálogo com mais de 1.000 produtos vem cortado, sem aviso.",
      "Com sku, o formato é o que o Cosmos devolve; a tela o lê como array de produtos.",
      "Uma brand fora da lista (e que não seja sem Cosmos) vai crua como id da organização."
    ],
    "sources": [
      "cxhub/app/api/cosmos/products/route.ts",
      "cxhub/shared/types/cosmos.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/__tests__/integration/api-cosmos-products.test.ts",
      "cxhub/__tests__/integration/api-marcas-sem-cosmos.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/products/{id}",
    "tag": "Cosmos",
    "summary": "Detalha um produto do Cosmos, com os componentes do kit",
    "description": "Repassa ao Cosmos GET /organizations/{org}/products/{id} com o token de quem chama e devolve o produto como veio; a tela usa para expandir kits (kit_skus). Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "Id do produto no Cosmos (o id de GET /api/cosmos/products)."
      },
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub, que vira a organização no Cosmos (sem diferenciar maiúsculas); aceita também o id da org.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "3",
          "4",
          "5",
          "6",
          "8",
          "9"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O produto, como o Cosmos devolveu.",
        "fields": [
          {
            "name": "id",
            "type": "number",
            "required": true,
            "description": "Id do produto no Cosmos."
          },
          {
            "name": "kit_skus",
            "type": "array",
            "required": false,
            "description": "SKUs dos componentes, quando é kit; SKU repetido indica a quantidade (dois iguais = 2 unidades)."
          }
        ],
        "example": {
          "id": 4400,
          "kit_skus": [
            "LC01020",
            "LC01020",
            "LC02030"
          ]
        }
      },
      {
        "status": 400,
        "description": "Falta brand. Marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) dá {\"error\": \"A marca apice não tem organização no Cosmos\"}, sem chamar o Cosmos; id vazio daria {\"error\": \"Missing product ID parameter\"}, mas o roteador não chega aqui sem id.",
        "example": {
          "error": "Missing brand parameter (required for Org ID)"
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do próprio Cosmos (token inválido ou expirado) volta como {\"error\": \"Cosmos API error: 401\"}.",
        "example": {
          "error": "Missing authorization header"
        }
      },
      {
        "status": 500,
        "description": "Falha de rede ou resposta do Cosmos que não é JSON. Também {\"error\": \"Cosmos API URL not configured\"} quando falta o COSMOS_API_URL no app.",
        "example": {
          "error": "Failed to fetch product details from Cosmos"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do Cosmos. O CX Hub só lê id e kit_skus; não confirmado no código quais outros campos o detalhe traz (não há tipo para ele).",
      "Qualquer outro erro do Cosmos volta com o mesmo status e {\"error\": \"Cosmos API error: <status>\"}.",
      "Uma brand fora da lista (e que não seja sem Cosmos) vai crua como id da organização."
    ],
    "sources": [
      "cxhub/app/api/cosmos/products/[id]/route.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/__tests__/integration/api-cosmos-product-detail.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/carriers",
    "tag": "Cosmos",
    "summary": "Acha a transportadora do Cosmos pelo título do frete na Shopify",
    "description": "Repassa ao Cosmos GET /organizations/{org}/carriers?shopify_name= com o token de quem chama e devolve a lista como veio; a tela usa o primeiro item para traduzir o frete da Shopify no nome da transportadora. Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub, que vira a organização no Cosmos (sem diferenciar maiúsculas).",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      },
      {
        "name": "shopify_name",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Título do frete na Shopify (ex.: NORMAL_J&T); a rota o codifica na URL."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Transportadoras com esse shopify_name na marca (lista vazia quando nenhuma).",
        "fields": [
          {
            "name": "[].id",
            "type": "number",
            "required": true,
            "description": "Id da transportadora no Cosmos (o carrierId do PATCH de reenvio)."
          },
          {
            "name": "[].name",
            "type": "string",
            "required": true,
            "description": "Nome da transportadora no Cosmos."
          },
          {
            "name": "[].shopify_name",
            "type": "string",
            "required": true,
            "description": "Título do frete na Shopify ligado a ela."
          },
          {
            "name": "[].document",
            "type": "string",
            "required": true,
            "description": "CNPJ da transportadora."
          },
          {
            "name": "[].intelipost_id",
            "type": "string",
            "required": true,
            "description": "Id da transportadora na Intelipost."
          },
          {
            "name": "[].express",
            "type": "boolean",
            "required": true,
            "description": "Se é serviço expresso."
          },
          {
            "name": "[].active",
            "type": "boolean",
            "required": true,
            "description": "Se está ativa na marca."
          },
          {
            "name": "[].send_track_code_to_intelipost",
            "type": "boolean",
            "required": true,
            "description": "Se o rastreio é enviado à Intelipost."
          },
          {
            "name": "[].created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora de criação no Cosmos."
          },
          {
            "name": "[].updated_at",
            "type": "string",
            "required": true,
            "description": "Data e hora da última alteração no Cosmos."
          },
          {
            "name": "[].document_for_dc",
            "type": "string",
            "required": false,
            "description": "Documento usado pelo centro de distribuição, quando há."
          }
        ],
        "example": [
          {
            "id": 161,
            "name": "J&T Express",
            "shopify_name": "NORMAL_J&T",
            "document": "00000000000000",
            "express": false,
            "active": true
          }
        ]
      },
      {
        "status": 400,
        "description": "Falta brand ou shopify_name. Marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) dá {\"error\": \"A marca denavita não tem organização no Cosmos\"}, sem chamar o Cosmos.",
        "example": {
          "error": "Missing brand or shopify_name parameter"
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do próprio Cosmos (token inválido ou expirado) volta como {\"error\": \"Cosmos API error: 401\"}.",
        "example": {
          "error": "Missing authorization header"
        }
      },
      {
        "status": 500,
        "description": "Falha de rede ou resposta do Cosmos que não é JSON. Também {\"error\": \"Cosmos API URL not configured\"} quando falta o COSMOS_API_URL no app.",
        "example": {
          "error": "Failed to fetch carriers from Cosmos"
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do Cosmos (tipo CosmosCarrier em cxhub/shared/types/cosmos.ts); o exemplo mostra só os campos principais.",
      "A comparação do shopify_name é feita pelo Cosmos: não confirmado se é exata ou por semelhança.",
      "Qualquer outro erro do Cosmos volta com o mesmo status e {\"error\": \"Cosmos API error: <status>\"}.",
      "Uma brand fora da lista (e que não seja sem Cosmos) vai crua como id da organização."
    ],
    "sources": [
      "cxhub/app/api/cosmos/carriers/route.ts",
      "cxhub/shared/types/cosmos.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/__tests__/integration/api-cosmos-carriers.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/cosmos/resends",
    "tag": "Reenvios no Cosmos",
    "summary": "Lista os reenvios de um pedido original",
    "description": "Consulta o Cosmos (GET /organizations/{org}/orders?external_id={dígitos, ou o GC inteiro}&per_page=100) com o token de quem chama e devolve só os reenvios do pedido, os de external_id {pedido original}-R-{n}, de qualquer origem (o reenvio GC criado pela Shopify tem origin shopify). Não grava nada; o Cosmos tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca com organização no Cosmos (sem diferenciar maiúsculas); qualquer outra é recusada.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      },
      {
        "name": "orderId",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Número do pedido original; a rota fica só com os dígitos (#123456 e SH123456LC viram 123456). O pedido da Gocreators vai inteiro (GC107465BB; sem a sigla, vale a da marca), e só acha os reenvios GC107465BB-R-n: nunca os do SH de mesmos dígitos, nem o contrário. Sem dígito, ou com um GC fora do formato (GC107465BB-R-1), é 400."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Consulta feita: os reenvios do pedido, ou lista vazia.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS."
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Vazia quando há reenvio; 'Nenhum reenvio encontrado para este pedido.' quando não há."
          },
          {
            "name": "resends",
            "type": "array",
            "required": true,
            "description": "Reenvios do pedido, no formato da lista de GET /api/cosmos/orders."
          },
          {
            "name": "resends[].id",
            "type": "number",
            "required": true,
            "description": "Id interno do reenvio no Cosmos: o {id} do PATCH e do cancel."
          },
          {
            "name": "resends[].external_id",
            "type": "string",
            "required": true,
            "description": "Número do reenvio, {original}-R-{n} (ex.: SH123456LC-R-1)."
          },
          {
            "name": "resends[].status",
            "type": "string",
            "required": true,
            "description": "Situação no Cosmos; cancelled não pode mais ser editado nem cancelado."
          },
          {
            "name": "resends[].erp_status",
            "type": "string",
            "required": true,
            "description": "Situação no ERP; invoicing ou invoiced trava edição e cancelamento."
          },
          {
            "name": "resends[].created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora de criação do reenvio."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "",
          "resends": [
            {
              "id": 987700,
              "external_id": "SH123456LC-R-1",
              "origin": "resend",
              "status": "pending",
              "erp_status": "waiting",
              "created_at": "2026-10-28T10:05:00Z",
              "shipping": {
                "state": "SP",
                "postal_code": "01001-000"
              }
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "Marca fora da lista ('Marca inválida: <brand>.', ou '(vazia)' sem brand) ou orderId sem dígito: 'Informe orderId (número do pedido original).'.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Marca inválida: apice."
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do Cosmos também volta como UNAUTHORIZED, com a mensagem do Cosmos ou 'Token do Cosmos inválido ou expirado.'.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos recusou o acesso: a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "FORBIDDEN",
          "message": "O usuário do CX Hub não tem permissão para esta ação no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "O Cosmos respondeu 404: a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "NOT_FOUND",
          "message": "Pedido não encontrado nesta marca."
        }
      },
      {
        "status": 422,
        "description": "O Cosmos respondeu 422: a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "COSMOS_REJECTED",
          "message": "O Cosmos recusou a operação."
        }
      },
      {
        "status": 500,
        "description": "Falta o COSMOS_API_URL no app.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "Status inesperado do Cosmos, falha de rede, ou 200 que não é lista.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível concluir a operação no Cosmos."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Cosmos demorou para responder."
        }
      }
    ],
    "notes": [
      "Erros sempre em {code, message}: decida pelo code, não pelo texto.",
      "'Header Authorization ausente.' quer dizer que faltou o x-cosmos-token (o app o põe no Authorization para a rota).",
      "Os itens de resends são repasse do Cosmos (tipo CosmosOrder em cxhub/shared/types/cosmos.ts), filtrados pelo external_id: ^(SH{n}[A-Za-z]{2}[0-9]*|#SHOPIFY{n})-R-[0-9]+$ no SH e ^GC{n}{sigla}-R-[0-9]+$ no pedido da Gocreators, de qualquer origem. Até a v24 só contava origin = resend; o filtro saiu em 27/11/2026 porque os reenvios GC criados pela Shopify têm origin shopify, e nenhum SH-R-n teve outra origem desde 01/11.",
      "Só a primeira página do Cosmos é lida (até 100 pedidos parecidos com o número)."
    ],
    "sources": [
      "cxhub/app/api/cosmos/resends/route.ts",
      "cxhub/modules/reenvios/actions/resendCosmos.ts",
      "cxhub/modules/reenvios/actions/resendManagement.ts",
      "cxhub/modules/reenvios/types/management.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/__tests__/integration/api-cosmos-resends.test.ts"
    ]
  },
  {
    "method": "PATCH",
    "path": "/api/cosmos/resends/{id}",
    "tag": "Reenvios no Cosmos",
    "summary": "Edita endereço, transportadora ou cliente de um reenvio",
    "description": "Relê o reenvio no Cosmos, confere a janela de gestão (é reenvio, não está cancelado, faturamento não começou) e grava com PUT /organizations/{org}/orders/{id} os objetos inteiros, mesclados sobre o pedido atual; transportadora nova é conferida antes na org da marca. Depois da resposta, endereço trocado leva a UF à gold pela fila, sem mudar a resposta; cada chamada ao Cosmos tem 10 s por padrão (env TIMEOUT) e não há retentativa.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "Id interno do reenvio no Cosmos, só dígitos (o resends[].id de GET /api/cosmos/resends)."
      },
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca com organização no Cosmos (sem diferenciar maiúsculas); qualquer outra é recusada.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      }
    ],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente responsável pela edição (vai ao log do app)."
        },
        {
          "name": "shippingAddress",
          "type": "object",
          "required": false,
          "description": "Campos do endereço de entrega a trocar; o que não vier fica como está."
        },
        {
          "name": "shippingAddress.name",
          "type": "string",
          "required": false,
          "description": "Nome do destinatário."
        },
        {
          "name": "shippingAddress.phone",
          "type": "string",
          "required": false,
          "description": "Telefone do destinatário."
        },
        {
          "name": "shippingAddress.street",
          "type": "string",
          "required": false,
          "description": "Rua."
        },
        {
          "name": "shippingAddress.number",
          "type": "string",
          "required": false,
          "description": "Número."
        },
        {
          "name": "shippingAddress.complement",
          "type": "string",
          "required": false,
          "description": "Complemento."
        },
        {
          "name": "shippingAddress.neighborhood",
          "type": "string",
          "required": false,
          "description": "Bairro."
        },
        {
          "name": "shippingAddress.city",
          "type": "string",
          "required": false,
          "description": "Cidade."
        },
        {
          "name": "shippingAddress.state",
          "type": "string",
          "required": false,
          "description": "UF (ex.: SP)."
        },
        {
          "name": "shippingAddress.postalCode",
          "type": "string",
          "required": false,
          "description": "CEP com 8 dígitos, com ou sem hífen."
        },
        {
          "name": "carrierId",
          "type": "integer",
          "required": false,
          "description": "Id da transportadora no Cosmos, ativa e da mesma marca (veja GET /api/cosmos/carriers)."
        },
        {
          "name": "customer",
          "type": "object",
          "required": false,
          "description": "Campos do cliente a trocar; o que não vier fica como está."
        },
        {
          "name": "customer.name",
          "type": "string",
          "required": false,
          "description": "Nome do cliente."
        },
        {
          "name": "customer.email",
          "type": "string",
          "required": false,
          "description": "E-mail do cliente."
        },
        {
          "name": "customer.phone",
          "type": "string",
          "required": false,
          "description": "Telefone do cliente."
        },
        {
          "name": "customer.document",
          "type": "string",
          "required": false,
          "description": "CPF ou CNPJ do cliente."
        }
      ],
      "example": {
        "handledBy": "Ana Exemplo",
        "shippingAddress": {
          "street": "Rua das Flores",
          "number": "200",
          "postalCode": "01001-000"
        },
        "carrierId": 161
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "O Cosmos aceitou a edição.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS."
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Sempre 'Reenvio atualizado no Cosmos.'."
          },
          {
            "name": "order",
            "type": "object",
            "required": true,
            "description": "O reenvio como o Cosmos devolveu depois do PUT (formato de GET /api/cosmos/orders/{id})."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reenvio atualizado no Cosmos.",
          "order": {
            "id": 987700,
            "external_id": "SH123456LC-R-1",
            "origin": "resend",
            "status": "pending",
            "erp_status": "waiting",
            "shipping": {
              "name": "Maria Exemplo",
              "phone": "11900000000",
              "address": {
                "street": "Rua das Flores",
                "number": "200",
                "complement": "Ap 12",
                "neighborhood": "Centro",
                "city": "São Paulo",
                "state": "SP",
                "postal_code": "01001-000"
              },
              "service_name": "NORMAL_J&T",
              "cost": "12.50"
            }
          }
        }
      },
      {
        "status": 400,
        "description": "Pedido inválido, antes ou depois de reler o reenvio. Outras mensagens: 'Marca inválida: <brand>.', 'id deve ser o id numérico do reenvio no Cosmos.', 'Corpo da requisição inválido.', 'Informe handledBy (agente responsável).', 'Campo desconhecido em shippingAddress: <campo>.', '<objeto>.<campo> deve ser texto.', '<objeto> deve ser um objeto.', '<objeto> está vazio.', 'carrierId deve ser o id numérico da transportadora no Cosmos.', 'Nada para editar: informe shippingAddress, carrierId ou customer.', 'Endereço incompleto depois da edição: falta <campos>.', 'CEP inválido: precisa ter 8 dígitos.'.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Campo não editável: products. Só shippingAddress, carrierId e customer podem ser editados; para trocar produtos ou frete, cancele e abra outro reenvio."
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do Cosmos também volta como UNAUTHORIZED, com a mensagem do Cosmos ou 'Token do Cosmos inválido ou expirado.'.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos recusou o acesso (na releitura, na transportadora ou no PUT): a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "FORBIDDEN",
          "message": "O usuário do CX Hub não tem permissão para esta ação no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "O reenvio não existe na organização da marca: a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "NOT_FOUND",
          "message": "Pedido não encontrado nesta marca."
        }
      },
      {
        "status": 422,
        "description": "Fora da janela de gestão ou recusado. Outros: NOT_A_RESEND 'Este pedido não é um reenvio.', RESEND_CANCELLED 'Este reenvio já está cancelado.', CARRIER_NOT_FOUND 'Transportadora não encontrada nesta marca.' ou 'Transportadora inativa nesta marca.', COSMOS_REJECTED com a mensagem do Cosmos ou 'O Cosmos recusou a operação.'.",
        "example": {
          "code": "RESEND_LOCKED",
          "message": "O faturamento deste reenvio já começou: ele não pode mais ser cancelado nem editado."
        }
      },
      {
        "status": 500,
        "description": "Falta o COSMOS_API_URL no app.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "Status inesperado do Cosmos, falha de rede, ou 200 sem um pedido (ou transportadora) válido no corpo.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível concluir a operação no Cosmos."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Cosmos demorou para responder."
        }
      }
    ],
    "notes": [
      "Validação estrita: campo desconhecido é recusado com 400, não ignorado. Produtos e frete não se editam: cancele e abra outro reenvio.",
      "A ordem das checagens é brand, x-cosmos-token, COSMOS_API_URL, id e corpo; só depois o Cosmos é chamado.",
      "Os textos vão ao Cosmos sem espaços nas pontas. Endereço trocado: a cobrança passa a ser igual à entrega, e frete (cost) e serviço do pedido são preservados.",
      "Transportadora trocada: shipping.service_name passa a ser o shopify_name dela. Cliente: o tipo (CPF/CNPJ) não é editável e é preservado.",
      "Sem retentativa de propósito: repetir depois de um 5xx pode aplicar a edição duas vezes; releia o reenvio antes de repetir.",
      "O order da resposta é repasse do Cosmos, tipado como CosmosDetailedOrder; não confirmado que o PUT devolve todos os campos do detalhe.",
      "A gold recebe só a UF da entrega (cidade, CEP, transportadora e cliente não vão); a atualização roda depois da resposta e, se falhar, vira aviso no Slack."
    ],
    "sources": [
      "cxhub/app/api/cosmos/resends/[id]/route.ts",
      "cxhub/modules/reenvios/actions/resendCosmos.ts",
      "cxhub/modules/reenvios/actions/resendManagement.ts",
      "cxhub/modules/reenvios/types/management.ts",
      "cxhub/modules/reenvios/actions/atualizacaoGoldDoReenvio.ts",
      "cxhub/shared/lib/airflow/atualizarCaso.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/format.ts",
      "cxhub/__tests__/integration/api-cosmos-resends.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/cosmos/resends/{id}/cancel",
    "tag": "Reenvios no Cosmos",
    "summary": "Cancela um reenvio no Cosmos",
    "description": "Relê o reenvio no Cosmos, confere a janela de gestão (é reenvio, não está cancelado, faturamento não começou) e chama POST /organizations/{org}/orders/{id}/cancel com o motivo 'Cancelado via CX Hub por {handledBy}: {reason}'. Não tem volta; depois da resposta, o caso é marcado como Cancelado na gold pela fila, sem mudar a resposta. Cada chamada ao Cosmos tem 10 s por padrão (env TIMEOUT) e não há retentativa.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "Id interno do reenvio no Cosmos, só dígitos (o resends[].id de GET /api/cosmos/resends)."
      },
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca com organização no Cosmos (sem diferenciar maiúsculas); qualquer outra é recusada.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria"
        ]
      }
    ],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente que pediu o cancelamento (vai no motivo gravado no Cosmos)."
        },
        {
          "name": "reason",
          "type": "string",
          "required": true,
          "description": "Motivo do cancelamento."
        }
      ],
      "example": {
        "handledBy": "Ana Exemplo",
        "reason": "Cliente desistiu do reenvio"
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "O Cosmos cancelou o reenvio.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS."
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Sempre 'Reenvio cancelado no Cosmos.'."
          },
          {
            "name": "order",
            "type": "object",
            "required": true,
            "description": "O reenvio como o Cosmos devolveu depois do cancelamento (formato de GET /api/cosmos/orders/{id})."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reenvio cancelado no Cosmos.",
          "order": {
            "id": 987700,
            "external_id": "SH123456LC-R-1",
            "origin": "resend",
            "status": "cancelled",
            "erp_status": "waiting",
            "created_at": "2026-10-28T10:05:00Z"
          }
        }
      },
      {
        "status": 400,
        "description": "Pedido inválido, antes de chamar o Cosmos. Outras mensagens: 'Marca inválida: <brand>.', 'id deve ser o id numérico do reenvio no Cosmos.', 'Corpo da requisição inválido.', 'Informe handledBy (agente responsável).'.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Informe reason (motivo do cancelamento)."
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O 401 do Cosmos também volta como UNAUTHORIZED, com a mensagem do Cosmos ou 'Token do Cosmos inválido ou expirado.'.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos recusou o cancelamento (exemplo). Na releitura do reenvio, o 403 vem com a mensagem do Cosmos ou 'O usuário do CX Hub não tem permissão para esta ação no Cosmos.'.",
        "example": {
          "code": "FORBIDDEN",
          "message": "O usuário de serviço do CX Hub não tem a permissão cancel_order no Cosmos para esta marca (org 3)."
        }
      },
      {
        "status": 404,
        "description": "O reenvio não existe na organização da marca: a mensagem do Cosmos, ou a padrão do exemplo.",
        "example": {
          "code": "NOT_FOUND",
          "message": "Pedido não encontrado nesta marca."
        }
      },
      {
        "status": 422,
        "description": "Fora da janela de gestão ou recusado. Outros: NOT_A_RESEND 'Este pedido não é um reenvio.', RESEND_LOCKED 'O faturamento deste reenvio já começou: ele não pode mais ser cancelado nem editado.', COSMOS_REJECTED com a mensagem do Cosmos ou 'O Cosmos recusou a operação.'.",
        "example": {
          "code": "RESEND_CANCELLED",
          "message": "Este reenvio já está cancelado."
        }
      },
      {
        "status": 500,
        "description": "Falta o COSMOS_API_URL no app.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "Status inesperado do Cosmos, falha de rede, ou 200 sem um pedido válido no corpo.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível concluir a operação no Cosmos."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo.",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Cosmos demorou para responder."
        }
      }
    ],
    "notes": [
      "Sem volta e sem retentativa de propósito: repetir depois de um 5xx pode cancelar duas vezes; releia o reenvio antes de repetir.",
      "Campos extras no corpo são ignorados (aqui a validação não é estrita como no PATCH); handledBy e reason vão sem espaços nas pontas.",
      "O Cosmos registra como autor o usuário de serviço do CX Hub; o agente fica só no motivo.",
      "O order da resposta é repasse do Cosmos, tipado como CosmosDetailedOrder; não confirmado que o cancelamento devolve todos os campos do detalhe.",
      "A gold recebe status_execucao = Cancelado e responsavel_execucao = handledBy; a atualização roda depois da resposta e, se falhar, vira aviso no Slack."
    ],
    "sources": [
      "cxhub/app/api/cosmos/resends/[id]/cancel/route.ts",
      "cxhub/modules/reenvios/actions/resendCosmos.ts",
      "cxhub/modules/reenvios/actions/resendManagement.ts",
      "cxhub/modules/reenvios/types/management.ts",
      "cxhub/modules/reenvios/actions/atualizacaoGoldDoReenvio.ts",
      "cxhub/shared/lib/airflow/atualizarCaso.ts",
      "cxhub/__tests__/integration/api-cosmos-resends.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/shopify/orders",
    "tag": "Shopify e Data Mart",
    "summary": "Busca o pedido na Shopify da marca",
    "description": "Toda marca é lida pelo gateway da Shopify (GraphQL), com o nome da marca na URL: o app não usa token de loja da Shopify. Confere o nome do pedido e devolve no formato REST da Shopify, com 0 ou 1 pedido e só os campos que o formulário usa. Não grava nada; cada consulta tem 10 s por padrão (env TIMEOUT).",
    "routeHeader": null,
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca do CX Hub (sem diferenciar maiúsculas); vai minúscula ao gateway, como a loja a ler.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "apice",
          "yenzah",
          "denavita",
          "gobeaute",
          "bncachos"
        ]
      },
      {
        "name": "orderId",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Número do pedido na loja; mande só os dígitos (nas marcas sem Cosmos, SH1629891AP ou #1475900 também servem). O pedido da Gocreators vai inteiro (GC104306BB; sem a sigla, vale a da marca): só ele acha o GC, e só os dígitos, o #n ou o SH nunca devolvem um GC. Os dígitos do GC são os de outro pedido da mesma loja (o #104306 da Barbour's é de 2024)."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Consulta feita: os pedidos achados, ou lista vazia.",
        "fields": [
          {
            "name": "orders",
            "type": "array",
            "required": true,
            "description": "O pedido achado (0 ou 1); vazia quando nenhum casa."
          },
          {
            "name": "orders[].id",
            "type": "number",
            "required": true,
            "description": "Id do pedido na Shopify."
          },
          {
            "name": "orders[].name",
            "type": "string",
            "required": true,
            "description": "Número do pedido na loja (ex.: #123456 ou SH1629891AP)."
          },
          {
            "name": "orders[].created_at",
            "type": "string",
            "required": true,
            "description": "Data e hora da compra."
          },
          {
            "name": "orders[].email",
            "type": "string",
            "required": true,
            "description": "E-mail do pedido."
          },
          {
            "name": "orders[].financial_status",
            "type": "string | null",
            "required": true,
            "description": "Situação do pagamento, em minúsculas (ex.: paid)."
          },
          {
            "name": "orders[].current_total_price",
            "type": "string",
            "required": true,
            "description": "Total atual do pedido."
          },
          {
            "name": "orders[].total_price",
            "type": "string",
            "required": true,
            "description": "Total da compra."
          },
          {
            "name": "orders[].total_shipping_price_set.shop_money.amount",
            "type": "string",
            "required": true,
            "description": "Valor do frete."
          },
          {
            "name": "orders[].customer",
            "type": "object | null",
            "required": true,
            "description": "Cliente: first_name, last_name, phone."
          },
          {
            "name": "orders[].shipping_address",
            "type": "object | null",
            "required": true,
            "description": "Entrega: name, address1, address2, city, zip, province, province_code, phone."
          },
          {
            "name": "orders[].shipping_lines[].title",
            "type": "string",
            "required": true,
            "description": "Título do frete (ex.: NORMAL_J&T)."
          },
          {
            "name": "orders[].note_attributes",
            "type": "array",
            "required": true,
            "description": "Atributos do pedido (name, value): só o nf_number, a NF de venda sem os zeros à esquerda. Ela vem do metacampo custom.nf_numero do pedido, onde as lojas a guardam (100% dos despachados das 6 marcas do Cosmos e da Yenzah em 19/11/2026; nenhum da Ápice, da Denavita, da Gobeaute e da BN Cachos); o atributo nf_number da Shopify fica de reserva. Vazio quando o pedido não tem NF."
          },
          {
            "name": "orders[].line_items",
            "type": "array",
            "required": true,
            "description": "Itens: id, name, sku, vendor, quantity, price e discount_allocations[].amount."
          },
          {
            "name": "orders[].fulfillments",
            "type": "array",
            "required": true,
            "description": "Despachos: tracking_company e tracking_number."
          }
        ],
        "example": {
          "orders": [
            {
              "id": 9001,
              "name": "SH1629891AP",
              "created_at": "2026-11-01T12:00:00Z",
              "email": "cliente@exemplo.com",
              "financial_status": "paid",
              "current_total_price": "149.80",
              "total_price": "149.80",
              "total_shipping_price_set": {
                "shop_money": {
                  "amount": "19.90"
                }
              },
              "customer": {
                "first_name": "Maria",
                "last_name": "Exemplo",
                "phone": null
              },
              "shipping_address": {
                "name": "Maria Exemplo",
                "address1": "Rua das Flores, 100",
                "address2": "Centro",
                "city": "São Paulo",
                "zip": "01001-000",
                "province": "São Paulo",
                "province_code": "SP",
                "phone": "+5511900000000"
              },
              "shipping_lines": [
                {
                  "title": "NORMAL_J&T"
                }
              ],
              "note_attributes": [],
              "line_items": [
                {
                  "id": 555,
                  "name": "Sérum Facial",
                  "sku": "20001",
                  "vendor": "Apice",
                  "quantity": 2,
                  "price": "69.95",
                  "discount_allocations": [
                    {
                      "amount": "10.00",
                      "discount_application_index": 0
                    }
                  ]
                }
              ],
              "fulfillments": []
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "Falta brand ou orderId. Marca fora da lista dá {\"error\": \"Unknown brand: <brand>\"} (a marca como veio).",
        "example": {
          "error": "Missing brand or orderId parameter"
        }
      },
      {
        "status": 500,
        "description": "Falta a SHOPIFY_GATEWAY_URL (https) ou a SHOPIFY_GATEWAY_KEY no app e o pedido não está no Data Mart. Também {\"error\": \"Failed to fetch from Shopify\"} na falha de rede.",
        "example": {
          "error": "Shopify gateway key not configured"
        }
      },
      {
        "status": 502,
        "description": "O gateway respondeu erro (chave recusada, marca que ele não conhece, 429 que persiste depois de uma nova tentativa...) e o pedido não está no Data Mart. Também {\"error\": \"Shopify gateway invalid response\"} (200 sem JSON) e {\"error\": \"Shopify gateway query error\"} (GraphQL com errors).",
        "example": {
          "error": "Shopify gateway error: 401"
        }
      },
      {
        "status": 504,
        "description": "O gateway não respondeu no prazo, e o pedido não está no Data Mart.",
        "example": {
          "error": "Request timeout"
        }
      }
    ],
    "notes": [
      "Desde 2026-11-17 o app não usa token de loja da Shopify: Lescent, Kokeshi, BySamia, Auá e Barbours, que liam o REST orders.json da loja, passaram ao gateway. A resposta delas deixou de ser o objeto completo da Shopify (com mais de um pedido às vezes) e ficou como a das outras: 0 ou 1 pedido, com os campos acima.",
      "O gateway é o da SHOPIFY_GATEWAY_URL, com a SHOPIFY_GATEWAY_KEY (desde 23/11/2026; o integrations-gateway foi descontinuado), sem endereço padrão, e a loja vem do nome da marca: POST {SHOPIFY_GATEWAY_URL}/{marca}, com o GraphQL da Shopify direto (sem o /graphql do gateway antigo, que o GoAccess recusa com 400). A URL vale com ou sem o /shopify no fim: o app o acrescenta quando falta.",
      "Pelo gateway, só os últimos 60 dias de pedidos aparecem. Nas sem Cosmos, procura SH{n}{sufixo} (AP, YE, DN, GB, BN) e depois só os dígitos; nas 6 do Cosmos, só os dígitos. O pedido da Gocreators, em toda marca, só pelo nome inteiro (name:GC104306BB).",
      "O nome do pedido achado é conferido: pelos dígitos no SH, e nunca um nome que comece com GC; pelo nome exato no GC. O reenvio do Cosmos (SH1452727BB-R-1, um pedido da loja), que o filtro da Shopify devolve junto, não é escolhido no lugar do original.",
      "No Data Mart, o GC é lido pelo order_name (o order_number dele é o interno da Shopify: 2901055 no GC104306BB), com a marca e o created_at desde 01/09/2026, porque o order_name não tem índice: de 0,5 a 2,6 s, medidos em 26/11/2026.",
      "O pedido que o gateway não acha (mais de 60 dias) ou com o gateway fora do ar vem do Data Mart (api.vw_shopify_orders, pela chave do Metabase), no mesmo formato e com os mesmos campos. Vale para as 10 marcas além da Gobeaute, que não está no Data Mart (a bncachos está, como bn_cachos). Não achado nos dois é 200 {\"orders\": []}; com o gateway com erro e o pedido fora do Data Mart, vale o erro do gateway.",
      "Ficam de fora tags, note e os atributos com CPF e endereço; de note_attributes só passa o nf_number, que é a NF do metacampo custom.nf_numero (2026-11-19: o atributo nf_number não existe em nenhum pedido consultado). O reenvio SH…-R-1, que vem junto no filtro com a NF dele, não é escolhido.",
      "Um 429 do gateway tem uma nova tentativa depois do Retry-After (até 3 s).",
      "Nas marcas do Cosmos, o gateway só substitui a busca na Shopify; nas rotas do Cosmos elas seguem como marcas do Cosmos.",
      "Sem header próprio: só a chave gdk_ do gateway do GoDeploy."
    ],
    "sources": [
      "cxhub/app/api/shopify/orders/route.ts",
      "cxhub/shared/lib/shopify/gateway.ts",
      "cxhub/shared/lib/shopify/buscarPedidoNoGateway.ts",
      "cxhub/shared/lib/shopify/nomeDoPedido.ts",
      "cxhub/shared/lib/shopify/client.ts",
      "cxhub/shared/lib/constants.ts",
      "cxhub/shared/types/shopify.ts",
      "cxhub/__tests__/integration/api-shopify-orders.test.ts",
      "cxhub/__tests__/integration/api-marcas-sem-cosmos.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/datamart/products",
    "tag": "Shopify e Data Mart",
    "summary": "Catálogo de produtos avulsos de uma marca sem Cosmos",
    "description": "Confere o token no Cosmos (lendo uma transportadora da org da Lescent) e devolve o catálogo da marca lido do Data Mart pelo Metabase (gold.dim_produto_gobeauty, sem kits; na Ápice, também o cadastro e as vendas do Tiny do varejo, e só fica o SKU que existe lá), no formato dos produtos do Cosmos. O catálogo sai de uma cópia por marca no `env.DB`, que a rodada do cron da rota dados renova de hora em hora, em segundo plano (desde 2026-12-01): a tela só lê o Data Mart ao vivo quando a cópia passa de 6 h, e, se essa leitura falhar, recebe a cópia velha (até 7 dias) em vez do 502. O token é conferido em toda chamada.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca sem Cosmos com catálogo (sem diferenciar maiúsculas; espaços nas pontas são ignorados).",
        "enum": [
          "apice",
          "yenzah",
          "denavita"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O catálogo da marca.",
        "fields": [
          {
            "name": "products",
            "type": "array",
            "required": true,
            "description": "Produtos avulsos: ativos primeiro, depois pelo nome e pelo SKU."
          },
          {
            "name": "products[].id",
            "type": "number",
            "required": true,
            "description": "Id estável derivado do SKU (FNV-1a de 32 bits); não é id do Cosmos."
          },
          {
            "name": "products[].sku",
            "type": "string",
            "required": true,
            "description": "SKU do produto, um item por SKU."
          },
          {
            "name": "products[].name",
            "type": "string",
            "required": true,
            "description": "Nome do produto, sem o EAN que alguns trazem na frente."
          },
          {
            "name": "products[].price",
            "type": "string",
            "required": true,
            "description": "Preço de referência da loja com 2 casas; '0.00' quando o Data Mart não tem preço."
          },
          {
            "name": "products[].is_kit",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: o catálogo só tem avulsos."
          },
          {
            "name": "products[].ativo",
            "type": "boolean",
            "required": true,
            "description": "Se o produto está ativo."
          }
        ],
        "example": {
          "products": [
            {
              "id": 2434151137,
              "sku": "YE01120",
              "name": "Sérum Facial 30ml",
              "price": "59.90",
              "is_kit": false,
              "ativo": true
            },
            {
              "id": 3372576050,
              "sku": "YE02010",
              "name": "Shampoo Nutritivo 300ml",
              "price": "49.90",
              "is_kit": false,
              "ativo": true
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "Falta brand, ou a marca não tem catálogo: {\"error\": \"A marca <brand> não é sem Cosmos com catálogo no Data Mart: use apice, yenzah ou denavita.\"} (inclusive gobeaute e as marcas do Cosmos).",
        "example": {
          "error": "Parâmetro brand ausente."
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O Cosmos recusar o token dá {\"error\": \"Token do Cosmos inválido ou expirado.\"}.",
        "example": {
          "error": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos respondeu 403 na conferência do token.",
        "example": {
          "error": "O token não tem acesso ao Cosmos."
        }
      },
      {
        "status": 502,
        "description": "A conferência do token falhou (status inesperado, rede, ou COSMOS_API_URL ausente). Sem cópia guardada com menos de 7 dias, a falha do Metabase em qualquer das consultas (na Ápice, também a do cadastro ou a das vendas do Tiny) dá {\"error\": \"Não foi possível ler o catálogo de produtos no Data Mart. Tente de novo em instantes.\"}.",
        "example": {
          "error": "Não foi possível conferir o token no Cosmos."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo ao conferir o token.",
        "example": {
          "error": "O Cosmos demorou para conferir o token."
        }
      }
    ],
    "notes": [
      "Erros em {error}, não em {code, message}.",
      "Nada da marca vai ao Cosmos: ele só confere o token, na org da Lescent.",
      "Na Ápice, só SKUs numéricos entram; o Tiny do varejo (empresas AP COSMETICS) dá o nome e acrescenta os códigos que faltam (sem preço, menos os que começam com kit).",
      "Na Ápice, só fica o SKU com prova de que existe no Tiny do varejo, onde o reenvio é criado: ativo na cópia do cadastro, ou vendido no varejo nos últimos 180 dias. O SKU que só existe no atacado ou em nenhum dos dois sai (desde 2026-11-30: o mimo 10533 fazia o robô do Olist devolver o reenvio). A cópia do cadastro parou em 16/09/2025, por isso a venda também vale como prova.",
      "Na Ápice, a consulta das vendas tem teto de 15 s (as outras, 5 s) e roda junto das outras duas.",
      "O Metabase corta a consulta em 2.000 linhas sem erro: um catálogo maior viria incompleto.",
      "O cache é por isolate do Worker e falha do Metabase não fica guardada: a chamada seguinte tenta de novo."
    ],
    "sources": [
      "cxhub/app/api/datamart/products/route.ts",
      "cxhub/shared/lib/datamart/catalogo.ts",
      "cxhub/shared/lib/datamart/catalogoServer.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/metabase/client.ts",
      "cxhub/__tests__/integration/api-datamart-products.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/datamart/order-context",
    "tag": "Shopify e Data Mart",
    "summary": "O que o servidor vai gravar para o pedido de uma marca sem Cosmos: NF, CD, status sugerido, avisos e kits",
    "description": "Confere o token no Cosmos (na org da Lescent, como o catálogo) e lê o pedido no Data Mart pelo Metabase, com as mesmas consultas e regras que o /api/sheets/append, o /api/refund/submit e o /api/reenvio/bot usam ao gravar (ADR-018): a Intelipost, a Shopify, os itens explodidos e, na Ápice, o pedido e a NF no Tiny. Sem a NF no Data Mart, procura fora dele antes de concluir: o metacampo custom.nf_numero da Shopify (só na Yenzah, das três) e a Intelipost ao vivo, as duas pelo gateway. Serve para a tela mostrar, antes de enviar, a NF e o CD que vão para o registro, e para avisar quando o pedido não tem NF de venda (o registro grava assim mesmo, com a NF que vier e a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO]; até 2026-12-17 era recusado com 422) ou quando a NF ainda não dá para conferir (o registro grava a NF que vier, com a nota do motivo). A leitura tem teto de 12 s; o que não for conferido volta em naoConferidos, ainda com 200, o motivo da NF, em nfMotivo, e onde a NF foi achada, em nfOrigem.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "brand",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Ápice, Yenzah ou Denavita (sem diferenciar maiúsculas; espaços nas pontas são ignorados). A gobeaute e as marcas do Cosmos dão 400.",
        "enum": [
          "apice",
          "yenzah",
          "denavita"
        ]
      },
      {
        "name": "order",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "O número do pedido, com ou sem o prefixo e o sufixo: SH1234567AP, #1234567 e 1234567 valem o mesmo. Só os dígitos contam, e precisam ser de 3 a 9. O pedido da Gocreators (GC104306YE, só a Yenzah tem entre estas marcas) é lido pelo nome inteiro: a Intelipost pelo sales_order_number e a Shopify pelo order_name."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O contexto do pedido. Com o Data Mart fora do ar também é 200: nfStatus desconhecida, nfMotivo sem_resposta, e o que faltou em naoConferidos.",
        "fields": [
          {
            "name": "brand",
            "type": "string",
            "required": true,
            "description": "A marca, em minúsculas."
          },
          {
            "name": "order",
            "type": "string",
            "required": true,
            "description": "O número como o registro o guarda: SH, os dígitos e o sufixo da marca (AP, YE, DE); o pedido da Gocreators, inteiro (GC104306YE)."
          },
          {
            "name": "nf",
            "type": "string | null",
            "required": true,
            "description": "A NF de venda que o servidor grava, sem os zeros à esquerda: a da primeira remessa da Intelipost no Data Mart; na Ápice, sem ela, a NF não cancelada do pedido ativo no Tiny (a de um pedido cancelado nunca vale); sem as duas, a do metacampo custom.nf_numero da Shopify (Yenzah) ou a da Intelipost ao vivo. null quando não há (ausente) ou não se sabe (desconhecida)."
          },
          {
            "name": "nfStatus",
            "type": "string",
            "required": true,
            "description": "achada: há NF de venda, e nfOrigem diz onde. ausente: há prova de que o pedido não foi faturado; o registro do reenvio ou do reembolso deste pedido grava assim mesmo, com a NF que vier e a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 era recusado com 422, no bot com reason ORDER_NOT_INVOICED). A prova é o Data Mart (na Ápice: o pedido ativo no Tiny sem o id da NF, a NF achada e cancelada, ou o pedido em lugar nenhum; na Yenzah e na Denavita: a Intelipost sem a NF) junto das fontes de fora dele respondendo sem NF: a Intelipost ao vivo e, na Yenzah, o metacampo da Shopify. desconhecida: não dá para afirmar, e o motivo vem em nfMotivo; o registro grava a NF que vier, com a nota do motivo, e ao gravar o servidor confere de novo.",
            "enum": [
              "achada",
              "ausente",
              "desconhecida"
            ]
          },
          {
            "name": "nfOrigem",
            "type": "string",
            "required": false,
            "description": "Só com nfStatus achada: onde a NF foi achada. datamart: a Intelipost do gold ou, na Ápice, o Tiny. shopify: o metacampo custom.nf_numero do pedido (das três, só a Yenzah o preenche). intelipost: a Intelipost ao vivo, na hora entre a NF sair e o envio chegar ao Data Mart. As fontes de fora só são lidas sem a NF no Data Mart, nessa ordem.",
            "enum": [
              "datamart",
              "shopify",
              "intelipost"
            ]
          },
          {
            "name": "nfMotivo",
            "type": "string",
            "required": false,
            "description": "Só com nfStatus desconhecida: por que a NF não deu para conferir. sem_resposta: o Data Mart não respondeu a tempo, ou não tinha a NF e a Shopify ou a Intelipost ao vivo não responderam (sem a chave do gateway, chave recusada, gateway fora ou passou do prazo); neste caso a nota é [NF NÃO CONFERIDA: CONSULTA AO VIVO SEM RESPOSTA]. nf_fora_do_data_mart: o pedido da Ápice já tem a NF emitida no Tiny, e ela ainda não chegou ao Data Mart (a tabela de NFs chega em lotes, horas depois, e a Intelipost, cerca de 1 h depois); a NF já está na Intelipost. pedido_cancelado_no_tiny: o Tiny só tem o pedido da Ápice cancelado, que pode ter sido refeito em outro CD; o cd fica null, a menos que a Intelipost dê a UF. pedido_gocreators: o pedido da Gocreators (GC104306YE) sem NF em fonte nenhuma, que não é ausente: o reenvio e o reembolso são registrados com a nota [NF NÃO CONFERIDA: PEDIDO DA GOCREATORS SEM NF] (o reembolso era recusado com 422 até 2026-12-17). Nos três primeiros, a tela pede a NF, e o registro a grava com a nota do motivo nas observações, como [NF NÃO CONFERIDA: AINDA FORA DO DATA MART] ou [CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY].",
            "enum": [
              "sem_resposta",
              "nf_fora_do_data_mart",
              "pedido_cancelado_no_tiny",
              "pedido_gocreators"
            ]
          },
          {
            "name": "cd",
            "type": "string | null",
            "required": true,
            "description": "O CD de origem que o servidor grava. Ápice: a tabela do Tiny em que está o pedido ativo (ES ou RJ), com a UF de origem da Intelipost de reserva; o CD nunca sai de pedido cancelado. Yenzah: a UF de origem da Intelipost. Denavita: sempre CD MG. null quando não se sabe.",
            "enum": [
              "CD ES",
              "CD RJ",
              "CD MG"
            ]
          },
          {
            "name": "statusSugerido",
            "type": "string | null",
            "required": true,
            "description": "Pela primeira remessa da Intelipost: entregue dá \"Cliente ficou com o pedido\"; despachada dá \"Pedido não entregue (em trânsito)\"; sem rastreio dá \"Pedido não foi enviado\". null sem a Intelipost ou quando nada disso vale."
          },
          {
            "name": "avisos",
            "type": "array",
            "required": true,
            "description": "Frases para a tela: pedido sem NF, NF já emitida no Tiny que ainda não chegou ao Data Mart, NF fora do Data Mart que a Shopify ou a Intelipost ao vivo não confirmaram a tempo, pedido cancelado no Tiny (pode ter sido refeito em outro CD), pedido em mais de um CD ou mais de uma vez no Tiny, mais de uma remessa na Intelipost (pode já existir um reenvio), pedido cancelado ou fora da Shopify, kit sem composição, e o que o Data Mart não respondeu a tempo."
          },
          {
            "name": "kits",
            "type": "array",
            "required": true,
            "description": "Os kits do pedido, na ordem em que aparecem, cada um com os componentes únicos. Vazio quando o pedido não tem kit ou os itens não foram lidos."
          },
          {
            "name": "kits[].sku",
            "type": "string",
            "required": true,
            "description": "SKU do kit."
          },
          {
            "name": "kits[].componentes[].sku",
            "type": "string",
            "required": true,
            "description": "SKU do componente, o que sai do CD."
          },
          {
            "name": "kits[].componentes[].quantidade",
            "type": "integer",
            "required": true,
            "description": "Unidades do componente em UM kit."
          },
          {
            "name": "naoConferidos",
            "type": "array",
            "required": true,
            "description": "O que não foi conferido: \"nf\", \"cd\" ou os dois. Vazio quando tudo foi conferido. O motivo da NF vem em nfMotivo; só o que o Data Mart deixou sem resposta ganha o aviso \"O Data Mart não respondeu a tempo…\" (a NF que só a Shopify ou a Intelipost ao vivo deixaram sem resposta tem o aviso dela)."
          }
        ],
        "example": {
          "brand": "apice",
          "order": "SH1234567AP",
          "nf": "10000001",
          "nfStatus": "achada",
          "nfOrigem": "datamart",
          "cd": "CD ES",
          "statusSugerido": "Pedido não entregue (em trânsito)",
          "avisos": [],
          "kits": [
            {
              "sku": "40001",
              "componentes": [
                {
                  "sku": "20001",
                  "quantidade": 1
                },
                {
                  "sku": "20002",
                  "quantidade": 1
                }
              ]
            }
          ],
          "naoConferidos": []
        }
      },
      {
        "status": 200,
        "description": "A NF achada fora do Data Mart: a remessa ainda não chegou ao gold (ela leva cerca de 1 h), e a Intelipost ao vivo já tem a NF. Na Yenzah, o metacampo da Shopify costuma trazê-la antes (nfOrigem shopify). O registro grava esta NF.",
        "example": {
          "brand": "yenzah",
          "order": "SH12345YE",
          "nf": "1500001",
          "nfStatus": "achada",
          "nfOrigem": "intelipost",
          "cd": null,
          "statusSugerido": null,
          "avisos": [
            "Não encontrei o CD de origem na Intelipost."
          ],
          "kits": [],
          "naoConferidos": []
        }
      },
      {
        "status": 200,
        "description": "A NF ainda não dá para conferir, sem ser falha: o pedido da Ápice foi cancelado no ES e refeito no RJ, a NF do RJ, já emitida no Tiny, ainda não chegou ao Data Mart, e a Intelipost ao vivo também não a deu. O registro deste pedido não é recusado: grava a NF que vier, com a nota [NF NÃO CONFERIDA: AINDA FORA DO DATA MART]. Com nfMotivo pedido_cancelado_no_tiny, o cd também vem null, e naoConferidos traz os dois.",
        "example": {
          "brand": "apice",
          "order": "SH1234567AP",
          "nf": null,
          "nfStatus": "desconhecida",
          "nfMotivo": "nf_fora_do_data_mart",
          "cd": "CD RJ",
          "statusSugerido": null,
          "avisos": [
            "A NF deste pedido já foi emitida no Tiny do CD RJ, mas ainda não chegou ao Data Mart. Confira o número na Intelipost.",
            "Pedido encontrado em mais de um CD (ES cancelado, RJ); usando o CD RJ."
          ],
          "kits": [],
          "naoConferidos": [
            "nf"
          ]
        }
      },
      {
        "status": 400,
        "description": "Falta brand; a marca não tem a conferência (inclusive gobeaute e as marcas do Cosmos: \"A marca <brand> não tem a conferência do pedido no Data Mart: use apice, yenzah ou denavita.\"); ou o order falta, não tem de 3 a 9 dígitos ou é um GC fora do formato (\"Parâmetro order ausente ou inválido: use o número do pedido (ex.: SH1731559AP ou GC104306YE).\"). Nada é consultado.",
        "example": {
          "error": "Parâmetro brand ausente."
        }
      },
      {
        "status": 401,
        "description": "Falta o x-cosmos-token. O Cosmos recusar o token dá {\"error\": \"Token do Cosmos inválido ou expirado.\"}. Nos dois casos o Data Mart não é lido.",
        "example": {
          "error": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos respondeu 403 na conferência do token.",
        "example": {
          "error": "O token não tem acesso ao Cosmos."
        }
      },
      {
        "status": 502,
        "description": "A conferência do token falhou (status inesperado, rede, ou COSMOS_API_URL ausente). Uma falha inesperada nas regras da conferência dá {\"error\": \"Não foi possível conferir o pedido no Data Mart. Tente de novo em instantes.\"}. O Data Mart fora do ar não dá 502: dá 200 com naoConferidos.",
        "example": {
          "error": "Não foi possível conferir o token no Cosmos."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não respondeu no prazo ao conferir o token.",
        "example": {
          "error": "O Cosmos demorou para conferir o token."
        }
      }
    ],
    "notes": [
      "Erros em {error}, não em {code, message}.",
      "Nada da marca vai ao Cosmos: ele só confere o token, na org da Lescent.",
      "As funções são as da gravação (conferirPedidoNoDataMart): o que esta rota mostra é o que vai para o registro, a menos que o Data Mart mude entre a leitura e o envio.",
      "nfStatus ausente não é erro desta rota: avisa que o pedido não tem NF de venda, e o registro grava assim mesmo, com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 era recusado com 422).",
      "O pedido da Gocreators (decisão de 2026-11-27) é lido pelo nome inteiro em todas as fontes: a Intelipost do Data Mart e a ao vivo pelo sales_order_number (GC104306YE), a Shopify pelo order_name (com created_at desde 01/09/2026) e o metacampo por name:GC104306YE. Os dígitos dele são os de outro pedido da loja, e o shopify_order_number dele na Intelipost é o número interno da Shopify. Os GC não têm envio na Intelipost; a NF deles está no metacampo da Shopify (conferido ao vivo em 27/11/2026).",
      "O Data Mart tem atraso de carga: a Intelipost chega ao gold cerca de 1 h depois da NF, e a tabela de NFs do Tiny, em lotes, horas depois. Por isso, sem a NF no Data Mart, a rota procura no metacampo custom.nf_numero da Shopify (só na Yenzah: a Ápice e a Denavita não o preenchem, medido em 19/11/2026) e depois na Intelipost ao vivo, pelo SH da marca (GET {INTELIPOST_GATEWAY_URL}/{marca}/shipment_order/sales_order_number/SH…; se o gateway não conhece a marca, a conta antiga: lescent ou beautyhub), até 4 s cada. Só com as duas respondendo sem NF a prova do Data Mart vale como ausente; uma delas sem resposta dá desconhecida (sem_resposta). Na Ápice, o pedido ativo que já tem o id da NF no Tiny dá desconhecida (nf_fora_do_data_mart), e não ausente.",
      "As fontes de fora do Data Mart usam os secrets do app (desde 23/11/2026): a SHOPIFY_GATEWAY_URL e a SHOPIFY_GATEWAY_KEY (o metacampo da Shopify), e a INTELIPOST_GATEWAY_URL e a INTELIPOST_GATEWAY_KEY (a Intelipost ao vivo). Sem elas, nenhum pedido sem a NF no Data Mart dá ausente: dá desconhecida.",
      "Sem a Intelipost no gold, o pedido da Ápice é procurado no Tiny pela data e pelo número da Shopify, no numero_ordem_compra ou no numero_ecommerce (no RJ, o numero_ecommerce vem vazio): de 1 dia antes da criação na Shopify a 12 dias depois no ES e a 60 no RJ, que recebe os pedidos cancelados no ES e refeitos lá. Achando o mesmo número mais de uma vez, vale o pedido ativo; entre eles, o que tem a NF, depois o mais recente, depois o do ES.",
      "Leituras por chamada: 3 consultas ao Metabase na Yenzah e na Denavita, de 3 a 7 na Ápice. Nos logs de 16/11/2026, a leitura inteira da Ápice levou 1,0 s na mediana e 2,0 s no p90. Sem a NF no Data Mart, mais 1 consulta à Shopify (Yenzah) e 1 ou 2 à Intelipost ao vivo; com ela, nenhuma. Sem cache: cada chamada lê de novo."
    ],
    "sources": [
      "cxhub/app/api/datamart/order-context/route.ts",
      "cxhub/shared/lib/datamart/conferenciaServer.ts",
      "cxhub/shared/lib/datamart/pedidoServer.ts",
      "cxhub/shared/lib/datamart/pedido.ts",
      "cxhub/shared/lib/datamart/pedidoTipos.ts",
      "cxhub/shared/lib/datamart/nfForaDoDataMartServer.ts",
      "cxhub/shared/lib/shopify/buscarPedidoNoGateway.ts",
      "cxhub/shared/lib/intelipost/nfNaIntelipostServer.ts",
      "cxhub/shared/lib/intelipost/gateway.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/metabase/client.ts",
      "cxhub/__tests__/integration/api-datamart-order-context.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/resend/data",
    "tag": "Formulário",
    "summary": "Listas dos dropdowns do formulário",
    "description": "Lê do app GoDeploy rota-dados-cxhub (GET /api/v1/form-data?origin=) as listas do formulário e repassa o corpo sem transformação, depois de conferir que marcas e responsáveis vêm preenchidos. Não grava nada; o app tem 10 s para responder por padrão (env TIMEOUT).",
    "routeHeader": null,
    "params": [
      {
        "name": "origin",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Formulário que vai usar as listas, em minúsculas.",
        "enum": [
          "reenvio",
          "reembolso",
          "logistica"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "As listas do formulário, como o app de dados devolveu.",
        "fields": [
          {
            "name": "marcas",
            "type": "array",
            "required": true,
            "description": "Marcas do formulário (nunca vazia)."
          },
          {
            "name": "responsáveis",
            "type": "array",
            "required": true,
            "description": "Agentes que podem constar como responsáveis (nunca vazia)."
          },
          {
            "name": "motivos",
            "type": "array",
            "required": false,
            "description": "Motivos da solicitação para a origem pedida."
          },
          {
            "name": "transportadoras_reenvio",
            "type": "array",
            "required": false,
            "description": "Transportadoras de reenvio aceitas por centro de distribuição."
          },
          {
            "name": "transportadoras_reenvio[].CD",
            "type": "string",
            "required": true,
            "description": "Centro de distribuição (ex.: SP)."
          },
          {
            "name": "transportadoras_reenvio[].Transportadoras de Reenvio",
            "type": "string",
            "required": true,
            "description": "Transportadoras do CD, separadas por vírgula."
          }
        ],
        "example": {
          "marcas": [
            "lescent",
            "kokeshi"
          ],
          "responsáveis": [
            "Ana Exemplo",
            "Bruno Exemplo"
          ],
          "motivos": [
            "Avaria informada pelo cliente",
            "Extravio"
          ],
          "transportadoras_reenvio": [
            {
              "CD": "SP",
              "Transportadoras de Reenvio": "J&T Express, PAC, Sedex"
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "origin fora da lista (o app nem é chamado). O 400 do app de dados também volta como 400: {\"error\": \"App de configuração do formulário: <code ou HTTP 400>\", \"code\": \"<code>\"}, com code só quando o app manda.",
        "example": {
          "error": "origin inválido: use reenvio, reembolso, logistica"
        }
      },
      {
        "status": 500,
        "description": "Falta FORM_DATA_API_URL ou FORM_DATA_API_TOKEN no app (o app de dados nem é chamado).",
        "example": {
          "error": "App de configuração do formulário não configurado"
        }
      },
      {
        "status": 502,
        "description": "Credencial recusada pelo app de dados ou pelo gateway (3xx, 401, 403), como no exemplo, com o code do app quando vem. Também {\"error\": \"App de configuração do formulário: HTTP <status>\"} (outro erro do app), {\"error\": \"App de configuração do formulário inalcançável\"} (rede) e {\"error\": \"Resposta do app de configuração do formulário fora do contrato\"} (não JSON, ou marcas ou responsáveis vazios).",
        "example": {
          "error": "Credencial do app de configuração do formulário recusada",
          "code": "UNAUTHORIZED"
        }
      },
      {
        "status": 503,
        "description": "O app de dados disse o que falta nele; o code vem junto (NOT_CONFIGURED, CONFIG_INCOMPLETE ou DB_UNAVAILABLE).",
        "example": {
          "error": "App de configuração do formulário: NOT_CONFIGURED",
          "code": "NOT_CONFIGURED"
        }
      },
      {
        "status": 504,
        "description": "O app de dados não respondeu no prazo.",
        "example": {
          "error": "O app de configuração do formulário não respondeu a tempo"
        }
      }
    ],
    "notes": [
      "A resposta de sucesso é repasse do app rota-dados-cxhub: campos extras passam como vieram.",
      "motivos e transportadoras_reenvio variam por origem e podem faltar; não confirmado no código o que cada origem traz.",
      "A chave responsáveis tem acento, e a chave dos itens de transportadoras_reenvio tem espaços: 'Transportadoras de Reenvio'.",
      "Erros em {error}, com code quando o app de dados mandou um.",
      "Sem header próprio: só a chave gdk_ do gateway do GoDeploy."
    ],
    "sources": [
      "cxhub/app/api/resend/data/route.ts",
      "cxhub/shared/lib/formDataApi.ts",
      "cxhub/shared/lib/fetchFormData.ts",
      "cxhub/modules/reenvios/types/resend.ts",
      "cxhub/__tests__/integration/api-resend-data.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/sheets/append",
    "tag": "Reenvio",
    "summary": "Registra o reenvio montado pela tela do CX Hub e, com automação, executa no Cosmos.",
    "description": "Recebe a solicitação já montada pela tela (data); se data.automacao vier preenchida numa marca com Cosmos e fora do modo de teste, chama POST /resend no Cosmos com o token do agente e depois entrega o caso à fila do Metabase, que é o registro (desde 2026-12-11 nenhuma linha vai à planilha da marca, e nenhuma resposta traz erro de planilha; com PLANILHAS=on, a linha volta a ser gravada depois da fila, menos na gobeaute). Antes de tudo barra duplicata do mesmo pedido e marca nas últimas 24 h (fila e raw). Com automação, antes do POST /resend, pergunta ao Cosmos se o pedido já tem reenvio criado nas últimas 24 h e não cancelado: com um, registra a solicitação com ele, sem criar outro (SUCCESS); sem conseguir saber (o Cosmos sem resposta em duas tentativas e o reenvio fora do Data Mart), não cria nem registra nada (API_ERROR), e repetir é seguro. Na apice, na yenzah e na denavita, junto do dedup, o pedido é conferido no Data Mart (ADR-018): a NF, o CD e o valor da NF de reenvio do Data Mart entram no lugar dos que vieram (o que o /api/datamart/order-context mostra), e o pedido sem NF de venda é registrado com a NF que veio e a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 era recusado com 422). testMode: true roda o dedup e a conferência mas não chama o Cosmos nem grava nada; a rota foi dimensionada para caber em 120 s. Desde 2026-12-07 a rota espera o Cosmos mais que o bot: 40 s para o dedup, a consulta do reenvio que o pedido já tem (até 8 s por tentativa) e o POST /resend; se o POST ficar sem resposta, pergunta ao Cosmos por mais 20 s se o reenvio apareceu e, achando, responde SUCCESS. O pior caso fica em ~101 s. Com a trava REGISTRAR_FALHA_DA_TELA=on (desligada por padrão; 2026-11-27), a solicitação que não deu certo também é registrada, sem execução, e a nova tentativa reaproveita o caso e a linha dela, pelo idSolicitacao ou, sem ele, pelo pedido (veja a resposta REGISTRADO_SEM_EXECUCAO). Na denavita, na gobeaute e na bncachos, com REENVIO_NO_BLING=on (desligado por padrão; 2026-12-08), o reenvio é criado no Bling pelo app bling-resender, em nome do x-usuario-email (ou do e-mail do login no gateway): a NFD de devolução e o pedido de reenvio. A NFD é pedida uma vez só por solicitação (2026-12-09), e o reenvio sai logo depois, mesmo quando o pedido da NFD fica sem resposta; nem a chamada nem o cron pedem outra. Quando sai, a resposta é SUCCESS com sentToAPI true. O reenvio que o Bling ainda não aceita porque a NFD não foi autorizada (o 202) é tentado de novo por até 25 s; depois disso, a solicitação é registrada pendente, e o cron do lote termina o reenvio em até 24 h. O que não dá para criar é registrado para a operação fazer à mão: desde 2026-12-21 (v60) o caso vai à fila Pendente, sem responsável (até a v59 ia sem status), com o motivo na nota das observações e nos Comentários Gerais da planilha.",
    "routeHeader": null,
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca em minúsculas e sem acento; escolhe a organização no Cosmos (e a planilha, com PLANILHAS=on) (comparação exata, \"Kokeshi\" dá 400).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria",
            "apice",
            "yenzah",
            "denavita",
            "gobeaute",
            "bncachos"
          ]
        },
        {
          "name": "data",
          "type": "object",
          "required": true,
          "description": "A solicitação montada pela tela (ResendSubmissionData); a rota só confere que existe, sem validar os campos."
        },
        {
          "name": "token",
          "type": "string",
          "required": "condicional",
          "description": "Token do Cosmos do agente (o credentials.token do /api/auth/login), exigido quando data.automacao está preenchida; sem ele a resposta é API_ERROR e nada é gravado."
        },
        {
          "name": "testMode",
          "type": "boolean",
          "required": false,
          "description": "Ensaio: true não chama o Cosmos nem grava nada e responde SUCCESS_TEST_MODE; se vier, tem de ser booleano (\"true\" em texto dá 400)."
        },
        {
          "name": "idSolicitacao",
          "type": "string",
          "required": false,
          "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: a nova tentativa de uma solicitação registrada sem execução manda o idSolicitacao que a resposta dela trouxe (reason REGISTRADO_SEM_EXECUCAO). O mesmo caso e a mesma linha são reescritos, e o dedup não barra esse caso. Sem o id, ou com um que não é de uma tentativa sem execução deste pedido, vale o caso mais recente do pedido nas últimas 24 h, se ele for sem execução (2026-12-07: o formulário novo deixava uma linha morta por tentativa); sem ele, vale o dedup de sempre. Com a trava desligada, nem é lido. Se vier, tem de ser texto (outro tipo dá 400)."
        },
        {
          "name": "travaChargeback",
          "type": "boolean",
          "required": false,
          "description": "Ligada por padrão desde 2026-12-30 (até ali, só com true): pedido com chargeback não tem reenvio nem reembolso. Só o false (booleano) a desliga, para o pedido que o time de chargeback liberou, e o registro leva a nota [TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE <quem pediu>] nas observações. Depois de o dedup (DUPLICATE_RESEND responde antes) e antes de qualquer gravação (fila, planilha, Cosmos), confere no Data Mart se a operadora do cartão abriu chargeback para o pedido (qualquer motivo e situação, na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca) e, com um, responde CHARGEBACK_EXISTS sem gravar nada, nem com a trava REGISTRAR_FALHA_DA_TELA. Vale também no modo de teste. Só nas marcas que estão no Data Mart: as 9 Gobeaute e a bncachos (na gobeaute não roda). Com o Data Mart fora ou sem resposta em 3 s, não barra: registra, com a nota [CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA] nas observações. (com travaChargebackEstrita true, não registra). O dossiê do Pagar.me sem o número da loja, quase todos anteriores a 25/11/2026, não é achado."
        },
        {
          "name": "travaChargebackEstrita",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-30; para as chamadas automáticas): quando a trava do chargeback não consegue conferir (Data Mart fora, sem resposta em 3 s ou número do pedido ilegível), responde CHARGEBACK_NOT_CHECKED com retryable true e não grava nada, em vez de registrar com a nota. Na gobeaute, que não está no Data Mart, não tem efeito. Com travaChargeback false, a trava não roda e este campo é ignorado."
        },
        {
          "name": "esperaDeSaldo",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-15; \"true\" em texto vale como ausente), e só no reenvio que o Cosmos executaria (as 6 marcas do Cosmos, com automação): quando o Cosmos recusa o reenvio por SKU sem saldo (HTTP 422), a solicitação não volta OUT_OF_STOCK. Ela é registrada (na fila e, com PLANILHAS=on, na planilha) como \"Esperando Cosmos liberar saldo\" (status_execucao Pendente, responsável CX Hub, o SKU no motivo_atraso), e a resposta é WAITING_STOCK com o idSolicitacao. O cron do lote tenta de novo sozinho até 3 vezes, de 6 em 6 h (estoque novo leva até 12 h para chegar ao Cosmos), e antes de cada tentativa confere se o pedido já tem reenvio no Cosmos (um feito à mão, por exemplo), para não criar outro. Achou o reenvio, ou o Cosmos o criou: o caso fica Realizado (Pendente com Automação, como todo reenvio do Cosmos). A 3ª tentativa ainda sem saldo deixa o caso Pendente com \"Sem saldo no Cosmos depois de 3 tentativas\" no motivo_atraso, para a operação conferir; outra recusa do Cosmos o faz Cancelado. Com ERP_DO_COSMOS=on, o pedido que já tem um reenvio travado sem saldo no ERP também responde WAITING_STOCK, sem registrar nada (o Cosmos tenta de novo a cada 3 h). ESPERA_DE_SALDO=off desliga sem deploy (volta o OUT_OF_STOCK). Quem não manda segue como antes: OUT_OF_STOCK, nada registrado."
        },
        {
          "name": "data.timestamp",
          "type": "string",
          "required": false,
          "description": "Aceito e ignorado: o carimbo da linha é gerado no servidor, no fuso de São Paulo."
        },
        {
          "name": "data.dataSolicitacao",
          "type": "string",
          "required": false,
          "description": "Data da solicitação (dd/mm/aaaa). Só a planilha a gravava (com PLANILHAS=on): desligadas, o caso leva o instante do registro (criado_em)."
        },
        {
          "name": "data.data_criacao",
          "type": "string",
          "required": false,
          "description": "Data de criação do pedido (dd/mm/aaaa), vai à fila como data do pedido."
        },
        {
          "name": "data.tipoSolicitacao",
          "type": "string",
          "required": false,
          "description": "Tipo de solicitação; \"Reenvio\" ou \"Cashback\" vão à fila; outro valor fica de fora dela (e vai só à planilha, com PLANILHAS=on).",
          "enum": [
            "Reenvio",
            "Cashback"
          ]
        },
        {
          "name": "data.responsavel",
          "type": "string",
          "required": false,
          "description": "Agente responsável, gravado na fila (e na planilha, com PLANILHAS=on)."
        },
        {
          "name": "data.origemReclamacao",
          "type": "string",
          "required": false,
          "description": "Origem da reclamação (ex.: \"Chat Atendimento\")."
        },
        {
          "name": "data.idAtendimento",
          "type": "string",
          "required": false,
          "description": "ID do atendimento, gravado na fila (e na planilha, com PLANILHAS=on)."
        },
        {
          "name": "data.cdOrigem",
          "type": "string",
          "required": false,
          "description": "CD de origem do pedido. Na apice, na yenzah e na denavita vale o do Data Mart (CD ES, CD RJ ou CD MG); o que veio só fica quando o Data Mart não respondeu."
        },
        {
          "name": "data.nomeCliente",
          "type": "string",
          "required": false,
          "description": "Nome da cliente; vai ao Cosmos (com a automação) e à planilha (com PLANILHAS=on), nunca à fila. Com as planilhas desligadas (o padrão desde 2026-12-11), o reenvio sem automação não o guarda."
        },
        {
          "name": "data.telefoneCliente",
          "type": "string",
          "required": false,
          "description": "Telefone da cliente; vai ao Cosmos (com a automação, só dígitos e +) e à planilha (com PLANILHAS=on), nunca à fila. Com as planilhas desligadas, o reenvio sem automação não o guarda."
        },
        {
          "name": "data.enderecoCliente",
          "type": "string",
          "required": false,
          "description": "Endereço de entrega em uma linha. Vai à planilha (com PLANILHAS=on), nunca à fila. Na Ápice, sem o `data.enderecoEntrega`, é guardado cifrado neste app por 60 dias (inteiro no `logradouro`), com o CEP; nas outras marcas, com as planilhas desligadas (o padrão desde 2026-12-11), não fica no registro."
        },
        {
          "name": "data.enderecoEntrega",
          "type": "object",
          "required": false,
          "description": "O mesmo endereço em partes (2026-12-24): `logradouro`, `numero`, `complemento`, `bairro` e `cidade`, todos texto. Só a Ápice o usa: fica cifrado neste app por 60 dias, com o CEP, e volta no `cliente` do `GET /api/backoffice/solicitacoes/{chave}`, para os robôs que executam o reenvio. Nunca vai à fila nem ao Metabase. Fora do formato, não recusa o registro."
        },
        {
          "name": "data.cep",
          "type": "string",
          "required": false,
          "description": "CEP do endereço de entrega. Vai à planilha (com PLANILHAS=on), nunca à fila: com as planilhas desligadas, não fica no registro."
        },
        {
          "name": "data.estado",
          "type": "string",
          "required": false,
          "description": "UF do endereço de entrega, gravada na fila (e na planilha, com PLANILHAS=on)."
        },
        {
          "name": "data.numeroPedido",
          "type": "string",
          "required": true,
          "description": "Número do pedido (ex.: SH1029384KS, #SHOPIFY220183 ou o da Gocreators, GC104306BB, que vai inteiro); a rota não valida, mas o dedup usa e a fila recusa o caso sem ele (SHEETS_ERROR/RECORD_UNAVAILABLE). O dedup compara os dígitos e o lado: o GC104306BB e o #104306 são pedidos diferentes, e um não barra o outro."
        },
        {
          "name": "data.numeroNF",
          "type": "string",
          "required": false,
          "description": "Número da nota fiscal. Na apice, na yenzah e na denavita vale a NF de venda do Data Mart ou, sem ela, a do metacampo custom.nf_numero da Shopify (yenzah) ou a da Intelipost ao vivo; a que veio e difere só vai para o log, e fica quando a NF não dá para conferir (o Data Mart, a Shopify ou a Intelipost ao vivo não responderam, a NF já emitida ainda não chegou ao Data Mart, ou o Tiny só tem o pedido cancelado) e quando o pedido não tem NF de venda (aí com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO]; até 2026-12-17 era recusado com 422). Pode vir vazia: a NF nunca impede o registro. Nas 6 marcas do Cosmos, a NF que vier vazia, \"-\" ou \"na\" (o pedido do Cosmos V3 chega sem ela) é trocada pela da primeira remessa da Intelipost no Data Mart ou, sem ela, pela do metacampo da Shopify ou pela da Intelipost ao vivo, sem os zeros à esquerda; sem nenhuma, fica a que veio."
        },
        {
          "name": "data.chaveNF",
          "type": "string",
          "required": false,
          "description": "Chave de acesso da nota fiscal."
        },
        {
          "name": "data.cosmosId",
          "type": "string",
          "required": "condicional",
          "description": "ID interno do pedido no Cosmos, exigido quando data.automacao está preenchida."
        },
        {
          "name": "data.produtoComProblema",
          "type": "string",
          "required": false,
          "description": "SKUs com problema, separados por ponto e vírgula."
        },
        {
          "name": "data.produtoReenviar",
          "type": "string",
          "required": false,
          "description": "Itens a reenviar no formato \"SKU - qtd\", separados por ponto e vírgula (texto da linha; quem define a remessa é data.apiData)."
        },
        {
          "name": "data.loteProduto",
          "type": "string",
          "required": false,
          "description": "Lote do produto."
        },
        {
          "name": "data.problemaProduto",
          "type": "string",
          "required": false,
          "description": "Problema do produto; com automação, é também o motivo enviado ao Cosmos."
        },
        {
          "name": "data.transportadoraOriginal",
          "type": "string",
          "required": false,
          "description": "Transportadora do pedido original."
        },
        {
          "name": "data.transportadoraReenvio",
          "type": "string",
          "required": false,
          "description": "Transportadora escolhida para o reenvio (texto da linha)."
        },
        {
          "name": "data.devolucao",
          "type": "string",
          "required": false,
          "description": "Se o pedido volta para a operação.",
          "enum": [
            "Sim",
            "Não"
          ]
        },
        {
          "name": "data.ticketTransportadora",
          "type": "string",
          "required": false,
          "description": "ID do ticket aberto com a transportadora."
        },
        {
          "name": "data.statusPedido",
          "type": "string",
          "required": false,
          "description": "Status do pedido (ex.: \"Produto avariado/extraviado\")."
        },
        {
          "name": "data.ReenvioCompleto",
          "type": "string",
          "required": false,
          "description": "Se o reenvio é do pedido inteiro.",
          "enum": [
            "Sim",
            "Não"
          ]
        },
        {
          "name": "data.valorReenvio",
          "type": "string",
          "required": false,
          "description": "Valor do reenvio no formato 1234,56; vai à fila (o valor do caso) e, com PLANILHAS=on, como número à planilha (fora desse formato a célula fica vazia). Na apice, na yenzah e na denavita o servidor o calcula pelos itens originais do reenvio: o pedido completo vale o total da NF; o parcial, os itens com desconto e frete proporcionais. Sem como calcular, fica em branco. Com PLANILHAS=on, na apice e na yenzah ele vai também para a coluna da operação \"Valor da NF de reenvio (R$)\"."
        },
        {
          "name": "data.status",
          "type": "string",
          "required": false,
          "description": "\"Realizado\" quando há automação, vazio quando não há."
        },
        {
          "name": "data.codNfd",
          "type": "string",
          "required": false,
          "description": "\"Pendente\" quando há automação, vazio quando não há."
        },
        {
          "name": "data.automacao",
          "type": "string",
          "required": "condicional",
          "description": "Texto não vazio (a tela manda \"Automação\") liga a execução no Cosmos nas marcas com Cosmos; vazio só registra."
        },
        {
          "name": "data.erp",
          "type": "string",
          "required": false,
          "description": "ERP do pedido quando há automação (\"Protheus\" ou, na Rituária vinda da Shopify, \"Bling\"); vazio quando não há."
        },
        {
          "name": "data.comentarios",
          "type": "string",
          "required": false,
          "description": "Comentários gerais; vão à fila só cifrados (observacoes_cifradas, AES-256-GCM com a CIFRA_CASO_KEY), e a tela do backoffice-hub os mostra decifrados. Sem a chave da cifra no app, ficam fora da fila (e, com PLANILHAS=on, só na planilha); o que passa de ~14,9 mil bytes é cortado na fila. Na apice, na yenzah e na denavita, o que não deu para conferir no Data Mart ganha uma nota na frente com o motivo, como [CD/NF/VALOR NÃO CONFERIDOS: DATA MART SEM RESPOSTA], [NF NÃO CONFERIDA: AINDA FORA DO DATA MART] ou [CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY]."
        },
        {
          "name": "data.fotoAvaria",
          "type": "boolean",
          "required": false,
          "description": "Com o motivo \"Avaria informada pelo cliente\": true quando o cliente mandou foto da caixa ou do produto, false quando não mandou. Vai à fila do Metabase como foto_avaria (a coluna da gold, para o controle de ressarcimento); nunca à planilha. Opcional: sem ele, ou com um valor que não é booleano, o caso vai sem o campo."
        },
        {
          "name": "data.itensOriginaisReenviados",
          "type": "array",
          "required": false,
          "description": "Só na apice, na yenzah e na denavita (ADR-018): os itens do pedido que vão no reenvio, como foram marcados (o kit ou o componente), antes da troca e sem os mimos. É a base do valor da NF de reenvio: o substituto herda o preço do item que substitui, e o mimo não entra. Sem a lista, o servidor lê data.produtoReenviar quando os comentários não têm mimo nem troca; quando têm, o valor fica em branco."
        },
        {
          "name": "data.itensOriginaisReenviados[].sku",
          "type": "string",
          "required": "condicional",
          "description": "SKU do item no pedido original (o do kit, se o kit inteiro vai)."
        },
        {
          "name": "data.itensOriginaisReenviados[].quantidade",
          "type": "number",
          "required": "condicional",
          "description": "Unidades reenviadas; item com quantidade que não é número maior que zero fica de fora."
        },
        {
          "name": "data.apiData",
          "type": "object",
          "required": "condicional",
          "description": "Corpo do reenvio no Cosmos, exigido quando data.automacao está preenchida (sem ele: API_ERROR e nada gravado)."
        },
        {
          "name": "data.apiData.carrierId",
          "type": "integer",
          "required": "condicional",
          "description": "ID da transportadora no Cosmos."
        },
        {
          "name": "data.apiData.carrierServiceName",
          "type": "string",
          "required": "condicional",
          "description": "Nome do serviço da transportadora no Cosmos (vai como service_name do endereço)."
        },
        {
          "name": "data.apiData.shippingCost",
          "type": "string",
          "required": "condicional",
          "description": "Frete do pedido original (ex.: \"15.00\")."
        },
        {
          "name": "data.apiData.discountAmount",
          "type": "string",
          "required": "condicional",
          "description": "Desconto proporcional dos itens reenviados (ex.: \"0.00\")."
        },
        {
          "name": "data.apiData.resendProducts[].product_id",
          "type": "integer",
          "required": "condicional",
          "description": "ID do produto no Cosmos."
        },
        {
          "name": "data.apiData.resendProducts[].quantity",
          "type": "integer",
          "required": "condicional",
          "description": "Quantidade a reenviar."
        },
        {
          "name": "data.apiData.resendProducts[].unit_price",
          "type": "string",
          "required": "condicional",
          "description": "Preço unitário enviado ao Cosmos (ex.: \"50\")."
        },
        {
          "name": "data.apiData.shippingAddress.street",
          "type": "string",
          "required": "condicional",
          "description": "Logradouro de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.number",
          "type": "string",
          "required": "condicional",
          "description": "Número de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.complement",
          "type": "string",
          "required": false,
          "description": "Complemento de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.neighborhood",
          "type": "string",
          "required": "condicional",
          "description": "Bairro de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.city",
          "type": "string",
          "required": "condicional",
          "description": "Cidade de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.state",
          "type": "string",
          "required": "condicional",
          "description": "UF de entrega."
        },
        {
          "name": "data.apiData.shippingAddress.postal_code",
          "type": "string",
          "required": "condicional",
          "description": "CEP de entrega."
        }
      ],
      "example": {
        "brand": "kokeshi",
        "token": "TOKEN_DO_COSMOS_DO_LOGIN",
        "data": {
          "timestamp": "10/11/2026, 14:32:05",
          "dataSolicitacao": "10/11/2026",
          "data_criacao": "02/11/2026",
          "tipoSolicitacao": "Reenvio",
          "responsavel": "Ana Exemplo",
          "origemReclamacao": "Chat Atendimento",
          "idAtendimento": "TKT-48213",
          "cdOrigem": "SP",
          "nomeCliente": "Cliente Exemplo",
          "telefoneCliente": "(11) 90000-0000",
          "enderecoCliente": "Rua Exemplo, 100, Apto 12, Centro, Campinas/SP",
          "cep": "13010-000",
          "estado": "SP",
          "numeroPedido": "SH1029384KS",
          "numeroNF": "123456",
          "chaveNF": "35261112345678000190550010001234561000012345",
          "cosmosId": "987654",
          "produtoComProblema": "KS01002",
          "produtoReenviar": "KS01002 - 1",
          "loteProduto": "L2611",
          "problemaProduto": "Extravio confirmado pela transportadora",
          "transportadoraOriginal": "PAC",
          "transportadoraReenvio": "PAC",
          "devolucao": "Não",
          "ticketTransportadora": "",
          "statusPedido": "Produto avariado/extraviado",
          "ReenvioCompleto": "Sim",
          "valorReenvio": "65,00",
          "status": "Realizado",
          "codNfd": "Pendente",
          "automacao": "Automação",
          "erp": "Protheus",
          "comentarios": "",
          "apiData": {
            "carrierId": 161,
            "carrierServiceName": "PAC",
            "shippingCost": "15.00",
            "discountAmount": "0.00",
            "resendProducts": [
              {
                "product_id": 101,
                "quantity": 1,
                "unit_price": "50"
              }
            ],
            "shippingAddress": {
              "street": "Rua Exemplo",
              "number": "100",
              "complement": "Apto 12",
              "neighborhood": "Centro",
              "city": "Campinas",
              "state": "SP",
              "postal_code": "13010-000"
            }
          }
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o Cosmos criou o reenvio (ou o pedido já tinha um das últimas 24 h, e nenhum outro foi criado), ou, na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, o bling-resender o criou no Bling (ou outra solicitação do mesmo pedido já o tinha criado nas 24 h); o caso entrou na fila do Metabase (e a linha na planilha, com PLANILHAS=on; nas 6 marcas do Cosmos, a linha que entra Realizado traz a Data de Execução do dia, desde 14/12/2026); não repita (repetir despacharia outra caixa).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação; decida por ele, não pelo status HTTP.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase em português para exibir à pessoa. Quando o pedido já tinha reenvio no Cosmos, começa por \"O reenvio <SH…-R-n> já estava no Cosmos (nenhum outro foi criado).\", e as observações do caso levam na frente a nota [REENVIO JÁ EXISTIA NO COSMOS: <SH…-R-n>]. Com o Bling, começa por \"O reenvio <#n-R-1> foi criado no Bling, com a NFD de devolução.\" (sem a NFD confirmada, \"O reenvio <#n-R-1> foi criado no Bling (a NFD de devolução foi pedida ao Bling uma vez, sem confirmação: confira no Bling).\") ou, quando outra solicitação do pedido já o tinha criado, \"O reenvio … deste pedido já tinha sido criado no Bling (nenhum outro foi criado).\""
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true: o reenvio está no Cosmos ou no Bling (criado agora ou já existente)."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase, para acompanhar o registro."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": true,
          "idSolicitacao": "3f1c9a2e-7b4d-4e8a-9c1f-2a6b8d0e5f71"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_SHEETS_ONLY (o nome ficou do tempo da planilha; desde 2026-12-11 o registro é só a fila, ou também a planilha com PLANILHAS=on): registrado sem executar no Cosmos (data.automacao vazia ou marca sem Cosmos); não repita. Na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, é também o reenvio que ficou pendente no Bling (a mensagem diz que o CX Hub tenta sozinho por até 24 h e pede para não criar à mão) e o que não foi criado no Bling (a mensagem diz o motivo e que a operação faz à mão). Na apice, o caso nasce Pendente, com o \"Grok Bot\" de responsável da execução (2026-12-22; veja as notas).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_SHEETS_ONLY"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase em português para exibir à pessoa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: nada foi enviado ao Cosmos."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase."
          }
        ],
        "example": {
          "code": "SUCCESS_SHEETS_ONLY",
          "message": "Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": false,
          "idSolicitacao": "6a2d8e1f-4c3b-4a7e-8f90-1b2c3d4e5f60"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_SHEETS_ONLY com reason CARRIER_DISABLED (desde 08/12/2026): o reenvio pedia a automação num serviço de transportadora desativado: a DiasLog SP (EXPRESSO_DIASLOG_SP ou NORMAL_DIASLOG_SP, desde 08/12/2026: o CD SP fechou em 03/2026) e a Loggi (EXPRESSO_LOGGI_STANDARD ou NORMAL_LOGGI_STANDARD, desde 23/12/2026: não coleta mais na Estoca). Nas 6 marcas do Cosmos, o Cosmos não recebe o reenvio: ele é registrado sem automação, com o motivo no message e nas observações do caso ([CXHub] … (EXPRESSO_DIASLOG_SP barrado)). Quem trata o caso cria o reenvio à mão por outra transportadora; não repita igual, porque o dedup de 24 h devolveria DUPLICATE_RESEND.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_SHEETS_ONLY"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Começa pelo motivo (\"DiasLog SP desativada (CD SP fechado em 03/2026): escolha outra transportadora — registrado sem automação.\") e segue com a frase do registro."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: nada foi enviado ao Cosmos."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Sempre CARRIER_DISABLED.",
            "enum": [
              "CARRIER_DISABLED"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS_SHEETS_ONLY",
          "message": "DiasLog SP desativada (CD SP fechado em 03/2026): escolha outra transportadora — registrado sem automação. Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": false,
          "idSolicitacao": "9b4e2c7a-1d3f-4b6e-8a2c-5f7d9e0b1c34",
          "reason": "CARRIER_DISABLED"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_TEST_MODE: ensaio com testMode true; o dedup rodou, mas nada foi enviado ao Cosmos nem gravado; pode repetir à vontade.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_TEST_MODE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase em português para exibir à pessoa. Com o serviço desativado, começa pelo motivo e \"seria registrado sem automação\"."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": false,
            "description": "CARRIER_DISABLED quando o reenvio pedia um serviço desativado (a DiasLog SP ou a Loggi): fora do ensaio, ele seria registrado sem automação.",
            "enum": [
              "CARRIER_DISABLED"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS_TEST_MODE",
          "message": "Solicitação de TESTE: nada foi registrado e nenhum reenvio foi executado.",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "DUPLICATE_RESEND: já existe reenvio não cancelado do mesmo pedido e marca nas últimas 24 h (também no modo de teste); nada novo foi registrado nem enviado; não repita. Na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, é também a solicitação que chega enquanto outra do mesmo pedido está criando o reenvio no Bling (a mensagem pede para conferir em alguns minutos).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "DUPLICATE_RESEND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu e quando (hora de São Paulo)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "DUPLICATE_RESEND",
          "message": "Já existe um reenvio para o pedido SH1029384KS feito por Ana Exemplo em 10/11/2026 09:15:42",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_EXISTS (2026-12-04; desde 2026-12-30, em toda chamada sem travaChargeback false): o pedido tem chargeback na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca; o dinheiro volta à cliente pela contestação. Vem depois do DUPLICATE_RESEND, também no modo de teste; nada foi registrado nem enviado ao Cosmos; não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_EXISTS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, a operadora, o motivo e a data de entrada do chargeback (no do dossiê, que não tem o motivo, a data do dossiê) e que nada foi registrado."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "CHARGEBACK_EXISTS",
          "message": "O pedido SH1029384KS tem chargeback na Rede (Mercadoria com defeito, aberto em 23/11/2026): o dinheiro volta à cliente pela contestação. Nada foi registrado.",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_NOT_CHECKED (só com travaChargebackEstrita true, 2026-12-30): não deu para conferir o chargeback do pedido (Data Mart fora, sem resposta em 3 s ou número ilegível). Vem no lugar do CHARGEBACK_EXISTS, na mesma ordem; nada foi registrado nem enviado ao Cosmos por esta chamada; pode repetir em alguns minutos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_NOT_CHECKED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido e que nada foi registrado."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "retryable",
            "type": "boolean",
            "required": true,
            "description": "Sempre true: repetir é seguro."
          }
        ],
        "example": {
          "code": "CHARGEBACK_NOT_CHECKED",
          "message": "Não deu para conferir se o pedido SH1029384KS tem chargeback. Nada foi registrado: tente de novo em alguns minutos.",
          "retryable": true,
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "OUT_OF_STOCK: falta de saldo, para quem não manda esperaDeSaldo true (com ele, a resposta é WAITING_STOCK, a não ser com ESPERA_DE_SALDO=off). O Cosmos recusou com HTTP 422 por SKU sem saldo ou, com ERP_DO_COSMOS=on (2026-12-15), o pedido já tem um reenvio criado no Cosmos e travado sem saldo no ERP, de qualquer idade (o message diz qual, e que o Cosmos tenta de novo a cada 3 h). Nada foi registrado, nem na fila nem na planilha, também com a trava REGISTRAR_FALHA_DA_TELA (decisão de 2026-12-15: sem saldo não vai à planilha nem ao Metabase); pode repetir depois de ajustar os itens ou o estoque.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "OUT_OF_STOCK"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o SKU sem saldo."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "OUT_OF_STOCK",
          "message": "Não foi possível reenviar: o SKU KS01002 está sem saldo no Cosmos. Verifique o estoque ou solicite reenvio manual.",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "WAITING_STOCK (2026-12-15, só com esperaDeSaldo true): falta de saldo, e o reenvio espera. Com idSolicitacao, o Cosmos recusou por SKU sem saldo e a solicitação foi registrada como \"Esperando Cosmos liberar saldo\": o CX Hub tenta de novo sozinho 3 vezes em até 18 h, conferindo antes de cada tentativa se o reenvio já existe no Cosmos. Sem idSolicitacao (só com ERP_DO_COSMOS=on), o pedido já tem um reenvio criado no Cosmos e travado sem saldo no ERP: nada foi registrado, e o Cosmos tenta de novo a cada 3 h. Nos dois casos, não repita a solicitação.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "WAITING_STOCK"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o SKU sem saldo e o que acontece: o registro e as 3 tentativas, ou o reenvio travado que o Cosmos vai tentar de novo."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: o reenvio ainda não foi criado."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": "condicional",
            "description": "O id do caso registrado em espera. Ausente quando nada foi registrado (o reenvio travado sem saldo no ERP)."
          },
          {
            "name": "statusRegistrado",
            "type": "string",
            "required": "condicional",
            "description": "\"Esperando Cosmos liberar saldo\", quando o caso foi registrado."
          }
        ],
        "example": {
          "code": "WAITING_STOCK",
          "message": "O SKU KS01002 está sem saldo no Cosmos agora. O reenvio foi registrado como \"Esperando Cosmos liberar saldo\", e o CX Hub tenta de novo sozinho 3 vezes em até 18 h (estoque novo leva até 12 h para chegar ao Cosmos). Não repita a solicitação.",
          "sentToAPI": false,
          "idSolicitacao": "3b8e2d1c-5a4f-4e6b-9c7d-2f1a0b9c8d7e",
          "statusRegistrado": "Esperando Cosmos liberar saldo"
        }
      },
      {
        "status": 200,
        "description": "API_ERROR: o Cosmos recusou, não respondeu, o prazo acabou antes da chamada, faltou dado da automação (token, apiData, cosmosId), faltou dado de entrega que o ERP do Cosmos exige (2026-12-15: o nome, o telefone com DDD, a rua, a cidade e a UF, ou o CEP; sem eles o reenvio nascia travado, sem NF), não deu para conferir se o pedido já tem reenvio ou, com ERP_DO_COSMOS=on (2026-12-15), o pedido já tem um reenvio criado no Cosmos e travado no ERP por outro motivo que não a falta de saldo (essa responde OUT_OF_STOCK), de qualquer idade (nenhum outro é criado: peça ao Cosmos para destravar ou cancelar o travado); nada foi registrado; repita só depois de corrigir. Quando o message diz que o reenvio PODE ter sido criado (a tela já perguntou ao Cosmos por 20 s depois do POST sem resposta, sem achar o reenvio), repetir é seguro: a nova chamada acha o reenvio no Cosmos e só o registra.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "API_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma de: \"O Cosmos recusou o reenvio: <erro>\", \"Ocorreu um erro ao se conectar ao servidor do Cosmos.\", \"O Cosmos não respondeu — o reenvio PODE ter sido criado. Confira no Cosmos antes de repetir.\", \"O tempo acabou antes de chamar o Cosmos — o reenvio não foi enviado.\", \"Os dados da automação estão incompletos — o reenvio não foi enviado ao Cosmos.\" , \"Falta <dado>: o Cosmos criaria o reenvio, mas o ERP dele o recusaria sem isso (ficaria travado, sem NF). Preencha e envie de novo. Nenhum reenvio foi criado.\", \"Não deu para conferir no Cosmos se o pedido já tem reenvio (<motivo>). Nenhum reenvio foi criado e nada foi registrado: tente de novo em alguns instantes.\" ou, com ERP_DO_COSMOS=on, \"O pedido já tem o reenvio <SH…-R-n>, criado no Cosmos e travado no ERP (<motivo>). Nenhum outro foi criado: um segundo sairia junto quando o primeiro fosse destravado. Peça ao Cosmos para destravar o <SH…-R-n> ou cancelá-lo; cancelado, peça de novo.\" (sem o motivo quando a leitura dele não respondeu)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false (mesmo quando o Cosmos não respondeu e a remessa pode ter saído)."
          }
        ],
        "example": {
          "code": "API_ERROR",
          "message": "O Cosmos recusou o reenvio: Transportadora inválida",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "SHEETS_ERROR com reason RECORD_UNAVAILABLE: a fila do Metabase recusou o caso, então nada foi registrado (o nome do code ficou do tempo da planilha: é a fila; só com PLANILHAS=on e a trava REGISTRAR_FALHA_DA_TELA a linha vai à planilha e a resposta é ROW_UNCERTAIN); com sentToAPI false pode repetir, com sentToAPI true o reenvio já está no Cosmos e repetir só o registraria (nenhum outro é criado).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz se o Cosmos já processou e o motivo da fila."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio já foi criado no Cosmos antes da recusa da fila."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro com certeza não feito.",
            "enum": [
              "RECORD_UNAVAILABLE"
            ]
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Houve um erro ao registrar o reenvio (a fila respondeu HTTP 400 INVALID_REQUEST). Tente novamente.",
          "sentToAPI": false,
          "reason": "RECORD_UNAVAILABLE"
        }
      },
      {
        "status": 200,
        "description": "SHEETS_ERROR com reason ROW_UNCERTAIN: a entrada do caso na fila do Metabase não foi confirmada (pode ter entrado); vem com o idSolicitacao, e a Central de Tickets trata como enviado; não repita. Com PLANILHAS=on, a linha também entrou na planilha ou, com a trava REGISTRAR_FALHA_DA_TELA, a fila recusou e a linha ficou como o único registro.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que foi gravado e pede para não repetir."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio foi criado no Cosmos."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro incerto.",
            "enum": [
              "ROW_UNCERTAIN"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso, para o suporte conferir."
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "O reenvio foi processado com sucesso no Cosmos, mas não deu para confirmar a entrada da solicitação na fila do Metabase (a fila respondeu HTTP 502). NÃO repita a solicitação: confira na lista de reenvios em alguns minutos ou avise o suporte.",
          "sentToAPI": true,
          "reason": "ROW_UNCERTAIN",
          "idSolicitacao": "3f1c9a2e-7b4d-4e8a-9c1f-2a6b8d0e5f71"
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SHEETS_ERROR com reason SHEET_WRITE_FAILED: o caso entrou (ou pode ter entrado) na fila do Metabase, mas a linha não chegou à planilha ou entrou sem as fórmulas; o suporte é avisado; não repita. Desde a v56, a linha que não chegou fica guardada e o cron do lote a grava sozinho (por até 3 dias): a mensagem diz \"a linha da planilha ficou para daqui a pouco\", o GET /api/planilha/linha com o idSolicitacao diz quando ela entrou, e o suporte só é avisado se o CX Hub desistir. A fila incerta guarda a linha; a recusada, não.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que foi gravado e termina com \"NÃO repita a solicitação.\"."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio foi criado no Cosmos."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Só a planilha falhou.",
            "enum": [
              "SHEET_WRITE_FAILED"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase."
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "O reenvio foi processado com sucesso no Cosmos e a solicitação entrou na fila do Metabase, mas a planilha não foi atualizada. NÃO repita a solicitação.",
          "sentToAPI": true,
          "reason": "SHEET_WRITE_FAILED",
          "idSolicitacao": "3f1c9a2e-7b4d-4e8a-9c1f-2a6b8d0e5f71"
        }
      },
      {
        "status": 200,
        "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: numa das 6 marcas do Cosmos, a solicitação não deu certo (o dedup do Cosmos sem resposta, o Cosmos recusou por outro motivo que não a falta de saldo ou não respondeu depois do POST, o reenvio anterior travado no ERP por outro motivo, o dedup fora do ar) e foi registrada sem execução. A falta de saldo nunca é registrada (2026-12-15): volta o OUT_OF_STOCK de antes, sem nada gravado. Nas marcas sem Cosmos, quem executa o reenvio é a operação, e a falha volta sem registro, como sem a trava (2026-12-07). O code, o message e o status HTTP são os de antes (200; 503 no dedup fora do ar); vêm a mais o reason, o idSolicitacao e o statusRegistrado. A nova tentativa reescreve o mesmo caso e a mesma linha: pelo idSolicitacao no corpo ou, sem ele, pelo pedido (o caso sem execução mais recente dele nas últimas 24 h).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "O de antes: o que a tela já conhece.",
            "enum": [
              "API_ERROR",
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O texto de antes (inclusive o \"Nenhum reenvio foi criado e nada foi registrado\", que a Central usa para oferecer o envio de novo)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "A solicitação foi registrada sem execução.",
            "enum": [
              "REGISTRADO_SEM_EXECUCAO"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O caso registrado: é o que a nova tentativa manda de volta no corpo."
          },
          {
            "name": "statusRegistrado",
            "type": "string",
            "required": true,
            "description": "O status que a linha recebeu, para a tela mostrar: \"Reenvio não realizado (erro de comunicação com o Cosmos)\", \"Reenvio a conferir no Cosmos (sem resposta depois do envio)\", \"Reenvio não realizado (Cosmos recusou: HTTP n)\", \"Reenvio não realizado (dados da automação incompletos)\", \"Reenvio não realizado (o <SH…-R-n> está travado no Cosmos)\" (ERP_DO_COSMOS=on, fora a falta de saldo) ou \"Reenvio não realizado (erro de comunicação com o registro)\"."
          }
        ],
        "example": {
          "code": "API_ERROR",
          "message": "O Cosmos não respondeu — o reenvio PODE ter sido criado. Confira no Cosmos antes de repetir.",
          "sentToAPI": false,
          "idSolicitacao": "3f1c9a2e-7b4d-4e8a-9c1f-2a6b8d0e5f71",
          "reason": "REGISTRADO_SEM_EXECUCAO",
          "statusRegistrado": "Reenvio a conferir no Cosmos (sem resposta depois do envio)"
        }
      },
      {
        "status": 400,
        "description": "Corpo sem brand ou data, marca fora da lista, testMode não booleano ou idSolicitacao que não é texto; nada é feito; corrija e reenvie.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Missing brand or data\", \"Invalid brand: <marca>\" ou \"Invalid testMode: expected boolean\"."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Invalid brand: Kokeshi",
          "sentToAPI": false
        }
      },
      {
        "status": 500,
        "description": "Exceção não tratada, inclusive corpo que não é JSON válido; pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema.",
          "sentToAPI": false
        }
      },
      {
        "status": 502,
        "description": "Salvaguarda do modo de teste: testMode true recebeu resposta de fluxo real (SUCCESS ou sentToAPI true); um reenvio pode ter sido executado; não repita e avise o time.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Modo de teste violado.",
            "enum": [
              "TEST_MODE_VIOLATION"
            ]
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O modo de teste foi ignorado pelo fluxo: a resposta indica reenvio real. Um reenvio pode ter sido executado — avise o time antes de repetir.",
          "sentToAPI": false,
          "reason": "TEST_MODE_VIOLATION"
        }
      },
      {
        "status": 503,
        "description": "Fila sem configuração no ambiente (ou, com PLANILHAS=on, a planilha) (fora do modo de teste), ou o dedup não conseguiu ler a fila (com o Data Mart fora, o dedup decide só pela fila e não recusa); nada foi registrado nem enviado; pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que falta (\"Não foi possível registrar a solicitação (<o que falta>) — nada foi registrado nem reenviado.\") ou que o dedup falhou."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro com certeza não feito.",
            "enum": [
              "RECORD_UNAVAILABLE"
            ]
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar as solicitações recentes — nada foi registrado nem reenviado. Tente novamente.",
          "sentToAPI": false,
          "reason": "RECORD_UNAVAILABLE"
        }
      }
    ],
    "notes": [
      "Decida pelo code (e pelo reason) do corpo, não pelo status HTTP: DUPLICATE_RESEND, OUT_OF_STOCK, API_ERROR e SHEETS_ERROR chegam como 200.",
      "A rota não confere credencial própria: o token do Cosmos vai no corpo (token), e o header x-cosmos-token não é lido aqui.",
      "Ordem do processamento: configuração → dedup de 24 h (só pela fila com o Data Mart fora, 2026-12-01; com a conferência no Data Mart junto, na apice, na yenzah e na denavita, a busca da NF que não veio e a do reenvio que o pedido já tem, nas do Cosmos) → o chargeback do pedido, sem travaChargeback false (CHARGEBACK_EXISTS ou, com travaChargebackEstrita true, CHARGEBACK_NOT_CHECKED) → a troca do SKU antigo pelo atual e a conferência do nome, do telefone e do endereço de entrega (2026-12-15) → POST /resend no Cosmos, só sem reenvio anterior (na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, o reenvio no Bling) → fila do Metabase (→ planilha, só com PLANILHAS=on); recusa ou silêncio do Cosmos voltam sem registro nenhum (diferente do /api/reenvio/bot, que garante o registro), a não ser com a trava REGISTRAR_FALHA_DA_TELA ou, na falta de saldo, com esperaDeSaldo true (WAITING_STOCK).",
      "A troca do SKU antigo pelo atual (2026-12-15, a pedido do Cosmos): quando a marca renomeia o SKU de uma variante da Shopify, o catálogo do Cosmos guarda os dois produtos, e o reenvio com o antigo travava no ERP dele (a loja do CD não tem mais variante com aquele SKU). Nas 6 marcas do Cosmos, antes do POST /resend, a rota procura no Data Mart os itens do pedido (gold.shopify_order_items) cuja variante tem hoje outro SKU no catálogo da Shopify (raw.shopify_products, extraído todo dia; desde a v54, no lugar da regra das vendas de 120 dias, que passava de 12 s). A comparação é pela variant_id, nunca pelo texto do SKU. Só troca quando o SKU atual existe ativo no catálogo do Cosmos; a remessa vai com o product_id dele, e os comentários da linha levam \"[CXHub] SKU antigo trocado pelo atual (a variante da Shopify mudou de SKU): <antigo> → <atual>\". A troca tem teto de 4 s, contado junto do dedup (2026-12-15, v53): sem resposta do Data Mart ou do Cosmos nesse tempo, o reenvio segue com os SKUs do pedido. Os componentes de kit e os pedidos GC não são trocados (não têm variante própria no pedido).",
      "O telefone e o endereço de entrega (2026-12-15): o ERP do Cosmos recusa o reenvio sem o nome da cliente, sem o telefone com DDD (10 dígitos ou mais), sem a rua, a cidade e a UF ou sem o CEP de 8 dígitos, e o reenvio ficava travado, sem NF. A rota confere antes do POST /resend e, sem um deles, responde API_ERROR (\"Falta <dado>…\") sem chamar o Cosmos. O número e o bairro continuam opcionais.",
      "A solicitação sem execução (trava REGISTRAR_FALHA_DA_TELA=on, desligada por padrão; 2026-11-27, depois de o Cosmos lento barrar reenvios na Black sem deixar rastro), só nas 6 marcas do Cosmos (2026-12-07: nas outras, o reenvio é da operação, e a linha \"não realizado\" o tirava do fluxo): o caso vai à fila sem automação e com status_execucao Cancelado e responsavel_execucao \"CX Hub\" (a DAG só aceita Realizado, Cancelado e Pendente), o que tira o caso dos indicadores e libera o dedup. O \"a conferir\" (o Cosmos não respondeu depois do POST) vai Pendente: se o reenvio foi criado, a gold casa o -R-n do Cosmos e o mostra Realizado. A nota [CXHub] <status>: <o que fazer> vai nas observações do caso (e, com PLANILHAS=on, a linha vai à planilha sem os campos da automação, com o status na célula de status). A nova tentativa (com o idSolicitacao ou, sem ele, pelo pedido: o caso sem execução mais recente dele nas últimas 24 h, 2026-12-07) atualiza o mesmo caso (Pendente, com \"Automação\" de responsável quando o Cosmos fez o reenvio) (e, com PLANILHAS=on, reescreve a mesma linha); ela passa de novo pela consulta do reenvio que o pedido já tem, então o \"a conferir\" que o Cosmos criou é só registrado. O \"a conferir\" também se resolve sozinho (2026-12-07): depois de cada rodada do lote, o cron pergunta ao Cosmos se o pedido tem um reenvio criado desde o caso (e antes do caso seguinte do mesmo pedido, se ele foi refeito em outra linha); com ele, o caso vira Pendente com \"Automação\"; sem ele 1 h depois do envio, Cancelado com \"CX Hub\" (com PLANILHAS=on, a linha acompanha: Realizado com a automação, ou \"Reenvio não realizado (o Cosmos não criou o reenvio)\", mudando só a célula de status que ainda diz \"a conferir\" e a nota [CXHub]; e a fila que recusa não tira a linha da planilha, ROW_UNCERTAIN). Com as planilhas desligadas, a fila que recusa deixa a falha sem registro, e a resposta é a de antes. A falta de saldo fica de fora (2026-12-15, decisão do usuário): o OUT_OF_STOCK, do Cosmos na hora ou do reenvio travado sem saldo, volta sem nada gravado, nem na fila nem na planilha. Sem a trava, nada disso muda.",
      "O reenvio travado no ERP do Cosmos (ERP_DO_COSMOS, 2026-12-15; em simular, o padrão, só vai ao log): o Cosmos cria o reenvio na hora (erp_status waiting) e só o leva ao ERP no job de 10 em 10 min, onde ele pode travar (integration_error: sem saldo no CD roteado, produto sem variante na Shopify do Cosmos, desconto negativo, telefone em branco), sem NF nem rastreio. Com on, a consulta do reenvio que o pedido já tem também olha o erp_status: com um reenvio do pedido travado e não cancelado, de qualquer idade, nenhum outro é criado: API_ERROR com o reenvio e o motivo (lido do invoice_error em até 3 s) ou, quando o motivo é a falta de saldo, OUT_OF_STOCK sem nada gravado, nem na fila nem na planilha (o retry de 3 h do Cosmos leva o reenvio quando o saldo volta). O cron do lote confere no Cosmos, por até 30 dias, os casos que esta rota mandou ao Cosmos (esses já estão na fila desde a criação, sem saldo inclusive): o travado vira Cancelado com \"CX Hub\" e o motivo no motivo_atraso, e volta a Pendente com \"Automação\" (Realizado na gold) se o Cosmos o destravar. O discount_amount negativo vai ao Cosmos como 0.00, sempre (a Shopify do Cosmos recusava o pedido).",
      "O reenvio que o pedido já tem: com automação, a rota lista os reenvios do pedido no Cosmos (GET /organizations/{org}/orders?external_id=<dígitos, ou o GC inteiro>, de qualquer origem desde 27/11/2026, com o token do agente, até 5 s por tentativa e duas tentativas quando o Cosmos não responde ou dá 5xx) e conta o criado nas últimas 24 h e não cancelado. Sem resposta do Cosmos, procura a remessa do reenvio na Intelipost do Data Mart, que só a recebe cerca de 1 h depois; sem ela lá, a resposta é API_ERROR, porque o reenvio pode ser de minutos atrás. O motivo: em 19/11/2026 o Cosmos criou reenvios de 10 a 50 s depois de a rota desistir do POST, e a repetição do agente criava outro.",
      "A conferência no Data Mart (apice, yenzah, denavita) tem teto de 12 s e nunca impede o registro: o que não deu para conferir fica com o valor que veio, e a nota com o motivo vai na frente dos comentários. Sem a NF no Data Mart, ela é procurada no metacampo da Shopify (yenzah) e na Intelipost ao vivo, no mesmo teto. O pedido que o Data Mart prova não faturado, e que essas fontes confirmam sem NF, é registrado com a NF que veio e a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 era recusado com 422: a Shopify é a fonte do pedido, e a NF não impede o registro). O pedido da Gocreators (GC104306YE) sem NF é registrado com a nota [NF NÃO CONFERIDA: PEDIDO DA GOCREATORS SEM NF]. As 6 marcas do Cosmos e a gobeaute não passam por ela.",
      "Pedido da Gocreators (decisão de 2026-11-27): o GC vai inteiro (GC104306BB) e é tratado como o pedido inteiro em toda parte: no Cosmos (o external_id dele), no reenvio que o Cosmos cria (GC104306BB-R-n), na NF (Intelipost pelo sales_order_number) e no dedup, que compara os dígitos e o lado. O GC e o #n/SH de mesmos dígitos são pedidos diferentes: um nunca barra nem acha o outro.",
      "O dedup procura o mesmo tipo (REENVIO), marca e data.numeroPedido nas últimas 24 h, na fila e na raw; um reenvio cancelado libera o pedido.",
      "O POST /resend no Cosmos não é retentado; o prazo dele é a env TIMEOUT (10 s sem ela), contado do início da requisição, e a consulta do reenvio anterior gasta desse mesmo prazo.",
      "Marcas sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) nunca executam no Cosmos, mesmo com data.automacao preenchida; o registro termina na fila, como em toda marca desde 2026-12-11 (com PLANILHAS=on, a gobeaute e a bncachos continuam sem planilha).",
      "O responsável padrão da apice (decisão do usuário de 2026-12-22): o reenvio da apice nasce Pendente, com o \"Grok Bot\" de responsável da execução: é a automação que trata os casos da apice logo depois do registro. Na fila, isso vai numa atualização da execução (status_execucao Pendente, responsavel_execucao \"Grok Bot\") logo depois do caso. Com PLANILHAS=on, a linha sai com \"Pendente\" no Status do Reenvio e \"Grok Bot\" no Responsável Reenvio. O data.responsavel (quem pediu) não muda. Com a fila incerta (API_TIMEOUT), a atualização não vai, e a linha sai com os dois valores. Com a fila que recusa, nada é gravado, como antes. A falha ao enfileirar a atualização vai ao log e não muda a resposta. A yenzah, a denavita e as outras marcas não mudam. A env RESPONSAVEL_PADRAO=off volta ao de antes sem deploy: o caso sai sem status nem responsável da execução.",
      "Reenvio no Bling (denavita, gobeaute e, desde 2026-12-30, bncachos, REENVIO_NO_BLING=on, 2026-12-08). Fora do modo de teste, depois do dedup e da trava do chargeback e antes da fila, o CX Hub reserva o pedido no env.DB, para duas solicitações do mesmo pedido nunca irem juntas. Depois lê o id do pedido na Shopify (gateway ou Data Mart) e chama o bling-resender (BLING_RESENDER_URL e BLING_RESENDER_API_KEY, com o X-On-Behalf-Of do e-mail de quem pediu). Primeiro a busca: a NFD que já existe e quantos reenvios o pedido tem. Depois a NFD de devolução, se faltar, pedida uma vez só por solicitação (2026-12-09): o pedido fica anotado no env.DB antes de sair, e nem a nova tentativa nem o cron pedem outra, mesmo quando a busca não mostra a NFD (o bling-resender que respondeu 502 com o 429 do Bling depois de criar a nota não a enxerga). Por fim, logo em seguida, o reenvio, também quando o pedido da NFD ficou sem resposta, com os SKUs do produto a reenviar (o substituto e o mimo também; o bling-resender não recebe quantidade) e a transportadora do reenvio só quando a agente trocou a do pedido.",
      "O que vai para a operação no Bling: o pedido que já tem reenvio no Bling antes da primeira tentativa, a NFD cancelada, rejeitada ou denegada, a recusa do bling-resender (4xx; com 401 ou 403, também um aviso no Slack; o 409 da emissão da NFD vai com o texto do bling-resender, porque quer dizer mais de um pedido no Bling ou a NFD que já existe), a NFD criada no Bling e não transmitida porque a natureza de operação da conta está errada (o 422 com stage natureza, desde 2026-12-30: a nota traz o id dela no Bling, para a operação corrigir essa e não emitir outra, e sai um aviso no Slack) e a solicitação sem e-mail de quem pediu. Na denavita, o reenvio criado sai com o Reenvio Feito marcado, a Data de Execução, o Executor e o Responsável Reenvio \"Automação\" e o comentário nos Comentários Gerais, e o caso vai à fila Realizado. A Data NFD só é preenchida quando o bling-resender confirmou a NFD; sem a confirmação, o comentário pede para conferir a NFD no Bling. O COD NFD fica vazio: o bling-resender devolve o id da NF no Bling, não o número.",
      "O pendente no Bling vai à fila Pendente, com \"Automação\" de responsável, com a nota \"NÃO crie à mão\" nas observações (e na planilha, com PLANILHAS=on). O cron do lote (a cada 10 min, depois da resposta) tenta de novo e, quando sai, marca o caso como no reenvio criado (e a linha, com PLANILHAS=on). Ele para sem escrever nada se alguém já cuidou: outra execução na fila (ou, com PLANILHAS=on, o Reenvio Feito marcado ou o Status do Reenvio cancelado na planilha). Depois de 24 h, devolve à operação, com aviso no Slack.",
      "Corpo que não é JSON válido responde 500, não 400.",
      "O código API_TIMEOUT existe no tipo WebhookResponseCode, mas esta rota não o produz mais.",
      "Campos extras no corpo (ex.: assincrono, da tela antiga) são ignorados sem erro.",
      "Pelo roteador do app, outro método responde 405 { code: \"METHOD_NOT_ALLOWED\", message: \"Use POST nesta rota.\" } com o header Allow.",
      "O comentário de SheetsAppendResponse diz que reason fica ausente no fluxo da tela, mas o processResend devolve reason também aqui (RECORD_UNAVAILABLE, ROW_UNCERTAIN, SHEET_WRITE_FAILED, TEST_MODE_VIOLATION); vale o código.",
      "Tempo: a rota declara maxDuration 120 s (o GoDeploy não impõe esse limite) e o comentário de gravarLinha.ts estima o pior caso em cerca de 73 s com TIMEOUT 12 s; use timeout de cliente de pelo menos 120 s.",
      "Não confirmado: o que o dedup faz quando data.numeroPedido vem vazio (a fila recusaria o caso depois, e com automação o Cosmos já teria sido chamado)."
    ],
    "sources": [
      "cxhub/app/api/sheets/append/route.ts",
      "cxhub/modules/reenvios/actions/postResendWebhook.ts",
      "cxhub/modules/reenvios/actions/processResend.ts",
      "cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos.ts",
      "cxhub/modules/reenvios/actions/conferenciaDoReenvio.ts",
      "cxhub/modules/reenvios/actions/cosmosResend.ts",
      "cxhub/modules/reenvios/actions/buildResendRow.ts",
      "cxhub/modules/reenvios/actions/casoDoReenvio.ts",
      "cxhub/modules/reenvios/types/sheets.ts",
      "cxhub/shared/lib/constants.ts",
      "cxhub/shared/lib/datamart/conferenciaServer.ts",
      "cxhub/shared/lib/datamart/pedido.ts",
      "cxhub/shared/lib/airflow/contrato.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/sheets/gravarLinha.ts",
      "cxhub/shared/lib/backendDireto.ts",
      "cxhub/shared/lib/execucaoPadrao.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-sheets-append.test.ts",
      "cxhub/__tests__/reenvios/processResend.test.ts",
      "cxhub/__tests__/reenvios/conferenciaDoReenvio.test.ts",
      "cxhub/modules/reenvios/actions/reenvioNoBling.ts",
      "cxhub/shared/lib/bling/blingResender.ts",
      "api/reenviosNoBling.ts",
      "api/quemChama.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/reenvio/bot",
    "tag": "Reenvio",
    "summary": "Reenvio pedido pelo Typebot: busca o pedido, aplica as guardas e registra, executando no Cosmos quando tudo confere.",
    "description": "Confere o x-bot-secret, busca o pedido real (no Cosmos para lescent, kokeshi, bysamia, aua, barbours e rituaria; na Shopify pelo gateway para apice, yenzah, denavita, gobeaute e bncachos) e monta o reenvio do pedido inteiro ou dos itens de reshipment.items; se todas as guardas passam, executa POST /resend no Cosmos e registra na fila do Metabase (desde 2026-12-11 sem a planilha da marca; com PLANILHAS=on, também nela), e qualquer dúvida degrada para registro sem automação com o motivo em reason (recusa do Cosmos também: o registro é garantido por uma segunda postagem). Na apice, na yenzah e na denavita o registro confere o pedido no Data Mart (ADR-018): a NF, o CD e o valor da NF de reenvio vêm de lá, e o pedido sem NF de venda é registrado como os outros, com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 voltava 422 ORDER_NOT_INVOICED). Vale o dedup de 24 h por marca e pedido; testMode: true percorre o caminho inteiro sem chamar o Cosmos nem gravar nada e devolve apiPreview. O orçamento interno da rota é de 150 s. Com o secret COTACAO_NO_BOT (2026-12-08), a transportadora do reenvio é cotada para o CEP de entrega antes do Cosmos, na Intelipost e na API de cotação do site da Gobeaute (a do checkout) ao mesmo tempo (desde 2026-12-28; de 10 a 28/12, só o site): em simular, a decisão só vai ao log (e à resposta no modo de teste); em ligado, a original dos Correios (Sedex ou PAC) fica sem cotar, a que uma das duas trouxe segue, a que nenhuma trouxe é trocada pela opção de menor custo na Intelipost (com ela fora, a de menor frete do site), nenhuma opção registra sem automação (CARRIER_NO_COVERAGE; com retryNoCoverage true, responde CARRIER_NO_COVERAGE sem gravar nada), e as duas sem resposta voltam 424 CARRIER_QUOTE_UNAVAILABLE sem gravar nada. Quando a cotação roda antes da resposta (ligado, ou o modo de teste), a decisão volta no campo cotacao. Na denavita, na gobeaute e na bncachos, com REENVIO_NO_BLING=on (desligado por padrão; 2026-12-08), o pedido achado na Shopify tem o reenvio criado no Bling pelo app bling-resender, como no /api/sheets/append, em nome do e-mail do dono da gdk_ (ou do x-usuario-email, se vier): a NFD de devolução (pedida uma vez só por solicitação, 2026-12-09) e, logo depois, o pedido de reenvio, com SUCCESS quando sai. O reenvio que espera a NFD ser autorizada (o 202) é tentado de novo por até 25 s, e depois o cron do lote o termina, sem pedir outra NFD. O registro que degradou (o pedido não achado ou a Shopify fora) não vai ao Bling.",
    "routeHeader": "x-bot-secret",
    "params": [
      {
        "name": "x-bot-secret",
        "in": "header",
        "type": "string",
        "required": true,
        "description": "Segredo da porta do bot (o BOT_RESEND_SECRET do ambiente); ausente ou errado dá 401 antes de o corpo ser lido."
      }
    ],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca em minúsculas e sem acento, que precisa estar entre as marcas de reenvio da rota dados (com a rota dados fora do ar, vale a lista do enum).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria",
            "apice",
            "yenzah",
            "denavita",
            "gobeaute",
            "bncachos"
          ]
        },
        {
          "name": "testMode",
          "type": "boolean",
          "required": false,
          "description": "Ensaio: true percorre o caminho todo sem chamar o Cosmos nem gravar nada; se vier, tem de ser booleano (\"true\" em texto ou null dão 400)."
        },
        {
          "name": "executeResend",
          "type": "boolean",
          "required": false,
          "description": "Só false tem efeito: desliga a execução no Cosmos nesta requisição e a solicitação é só registrada (reason AUTOMATION_OFF)."
        },
        {
          "name": "crossDedup",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-11-30): antes de tudo, confere se o pedido já tem reembolso não cancelado da mesma marca nas últimas 24 h (fila + raw, a regra do dedup) e, com um, responde REFUND_EXISTS sem gravar nada. Vale também no modo de teste e com executeResend false. Quem não manda segue como antes."
        },
        {
          "name": "travaChargeback",
          "type": "boolean",
          "required": false,
          "description": "Ligada por padrão desde 2026-12-30 (até ali, só com true): pedido com chargeback não tem reenvio nem reembolso. Só o false (booleano) a desliga, para o pedido que o time de chargeback liberou, e o registro leva a nota [TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE <quem pediu>] nas observações. Depois de o crossDedup e do dedup do registro (REFUND_EXISTS e DUPLICATE_RESEND respondem antes), depois da busca do pedido, e antes de qualquer gravação (fila, planilha, Cosmos), confere no Data Mart se a operadora do cartão abriu chargeback para o pedido (qualquer motivo e situação, na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca) e, com um, responde CHARGEBACK_EXISTS sem gravar nada, nem com a trava REGISTRAR_FALHA_DA_TELA. Vale também no modo de teste. Só nas marcas que estão no Data Mart: as 9 Gobeaute e a bncachos (na gobeaute não roda). Com o Data Mart fora ou sem resposta em 3 s, não barra: registra, com a nota [CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA] nas observações. (com travaChargebackEstrita true, não registra). O dossiê do Pagar.me sem o número da loja, quase todos anteriores a 25/11/2026, não é achado."
        },
        {
          "name": "travaChargebackEstrita",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-30; para as chamadas automáticas): quando a trava do chargeback não consegue conferir (Data Mart fora, sem resposta em 3 s ou número do pedido ilegível), responde CHARGEBACK_NOT_CHECKED com retryable true e não grava nada, em vez de registrar com a nota. Na gobeaute, que não está no Data Mart, não tem efeito. Com travaChargeback false, a trava não roda e este campo é ignorado."
        },
        {
          "name": "retryNoCoverage",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-08; \"true\" em texto vale como ausente, como no crossDedup), e só com COTACAO_NO_BOT ligado: quando a cotação não traz nenhuma transportadora que o mapa do CX Hub conheça para o CEP de entrega, a rota responde 200 CARRIER_NO_COVERAGE sem gravar nada (nem fila, nem planilha, nem Cosmos) e sem aviso ao time, para quem chama tentar de novo depois. A resposta do site sem nenhuma opção não é reaproveitada: a nova tentativa pergunta de novo (2026-12-24). A resposta sai antes do registro: o dedup de 24 h e o travaChargeback não chegam a rodar. Quem não manda segue como antes (o caso é registrado sem automação, com reason CARRIER_NO_COVERAGE)."
        },
        {
          "name": "esperaDeSaldo",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-15; \"true\" em texto vale como ausente, como no crossDedup), e só no reenvio que vai ao Cosmos: quando o Cosmos recusa o reenvio por SKU sem saldo (HTTP 422), a solicitação não volta OUT_OF_STOCK. Ela é registrada (na fila e, com PLANILHAS=on, na planilha) como \"Esperando Cosmos liberar saldo\" (status_execucao Pendente, responsável CX Hub, o SKU no motivo_atraso), e a resposta é WAITING_STOCK com o idSolicitacao, sem reason e sem aviso ao time. O cron do lote tenta de novo sozinho até 3 vezes, de 6 em 6 h (estoque novo leva até 12 h para chegar ao Cosmos), e antes de cada tentativa confere se o pedido já tem reenvio no Cosmos (um feito à mão pela agente, por exemplo), para não criar outro. Achou o reenvio, ou o Cosmos o criou: o caso fica Realizado (Pendente com Automação, como todo reenvio do Cosmos). A 3ª tentativa ainda sem saldo deixa o caso Pendente com \"Sem saldo no Cosmos depois de 3 tentativas\" no motivo_atraso, para a operação conferir; outra recusa do Cosmos o faz Cancelado. Com ERP_DO_COSMOS=on, o pedido que já tem um reenvio travado sem saldo no ERP também responde WAITING_STOCK, sem registrar nada (o Cosmos tenta de novo a cada 3 h). ESPERA_DE_SALDO=off desliga sem deploy (volta o OUT_OF_STOCK). Quem não manda segue como antes: OUT_OF_STOCK, nada registrado."
        },
        {
          "name": "handledBy",
          "type": "string",
          "required": false,
          "description": "Responsável gravado na fila (e na planilha, com PLANILHAS=on; identifica o bot, ex.: \"Typebot\")."
        },
        {
          "name": "sourceChannel",
          "type": "string",
          "required": false,
          "description": "Origem da reclamação; CHAT_ATENDIMENTO vira \"Chat Atendimento\" e qualquer outro valor vai como veio."
        },
        {
          "name": "supportTicketId",
          "type": "string",
          "required": false,
          "description": "ID do atendimento, gravado na fila (e na planilha, com PLANILHAS=on)."
        },
        {
          "name": "notes",
          "type": "string",
          "required": false,
          "description": "Comentários gerais da linha; a causa de uma degradação é anexada depois, com o prefixo [CXHub]. Vão à fila só cifrados (observacoes_cifradas, com a CIFRA_CASO_KEY) e, com PLANILHAS=on, também à planilha; sem a chave da cifra no app, ficam fora da fila (com PLANILHAS=on, só na planilha)."
        },
        {
          "name": "externalRequestId",
          "type": "string",
          "required": false,
          "description": "ID da solicitação no Portal de Cancelamento; vai aos comentários como \"Portal: <id>\"."
        },
        {
          "name": "customer.name",
          "type": "string",
          "required": false,
          "description": "Nome da cliente; só vale quando o pedido não é encontrado (com o pedido achado, vale o nome do pedido)."
        },
        {
          "name": "order.ecommerceOrderId",
          "type": "string",
          "required": "condicional",
          "description": "Número do pedido na loja (ex.: SH1029384KS); obrigatório fora do modo de teste, é a chave do dedup e da busca do pedido. O pedido da Gocreators vai inteiro (GC104306BB): só os dígitos continuam significando o SH/#n de mesmo número, que é outro pedido."
        },
        {
          "name": "order.invoiceNumber",
          "type": "string",
          "required": false,
          "description": "Número da NF; só vale quando o pedido não vem do Cosmos (marca sem Cosmos ou pedido não encontrado)."
        },
        {
          "name": "order.invoiceKey",
          "type": "string",
          "required": false,
          "description": "Chave de acesso da NF; mesma regra de order.invoiceNumber."
        },
        {
          "name": "order.batchNumber",
          "type": "string",
          "required": false,
          "description": "Lote do produto, gravado na fila (e na planilha, com PLANILHAS=on)."
        },
        {
          "name": "order.originWarehouse",
          "type": "string",
          "required": false,
          "description": "CD de origem; só vale quando o pedido não é encontrado (com o pedido achado, vale o CD do pedido)."
        },
        {
          "name": "order.orderStatus",
          "type": "string",
          "required": false,
          "description": "Status do pedido; NOT_SHIPPED vira \"Pedido não foi enviado\" e qualquer outro valor vai como veio."
        },
        {
          "name": "reshipment.isFullReshipment",
          "type": "boolean",
          "required": false,
          "description": "false pede reenvio parcial e exige reshipment.items; true ou ausente reenvia o pedido inteiro."
        },
        {
          "name": "reshipment.requiresReturn",
          "type": "boolean",
          "required": false,
          "description": "Se o pedido volta para a operação (true vira \"Sim\"; false ou ausente, \"Não\")."
        },
        {
          "name": "reshipment.reason",
          "type": "string",
          "required": false,
          "description": "Problema do produto; vai à fila (e à planilha, com PLANILHAS=on) e é o motivo enviado ao Cosmos no reenvio."
        },
        {
          "name": "reshipment.carrier.name",
          "type": "string",
          "required": false,
          "description": "Transportadora do reenvio, casada de forma tolerante com o mapa da marca. Omitida, ou o nome da mesma transportadora do pedido (\"Diaslog\" num pedido DiasLog Standard, \"Loggi\" num pedido Loggi), vale o serviço do pedido no Cosmos na modalidade Expresso (NORMAL_DIASLOG_STANDARD vira EXPRESSO_DIASLOG_STANDARD). Outra transportadora (\"J&T Express\" num pedido Loggi) vale como pedida. Um serviço desativado (a DiasLog SP e, desde 23/12/2026, a Loggi) nunca vale como escolha: com o serviço do pedido, fica o dele; sem ele, ou com o pedido no próprio serviço desativado, a cotação o troca. Fora do mapa, vale a transportadora do pedido no Cosmos. Na apice, vale como veio, menos a Loggi (ou a falta do nome num pedido dela), que é trocada pela cotação ou, sem ela, por Correios Sedex."
        },
        {
          "name": "reshipment.carrier.fixa",
          "type": "boolean",
          "required": false,
          "description": "true (2026-12-28): a cotação nunca troca a transportadora pedida. Se ela não atende o CEP, ou é um serviço desativado, a rota responde 200 CARRIER_NO_COVERAGE sem gravar nada, como no retryNoCoverage. Só tem efeito com COTACAO_NO_BOT ligado e, na apice, quando a pedida é um serviço desativado. Ausente, null ou false, a troca segue as regras da cotação. Outro valor (\"true\" em texto) responde 400: ignorado, o reenvio sairia por outra transportadora."
        },
        {
          "name": "reshipment.carrier.vetadas",
          "type": "string[]",
          "required": false,
          "description": "Os serviços que a cotação nunca pode escolher na troca (2026-12-28), pelo serviço (\"ANJUN_EXPRESS\", com ou sem a modalidade) ou pelo nome (\"Anjun Express\"). Não veta a transportadora pedida. Se só sobrarem vetadas, vale o CARRIER_NO_COVERAGE. Na apice, vetar CORREIOS_SEDEX também impede a reserva (a rota responde CARRIER_NO_COVERAGE sem gravar nada). Serviço desconhecido ou outro formato responde 400."
        },
        {
          "name": "reshipment.problemItems[].sku",
          "type": "string",
          "required": false,
          "description": "SKUs com problema; só vão à linha quando o pedido não é encontrado (com o pedido achado, valem os itens do pedido)."
        },
        {
          "name": "reshipment.reshipmentItems[]",
          "type": "array",
          "required": false,
          "description": "Itens a reenviar ({ sku, quantity }) só como texto da linha quando o pedido não é encontrado; não escolhem o que é reenviado."
        },
        {
          "name": "reshipment.items[].sku",
          "type": "string",
          "required": "condicional",
          "description": "SKU de um item do reenvio parcial; obrigatório quando isFullReshipment é false e precisa existir no pedido."
        },
        {
          "name": "reshipment.items[].quantity",
          "type": "integer",
          "required": "condicional",
          "description": "Quantidade do item no reenvio parcial: inteiro de 1 até a quantidade do pedido."
        },
        {
          "name": "reshipment.items[].lineItemId",
          "type": "integer",
          "required": "condicional",
          "description": "ID da linha do pedido; obrigatório quando o mesmo SKU aparece em mais de uma linha."
        },
        {
          "name": "reshipment.removedItems[]",
          "type": "array",
          "required": false,
          "description": "Itens que saem do reenvio parcial ({ sku, quantity, lineItemId }); só histórico, vão aos comentários como \"Itens removidos: SKU - qtd\"."
        },
        {
          "name": "addressChange.enabled",
          "type": "boolean",
          "required": false,
          "description": "true manda o reenvio (e a execução no Cosmos) para addressChange.address; ausente ou false usa o endereço original do pedido."
        },
        {
          "name": "addressChange.address.street",
          "type": "string",
          "required": "condicional",
          "description": "Logradouro; obrigatório com enabled true (faltando, reason NEW_ADDRESS_INCOMPLETE)."
        },
        {
          "name": "addressChange.address.number",
          "type": "string",
          "required": "condicional",
          "description": "Número; obrigatório com enabled true."
        },
        {
          "name": "addressChange.address.complement",
          "type": "string",
          "required": false,
          "description": "Complemento; opcional."
        },
        {
          "name": "addressChange.address.district",
          "type": "string",
          "required": "condicional",
          "description": "Bairro; obrigatório com enabled true."
        },
        {
          "name": "addressChange.address.city",
          "type": "string",
          "required": "condicional",
          "description": "Cidade; obrigatória com enabled true."
        },
        {
          "name": "addressChange.address.state",
          "type": "string",
          "required": "condicional",
          "description": "UF; obrigatória com enabled true."
        },
        {
          "name": "addressChange.address.postalCode",
          "type": "string",
          "required": "condicional",
          "description": "CEP com 8 dígitos, com ou sem hífen; ausente dá NEW_ADDRESS_INCOMPLETE e malformado dá NEW_ADDRESS_CEP_INVALID."
        },
        {
          "name": "return.carrierName",
          "type": "string",
          "required": false,
          "description": "Transportadora original; só vale quando o pedido não é encontrado (com o pedido achado, vale a do pedido)."
        },
        {
          "name": "return.carrierTicketId",
          "type": "string",
          "required": false,
          "description": "ID do ticket aberto com a transportadora, gravado na fila (e na planilha, com PLANILHAS=on)."
        }
      ],
      "example": {
        "brand": "kokeshi",
        "handledBy": "Typebot",
        "sourceChannel": "CHAT_ATENDIMENTO",
        "supportTicketId": "TKT-48213",
        "notes": "Cliente relatou extravio; rastreio parado há 10 dias.",
        "customer": {
          "name": "Cliente Exemplo"
        },
        "order": {
          "ecommerceOrderId": "SH1029384KS",
          "invoiceNumber": "123456",
          "batchNumber": "L2611",
          "orderStatus": "Produto avariado/extraviado"
        },
        "reshipment": {
          "isFullReshipment": true,
          "requiresReturn": false,
          "reason": "Extravio confirmado pela transportadora",
          "carrier": {
            "name": "PAC"
          }
        },
        "addressChange": {
          "enabled": true,
          "address": {
            "street": "Rua Exemplo",
            "number": "100",
            "complement": "Apto 12",
            "district": "Centro",
            "city": "Campinas",
            "state": "SP",
            "postalCode": "13010-000"
          }
        },
        "return": {
          "carrierName": "Correios PAC",
          "carrierTicketId": "TR-5501"
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: todas as guardas passaram, o Cosmos criou o reenvio (na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, o bling-resender o criou no Bling, ou outra solicitação do pedido já o tinha criado nas 24 h) e a solicitação entrou na fila (e na planilha, com PLANILHAS=on; nas 6 marcas do Cosmos, a linha que entra Realizado traz a Data de Execução do dia, desde 14/12/2026); não repita (repetir despacharia outra caixa).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação; decida por ele, não pelo status HTTP.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase em português; não ramifique nela."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true: o reenvio foi criado no Cosmos (ou no Bling, na denavita, na gobeaute e na bncachos)."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso (o id da requisição), o mesmo do aviso e do log."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial: os itens que foram, como { sku, quantity } com o SKU escrito como no pedido."
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": "condicional",
            "description": "Só com COTACAO_NO_BOT ligado (2026-12-08): a decisão da cotação, com os mesmos campos do apiPreview.cotacao do SUCCESS_TEST_MODE. Na troca, transportadora é a que saiu e porque diz o motivo; o carrierId do reenvio já é o dela."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": true,
          "idSolicitacao": "8c5e2f4a-1b3d-4f6e-9a7c-0d2e4b6f8a10"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_SHEETS_ONLY sem reason: marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) com o pedido achado na Shopify; a solicitação só é registrada (na fila; com PLANILHAS=on, também na planilha, menos a gobeaute e a bncachos), que é o caminho normal dessas marcas; não repita. Na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, é o reenvio que ficou pendente no Bling (o CX Hub tenta sozinho por até 24 h) ou que não foi criado lá (a operação faz à mão); o message diz qual. Na apice, o caso nasce Pendente, com o \"Grok Bot\" de responsável da execução (2026-12-22; veja as notas).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_SHEETS_ONLY"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase em português; não ramifique nela."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial que conferiu: { sku, quantity } de cada item que vai."
          }
        ],
        "example": {
          "code": "SUCCESS_SHEETS_ONLY",
          "message": "Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": false,
          "idSolicitacao": "b7e3c1d9-2a4f-4b6c-8d0e-5f1a3c7e9b20"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_SHEETS_ONLY com reason: uma guarda reprovou (ou o Cosmos recusou, reason ERP_REFUSED) e a solicitação foi registrada sem automação, com a causa no message, no reason e nos comentários da linha; não repita igual: em 24 h o dedup devolveria DUPLICATE_RESEND.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_SHEETS_ONLY"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"<motivo da degradação> — <frase do registro>\"; não ramifique nela."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: nada foi executado no Cosmos por esta resposta."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Por que não executou, em nome estável para o Typebot ramificar (nunca pelo message); se o registro também falhou, o reason do registro (SHEET_WRITE_FAILED, ROW_UNCERTAIN, RECORD_UNAVAILABLE) prevalece sobre o da guarda. Todos os valores de AlertReason:\n- GATE_CLOSED: o BOT_RESEND_SECRET falta no ambiente; só vai ao aviso do Slack, porque o 503 da porta fechada não traz reason.\n- INVALID_PAYLOAD: corpo inválido (JSON torto, marca ausente ou não aceita, testMode não booleano, sem order.ecommerceOrderId fora do teste), respondido com 400 e solicitação descartada, então corrija e reenvie.\n- INVALID_ITEMS: reenvio parcial com lista vazia ou itens que não conferem com o pedido, respondido com 422 sem gravar nada, então corrija os itens e reenvie.\n- COSMOS_UNAVAILABLE: o Cosmos ficou inacessível ou mal configurado depois das retentativas, a solicitação foi registrada sem automação e o time foi avisado.\n- SHOPIFY_UNAVAILABLE: marca sem Cosmos e o gateway da Shopify falhou, a solicitação foi registrada com o que o bot mandou e o time foi avisado.\n- ORDER_NOT_FOUND: o pedido não foi achado no Cosmos (ou, nas marcas sem Cosmos, na Shopify nem no Data Mart), a linha ficou para tratativa manual e não há aviso, então confirme o número com a cliente.\n- NOT_ELIGIBLE: o pedido não é elegível à automação (pedido da Shopify, só brindes ou extras que não são brinde) e foi registrado sem automação, sem aviso.\n- CARRIER_UNRESOLVED: a transportadora não está no mapa da marca e o pedido não trouxe ID de transportadora, registrado sem automação com aviso ao time.\n- CARRIER_NO_COVERAGE: com COTACAO_NO_BOT ligado, a cotação não trouxe nenhuma transportadora para o CEP de entrega (ou só trouxe as que não estão no mapa do CX Hub), registrado sem automação e sem aviso, porque é dado do endereço, então confira o CEP com a cliente (com retryNoCoverage true, nada é registrado: veja o 200 CARRIER_NO_COVERAGE).\n- CARRIER_QUOTE_UNAVAILABLE: com COTACAO_NO_BOT ligado, a cotação ficou sem resposta, na Intelipost e no site (sem a COTACAO_GOBEAUTE_API_KEY, chave recusada, limite, 5xx ou tempo, depois de uma nova tentativa), respondido com 424 sem gravar nada e com aviso ao time; repetir é seguro.\n- CARRIER_DISABLED: a transportadora do reenvio é um serviço desativado (a DiasLog SP, porque o CD SP fechou em 03/2026, e a Loggi, que desde 23/12/2026 não coleta mais na Estoca). Com COTACAO_NO_BOT ligado, a cotação já a troca pela de menor frete (ou responde CARRIER_NO_COVERAGE); sem a cotação, o reenvio é registrado sem automação, sem aviso e com o motivo nos comentários da linha, e quem trata a linha cria o reenvio por outra transportadora.\n- AUTOMATION_DATA_MISSING: os dados para o Cosmos não foram montados a partir do pedido, registrado sem automação com aviso ao time.\n- CARRIER_ID_MISSING: a transportadora ficou sem ID no Cosmos, registrado sem automação com aviso ao time.\n- NO_RESEND_ITEMS: nenhum item de reenvio foi resolvido no pedido, registrado sem automação com aviso ao time.\n- PRODUCT_ID_MISSING: um item ficou sem ID de produto no Cosmos (SKU sem cadastro), registrado sem automação com aviso ao time.\n- ORDER_ADDRESS_NO_CEP: o endereço do próprio pedido está sem CEP, registrado sem automação com aviso ao time.\n- NEW_ADDRESS_INCOMPLETE: troca de endereço com campo faltando (o message diz qual), registrado sem automação e sem aviso, porque é dado a coletar com a cliente.\n- NEW_ADDRESS_CEP_INVALID: troca de endereço com CEP que não tem 8 dígitos, registrado sem automação e sem aviso, então peça o CEP de novo.\n- AUTOMATION_OFF: a execução está desligada (BOT_RESEND_EXECUTE=off no ambiente ou executeResend false no corpo), registrado sem automação e sem aviso.\n- INTERNAL_ERROR: exceção inesperada no CX Hub, que com 200 foi registrada sem automação e com 500 não gravou nada, com aviso ao time nos dois casos.\n- ERP_REFUSED: o Cosmos recusou o reenvio ou não respondeu (aí a remessa pode ter saído), ou, com ERP_DO_COSMOS=on (2026-12-15), o pedido já tinha um reenvio criado no Cosmos e travado no ERP (nenhum outro foi criado), e o CX Hub garantiu a linha sem automação e avisou o time, então não repita.\n- ROW_UNCERTAIN: a entrada na fila do Metabase não foi confirmada (com PLANILHAS=on, a linha entrou na planilha; com as planilhas desligadas e na gobeaute, só a fila ficou incerta), então não repita.\n- RECORD_UNAVAILABLE: o registro não foi feito (fila sem configuração, ou a planilha com PLANILHAS=on, dedup sem leitura ou fila recusou), e com sentToAPI false pode repetir, com true a remessa já saiu e não deve repetir.\n- TEST_MODE_VIOLATION: o modo de teste recebeu resposta de fluxo real, respondido com 502, e um reenvio pode ter saído, então pare e avise o time.\n- GOLD_UPDATE_FAILED: só existe nos avisos de outras rotas (atualização da gold) e não aparece nesta resposta.\n- GOLD_UPDATE_NO_CASE: só existe nos avisos de outras rotas (nenhum caso na gold casou com o pedido) e não aparece nesta resposta.\n- BLING_UNAVAILABLE: só existe nos avisos (o reenvio no Bling da denavita, da gobeaute e da bncachos não sai: o bling-resender sem configuração, a chave recusada, a natureza de operação errada na conta do Bling, ou o reenvio pendente há 24 h) e não aparece nesta resposta.\n- SHEET_WRITE_FAILED: só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e este valor não aparece): a solicitação entrou (ou pode ter entrado) na fila do Metabase mas a linha não chegou à planilha, e o suporte repõe, então não repita.\n- SHEET_ROW_NOT_FOUND: só existe nos avisos da gestão de reembolso, com PLANILHAS=on, e não aparece nesta resposta.",
            "enum": [
              "GATE_CLOSED",
              "INVALID_PAYLOAD",
              "INVALID_ITEMS",
              "COSMOS_UNAVAILABLE",
              "SHOPIFY_UNAVAILABLE",
              "ORDER_NOT_FOUND",
              "NOT_ELIGIBLE",
              "CARRIER_UNRESOLVED",
              "CARRIER_NO_COVERAGE",
              "CARRIER_QUOTE_UNAVAILABLE",
              "CARRIER_DISABLED",
              "AUTOMATION_DATA_MISSING",
              "CARRIER_ID_MISSING",
              "NO_RESEND_ITEMS",
              "PRODUCT_ID_MISSING",
              "ORDER_ADDRESS_NO_CEP",
              "NEW_ADDRESS_INCOMPLETE",
              "NEW_ADDRESS_CEP_INVALID",
              "AUTOMATION_OFF",
              "INTERNAL_ERROR",
              "ERP_REFUSED",
              "ROW_UNCERTAIN",
              "RECORD_UNAVAILABLE",
              "TEST_MODE_VIOLATION",
              "GOLD_UPDATE_FAILED",
              "GOLD_UPDATE_NO_CASE",
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso (o id da requisição), o mesmo do aviso no Slack."
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": "condicional",
            "description": "Só quando a cotação rodou antes (COTACAO_NO_BOT ligado, 2026-12-08): a decisão, com os campos do apiPreview.cotacao do SUCCESS_TEST_MODE. Vem com o reason CARRIER_NO_COVERAGE (decisao nenhuma_atende) e com o ERP_REFUSED que veio depois da cotação; nas guardas que reprovam antes dela, não."
          }
        ],
        "example": {
          "code": "SUCCESS_SHEETS_ONLY",
          "message": "Endereço novo incompleto — campo(s) ausente(s): bairro — registrado sem automação — Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "sentToAPI": false,
          "reason": "NEW_ADDRESS_INCOMPLETE",
          "idSolicitacao": "8c5e2f4a-1b3d-4f6e-9a7c-0d2e4b6f8a10"
        }
      },
      {
        "status": 200,
        "description": "SUCCESS_TEST_MODE: ensaio com testMode true; o pedido foi buscado, as guardas rodaram e o dedup também, mas nada foi enviado ao Cosmos nem gravado; pode repetir à vontade.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SUCCESS_TEST_MODE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Frase do ensaio, precedida do motivo quando uma guarda reprovou."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": "condicional",
            "description": "Presente quando uma guarda reprovou no ensaio; mesmos valores do 200 SUCCESS_SHEETS_ONLY com reason."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial que conferiu: { sku, quantity } de cada item."
          },
          {
            "name": "apiPreview",
            "type": "object",
            "required": "condicional",
            "description": "O corpo que iria ao Cosmos; só em marca com Cosmos e quando nenhuma guarda reprovou."
          },
          {
            "name": "apiPreview.carrierId",
            "type": "integer",
            "required": "condicional",
            "description": "ID da transportadora no Cosmos."
          },
          {
            "name": "apiPreview.carrierServiceName",
            "type": "string",
            "required": "condicional",
            "description": "Serviço da transportadora no Cosmos."
          },
          {
            "name": "apiPreview.shippingCost",
            "type": "string",
            "required": "condicional",
            "description": "Frete do pedido original."
          },
          {
            "name": "apiPreview.discountAmount",
            "type": "string",
            "required": "condicional",
            "description": "Desconto proporcional dos itens reenviados, com 2 casas."
          },
          {
            "name": "apiPreview.resendProducts[].product_id",
            "type": "integer",
            "required": "condicional",
            "description": "ID do produto no Cosmos."
          },
          {
            "name": "apiPreview.resendProducts[].quantity",
            "type": "integer",
            "required": "condicional",
            "description": "Quantidade a reenviar."
          },
          {
            "name": "apiPreview.resendProducts[].unit_price",
            "type": "string",
            "required": "condicional",
            "description": "Preço unitário enviado ao Cosmos."
          },
          {
            "name": "apiPreview.shippingAddress",
            "type": "object",
            "required": "condicional",
            "description": "Endereço de entrega: street, number, complement, neighborhood, city, state e postal_code."
          },
          {
            "name": "apiPreview.valorReenvio",
            "type": "string",
            "required": "condicional",
            "description": "Valor do reenvio no formato do registro (ex.: \"65,00\")."
          },
          {
            "name": "apiPreview.cotacao",
            "type": "object",
            "required": "condicional",
            "description": "Só com COTACAO_NO_BOT simular ou ligado (2026-12-08): a cotação (a Intelipost e o site, desde 2026-12-28), sem o CEP e sem a chave. modo; decisao (original_atende, troca, nenhuma_atende ou sem_resposta); original (o nome da transportadora do pedido); na troca, transportadora (a nova); na troca e no nenhuma_atende, porque (nao_atende: a cotação não trouxe a original para o CEP; ou desativada: a original é um serviço desativado, hoje a DiasLog SP ou a Loggi, que nunca é escolhido); no sem_resposta, motivo; fonte (site: perguntado agora; memoria: a resposta do site para a mesma marca e o mesmo CEP nos últimos 3 dias; intelipost: o site não respondeu, e a Intelipost sim; correios: a original é Sedex ou PAC e fica sem cotar; nenhuma: ninguém respondeu); fontes (2026-12-28: { intelipost: ok, falhou ou nao_perguntada; site: ok, memoria, falhou ou nao_perguntado }; a intelipost falhou quando não disse se a original atende); originalAtendePor (2026-12-28: quem disse que a original atende, [\"intelipost\", \"site\"]; vazio na troca e nos Correios); atendem (as opções das fontes: nome, modalidade, preco e prazoDias e, desde 2026-12-28, fonte (intelipost, site ou intelipost_e_site), custo (o da transportadora na Intelipost, ou null), custoPeloId (true quando o custo veio da pergunta só por ela, porque a opção estava só no site), semCustoIntelipost e precoSite; o preco e o precoSite são o frete cobrado no checkout, não o custo, e vêm null na opção que só a Intelipost trouxe; o prazoDias é o da Intelipost quando ela cotou); pesoEstimado (true quando a cotação foi com 1 kg, porque a remessa do pedido não estava no Data Mart). Desde 2026-12-10 (a troca da Intelipost pelo site) não vêm mais naoAtendem, semResposta, cadastro nem origemEstimada. Em ligado, a troca já está aplicada no carrierId e no carrierServiceName; em simular, não."
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": "condicional",
            "description": "Só com COTACAO_NO_BOT simular ou ligado (2026-12-08): a mesma prévia do apiPreview.cotacao, fora dele. No modo de teste vem nos dois lugares; quando a resposta não tem apiPreview (com ligado e reason CARRIER_NO_COVERAGE), só aqui."
          }
        ],
        "example": {
          "code": "SUCCESS_TEST_MODE",
          "message": "Solicitação de TESTE: nada foi registrado e nenhum reenvio foi executado.",
          "sentToAPI": false,
          "apiPreview": {
            "carrierId": 37,
            "carrierServiceName": "EXPRESSO_DIASLOG_STANDARD",
            "shippingCost": "15.00",
            "discountAmount": "0.00",
            "resendProducts": [
              {
                "product_id": 101,
                "quantity": 1,
                "unit_price": "50"
              }
            ],
            "shippingAddress": {
              "street": "Rua Exemplo",
              "number": "100",
              "complement": "Apto 12",
              "neighborhood": "Centro",
              "city": "Campinas",
              "state": "SP",
              "postal_code": "13010-000"
            },
            "valorReenvio": "65,00",
            "cotacao": {
              "modo": "simular",
              "decisao": "troca",
              "original": "DiasLog Standard",
              "transportadora": "J&T Express",
              "porque": "nao_atende",
              "originalAtendePor": [],
              "fonte": "site",
              "fontes": { "intelipost": "ok", "site": "ok" },
              "atendem": [
                { "nome": "J&T", "modalidade": "Normal", "preco": 6.9, "prazoDias": 6, "fonte": "intelipost_e_site", "custo": 11.32, "custoPeloId": false, "semCustoIntelipost": false, "precoSite": 6.9 },
                { "nome": "Anjun Express", "modalidade": "Expresso", "preco": 19.9, "prazoDias": 3, "fonte": "site", "custo": 14.5, "custoPeloId": true, "semCustoIntelipost": false, "precoSite": 19.9 }
              ],
              "pesoEstimado": false
            }
          },
          "cotacao": {
            "modo": "simular",
            "decisao": "troca",
            "original": "DiasLog Standard",
            "transportadora": "J&T Express",
            "porque": "nao_atende",
            "originalAtendePor": [],
            "fonte": "site",
            "fontes": { "intelipost": "ok", "site": "ok" },
            "atendem": [
              { "nome": "J&T", "modalidade": "Normal", "preco": 6.9, "prazoDias": 6, "fonte": "intelipost_e_site", "custo": 11.32, "custoPeloId": false, "semCustoIntelipost": false, "precoSite": 6.9 },
              { "nome": "Anjun Express", "modalidade": "Expresso", "preco": 19.9, "prazoDias": 3, "fonte": "site", "custo": 14.5, "custoPeloId": true, "semCustoIntelipost": false, "precoSite": 19.9 }
            ],
            "pesoEstimado": false
          }
        }
      },
      {
        "status": 200,
        "description": "DUPLICATE_RESEND: já existe solicitação não cancelada do mesmo pedido e marca nas últimas 24 h (inclusive no modo de teste); nada novo foi registrado nem enviado; não repita. Na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, também quando outra solicitação do mesmo pedido está criando o reenvio no Bling agora.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "DUPLICATE_RESEND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu e quando (hora de São Paulo), precedido do motivo quando uma guarda havia reprovado."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": "condicional",
            "description": "Presente só quando uma guarda reprovou antes do dedup: é o reason da guarda, não da duplicata."
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": "condicional",
            "description": "Só quando a cotação rodou antes do dedup (COTACAO_NO_BOT ligado, ou o modo de teste; 2026-12-08): a decisão, com os campos do apiPreview.cotacao do SUCCESS_TEST_MODE."
          }
        ],
        "example": {
          "code": "DUPLICATE_RESEND",
          "message": "Já existe um reenvio para o pedido SH1029384KS feito por Typebot em 10/11/2026 09:15:42",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "REFUND_EXISTS (só com crossDedup true, 2026-11-30): o pedido já tem reembolso não cancelado da mesma marca nas últimas 24 h, na fila ou na raw; nada foi registrado nem enviado ao Cosmos; não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "REFUND_EXISTS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu o reembolso e quando (hora de São Paulo)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "REFUND_EXISTS",
          "message": "Já existe um reembolso para o pedido SH1029384KS feito por Agente Exemplo em 10/11/2026 09:15:42",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_EXISTS (2026-12-04; desde 2026-12-30, em toda chamada sem travaChargeback false): o pedido tem chargeback na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca; o dinheiro volta à cliente pela contestação. Vem depois do REFUND_EXISTS e do DUPLICATE_RESEND, também no modo de teste e com executeResend false; a resposta vem sem reason, itens nem apiPreview; nada foi registrado nem enviado ao Cosmos; não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_EXISTS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, a operadora, o motivo e a data de entrada do chargeback (no do dossiê, que não tem o motivo, a data do dossiê) e que nada foi registrado."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "CHARGEBACK_EXISTS",
          "message": "O pedido SH1029384KS tem chargeback na Rede (Mercadoria com defeito, aberto em 23/11/2026): o dinheiro volta à cliente pela contestação. Nada foi registrado.",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_NOT_CHECKED (só com travaChargebackEstrita true, 2026-12-30): não deu para conferir o chargeback do pedido (Data Mart fora, sem resposta em 3 s ou número ilegível). Vem no lugar do CHARGEBACK_EXISTS, na mesma ordem; nada foi registrado nem enviado ao Cosmos por esta chamada; pode repetir em alguns minutos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_NOT_CHECKED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido e que nada foi registrado."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "retryable",
            "type": "boolean",
            "required": true,
            "description": "Sempre true: repetir é seguro."
          }
        ],
        "example": {
          "code": "CHARGEBACK_NOT_CHECKED",
          "message": "Não deu para conferir se o pedido SH1029384KS tem chargeback. Nada foi registrado: tente de novo em alguns minutos.",
          "retryable": true,
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "CARRIER_NO_COVERAGE (com COTACAO_NO_BOT ligado; retryNoCoverage true, desde 2026-12-08, ou reshipment.carrier.fixa true, desde 2026-12-28): a cotação não trouxe nenhuma transportadora para o CEP de entrega (ou só trouxe as que não estão no mapa do CX Hub ou foram vetadas) ou, com fixa, a pedida não atende o CEP ou está desativada. Na apice, também quando a pedida é um serviço desativado e fixa ou vetadas impedem a troca, com ou sem a cotação (sem ela, o cotacao não vem). Nada foi registrado (fila, planilha) nem enviado ao Cosmos, e o time não é avisado, porque é dado do endereço. Tente de novo depois: a resposta do site sem nenhuma opção não é reaproveitada, e a nova tentativa pergunta de novo (2026-12-24). Vem depois das guardas e antes do dedup do registro e do travaChargeback, também no modo de teste. Sem o retryNoCoverage, o mesmo caso é registrado sem automação (200 SUCCESS_SHEETS_ONLY com reason CARRIER_NO_COVERAGE).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CARRIER_NO_COVERAGE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Nenhuma transportadora atende o CEP na cotação da Intelipost e do site — nada foi registrado nem reenviado (<detalhe>)\" ou, com fixa, \"A transportadora pedida é fixa e não pode ser usada (cotação da Intelipost e do site) — …\", com o detalhe da linha do registro: o CEP mascarado, a original e o que o site trouxe; não ramifique nela."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "O mesmo do code.",
            "enum": [
              "CARRIER_NO_COVERAGE"
            ]
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": true,
            "description": "A decisão da cotação (decisao nenhuma_atende), com os campos do apiPreview.cotacao do SUCCESS_TEST_MODE; porque é nao_atende ou desativada, e atendem traz as opções que não puderam ser usadas (fora do mapa do CX Hub, vetadas ou, com fixa, qualquer outra; vazia quando não veio nenhuma)."
          }
        ],
        "example": {
          "code": "CARRIER_NO_COVERAGE",
          "message": "Nenhuma transportadora atende o CEP na cotação da Intelipost e do site — nada foi registrado nem reenviado (CEP 01310-xxx; original DiasLog Standard fora da cotação; a cotação não trouxe nenhuma opção)",
          "sentToAPI": false,
          "reason": "CARRIER_NO_COVERAGE",
          "cotacao": {
            "modo": "ligado",
            "decisao": "nenhuma_atende",
            "original": "DiasLog Standard",
            "porque": "nao_atende",
            "originalAtendePor": [],
            "fonte": "site",
            "fontes": { "intelipost": "ok", "site": "ok" },
            "atendem": [],
            "pesoEstimado": false
          }
        }
      },
      {
        "status": 200,
        "description": "OUT_OF_STOCK: falta de saldo, para quem não manda esperaDeSaldo true (com ele, a resposta é WAITING_STOCK, a não ser com ESPERA_DE_SALDO=off). O Cosmos recusou o reenvio por SKU sem saldo (HTTP 422) ou, com ERP_DO_COSMOS=on (2026-12-15), o pedido já tem um reenvio travado sem saldo no ERP do Cosmos, que o Cosmos tenta de novo a cada 3 h. A rota não regrava a linha nesse caso (decisão de 2026-12-15: sem saldo não vai à planilha nem ao Metabase), então nada foi registrado e não há reason nem aviso; não repita igual, encaminhe para tratativa manual.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "OUT_OF_STOCK"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o SKU sem saldo."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial: { sku, quantity } dos itens pedidos."
          }
        ],
        "example": {
          "code": "OUT_OF_STOCK",
          "message": "Não foi possível reenviar: o SKU KS01002 está sem saldo no Cosmos. Verifique o estoque ou solicite reenvio manual.",
          "sentToAPI": false
        }
      },
      {
        "status": 200,
        "description": "WAITING_STOCK (2026-12-15, só com esperaDeSaldo true): falta de saldo, e o reenvio espera; sem reason e sem aviso ao time, e a rota não o regrava (só reposta o API_ERROR). Com idSolicitacao, o Cosmos recusou por SKU sem saldo e a solicitação foi registrada como \"Esperando Cosmos liberar saldo\": o CX Hub tenta de novo sozinho 3 vezes em até 18 h, conferindo antes de cada tentativa se o reenvio já existe no Cosmos. Sem idSolicitacao (só com ERP_DO_COSMOS=on), o pedido já tem um reenvio criado no Cosmos e travado sem saldo no ERP: nada foi registrado, e o Cosmos tenta de novo a cada 3 h. Nos dois casos, diga à cliente que o reenvio está em andamento e não repita a solicitação.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "WAITING_STOCK"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o SKU sem saldo e o que acontece: o registro e as 3 tentativas, ou o reenvio travado que o Cosmos vai tentar de novo. Texto para a agente, não para a cliente."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false: o reenvio ainda não foi criado."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": "condicional",
            "description": "O id do caso registrado em espera. Ausente quando nada foi registrado (o reenvio travado sem saldo no ERP)."
          },
          {
            "name": "statusRegistrado",
            "type": "string",
            "required": "condicional",
            "description": "\"Esperando Cosmos liberar saldo\", quando o caso foi registrado."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial: { sku, quantity } dos itens pedidos."
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": "condicional",
            "description": "A decisão da cotação, quando ela rodou antes (COTACAO_NO_BOT ligado ou modo de teste), como nas outras respostas."
          }
        ],
        "example": {
          "code": "WAITING_STOCK",
          "message": "O SKU KS01002 está sem saldo no Cosmos agora. O reenvio foi registrado como \"Esperando Cosmos liberar saldo\", e o CX Hub tenta de novo sozinho 3 vezes em até 18 h (estoque novo leva até 12 h para chegar ao Cosmos). Não repita a solicitação.",
          "sentToAPI": false,
          "idSolicitacao": "3b8e2d1c-5a4f-4e6b-9c7d-2f1a0b9c8d7e",
          "statusRegistrado": "Esperando Cosmos liberar saldo"
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SHEETS_ERROR com reason SHEET_WRITE_FAILED: a solicitação entrou (ou pode ter entrado) na fila do Metabase, mas a linha não chegou à planilha ou entrou sem as fórmulas; o suporte já foi avisado; não repita. Desde a v56, a linha que não chegou fica guardada e o cron do lote a grava sozinho (por até 3 dias): a mensagem diz \"a linha da planilha ficou para daqui a pouco\", o GET /api/planilha/linha com o idSolicitacao diz quando ela entrou, e o suporte só é avisado se o CX Hub desistir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que foi gravado e termina com \"NÃO repita a solicitação.\" (precedido do motivo quando houve degradação)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio foi criado no Cosmos."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Só a planilha falhou.",
            "enum": [
              "SHEET_WRITE_FAILED"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso na fila do Metabase."
          },
          {
            "name": "items",
            "type": "array",
            "required": "condicional",
            "description": "Só no reenvio parcial sem degradação: { sku, quantity } de cada item."
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "O reenvio foi processado com sucesso no Cosmos e a solicitação entrou na fila do Metabase, mas a planilha não foi atualizada. NÃO repita a solicitação.",
          "sentToAPI": true,
          "reason": "SHEET_WRITE_FAILED",
          "idSolicitacao": "8c5e2f4a-1b3d-4f6e-9a7c-0d2e4b6f8a10"
        }
      },
      {
        "status": 200,
        "description": "SHEETS_ERROR com reason ROW_UNCERTAIN: a entrada na fila do Metabase não foi confirmada (o código fica SHEETS_ERROR por contrato: desde 2026-12-11, com as planilhas desligadas, só a fila ficou incerta; com PLANILHAS=on, a linha entrou na planilha); o time é avisado; não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que foi gravado e pede para não repetir."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio foi criado no Cosmos."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro incerto.",
            "enum": [
              "ROW_UNCERTAIN"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "UUID do caso, para o suporte conferir."
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Não deu para confirmar a entrada da solicitação na fila do Metabase (a fila respondeu HTTP 502). NÃO repita a solicitação: confira na lista de reenvios em alguns minutos ou avise o suporte.",
          "sentToAPI": false,
          "reason": "ROW_UNCERTAIN",
          "idSolicitacao": "8c5e2f4a-1b3d-4f6e-9a7c-0d2e4b6f8a10"
        }
      },
      {
        "status": 200,
        "description": "SHEETS_ERROR com reason RECORD_UNAVAILABLE: a fila do Metabase recusou o caso e nada foi registrado; com sentToAPI false pode repetir, com sentToAPI true o reenvio já saiu no Cosmos e repetir criaria outro.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz se o Cosmos já processou e o motivo da fila."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "true quando o reenvio já foi criado no Cosmos antes da recusa."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro com certeza não feito.",
            "enum": [
              "RECORD_UNAVAILABLE"
            ]
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "O reenvio foi processado com sucesso no Cosmos, porém houve um erro ao registrar a solicitação (a fila respondeu HTTP 400 INVALID_REQUEST).",
          "sentToAPI": true,
          "reason": "RECORD_UNAVAILABLE"
        }
      },
      {
        "status": 400,
        "description": "Payload inválido (JSON torto, brand ausente ou não aceita, testMode não booleano, order.ecommerceOrderId ausente fora do modo de teste); a solicitação é descartada e o time é avisado; corrija e reenvie.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Invalid JSON payload\", \"Invalid brand: (ausente)\", \"Invalid brand: <marca> (não está entre as marcas de reenvio da rota dados)\", \"Invalid brand: <marca> (marca desconhecida)\", \"Invalid testMode: expected boolean\" ou \"Missing order.ecommerceOrderId: obrigatório fora do modo de teste\"."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Solicitação descartada.",
            "enum": [
              "INVALID_PAYLOAD"
            ]
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Invalid brand: nivea (não está entre as marcas de reenvio da rota dados)",
          "sentToAPI": false,
          "reason": "INVALID_PAYLOAD"
        }
      },
      {
        "status": 401,
        "description": "x-bot-secret ausente ou errado (mesma resposta nos dois casos); o corpo nem é lido e não há aviso; corrija o segredo antes de repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não autorizado.",
          "sentToAPI": false
        }
      },
      {
        "status": 422,
        "description": "Reenvio parcial recusado: isFullReshipment false com reshipment.items vazio ou ausente, ou itens que não conferem com o pedido (SKU fora do pedido, quantidade inválida ou maior que a original, lineItemId de outra linha, SKU repetido em várias linhas sem lineItemId); nada é gravado; corrija os itens e reenvie.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Recusa do reenvio parcial.",
            "enum": [
              "INVALID_ITEMS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Lista todos os problemas, um por item, separados por ponto e vírgula."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Itens não conferem.",
            "enum": [
              "INVALID_ITEMS"
            ]
          }
        ],
        "example": {
          "code": "INVALID_ITEMS",
          "message": "Itens do reenvio parcial não conferem com o pedido: KS99999: SKU não está no pedido; KS03010: quantidade 3 maior que a do pedido (2)",
          "sentToAPI": false,
          "reason": "INVALID_ITEMS"
        }
      },
      {
        "status": 424,
        "description": "Só com COTACAO_NO_BOT ligado (2026-12-08): nem o site da Gobeaute nem, desde 2026-12-28, a Intelipost responderam à cotação (sem a chave, chave recusada com 401 ou 403, ou 429, 5xx e tempo esgotado também na nova tentativa). Nada foi registrado nem enviado ao Cosmos e o time é avisado. Repetir é seguro: a falta de resposta nunca é guardada. Nunca acontece com a original dos Correios, que fica sem cotar. Vem depois das guardas e antes do dedup do registro, também no modo de teste.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre CARRIER_QUOTE_UNAVAILABLE.",
            "enum": [
              "CARRIER_QUOTE_UNAVAILABLE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "A cotação ficou sem resposta.",
            "enum": [
              "CARRIER_QUOTE_UNAVAILABLE"
            ]
          },
          {
            "name": "cotacao",
            "type": "object",
            "required": true,
            "description": "A decisão da cotação (decisao sem_resposta, fonte nenhuma), com os campos do apiPreview.cotacao do SUCCESS_TEST_MODE e o motivo (as mensagens do site e da Intelipost, com o CEP mascarado, ou a chave que falta, como em \"sem a COTACAO_GOBEAUTE_API_KEY\"). Vem também fora do modo de teste, desde 2026-12-08."
          }
        ],
        "example": {
          "code": "CARRIER_QUOTE_UNAVAILABLE",
          "message": "Não foi possível cotar o frete na Intelipost nem no site da Gobeaute — nada foi registrado nem reenviado. Repetir é seguro.",
          "sentToAPI": false,
          "reason": "CARRIER_QUOTE_UNAVAILABLE",
          "cotacao": {
            "modo": "ligado",
            "decisao": "sem_resposta",
            "original": "DiasLog Standard",
            "motivo": "a cotação do site não respondeu (sem resposta em 8 s), e a Intelipost também não (HTTP 503)",
            "originalAtendePor": [],
            "fonte": "nenhuma",
            "fontes": { "intelipost": "falhou", "site": "falhou" },
            "atendem": [],
            "pesoEstimado": false
          }
        }
      },
      {
        "status": 500,
        "description": "Exceção inesperada antes de haver o que registrar; pelo comentário do código nenhuma linha foi gravada e o time é avisado; pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Falha nossa.",
            "enum": [
              "INTERNAL_ERROR"
            ]
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema.",
          "sentToAPI": false,
          "reason": "INTERNAL_ERROR"
        }
      },
      {
        "status": 502,
        "description": "Salvaguarda do modo de teste: testMode true recebeu resposta de fluxo real; um reenvio pode ter sido executado; não repita e avise o time.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa (precedida do motivo quando houve degradação)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Modo de teste violado.",
            "enum": [
              "TEST_MODE_VIOLATION"
            ]
          },
          {
            "name": "apiPreview",
            "type": "object",
            "required": "condicional",
            "description": "O corpo que iria ao Cosmos, quando havia automação montada."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O modo de teste foi ignorado pelo fluxo: a resposta indica reenvio real. Um reenvio pode ter sido executado — avise o time antes de repetir.",
          "sentToAPI": false,
          "reason": "TEST_MODE_VIOLATION"
        }
      },
      {
        "status": 503,
        "description": "Porta fechada: o BOT_RESEND_SECRET não está configurado no ambiente e toda chamada é recusada antes de ler o corpo; o time é avisado; repita só depois de configurado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Endpoint não configurado.",
          "sentToAPI": false
        }
      },
      {
        "status": 503,
        "description": "Registro indisponível: fila sem configuração (ou a planilha, com PLANILHAS=on; fora do modo de teste), ou o dedup (ou a checagem do crossDedup) não conseguiu ler a fila (com o Data Mart fora, vale só a fila); nada foi registrado nem enviado e o time é avisado (a falha da checagem do crossDedup vai só ao log); pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre UNKNOWN_ERROR.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que falta ou que o dedup falhou (precedido do motivo quando houve degradação)."
          },
          {
            "name": "sentToAPI",
            "type": "boolean",
            "required": true,
            "description": "Sempre false."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Registro com certeza não feito.",
            "enum": [
              "RECORD_UNAVAILABLE"
            ]
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar as solicitações recentes — nada foi registrado nem reenviado. Tente novamente.",
          "sentToAPI": false,
          "reason": "RECORD_UNAVAILABLE"
        }
      }
    ],
    "notes": [
      "Decida pelo code e pelo reason do corpo, nunca pelo status HTTP nem pelo texto do message: DUPLICATE_RESEND, OUT_OF_STOCK, WAITING_STOCK e SHEETS_ERROR chegam como 200, e o message muda de redação.",
      "Ordem das checagens: segredo configurado (503) → x-bot-secret (401) → JSON (400) → brand presente e aceita (400) → testMode booleano (400) → reshipment.carrier.fixa e vetadas (400) → order.ecommerceOrderId fora do teste (400) → reenvio parcial com itens (422) → com crossDedup true, o reembolso do pedido nas 24 h (REFUND_EXISTS, ou 503 se o registro não responder) → busca do pedido e guardas → com COTACAO_NO_BOT ligado, a cotação (424 CARRIER_QUOTE_UNAVAILABLE, ou o registro sem automação CARRIER_NO_COVERAGE; com retryNoCoverage ou reshipment.carrier.fixa true, 200 CARRIER_NO_COVERAGE sem gravar) → no registro: dedup (DUPLICATE_RESEND) → o chargeback do pedido, sem travaChargeback false (CHARGEBACK_EXISTS ou, com travaChargebackEstrita true, CHARGEBACK_NOT_CHECKED) → a troca do SKU antigo pelo atual e a conferência do nome, do telefone e do endereço de entrega (2026-12-15, as mesmas do /api/sheets/append) → Cosmos (na denavita, na gobeaute e na bncachos com REENVIO_NO_BLING=on, o Bling; com esperaDeSaldo true, a falta de saldo responde WAITING_STOCK) → fila → planilha (só com PLANILHAS=on).",
      "Cotação do frete (COTACAO_NO_BOT, 2026-12-08, decisão deste app): só no reenvio que iria ao Cosmos, depois das guardas, e, desde 2026-12-23, no reenvio da apice que sairia pela Loggi. Nele, a cotação só muda a transportadora do registro, a resposta traz o cotacao com decisao troca e porque desativada e, sem opção do site ou sem resposta, vale Correios Sedex, sem 424. Desde 2026-12-28 são a Intelipost e o site juntos (a nota seguinte); esta descreve a parte do site e a decisão com a Intelipost fora. O site, desde 2026-12-10, é a API de cotação do site da Gobeaute, a mesma do checkout (POST cotacao.gobeaute.com.br/api/v1/quote/{marca}, com a chave COTACAO_GOBEAUTE_API_KEY no x-api-key), porque a Intelipost dava respostas inconsistentes; de 08 a 10/12 era a Intelipost pelo GoAccess. Uma pergunta por reenvio, com o CEP de entrega e os SKUs, com o peso da remessa do pedido no Data Mart (sem ela, 1 kg); o CD de origem quem escolhe é o site. O site só devolve o que o checkout venderia para o CEP: a melhor opção de cada modalidade (Normal e Expresso). A original dos Correios (Sedex ou PAC) fica sempre, sem perguntar, porque os Correios atendem todo CEP. A original que o site trouxe segue; a que ele não trouxe é trocada pela opção de menor frete do site que tem cadastro no mapa do CX Hub (empate: o menor prazo), e os comentários da linha ganham \"Original X não atende o CEP 01310-xxx na cotação do site; reenvio por Y (cotação: frete R$ 6,90, 3 dias)\". A resposta do site vale 3 dias para a mesma marca e o mesmo CEP, inclusive em outro pedido; a sem nenhuma opção não vale, e o site é perguntado de novo (2026-12-24); a falta de resposta nunca é guardada, e o 5xx, o 429 e o tempo esgotado têm uma nova tentativa. Em simular, a cotação roda depois da resposta e não muda nada; no modo de teste, roda antes e a decisão vem no cotacao e no apiPreview.cotacao. Desligado, ou sem o secret, nada muda. Os serviços desativados (a DiasLog SP, desde 2026-12-08, porque o CD SP fechou em 03/2026, e a Loggi, desde 2026-12-23, porque não coleta mais na Estoca) nunca são escolhidos, nem quando o site os traz: a original desativada vai à troca (porque: desativada), e a anotação diz \"Original X: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por Y (…)\", sem o CEP. Sem a cotação, o reenvio com ela é registrado sem automação (reason CARRIER_DISABLED). A cotação usa o que sobra da fase do Cosmos (até 25 s), sem tocar na reserva das postagens: o orçamento de 150 s não muda.",
      "As duas fontes da cotação (2026-12-28, decisão deste app): em 24/12/2026, um lote pediu J&T em 580 reenvios, e 14 saíram por outra transportadora, porque o site só devolve a melhor opção de cada modalidade, e a ausência da J&T foi lida como falta de cobertura. Desde então, a Intelipost (POST {INTELIPOST_GATEWAY_URL}/{marca}/quote_by_product, pelo GoAccess: uma pergunta só pela transportadora pedida e uma pelas opções da conta) e o site são perguntados ao mesmo tempo, dentro do mesmo prazo. A pedida atende se a Intelipost a cotou ou se o site a trouxe, e então fica, mesmo mais cara. Só é trocada quando a Intelipost diz que ela não atende e o site não a trouxe, pela opção de menor custo da Intelipost (empate: o menor prazo). A opção que só o site trouxe tem o custo perguntado numa segunda rodada; sem ele, fica no fim da lista, pelo prazo. O preço do site nunca é comparado com o custo da Intelipost. Se a Intelipost falhar, vale o site, como na nota acima. Se só o site falhar, decide a Intelipost, e só troca se ela disser que a pedida não atende. Sem resposta das duas, 424. O GoAccess aceita 10 consultas a cada 10 s, e o que não couber no prazo fica sem custo. A resposta da Intelipost não é guardada.",
      "reshipment.carrier.fixa e reshipment.carrier.vetadas (2026-12-28, decisão deste app) servem ao lote que não pode ser trocado à revelia.",
      "A decisão da cotação na resposta (cotacao, 2026-12-08, pedido do extravios-gobeaute): sempre que a cotação roda antes da resposta (COTACAO_NO_BOT ligado, ou o modo de teste), toda resposta que sai depois dela traz o campo cotacao (o sucesso, o registro sem automação, o DUPLICATE_RESEND, o CARRIER_NO_COVERAGE e o 424), menos o CHARGEBACK_EXISTS e o CHARGEBACK_NOT_CHECKED, que voltam sozinhos. Nunca leva o CEP nem a chave. Em simular fora do modo de teste não vem, e as marcas sem Cosmos não são cotadas.",
      "retryNoCoverage (2026-12-08, decisão deste app): é opcional porque o Typebot e a tela tratam o \"nenhuma atende\" pelo registro sem automação (reason CARRIER_NO_COVERAGE); quem manda é o extravios-gobeaute, que prefere tentar de novo a deixar uma linha para tratativa manual.",
      "crossDedup (2026-11-30, decisão deste app): reenvio e reembolso do mesmo pedido não andam juntos. É opcional porque a tela do CX Hub, o Typebot e o Portal não conhecem o REFUND_EXISTS; quem manda é o extravios-gobeaute. O espelho no /api/refund/submit é o RESEND_EXISTS.",
      "As marcas aceitas vêm da rota dados (as mesmas do formulário de reenvio da tela); se ela não responder em 5 s, valem as 11 marcas do enum.",
      "Busca do pedido: nas marcas com Cosmos usa só os dígitos de order.ecommerceOrderId e aceita o external_id SH<dígitos><2 letras> ou #SHOPIFY<dígitos>; nas marcas sem Cosmos procura SH<dígitos><sufixo da marca> (AP, YE, DN, GB, BN) e depois só os dígitos na Shopify (últimos 60 dias) e, sem o pedido, no Data Mart (a Gobeaute só na Shopify). O pedido da Gocreators (GC<dígitos><sigla>) é buscado pelo nome inteiro em todas as fontes: no Cosmos, o external_id dele é o GC; na Shopify, name:GC…; no Data Mart, o order_name. Os valores do reason não mudam.",
      "Toda reprovação de guarda grava a solicitação sem automação, então corrigir o dado (endereço, CEP, número) e chamar de novo para o mesmo pedido em 24 h volta DUPLICATE_RESEND; não confirmado se há um caminho previsto para reenviar com a correção.",
      "OUT_OF_STOCK (a falta de saldo, sem esperaDeSaldo true: do Cosmos na hora ou do reenvio travado sem saldo no ERP) e WAITING_STOCK (com ele) são as únicas recusas do Cosmos que a rota não regrava como ERP_REFUSED (ela só reposta quando o code é API_ERROR), de propósito (2026-12-15), e nenhuma das duas tem reason nem aviso ao time. No OUT_OF_STOCK, a solicitação não fica registrada em lugar nenhum, nem na planilha nem no Metabase; no WAITING_STOCK com idSolicitacao, ela já foi registrada em espera, e o cron do lote cuida das novas tentativas.",
      "API_ERROR e API_TIMEOUT nunca chegam a quem chama esta rota: API_ERROR vira a repostagem com reason ERP_REFUSED, e API_TIMEOUT não é mais produzido.",
      "ERP_REFUSED cobre recusa e falta de resposta do Cosmos, e também a consulta do reenvio anterior sem resposta (nada foi criado), o pedido sem o nome, o telefone com DDD, a rua, a cidade e a UF ou o CEP que o ERP do Cosmos exige (2026-12-15: nada foi criado, e o dado que falta vai aos comentários da linha) e, com ERP_DO_COSMOS=on, o reenvio anterior travado no ERP do Cosmos por outro motivo que não a falta de saldo, de qualquer idade (nada foi criado; o reenvio travado e o motivo vão aos comentários da linha); o erro do ERP vai só aos comentários da linha e ao aviso, não ao message, e quando o Cosmos não respondeu ao POST a remessa pode ter saído.",
      "Antes de criar o reenvio, o registro pergunta ao Cosmos se o pedido já tem um das últimas 24 h e não cancelado (a mesma consulta do /api/sheets/append): com um, a solicitação é registrada com automação e com ele, sem criar outro, e a resposta é a de sucesso.",
      "Sem addressChange (ou com enabled false) o reenvio executa no endereço original do pedido; o CEP do endereço novo só tem o formato conferido (8 dígitos), não a existência.",
      "Em marca com Cosmos, a remessa é sempre montada a partir do pedido real: o pedido inteiro, ou só reshipment.items no parcial; problemItems e reshipmentItems são texto da linha.",
      "Exemplo de reenvio parcial (Portal de Cancelamento): \"reshipment\": { \"isFullReshipment\": false, \"items\": [{ \"sku\": \"KS01002\", \"quantity\": 1, \"lineItemId\": 9912001 }], \"removedItems\": [{ \"sku\": \"KS05007\", \"quantity\": 1, \"lineItemId\": 9912003 }] }, e a resposta ecoa items: [{ \"sku\": \"KS01002\", \"quantity\": 1 }].",
      "O eco items vem quando o reenvio parcial conferiu e não houve degradação; nas respostas degradadas (com reason de guarda ou ERP_REFUSED) ele não vem.",
      "Campos opcionais do corpo aceitam null, que vale como ausente; token e cosmosToken no corpo são ignorados (o token do Cosmos é gerado no servidor).",
      "O dedup roda também no modo de teste (um reenvio real do mesmo pedido em 24 h devolve DUPLICATE_RESEND no ensaio), e o ensaio não grava nada: o guia docs/qa-reenvio-bot.md do CX Hub, que fala em aba TESTE e em 504 API_TIMEOUT, está desatualizado nesses pontos.",
      "O 503 da porta fechada não traz reason: GATE_CLOSED só aparece no aviso ao time.",
      "Avisos ao time vão ao Slack só nos reasons que são do time; dado da cliente ou do pedido (ORDER_NOT_FOUND, NEW_ADDRESS_*, NOT_ELIGIBLE, AUTOMATION_OFF, INVALID_ITEMS, CARRIER_NO_COVERAGE, CARRIER_DISABLED) não gera aviso.",
      "Na apice, na yenzah e na denavita, o registro confere o pedido no Data Mart (ADR-018, o mesmo do /api/sheets/append): a NF, o CD e o valor da NF de reenvio do Data Mart entram no lugar dos que o bot mandou (sem a NF no Data Mart, vale a do metacampo da Shopify ou a da Intelipost ao vivo), e o pedido que o Data Mart prova não faturado, com essas fontes sem NF, é registrado com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 voltava 422 ORDER_NOT_INVOICED, que não sai mais). O /api/datamart/order-context mostra o mesmo antes de pedir.",
      "O responsável padrão da apice (decisão do usuário de 2026-12-22): o reenvio da apice registrado por esta rota nasce Pendente, com o \"Grok Bot\" de responsável da execução, como no /api/sheets/append. Na fila, isso vai numa atualização da execução logo depois do caso. Com PLANILHAS=on, a linha sai com \"Pendente\" no Status do Reenvio e \"Grok Bot\" no Responsável Reenvio. A env RESPONSAVEL_PADRAO=off volta ao de antes sem deploy.",
      "Tempo: o orçamento é de 150 s (a fase de busca do pedido recebe 150 s menos 2×TIMEOUT, 5 s da rota dados, 16 s da fila, 25 s da planilha, 2,5 s do aviso e 5 s de folga, com piso de 8 s, e cada postagem tem teto de min(TIMEOUT, 44,25 s)); o GoDeploy não impõe maxDuration, então configure o Typebot para esperar pelo menos 150 s.",
      "Não confirmado: o que acontece com o registro se quem chama desistir da conexão antes da resposta (se o Worker segue até gravar).",
      "Não confirmado: o comportamento do dedup e da busca no modo de teste sem order.ecommerceOrderId (pelo código, o pedido não é achado e a resposta degrada com ORDER_NOT_FOUND).",
      "Pelo roteador do app, outro método responde 405 { code: \"METHOD_NOT_ALLOWED\", message: \"Use POST nesta rota.\" } com o header Allow."
    ],
    "sources": [
      "cxhub/app/api/reenvio/bot/route.ts",
      "cxhub/modules/reenvios/actions/cotacaoDoBot.ts",
      "cxhub/shared/lib/cotacao/cotacao.ts",
      "cxhub/shared/lib/cotacao/cotacaoServer.ts",
      "cxhub/shared/lib/cotacao/cotacaoDaIntelipost.ts",
      "api/cacheDaCotacao.ts",
      "cxhub/modules/reenvios/actions/adaptBotPayload.ts",
      "cxhub/modules/reenvios/actions/buildBotResendData.ts",
      "cxhub/modules/reenvios/actions/buildSubmissionData.ts",
      "cxhub/modules/reenvios/actions/shouldSendToAPI.ts",
      "cxhub/modules/reenvios/actions/resolvePartialReshipment.ts",
      "cxhub/modules/reenvios/actions/marcasDoBot.ts",
      "cxhub/modules/reenvios/actions/postResendWebhook.ts",
      "cxhub/modules/reenvios/actions/processResend.ts",
      "cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos.ts",
      "cxhub/modules/reenvios/actions/conferenciaDoReenvio.ts",
      "cxhub/modules/reenvios/actions/cosmosResend.ts",
      "cxhub/modules/reenvios/types/sheets.ts",
      "cxhub/shared/lib/datamart/conferenciaServer.ts",
      "cxhub/shared/lib/alerts/types.ts",
      "cxhub/shared/lib/alerts/policy.ts",
      "cxhub/shared/lib/constants.ts",
      "cxhub/shared/lib/format.ts",
      "cxhub/shared/lib/cosmos/server.ts",
      "cxhub/shared/lib/cosmos/client.ts",
      "cxhub/shared/lib/shopify/buscarPedidoNoGateway.ts",
      "cxhub/shared/lib/shopify/nomeDoPedido.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/sheets/gravarLinha.ts",
      "cxhub/shared/lib/execucaoPadrao.ts",
      "api/roteador.ts",
      "docs/api.md",
      "cxhub/__tests__/integration/api-reenvio-bot.test.ts",
      "cxhub/__tests__/integration/api-reenvio-bot-cosmos.test.ts",
      "cxhub/__tests__/integration/api-reenvio-bot-alertas.test.ts",
      "cxhub/__tests__/integration/api-reenvio-bot-parcial.test.ts",
      "cxhub/__tests__/integration/api-reenvio-bot-sem-cosmos.test.ts",
      "cxhub/__tests__/integration/api-checagem-cruzada.test.ts",
      "cxhub/__tests__/reenvios/processResend.test.ts",
      "api/checagemCruzada.ts",
      "cxhub/modules/reenvios/actions/reenvioNoBling.ts",
      "cxhub/shared/lib/bling/blingResender.ts",
      "api/reenviosNoBling.ts",
      "api/quemChama.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/refund/submit",
    "tag": "Reembolso",
    "summary": "Registra uma solicitação de reembolso",
    "description": "Confere os campos obrigatórios, barra o reembolso do mesmo pedido feito nas últimas 24 h (fila + raw; com o Data Mart fora, só a fila, com a janela 30 min maior), entrega o caso REEMBOLSO à fila do Metabase (o lote o leva à DAG em até 10 min), e o registro termina na fila: desde 2026-12-11 as planilhas das marcas estão desligadas (com PLANILHAS=on, só depois da fila a linha vai à planilha da marca, menos na Gobeaute, que nunca teve planilha). A chave Pix (pixKey) vai à fila só cifrada (e, com PLANILHAS=on, à planilha de toda marca com planilha), como veio (nunca recusada por formato); só vai normalizada quando vem o pixKeyType e a chave bate com ele. Na apice, na yenzah e na denavita (ADR-018), junto do dedup, o pedido é conferido no Data Mart: a NF e o CD do Data Mart entram no lugar dos que vieram (o que o /api/datamart/order-context mostra), e o pedido sem NF de venda é registrado com a NF que veio e a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17 era recusado com 422). Não existe modo de teste: toda chamada válida registra de verdade. Com a trava REGISTRAR_FALHA_DA_TELA=on (desligada por padrão; 2026-11-27), o reembolso da tela que não deu certo também é registrada, sem execução, e a nova tentativa manda o idSolicitacao dela (veja a resposta REGISTRADO_SEM_EXECUCAO). Com crossDedup true (2026-11-30), o pedido que já tem reenvio nas 24 h não é registrado (RESEND_EXISTS).",
    "routeHeader": null,
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca da solicitação, em minúsculas e sem espaços (a rota não normaliza).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria",
            "apice",
            "yenzah",
            "denavita",
            "gobeaute",
            "bncachos"
          ]
        },
        {
          "name": "data",
          "type": "object",
          "required": true,
          "description": "Os dados do reembolso."
        },
        {
          "name": "idSolicitacao",
          "type": "string",
          "required": false,
          "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: a nova tentativa de um reembolso registrado sem execução manda o idSolicitacao que a resposta dele trouxe (reason REGISTRADO_SEM_EXECUCAO). O mesmo caso e a mesma linha são reescritos, e o dedup não barra esse caso. Sem o id, ou com um que não é de uma tentativa sem execução deste pedido, vale o caso mais recente do pedido nas últimas 24 h, se ele for sem execução (2026-12-07); com a trava desligada, nem é lido. Se vier, tem de ser texto (outro tipo dá 400)."
        },
        {
          "name": "crossDedup",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-11-30): antes de qualquer gravação, confere se o pedido (data.ecommerceOrderId) já tem reenvio não cancelado da mesma marca nas últimas 24 h (fila + raw, a regra do dedup) e, com um, responde RESEND_EXISTS sem gravar nada. Quem não manda (a tela) segue como antes."
        },
        {
          "name": "travaChargeback",
          "type": "boolean",
          "required": false,
          "description": "Ligada por padrão desde 2026-12-30 (até ali, só com true): pedido com chargeback não tem reenvio nem reembolso. Só o false (booleano) a desliga, para o pedido que o time de chargeback liberou, e o registro leva a nota [TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE <quem pediu>] nas observações. Depois de o crossDedup e do dedup do reembolso (RESEND_EXISTS e DUPLICATE_REFUND respondem antes) e antes de qualquer gravação (fila, planilha, Cosmos), confere no Data Mart se a operadora do cartão abriu chargeback para o pedido (qualquer motivo e situação, na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca) e, com um, responde CHARGEBACK_EXISTS sem gravar nada, nem com a trava REGISTRAR_FALHA_DA_TELA. Vale também no modo de teste. Só nas marcas que estão no Data Mart: as 9 Gobeaute e a bncachos (na gobeaute não roda). Com o Data Mart fora ou sem resposta em 3 s, não barra: registra, com a nota [CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA] nas observações. (com travaChargebackEstrita true, não registra). O dossiê do Pagar.me sem o número da loja, quase todos anteriores a 25/11/2026, não é achado."
        },
        {
          "name": "travaChargebackEstrita",
          "type": "boolean",
          "required": false,
          "description": "Só true tem efeito (2026-12-30; para as chamadas automáticas): quando a trava do chargeback não consegue conferir (Data Mart fora, sem resposta em 3 s ou número do pedido ilegível), responde CHARGEBACK_NOT_CHECKED com retryable true e não grava nada, em vez de registrar com a nota. Na gobeaute, que não está no Data Mart, não tem efeito. Com travaChargeback false, a trava não roda e este campo é ignorado."
        },
        {
          "name": "data.brand",
          "type": "string",
          "required": true,
          "description": "Não pode faltar nem ser null, mas o valor não é usado: vale o brand de fora."
        },
        {
          "name": "data.handledBy",
          "type": "string",
          "required": true,
          "description": "Agente responsável; com o valor exato \"Bot\", o registro leva também um caso de cancelamento e ignora policyException."
        },
        {
          "name": "data.sourceChannel",
          "type": "string",
          "required": true,
          "description": "Origem da reclamação (o formulário usa, por exemplo, \"Chat Atendimento\" ou \"Reclame Aqui\")."
        },
        {
          "name": "data.supportTicketId",
          "type": "string",
          "required": true,
          "description": "ID do atendimento."
        },
        {
          "name": "data.originWarehouse",
          "type": "string",
          "required": true,
          "description": "CD de origem do pedido. Na apice, na yenzah e na denavita vale o do Data Mart (CD ES, CD RJ ou CD MG); o que veio só fica quando o Data Mart não respondeu."
        },
        {
          "name": "data.customerName",
          "type": "string",
          "required": true,
          "description": "Nome do cliente; nunca vai para a fila. Só a planilha o gravava: desde 2026-12-11 (planilhas desligadas) não é guardado, e com PLANILHAS=on volta a ir à planilha."
        },
        {
          "name": "data.invoiceNumber",
          "type": "string",
          "required": true,
          "description": "Número da NF do pedido. Na apice, na yenzah e na denavita o registro grava a NF de venda do Data Mart ou, sem ela, a do metacampo custom.nf_numero da Shopify (yenzah) ou a da Intelipost ao vivo; a que veio e difere só vai para o log, e fica quando a NF não dá para conferir (o Data Mart, a Shopify ou a Intelipost ao vivo não responderam, a NF já emitida ainda não chegou ao Data Mart, ou o Tiny só tem o pedido cancelado) e quando o pedido não tem NF de venda (aí com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] nas observações; até 2026-12-17 era recusado com 422). Pode vir vazia (\"\"), e a NF nunca impede o registro: só null ou o campo ausente levam 400 (missing field). O pedido pago e cancelado na Shopify antes de faturar (sem NF em fonte nenhuma e sem remessa na Intelipost) é gravado com a NF \"0\", seja qual for a que veio (decisão de 2026-12-04). Nas 6 marcas do Cosmos, a NF que vier vazia, \"-\" ou \"na\" (o pedido do Cosmos V3 chega sem ela) é trocada pela da primeira remessa da Intelipost no Data Mart ou, sem ela, pela do metacampo da Shopify ou pela da Intelipost ao vivo, sem os zeros à esquerda; sem nenhuma, fica a que veio."
        },
        {
          "name": "data.nfeAccessKey",
          "type": "string",
          "required": true,
          "description": "Chave de acesso da NF-e (string vazia é aceita)."
        },
        {
          "name": "data.ecommerceOrderId",
          "type": "string",
          "required": true,
          "description": "Número do pedido na loja, como a solicitação o grava; o dedup compara os dígitos e o lado (GC ou não). O pedido da Gocreators vai inteiro (GC104306BB) e só é registrado com NF (veja o 422)."
        },
        {
          "name": "data.refundAmount",
          "type": "number",
          "required": true,
          "description": "Valor do reembolso em reais."
        },
        {
          "name": "data.refundReason",
          "type": "string",
          "required": true,
          "description": "Motivo do reembolso."
        },
        {
          "name": "data.refundScope",
          "type": "string",
          "required": true,
          "description": "O que é reembolsado: itens \"SKU - qtd\" e/ou \"Frete\", separados por \";\"."
        },
        {
          "name": "data.requiresReturn",
          "type": "boolean",
          "required": true,
          "description": "Se o pedido será devolvido para a operação."
        },
        {
          "name": "data.carrierName",
          "type": "string",
          "required": true,
          "description": "Transportadora do pedido original."
        },
        {
          "name": "data.orderStatus",
          "type": "string",
          "required": true,
          "description": "Status do pedido (texto; o formulário oferece opções fixas, a rota não confere)."
        },
        {
          "name": "data.isFullRefund",
          "type": "boolean",
          "required": true,
          "description": "Se o reembolso é do pedido completo."
        },
        {
          "name": "data.data_criacao",
          "type": "string",
          "required": false,
          "description": "Data da compra do pedido (dd/mm/aaaa); sem ela, a DAG de acompanhamento busca na Shopify."
        },
        {
          "name": "data.policyException",
          "type": "boolean",
          "required": false,
          "description": "Reembolso fora da política; só conta o true literal, e nunca quando handledBy é \"Bot\"."
        },
        {
          "name": "data.batchNumber",
          "type": "string | null",
          "required": false,
          "description": "Lote do produto."
        },
        {
          "name": "data.carrierTicketId",
          "type": "string | null",
          "required": false,
          "description": "Ticket aberto com a transportadora."
        },
        {
          "name": "data.notes",
          "type": "string | null",
          "required": false,
          "description": "Observações do agente; vão à fila só cifradas (observacoes_cifradas, AES-256-GCM com a CIFRA_CASO_KEY) e, com PLANILHAS=on, também à planilha. Sem a chave da cifra no app, ficam fora da fila (com PLANILHAS=on, só na planilha). Na apice, o que não deu para conferir no Data Mart ganha uma nota na frente com o motivo, como [CD/NF NÃO CONFERIDOS: DATA MART SEM RESPOSTA] ou [NF NÃO CONFERIDA: AINDA FORA DO DATA MART]; a planilha de reembolso da yenzah e da denavita não tem observações, e lá elas (com a nota) vão só à fila, cifradas."
        },
        {
          "name": "data.damagePhotoSent",
          "type": "boolean | null",
          "required": false,
          "description": "Com o motivo \"Avaria informada pelo cliente\": true quando o cliente mandou foto da caixa ou do produto, false quando não mandou. Vai à fila do Metabase como foto_avaria (a coluna da gold, para o controle de ressarcimento); nunca à planilha. Opcional: sem ele, com null ou com um valor que não é booleano, o caso vai sem o campo."
        },
        {
          "name": "data.pixKey",
          "type": "string | null",
          "required": false,
          "description": "Chave Pix da cliente, como a agente digitou. Vai à fila só cifrada (chave_pix_cifrada, AES-256-GCM com a CIFRA_CASO_KEY; sem a chave da cifra no app, fica fora da fila) e, com PLANILHAS=on, é gravada também na planilha, nas marcas com planilha (todas menos a gobeaute e a bncachos, em que a cifra na fila é o único lugar dela; até 2026-12-30 as duas a descartavam). Nunca vai ao log. Aceita qualquer texto: com trim() e sem recusa por formato. Só é normalizada quando vem o pixKeyType e a chave vale para ele (CPF e CNPJ só com dígitos, e-mail em minúsculas, celular +55…, aleatória em minúsculas com hífens). Com PLANILHAS=on, na lescent, bysamia, aua, barbours e rituaria vai para a coluna \"Recebimento - Chave Pix\"; na kokeshi, cuja planilha está deslocada, vai no fim da célula de Observações da linha (\"Chave Pix: …\"). Vazia passa, a não ser na apice, yenzah e denavita com a env CHAVE_PIX_OBRIGATORIA on (desligada neste app); nas outras marcas é sempre opcional."
        },
        {
          "name": "data.pixKeyType",
          "type": "string | null",
          "required": false,
          "description": "O tipo da chave Pix (ADR-018), opcional. Se vier e a chave valer para ele, a chave é gravada normalizada. Sem ele, com um tipo desconhecido ou com a chave fora do formato do tipo (um CPF com um dígito trocado), a chave é gravada como veio, sem recusa e sem inferir o tipo.",
          "enum": [
            "cpf",
            "cnpj",
            "email",
            "celular",
            "aleatoria"
          ]
        }
      ],
      "example": {
        "brand": "lescent",
        "data": {
          "brand": "lescent",
          "data_criacao": "20/10/2026",
          "handledBy": "Ana Souza",
          "sourceChannel": "Chat Atendimento",
          "supportTicketId": "T-48213",
          "originWarehouse": "SP",
          "customerName": "Cliente Exemplo",
          "invoiceNumber": "123456",
          "nfeAccessKey": "35261000000000000000550010001234561000000000",
          "batchNumber": null,
          "ecommerceOrderId": "SH9000105LC",
          "policyException": false,
          "refundAmount": 150.5,
          "refundReason": "Produto avariado",
          "refundScope": "LSC001 - 1;Frete",
          "requiresReturn": false,
          "carrierTicketId": null,
          "carrierName": "PAC",
          "orderStatus": "Produto avariado/extraviado",
          "isFullRefund": false,
          "notes": null
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o caso entrou na fila (com PLANILHAS=on, também a linha na planilha, menos na Gobeaute). Na apice, ele nasce Pendente, com o \"Grok Bot\" de responsável da execução (2026-12-22; veja as notas). Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Texto para mostrar ao agente."
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso na fila; é o que /api/refund/complete e /api/refund/sync pedem."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reembolso registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).",
          "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f"
        }
      },
      {
        "status": 200,
        "description": "DUPLICATE_REFUND: já há reembolso não cancelado do mesmo pedido (mesmos dígitos e o mesmo lado: o GC104306BB e o #104306 são pedidos diferentes) e marca nas últimas 24 h; nada foi registrado e repetir dá o mesmo resultado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "DUPLICATE_REFUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu e quando (dd/mm/aaaa hh:mm:ss, hora de São Paulo)."
          }
        ],
        "example": {
          "code": "DUPLICATE_REFUND",
          "message": "Já existe um reembolso para o pedido SH9000105LC feito por Bia Lima em 10/11/2026 14:32:05"
        }
      },
      {
        "status": 200,
        "description": "RESEND_EXISTS (só com crossDedup true, 2026-11-30): o pedido já tem reenvio não cancelado da mesma marca nas últimas 24 h, na fila ou na raw; nada foi registrado e repetir dá o mesmo resultado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "RESEND_EXISTS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu o reenvio e quando (dd/mm/aaaa hh:mm:ss, hora de São Paulo)."
          }
        ],
        "example": {
          "code": "RESEND_EXISTS",
          "message": "Já existe um reenvio para o pedido SH9000105LC feito por Bia Lima em 10/11/2026 14:32:05"
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_EXISTS (2026-12-04; desde 2026-12-30, em toda chamada sem travaChargeback false): o pedido tem chargeback na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca; o dinheiro volta à cliente pela contestação. Vem depois do RESEND_EXISTS e do DUPLICATE_REFUND; nada foi registrado; não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_EXISTS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, a operadora, o motivo e a data de entrada do chargeback (no do dossiê, que não tem o motivo, a data do dossiê) e que nada foi registrado."
          }
        ],
        "example": {
          "code": "CHARGEBACK_EXISTS",
          "message": "O pedido SH1029384KS tem chargeback na Rede (Mercadoria com defeito, aberto em 23/11/2026): o dinheiro volta à cliente pela contestação. Nada foi registrado."
        }
      },
      {
        "status": 200,
        "description": "CHARGEBACK_NOT_CHECKED (só com travaChargebackEstrita true, 2026-12-30): não deu para conferir o chargeback do pedido (Data Mart fora, sem resposta em 3 s ou número ilegível). Vem no lugar do CHARGEBACK_EXISTS, na mesma ordem; nada foi registrado; pode repetir em alguns minutos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho da solicitação.",
            "enum": [
              "CHARGEBACK_NOT_CHECKED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido e que nada foi registrado."
          },
          {
            "name": "retryable",
            "type": "boolean",
            "required": true,
            "description": "Sempre true: repetir é seguro."
          }
        ],
        "example": {
          "code": "CHARGEBACK_NOT_CHECKED",
          "message": "Não deu para conferir se o pedido SH1029384KS tem chargeback. Nada foi registrado: tente de novo em alguns minutos.",
          "retryable": true
        }
      },
      {
        "status": 200,
        "description": "SHEETS_ERROR sem reason: a fila recusou o caso, nada foi gravado e pode repetir (com PLANILHAS=on e a trava REGISTRAR_FALHA_DA_TELA, a linha vai e a resposta é o API_TIMEOUT abaixo); se o motivo for \"fora do contrato da DAG\", corrija o corpo antes.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Erro ao registrar o reembolso (<motivo da fila>).\""
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Erro ao registrar o reembolso (a fila respondeu HTTP 400 INVALID_REQUEST)."
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SHEETS_ERROR com reason SHEET_WRITE_FAILED: o caso entrou (ou pode ter entrado) na fila, mas a planilha falhou ou ficou sem as fórmulas de prazo e SLA; a solicitação ESTÁ registrada, NÃO repita (o suporte é avisado). Desde a v56, a linha que não entrou fica guardada e o cron do lote a grava sozinho (por até 3 dias), com a chave Pix: a mensagem diz \"a linha da planilha ficou para daqui a pouco\", o GET /api/planilha/linha com o idSolicitacao diz quando ela entrou, e o suporte só é avisado se o CX Hub desistir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz se o caso entrou ou pode ter entrado na fila e o que houve com a planilha."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Distingue este caso (registrado) do SHEETS_ERROR em que nada foi gravado.",
            "enum": [
              "SHEET_WRITE_FAILED"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso entregue à fila."
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "O reembolso entrou na fila do Metabase, mas a planilha não foi atualizada. NÃO repita a solicitação.",
          "reason": "SHEET_WRITE_FAILED",
          "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f"
        }
      },
      {
        "status": 504,
        "description": "Só com PLANILHAS=on (marcas com planilha): a linha foi gravada na planilha, mas a entrada na fila não pôde ser confirmada ou, com a trava REGISTRAR_FALHA_DA_TELA, a fila a recusou; NÃO repita, avise o suporte.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Explica a incerteza com o motivo da fila."
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso que pode estar na fila."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "O reembolso foi registrado na planilha, mas não deu para confirmar a entrada na fila do Metabase (a fila respondeu HTTP 502). NÃO repita a solicitação: avise o suporte.",
          "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f"
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT sem planilha (toda marca desde 2026-12-11, com as planilhas desligadas; com PLANILHAS=on, só a gobeaute): a entrada na fila não pôde ser confirmada; NÃO repita, confira a lista de reembolsos em alguns minutos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Explica a incerteza com o motivo da fila."
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso que pode estar na fila."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada do reembolso na fila do Metabase (a fila não respondeu em 8000ms). NÃO repita a solicitação: confira na lista de reembolsos em alguns minutos ou avise o suporte.",
          "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f"
        }
      },
      {
        "status": 422,
        "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: o reembolso da tela não deu certo (o pedido cancelado antes de faturar por fraude ou com chargeback, a chave Pix exigida e ausente, o dedup fora do ar) e foi registrado sem execução. Na apice, nunca (2026-12-07): a falha volta sem registro, como sem a trava. O code, o message e o status HTTP são os de antes (422, ou 503 no dedup fora do ar); vêm a mais o reason, o idSolicitacao e o statusRegistrado. A nova tentativa reescreve o mesmo caso e a mesma linha: pelo idSolicitacao no corpo ou, sem ele, pelo pedido (o caso sem execução mais recente dele nas últimas 24 h). O reembolso do Bot nunca é registrado assim.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "O de antes.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O texto de antes."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "O reembolso foi registrado sem execução.",
            "enum": [
              "REGISTRADO_SEM_EXECUCAO"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O caso registrado: é o que a nova tentativa manda de volta no corpo."
          },
          {
            "name": "statusRegistrado",
            "type": "string",
            "required": true,
            "description": "O status que a linha recebeu: \"Reembolso não realizado (pedido cancelado por fraude)\", \"Reembolso não realizado (pedido com chargeback)\", \"Reembolso não realizado (chave Pix inválida)\" ou \"Reembolso não realizado (erro de comunicação com o registro)\"."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O pedido SH1000001YE foi cancelado por fraude na Shopify antes de ser faturado: o reembolso não é registrado por aqui.",
          "idSolicitacao": "5b2e8c1d-3a4f-4b6e-8d9c-0e1f2a3b4c5d",
          "reason": "REGISTRADO_SEM_EXECUCAO",
          "statusRegistrado": "Reembolso não realizado (pedido cancelado por fraude)"
        }
      },
      {
        "status": 400,
        "description": "UNKNOWN_ERROR: falta brand ou data (\"Missing brand or data\") a marca não é aceita (\"Invalid brand: <valor>\") ou o idSolicitacao não é texto; nada foi registrado, corrija antes de repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Missing brand or data\" ou \"Invalid brand: <valor>\"."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Invalid brand: Lescent"
        }
      },
      {
        "status": 400,
        "description": "UNKNOWN_ERROR: campo obrigatório de data ausente ou null; nada foi consultado nem registrado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"missing field(s): \" seguido dos campos, separados por vírgula."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "missing field(s): carrierName, nfeAccessKey"
        }
      },
      {
        "status": 422,
        "description": "UNKNOWN_ERROR, só apice, yenzah e denavita: falta a chave Pix com CHAVE_PIX_OBRIGATORIA on. Recusado antes de qualquer leitura; nada registrado. A chave não é mais recusada por formato (desde 16/11/2026, v14).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O motivo, seguido de \"Nada foi registrado.\"."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Informe a chave Pix da cliente: o reembolso desta marca é pago por Pix. Nada foi registrado."
        }
      },
      {
        "status": 422,
        "description": "UNKNOWN_ERROR, só apice, yenzah e denavita (decisão de 2026-12-04): o pedido pago foi cancelado na Shopify antes de faturar, sem remessa na Intelipost, e o motivo do cancelamento (cancel_reason) é fraud. O reembolso desse pedido não é registrado por aqui; nada foi gravado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, que ele foi cancelado por fraude antes de faturar e que nada foi registrado."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O pedido SH1234567DN foi cancelado por fraude na Shopify antes de ser faturado: o reembolso não é registrado por aqui. Nada foi registrado."
        }
      },
      {
        "status": 422,
        "description": "UNKNOWN_ERROR, só apice, yenzah e denavita (decisão de 2026-12-04): o pedido pago foi cancelado na Shopify antes de faturar, sem remessa na Intelipost, e a operadora do cartão abriu um chargeback para ele (qualquer motivo, na gold.cb_unificado_detalhe ou no dossiê (raw.cb_dossies), ligado pelo número do checkout nas tags do pedido ou, no dossiê, pelo número da loja (2026-12-30: assim o Pagar.me também é achado), sem filtro de marca: a mesma consulta do travaChargeback, desde 2026-12-04). O dinheiro já volta à cliente pela contestação: o reembolso não é registrado por aqui; nada foi gravado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, o motivo do chargeback (\"motivo não informado\" quando só o dossiê o tem) e que nada foi registrado."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O pedido SH1234567DN foi cancelado antes de ser faturado e tem chargeback na operadora do cartão (Sem Autorização do Portador do Cartão): o dinheiro volta à cliente pela contestação, e o reembolso não é registrado por aqui. Nada foi registrado."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou a planilha da marca com PLANILHAS=on); recusado antes do dedup, nada registrado, pode repetir depois de configurar.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível registrar o reembolso (<o que falta>) — nada foi registrado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível registrar o reembolso (a fila do Metabase não está configurada (CXHUB_FILA_URL e CXHUB_FILA_TOKEN)) — nada foi registrado. Tente novamente."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: não deu para consultar as solicitações recentes (a fila fora; com o Data Mart fora, vale só a fila), no dedup ou na checagem do crossDedup; nada registrado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar as solicitações recentes — nada foi registrado. Tente novamente."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: corpo que não é JSON ou exceção inesperada; se a exceção veio de um campo com tipo errado depois da fila, o caso pode já estar na fila, então confira a lista antes de repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      }
    ],
    "notes": [
      "Não há testMode nesta rota: um \"testMode\": true no corpo é ignorado e a chamada registra de verdade.",
      "Decida pelo code (e pelo reason), não só pelo HTTP: DUPLICATE_REFUND e os dois SHEETS_ERROR vêm com 200.",
      "crossDedup (2026-11-30, decisão deste app): reenvio e reembolso do mesmo pedido não andam juntos. É opcional porque a tela do CX Hub não conhece o RESEND_EXISTS (mostraria \"erro de conexão\"); quem manda é o extravios-gobeaute. A checagem roda antes do dedup do reembolso; o espelho no /api/reenvio/bot é o REFUND_EXISTS.",
      "Só brand, data, idSolicitacao, crossDedup, travaChargeback e travaChargebackEstrita são lidos; outros campos no topo (ex.: assincrono) e campos extras em data são ignorados.",
      "O reembolso sem execução (trava REGISTRAR_FALHA_DA_TELA=on, desligada por padrão; 2026-11-27): os 422 (pedido cancelado antes de faturar por fraude ou com chargeback, chave Pix exigida e ausente), o 503 do dedup fora do ar e a fila que recusa deixam de terminar sem registro. O caso vai à fila com status_execucao Cancelado e responsavel_execucao \"CX Hub\", fora dos indicadores e do dedup; com PLANILHAS=on, a linha vai à planilha com a nota [CXHub] <status>: <o que fazer> nas observações e o status na coluna de onde o financeiro decide o que pagar (a de status das 6 do Cosmos, \"Status Reembolso\" na yenzah e na denavita, que não têm observações). A apice fica de fora (2026-12-07, a mesma regra do reenvio das marcas sem Cosmos): a linha com a nota \"Envie de novo pela Central\" fazia a agente mandar de novo, e lá a falha volta sem registro. A nova tentativa (com o idSolicitacao ou, sem ele, pelo pedido: o caso sem execução mais recente dele nas últimas 24 h, 2026-12-07) atualiza o mesmo caso (Pendente) e, com PLANILHAS=on, reescreve a mesma linha, com o status limpo. A chave Pix recusada não vai para a linha. O reembolso do Bot fica de fora. Antes de ligar: alinhar com o financeiro o texto do status, e os indicadores (Monitor da Black, backoffice) precisam ignorar o Cancelado do \"CX Hub\".",
      "Os campos obrigatórios só não podem faltar nem ser null: string vazia passa na validação.",
      "Dedup: mesmo tipo (REEMBOLSO), mesma marca e mesmos dígitos do pedido, criado nas últimas 24 h, na fila ou na raw; um reembolso já cancelado não conta. O lado também conta: o pedido da Gocreators (GC104306BB) só barra o GC, e o #104306 só barra o SH/#n. Com o Data Mart fora (2026-12-01), vale só a fila, com a janela 30 min maior: todo caso passa por ela, que guarda o gravado por 7 dias.",
      "Pedido da Gocreators (decisão de 2026-11-27): o ecommerceOrderId vai inteiro (GC104306BB) e é gravado como veio; a NF é procurada pelo GC (a Intelipost pelo sales_order_number, o metacampo pelo nome), nunca pelos dígitos, que achariam a NF do #n antigo. Sem NF, o reembolso é registrado com a NF que veio (até 2026-12-17 era recusado com 422).",
      "Guarde o idSolicitacao: é o id que /api/refund/complete e /api/refund/sync pedem.",
      "handledBy = \"Bot\": entrega também um caso CANCELAMENTO (tratativa Reembolso) à fila e, com PLANILHAS=on, nas 6 marcas do Cosmos, grava a linha na planilha de cancelamento.",
      "O responsável padrão da apice (decisão do usuário de 2026-12-22): o reembolso da apice nasce Pendente, com o \"Grok Bot\" de responsável da execução: é a automação que trata os casos da apice logo depois do registro. Na fila, isso vai numa atualização da execução (status_execucao Pendente, responsavel_execucao \"Grok Bot\") logo depois do caso, só quando a fila aceitou o caso. Com PLANILHAS=on, a linha sai com \"Pendente\" no Reembolso Feito e \"Grok Bot\" no Responsável Reembolso. O data.handledBy (quem pediu) não muda, nem o caso CANCELAMENTO do handledBy \"Bot\". A falha ao enfileirar a atualização vai ao log e não muda a resposta. A yenzah, a denavita e as outras marcas não mudam. A env RESPONSAVEL_PADRAO=off volta ao de antes sem deploy: o caso sai sem status nem responsável da execução.",
      "Planilhas das marcas (desde 2026-12-11): desligadas por padrão, porque as agentes deixaram de usá-las. O registro termina na fila, nenhuma planilha é lida nem gravada, e as respostas e os avisos de planilha (SHEET_WRITE_FAILED) não acontecem. Os códigos de contrato ficam: SHEETS_ERROR sem reason é a fila que recusou, e API_TIMEOUT é a fila incerta. A env PLANILHAS=on religa tudo sem deploy, e as regras de planilha desta rota voltam a valer.",
      "Com PLANILHAS=on, toda marca com planilha grava a pixKey na planilha; em toda marca, ela vai cifrada à fila (dado sensível: nunca vai em claro à fila nem ao log); na kokeshi ela vai no fim das Observações da linha, porque a planilha dela está deslocada. A planilha da apice, yenzah e denavita recebe fórmulas de prazo e SLA, e é daí que vem a variante \"sem as fórmulas\" do SHEET_WRITE_FAILED.",
      "Ordem nas sem Cosmos com planilha (ADR-018): chave Pix obrigatória que faltou (422) → configuração → dedup de 24 h, com a conferência no Data Mart junto (teto de 12 s; sem a NF no Data Mart, o metacampo da Shopify e a Intelipost ao vivo no mesmo teto) → o chargeback do pedido, sem travaChargeback false (CHARGEBACK_EXISTS ou, com travaChargebackEstrita true, CHARGEBACK_NOT_CHECKED; nas 9 marcas Gobeaute e na bncachos) → pedido cancelado antes de faturar por fraude ou com chargeback (422) → pedido sem NF de venda, com a prova do Data Mart e as fontes de fora sem NF: registrado com a nota [SEM NF DE VENDA: PEDIDO NÃO FATURADO] (até 2026-12-17, 422; o pago e cancelado na Shopify sem remessa segue com a NF \"0\") → fila → planilha (só com PLANILHAS=on). A conferência nunca impede o registro: o que não deu para conferir fica com o valor que veio, e a nota com o motivo vai nas observações. As 6 marcas do Cosmos e a gobeaute não passam por ela.",
      "A chave Pix só é obrigatória (apice, yenzah e denavita) com a env CHAVE_PIX_OBRIGATORIA=on, desligada neste app até a Central de Tickets e o reembolso do Bot mandarem a chave. Nas outras marcas é sempre opcional.",
      "Pior caso calculado no código ≈ 73 s (dedup + fila até 16 s + planilha até 25 s, esta só com PLANILHAS=on); a rota declara maxDuration de 120 s, então use um timeout de cliente de pelo menos 120 s.",
      "Método diferente de POST responde 405 {\"code\": \"METHOD_NOT_ALLOWED\", \"message\": \"Use POST nesta rota.\"} (roteador)."
    ],
    "sources": [
      "cxhub/app/api/refund/submit/route.ts",
      "cxhub/modules/reembolsos/actions/processRefund.ts",
      "cxhub/modules/reembolsos/actions/conferenciaDoReembolso.ts",
      "cxhub/modules/reembolsos/actions/validateRefundBody.ts",
      "cxhub/modules/reembolsos/types/submission.ts",
      "cxhub/modules/reembolsos/actions/casoDoReembolso.ts",
      "cxhub/modules/reembolsos/actions/buildRefundRow.ts",
      "cxhub/shared/lib/pix.ts",
      "cxhub/shared/lib/datamart/conferenciaServer.ts",
      "cxhub/shared/lib/constants.ts",
      "cxhub/shared/lib/backendDireto.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cxhub/shared/lib/airflow/contrato.ts",
      "cxhub/shared/lib/sheets/gravarLinha.ts",
      "cxhub/shared/lib/sheets/formulas.ts",
      "cxhub/shared/lib/execucaoPadrao.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-refund-submit.test.ts",
      "cxhub/__tests__/integration/api-checagem-cruzada.test.ts",
      "api/checagemCruzada.ts",
      "cxhub/__tests__/reembolsos/processRefund.test.ts",
      "cxhub/__tests__/reembolsos/processSemCosmos.test.ts",
      "cxhub/__tests__/reembolsos/processGobeaute.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/refund/cancel",
    "tag": "Reembolso",
    "summary": "Cancela o reembolso mais recente de um pedido",
    "description": "Confere o token do Cosmos na organização da marca, acha a solicitação de reembolso mais recente do pedido (na raw ou ainda na fila), entrega status_execucao = Cancelado (com o agente como responsável) à fila do Metabase e termina aí: desde 2026-12-11 as planilhas estão desligadas, e nenhuma é lida nem gravada. Nada muda se o reembolso já foi realizado no Metabase. Com PLANILHAS=on, depois de a fila aceitar, marca Cancelado na planilha da marca, e um Realizado que a planilha marca também trava.",
    "routeHeader": "x-cosmos-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos (maiúsculas e espaços nas pontas são aceitos).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "ecommerceOrderId",
          "type": "string",
          "required": true,
          "description": "Número do pedido da solicitação: letras, dígitos, \"#\" e \"-\", até 40 caracteres e com algum dígito."
        },
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente que cancela; vira o responsável da execução no Metabase."
        },
        {
          "name": "reason",
          "type": "string",
          "required": true,
          "description": "Motivo do cancelamento; obrigatório e não vazio, mas não é gravado em lugar nenhum."
        }
      ],
      "example": {
        "brand": "lescent",
        "ecommerceOrderId": "SH9000105LC",
        "handledBy": "Ana Souza",
        "reason": "Cliente desistiu do reembolso"
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o Cancelado entrou na fila (com PLANILHAS=on, a planilha também foi atualizada).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Texto para o agente."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reembolso cancelado. O Metabase recebe no próximo lote (até 20 min)."
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SUCCESS com reason: o Cancelado entrou na fila, mas a planilha não acompanhou; acerte a planilha à mão (o suporte é avisado). Repetir responde 422 e tenta reescrever o Cancelado na planilha.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que falhou na planilha."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "SHEET_ROW_NOT_FOUND: a linha do caso não está na planilha; SHEET_WRITE_FAILED: a planilha não respondeu ou falta a coluna.",
            "enum": [
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS",
          "reason": "SHEET_ROW_NOT_FOUND",
          "message": "Reembolso cancelado na fila do Metabase, mas a planilha não foi atualizada (a linha do caso não está na planilha). Atualize a planilha à mão."
        }
      },
      {
        "status": 400,
        "description": "INVALID_REQUEST: corpo inválido; nada foi consultado. Mensagens: \"Corpo da requisição inválido.\", \"Campo desconhecido: <campos>.\", \"Marca inválida: <marca>.\", \"Informe ecommerceOrderId (número do pedido da solicitação).\", \"Informe handledBy (agente responsável).\", \"Informe reason (motivo do cancelamento).\"",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "INVALID_REQUEST"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O primeiro problema encontrado."
          }
        ],
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Marca inválida: apice."
        }
      },
      {
        "status": 401,
        "description": "UNAUTHORIZED: sem x-cosmos-token (\"Header Authorization ausente.\", antes de ler o corpo) ou token recusado pelo Cosmos (\"Token do Cosmos inválido ou expirado.\"); faça login de novo antes de repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNAUTHORIZED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Token do Cosmos inválido ou expirado."
        }
      },
      {
        "status": 403,
        "description": "FORBIDDEN: o token não tem acesso à organização da marca no Cosmos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "FORBIDDEN"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "NOT_FOUND: não há solicitação de reembolso deste pedido nesta marca (raw nem fila).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NOT_FOUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "NOT_FOUND",
          "message": "Nenhuma solicitação de reembolso deste pedido."
        }
      },
      {
        "status": 422,
        "description": "ALREADY_EXECUTED (realizado): o Metabase (ou, com PLANILHAS=on, a planilha) já marca Realizado; nada foi alterado e repetir não muda. Mensagens: a do exemplo ou, só com PLANILHAS=on, \"A planilha já marca este reembolso como Realizado: nada foi alterado. Use \\\"Atualizar acompanhamento\\\" para levar o Realizado da planilha ao Metabase.\"",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "ALREADY_EXECUTED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz onde consta o Realizado."
          }
        ],
        "example": {
          "code": "ALREADY_EXECUTED",
          "message": "O reembolso já foi executado: não dá mais para alterar."
        }
      },
      {
        "status": 422,
        "description": "ALREADY_EXECUTED (já cancelada): nada é alterado. Só com PLANILHAS=on: se a planilha ainda não marcava Cancelado, ela é reescrita e a mensagem diz o resultado; com a planilha falhando vem também o reason. Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "ALREADY_EXECUTED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"A solicitação mais recente deste pedido já está cancelada: não dá mais para alterar.\", com PLANILHAS=on às vezes seguida de \"A planilha foi atualizada para Cancelado.\" ou \"A planilha não foi atualizada (<detalhe>): ajuste à mão.\""
          },
          {
            "name": "reason",
            "type": "string",
            "required": false,
            "description": "Só com PLANILHAS=on, quando a reescrita da planilha falhou.",
            "enum": [
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "ALREADY_EXECUTED",
          "message": "A solicitação mais recente deste pedido já está cancelada: não dá mais para alterar."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: o app está sem a URL do Cosmos (COSMOS_API_URL); configuração, repetir não resolve.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: o Cosmos respondeu algo inesperado (ou a rede falhou) ao conferir o token; nada foi alterado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível conferir o token no Cosmos."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: a consulta da solicitação (raw ou fila) falhou; nada foi alterado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar a solicitação. Nada foi alterado."
        }
      },
      {
        "status": 502,
        "description": "SHEETS_ERROR: a fila recusou a alteração; nada foi guardado, pode repetir (se o motivo for \"fora do contrato da DAG\", repetir dá o mesmo). O código fica SHEETS_ERROR por contrato, mesmo com as planilhas desligadas.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível registrar a alteração (<motivo da fila>).\""
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Não foi possível registrar a alteração (a fila respondeu HTTP 400 INVALID_REQUEST)."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou as planilhas com PLANILHAS=on); recusado antes de consultar, nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível cancelar o reembolso (<o que falta>) — nada foi alterado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível cancelar o reembolso (a fila do Metabase não está configurada (CXHUB_FILA_URL e CXHUB_FILA_TOKEN)) — nada foi alterado. Tente novamente."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: o Cosmos demorou para conferir o token (\"O Cosmos demorou para conferir o token.\", nada alterado) ou a entrada na fila ficou incerta (mensagem do exemplo; com PLANILHAS=on, ela diz também que a planilha não foi atualizada); nos dois casos pode repetir, e repetir não duplica.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada da alteração na fila do Metabase (a fila respondeu HTTP 502). Repita a ação: repetir não duplica a alteração."
        }
      }
    ],
    "notes": [
      "O token do Cosmos vai no x-cosmos-token, com ou sem \"Bearer \"; sem ele a rota responde 401 antes de ler o corpo.",
      "Ordem das conferências: x-cosmos-token, corpo, token no Cosmos (GET /organizations/{org da marca}/carriers?per_page=1, com o TIMEOUT do app, padrão 10 s), configuração, solicitação, travas, fila e planilha (só com PLANILHAS=on).",
      "Corpo estrito: campo fora de brand, ecommerceOrderId, handledBy e reason dá 400.",
      "As marcas sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) não são aceitas aqui: 400 \"Marca inválida\".",
      "O alvo é o reembolso mais recente do pedido, achado pelos dígitos do número (e pelo lado: o GC104306BB nunca acha o caso do #104306, nem o contrário), na raw ou ainda na fila; um caso de agora pode ser cancelado antes de o lote rodar.",
      "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas), a planilha vence: se ela marca Realizado, nada é alterado (422); planilha fora do ar ou sem a linha não bloqueia o cancelamento.",
      "Pior caso calculado no código para a gestão ≈ 92,5 s; a rota declara maxDuration de 120 s.",
      "Exceção não tratada vira 500 {\"code\": \"UNKNOWN_ERROR\", \"message\": \"Erro interno. Veja o log do app.\"} (roteador); método diferente de POST, 405 METHOD_NOT_ALLOWED."
    ],
    "sources": [
      "cxhub/app/api/refund/cancel/route.ts",
      "cxhub/modules/reembolsos/actions/refundManagement.ts",
      "cxhub/modules/reembolsos/actions/refundAcesso.ts",
      "cxhub/modules/reembolsos/actions/refundGold.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoComum.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoDeps.ts",
      "cxhub/modules/reembolsos/types/management.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/backendDireto.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-refund-management.test.ts",
      "cxhub/__tests__/reembolsos/refundGold.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/refund/update",
    "tag": "Reembolso",
    "summary": "Edita valor, motivo, observações e status do reembolso mais recente de um pedido",
    "description": "Confere o token do Cosmos, acha a solicitação de reembolso mais recente do pedido (raw ou fila), entrega o novo valor, motivo, observações e/ou status à fila do Metabase (as observações só cifradas, com a CIFRA_CASO_KEY) e termina aí: desde 2026-12-11 as planilhas estão desligadas, e nenhuma é lida nem gravada. Com PLANILHAS=on, depois de a fila aceitar, reescreve o valor, o motivo e o status na planilha da marca. Desde 2026-12-15, o reembolso Realizado ou Cancelado também se edita (no registro ou na planilha, nada trava a edição), e o status muda por aqui: é o caminho para reabrir um cancelado ou desfazer um Realizado marcado por engano. Sem a chave da cifra no app, as observações não são guardadas, e a mensagem avisa.",
    "routeHeader": "x-cosmos-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos (maiúsculas e espaços nas pontas são aceitos).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "ecommerceOrderId",
          "type": "string",
          "required": true,
          "description": "Número do pedido da solicitação: letras, dígitos, \"#\" e \"-\", até 40 caracteres e com algum dígito."
        },
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente que edita; obrigatório, mas só vai ao log."
        },
        {
          "name": "changes",
          "type": "object",
          "required": true,
          "description": "O que editar: pelo menos um dos quatro campos abaixo, e nenhum outro."
        },
        {
          "name": "changes.refundAmount",
          "type": "number",
          "required": "condicional",
          "description": "Novo valor em reais, maior que zero."
        },
        {
          "name": "changes.refundReason",
          "type": "string",
          "required": "condicional",
          "description": "Novo motivo, não vazio."
        },
        {
          "name": "changes.notes",
          "type": "string",
          "required": false,
          "description": "Novas observações do caso; vão à fila só cifradas e nunca mudam a planilha. Vazio apaga as do caso. Sem a chave da cifra no app, não são guardadas: sozinhas dão 422."
        },
        {
          "name": "changes.status",
          "type": "string",
          "required": false,
          "description": "Novo status do reembolso (desde 2026-12-15); maiúsculas e espaços nas pontas são aceitos. Só vai à fila quando muda o do caso, e leva o que a ação dele levaria: Realizado, como o /api/refund/complete (a data de hoje, no fuso de São Paulo, e o handledBy como responsável); Cancelado, como o /api/refund/cancel (o handledBy como responsável); Pendente apaga a data de execução e deixa o responsável. Com PLANILHAS=on, a planilha recebe o status (e, no Realizado, a data e o responsável; no Pendente, a data apagada). O mesmo status do caso não reescreve nada.",
          "enum": [
            "Realizado",
            "Cancelado",
            "Pendente"
          ]
        }
      ],
      "example": {
        "brand": "lescent",
        "ecommerceOrderId": "SH9000105LC",
        "handledBy": "Ana Souza",
        "changes": {
          "refundAmount": 59.9,
          "refundReason": "Extravio",
          "status": "Pendente"
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: a alteração entrou na fila (com PLANILHAS=on, a planilha também foi atualizada), também no reembolso Realizado ou Cancelado; com notes no corpo e o app sem a chave da cifra, a mensagem avisa que as observações não foram guardadas.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Reembolso atualizado.\", às vezes com \" As observações não foram guardadas: o app está sem a chave da cifra.\", e o aviso do lote."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reembolso atualizado. O Metabase recebe no próximo lote (até 20 min)."
        }
      },
      {
        "status": 200,
        "description": "NO_CHANGE (desde 2026-12-15): changes trouxe só o status, e ele é o mesmo do caso; nada foi enfileirado nem escrito. Não precisa repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NO_CHANGE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"O reembolso já está <status>: nada foi alterado.\""
          }
        ],
        "example": {
          "code": "NO_CHANGE",
          "message": "O reembolso já está Cancelado: nada foi alterado."
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SUCCESS com reason: a alteração entrou na fila, mas a planilha não acompanhou (ou só em parte, se faltou uma coluna); acerte a planilha à mão, o suporte é avisado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que falhou na planilha."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "SHEET_ROW_NOT_FOUND: a linha do caso não está na planilha; SHEET_WRITE_FAILED: a planilha não respondeu ou falta a coluna.",
            "enum": [
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS",
          "reason": "SHEET_WRITE_FAILED",
          "message": "Reembolso atualizado na fila do Metabase, mas a planilha não foi atualizada (a planilha não respondeu). Atualize a planilha à mão."
        }
      },
      {
        "status": 400,
        "description": "INVALID_REQUEST: corpo inválido; nada foi consultado. Além das mensagens comuns (\"Corpo da requisição inválido.\", \"Campo desconhecido: <campos>.\", \"Marca inválida: <marca>.\", \"Informe ecommerceOrderId (número do pedido da solicitação).\", \"Informe handledBy (agente responsável).\"), há: \"Informe changes com refundAmount, refundReason, notes ou status.\", \"Campo não editável: <campos>. Só refundAmount, refundReason, notes e status podem ser editados.\", \"refundAmount deve ser um número maior que zero.\", \"refundReason deve ser texto não vazio.\", \"notes deve ser texto.\", \"status deve ser Realizado, Cancelado ou Pendente.\" e \"Nada para editar: informe refundAmount, refundReason, notes ou status.\"",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "INVALID_REQUEST"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O primeiro problema encontrado."
          }
        ],
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Campo não editável: refundScope. Só refundAmount, refundReason, notes e status podem ser editados."
        }
      },
      {
        "status": 401,
        "description": "UNAUTHORIZED: sem x-cosmos-token (\"Header Authorization ausente.\", antes de ler o corpo) ou token recusado pelo Cosmos (\"Token do Cosmos inválido ou expirado.\").",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNAUTHORIZED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "FORBIDDEN: o token não tem acesso à organização da marca no Cosmos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "FORBIDDEN"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "NOT_FOUND: não há solicitação de reembolso deste pedido nesta marca.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NOT_FOUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "NOT_FOUND",
          "message": "Nenhuma solicitação de reembolso deste pedido."
        }
      },
      {
        "status": 422,
        "description": "INVALID_REQUEST: changes trouxe só notes (ou notes e o mesmo status do caso) e o app está sem a chave da cifra (CIFRA_CASO_KEY); nada foi alterado (vem depois da conferência do token).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "INVALID_REQUEST"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "INVALID_REQUEST",
          "message": "As observações não foram guardadas: o app está sem a chave da cifra. Nada foi alterado."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: o app está sem a URL do Cosmos (COSMOS_API_URL).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: falha ao conferir o token no Cosmos (\"Não foi possível conferir o token no Cosmos.\") ou ao consultar a solicitação (exemplo); nada alterado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar a solicitação. Nada foi alterado."
        }
      },
      {
        "status": 502,
        "description": "SHEETS_ERROR: a fila recusou a alteração; nada foi guardado, pode repetir. O código fica SHEETS_ERROR por contrato, mesmo com as planilhas desligadas.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível registrar a alteração (<motivo da fila>).\""
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Não foi possível registrar a alteração (a fila respondeu HTTP 400 INVALID_REQUEST)."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou as planilhas com PLANILHAS=on); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível editar o reembolso (<o que falta>) — nada foi alterado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível editar o reembolso (a fila do Metabase não está configurada (CXHUB_FILA_URL e CXHUB_FILA_TOKEN)) — nada foi alterado. Tente novamente."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: o Cosmos demorou para conferir o token (\"O Cosmos demorou para conferir o token.\") ou a entrada na fila ficou incerta (exemplo; com PLANILHAS=on, a mensagem diz também que a planilha não foi atualizada); pode repetir, repetir não duplica.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada da alteração na fila do Metabase (a fila respondeu HTTP 502). Repita a ação: repetir não duplica a alteração."
        }
      }
    ],
    "notes": [
      "O token do Cosmos vai no x-cosmos-token, com ou sem \"Bearer \"; sem ele a rota responde 401 antes de ler o corpo.",
      "Corpo estrito, no topo e em changes: campo desconhecido dá 400, para um nome errado não virar sucesso sem mudar nada.",
      "Só as 6 marcas do Cosmos; as sem Cosmos dão 400 \"Marca inválida\".",
      "O alvo é o reembolso mais recente do pedido, achado pelos dígitos do número (e pelo lado: o GC104306BB nunca acha o caso do #104306, nem o contrário), na raw ou ainda na fila.",
      "Com PLANILHAS=on, na planilha o valor vai como número, o motivo e o status como texto; se o cabeçalho não tiver uma das colunas, as outras são escritas e a resposta traz SHEET_WRITE_FAILED.",
      "Desde 2026-12-15 nada trava a edição: o reembolso Realizado ou Cancelado (no Metabase ou, com PLANILHAS=on, na planilha) se edita como o aberto, e a planilha não é lida antes da fila. O /api/refund/cancel e o /api/refund/complete continuam com as travas deles. Até ali, a rota respondia 422 ALREADY_EXECUTED nesses casos.",
      "O status igual ao do caso não vai à fila: junto com outro campo, só o outro vai (a data de um Realizado não é reescrita); sozinho, a resposta é 200 NO_CHANGE.",
      "Exceção não tratada vira 500 {\"code\": \"UNKNOWN_ERROR\", \"message\": \"Erro interno. Veja o log do app.\"} (roteador); método diferente de POST, 405 METHOD_NOT_ALLOWED."
    ],
    "sources": [
      "cxhub/app/api/refund/update/route.ts",
      "cxhub/modules/reembolsos/actions/refundManagement.ts",
      "cxhub/modules/reembolsos/actions/refundAcesso.ts",
      "cxhub/modules/reembolsos/actions/refundGold.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoComum.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoDeps.ts",
      "cxhub/modules/reembolsos/types/management.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-refund-management.test.ts",
      "cxhub/__tests__/reembolsos/refundGold.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/refund/complete",
    "tag": "Reembolso",
    "summary": "Marca um reembolso como concluído (Realizado)",
    "description": "Confere o token do Cosmos, acha o caso pelo idSolicitacao (raw ou fila; tem de ser REEMBOLSO da marca do corpo), entrega Realizado com a data de hoje (fuso de São Paulo) e o agente como responsável à fila do Metabase e termina aí: desde 2026-12-11 as planilhas estão desligadas, e nenhuma é lida nem gravada. Com PLANILHAS=on, depois de a fila aceitar, grava status, data e responsável na planilha da marca, e um Realizado que a planilha marca também trava. Não passa por cima de um Realizado ou de um Cancelado já registrado.",
    "routeHeader": "x-cosmos-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos (maiúsculas e espaços nas pontas são aceitos).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "idSolicitacao",
          "type": "string (UUID)",
          "required": true,
          "description": "Id do caso, como o /api/refund/submit e a lista de solicitações devolvem."
        },
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente que conclui; vira o responsável da execução no Metabase (e na planilha, com PLANILHAS=on)."
        }
      ],
      "example": {
        "brand": "lescent",
        "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f",
        "handledBy": "Ana Souza"
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o Realizado entrou na fila (com PLANILHAS=on, a planilha também foi atualizada).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Texto para o agente."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Reembolso marcado como concluído. O Metabase recebe no próximo lote (até 20 min)."
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SUCCESS com reason: o Realizado entrou na fila, mas a planilha não acompanhou; acerte à mão (o suporte é avisado). Repetir responde 422 e tenta reescrever o Realizado na planilha.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que falhou na planilha."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "SHEET_ROW_NOT_FOUND: a linha do caso não está na planilha; SHEET_WRITE_FAILED: a planilha não respondeu ou falta coluna.",
            "enum": [
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS",
          "reason": "SHEET_ROW_NOT_FOUND",
          "message": "Reembolso concluído na fila do Metabase, mas a planilha não foi atualizada (a linha do caso não está na planilha). Atualize a planilha à mão."
        }
      },
      {
        "status": 400,
        "description": "INVALID_REQUEST: corpo inválido; nada foi consultado. Mensagens: \"Corpo da requisição inválido.\", \"Campo desconhecido: <campos>.\", \"Marca inválida: <marca>.\", \"Informe idSolicitacao (o id da solicitação, um UUID, como a lista devolve).\", \"Informe handledBy (agente responsável).\"",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "INVALID_REQUEST"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O primeiro problema encontrado."
          }
        ],
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Informe idSolicitacao (o id da solicitação, um UUID, como a lista devolve)."
        }
      },
      {
        "status": 401,
        "description": "UNAUTHORIZED: sem x-cosmos-token (\"Header Authorization ausente.\", antes de ler o corpo) ou token recusado pelo Cosmos (\"Token do Cosmos inválido ou expirado.\").",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNAUTHORIZED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Token do Cosmos inválido ou expirado."
        }
      },
      {
        "status": 403,
        "description": "FORBIDDEN: o token não tem acesso à organização da marca no Cosmos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "FORBIDDEN"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "NOT_FOUND: o id não é de um reembolso desta marca (não existe, ou é de reenvio, cancelamento ou outra marca); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NOT_FOUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "NOT_FOUND",
          "message": "Nenhuma solicitação de reembolso com este id nesta marca. Nada foi alterado."
        }
      },
      {
        "status": 422,
        "description": "ALREADY_EXECUTED (já Realizado no Metabase): nada é alterado. Só com PLANILHAS=on: se a planilha ainda não marcava Realizado, ela é reescrita com a data e o responsável do caso e a mensagem diz o resultado (com reason se falhou); se a planilha marca Cancelado, nada muda e a mensagem manda usar /api/refund/sync. Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "ALREADY_EXECUTED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"O reembolso já foi marcado como realizado: não dá para concluir de novo.\", com PLANILHAS=on às vezes seguida de \"A planilha foi atualizada para Realizado.\" ou \"A planilha não foi atualizada (<detalhe>): ajuste à mão.\"; ou \"O Metabase consta como Realizado, mas a planilha marca Cancelado: nada foi alterado. Use \\\"Atualizar acompanhamento\\\" para levar o Cancelado da planilha ao Metabase.\""
          },
          {
            "name": "reason",
            "type": "string",
            "required": false,
            "description": "Só com PLANILHAS=on, quando a reescrita da planilha falhou.",
            "enum": [
              "SHEET_WRITE_FAILED",
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "ALREADY_EXECUTED",
          "message": "O reembolso já foi marcado como realizado: não dá para concluir de novo."
        }
      },
      {
        "status": 422,
        "description": "ALREADY_EXECUTED (travado): o caso está cancelado (exemplo) ou, só com PLANILHAS=on, a planilha já marca Realizado (\"A planilha já marca este reembolso como Realizado: nada foi alterado. Use \\\"Atualizar acompanhamento\\\" para levar o Realizado da planilha ao Metabase.\"); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "ALREADY_EXECUTED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o que trava."
          }
        ],
        "example": {
          "code": "ALREADY_EXECUTED",
          "message": "A solicitação já está cancelada: não dá para marcá-la como concluída."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: o app está sem a URL do Cosmos (COSMOS_API_URL).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: falha ao conferir o token no Cosmos (\"Não foi possível conferir o token no Cosmos.\") ou ao consultar o caso (exemplo); nada alterado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar a solicitação. Nada foi alterado."
        }
      },
      {
        "status": 502,
        "description": "SHEETS_ERROR: a fila recusou o Realizado; nada guardado nem a planilha tocada, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível registrar a alteração (<motivo da fila>).\""
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Não foi possível registrar a alteração (a fila respondeu HTTP 400 INVALID_REQUEST)."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou as planilhas com PLANILHAS=on); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível concluir o reembolso (<o que falta>) — nada foi alterado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível concluir o reembolso (a fila do Metabase não está configurada (CXHUB_FILA_URL e CXHUB_FILA_TOKEN)) — nada foi alterado. Tente novamente."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: o Cosmos demorou para conferir o token (\"O Cosmos demorou para conferir o token.\") ou a entrada na fila ficou incerta (exemplo; com PLANILHAS=on, a mensagem diz também que a planilha não foi atualizada); pode repetir, repetir não duplica.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada da alteração na fila do Metabase (a fila respondeu HTTP 502). Repita a ação: repetir não duplica a alteração."
        }
      }
    ],
    "notes": [
      "O token do Cosmos vai no x-cosmos-token, com ou sem \"Bearer \"; sem ele a rota responde 401 antes de ler o corpo.",
      "Corpo estrito: só brand, idSolicitacao e handledBy; o idSolicitacao tem de ser UUID (8-4-4-4-12 hexadecimal), não o número do pedido.",
      "Só as 6 marcas do Cosmos; as sem Cosmos dão 400 \"Marca inválida\".",
      "A data de execução gravada é a de hoje no fuso de São Paulo (dd/mm/aaaa).",
      "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas), a planilha vence: um Realizado marcado nela trava a conclusão; planilha fora do ar ou sem a linha não bloqueia.",
      "Com PLANILHAS=on, pelo código, com o caso ainda aberto no Metabase, um Cancelado que só a planilha marca não impede a conclusão: o Realizado é enfileirado e escrito por cima na planilha.",
      "Exceção não tratada vira 500 {\"code\": \"UNKNOWN_ERROR\", \"message\": \"Erro interno. Veja o log do app.\"} (roteador); método diferente de POST, 405 METHOD_NOT_ALLOWED."
    ],
    "sources": [
      "cxhub/app/api/refund/complete/route.ts",
      "cxhub/modules/reembolsos/actions/refundManagement.ts",
      "cxhub/modules/reembolsos/actions/refundAcesso.ts",
      "cxhub/modules/reembolsos/actions/refundExecucao.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoComum.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoDeps.ts",
      "cxhub/modules/reembolsos/types/management.ts",
      "cxhub/shared/lib/format.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-refund-execution.test.ts",
      "cxhub/__tests__/reembolsos/refundExecucao.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/refund/sync",
    "tag": "Reembolso",
    "summary": "Leva ao Metabase o que o backoffice marcou na planilha",
    "description": "Confere o token do Cosmos, acha o caso pelo idSolicitacao (raw ou fila; REEMBOLSO da marca do corpo), lê na planilha da marca o status, a data e o responsável da execução e, se ela marca Realizado ou Cancelado diferente do Metabase, entrega isso à fila do Metabase. Não escreve na planilha; sem mudança, não enfileira nada. Desde 2026-12-11 as planilhas estão desligadas: não há o que ler, e a rota, depois de achar o caso, responde NO_CHANGE sem enfileirar nada (com PLANILHAS=on, volta a ler a planilha).",
    "routeHeader": "x-cosmos-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos (maiúsculas e espaços nas pontas são aceitos).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "idSolicitacao",
          "type": "string (UUID)",
          "required": true,
          "description": "Id do caso, como o /api/refund/submit e a lista de solicitações devolvem."
        },
        {
          "name": "handledBy",
          "type": "string",
          "required": true,
          "description": "Agente que pediu a atualização; obrigatório, mas só vai ao log (o responsável enviado é o da planilha)."
        }
      ],
      "example": {
        "brand": "lescent",
        "idSolicitacao": "6f1c0e2a-1111-4c2b-9d3e-0a1b2c3d4e5f",
        "handledBy": "Ana Souza"
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o Realizado (com data e responsável, quando a planilha tem) ou o Cancelado da planilha entrou na fila.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Acompanhamento atualizado: <Realizado|Cancelado> (execução em <data> por <responsável>) foi para a fila do Metabase.\" e o aviso do lote; os parênteses só levam o que a planilha tem."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Acompanhamento atualizado: Realizado (execução em 25/10/2026 por Bia Lima) foi para a fila do Metabase. O Metabase recebe no próximo lote (até 20 min)."
        }
      },
      {
        "status": 200,
        "description": "NO_CHANGE: as planilhas estão desligadas (o padrão desde 2026-12-11), ou, com PLANILHAS=on, a planilha não marca Realizado nem Cancelado (Pendente, vazio ou outro texto) ou o Metabase já consta com o mesmo status; nada enfileirado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NO_CHANGE"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A do exemplo (planilhas desligadas) ou, com PLANILHAS=on, \"A planilha ainda não marca o reembolso como Realizado nem como Cancelado: nada para levar ao Metabase.\" ou \"O Metabase já consta como <Realizado|Cancelado>: nada a atualizar.\""
          }
        ],
        "example": {
          "code": "NO_CHANGE",
          "message": "As planilhas não são mais usadas: o acompanhamento do reembolso é o do Metabase, e não há o que levar a ele. Nada foi alterado."
        }
      },
      {
        "status": 400,
        "description": "INVALID_REQUEST: corpo inválido; nada foi consultado. Mensagens: \"Corpo da requisição inválido.\", \"Campo desconhecido: <campos>.\", \"Marca inválida: <marca>.\", \"Informe idSolicitacao (o id da solicitação, um UUID, como a lista devolve).\", \"Informe handledBy (agente responsável).\"",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "INVALID_REQUEST"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O primeiro problema encontrado."
          }
        ],
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Campo desconhecido: ecommerceOrderId."
        }
      },
      {
        "status": 401,
        "description": "UNAUTHORIZED: sem x-cosmos-token (\"Header Authorization ausente.\", antes de ler o corpo) ou token recusado pelo Cosmos (\"Token do Cosmos inválido ou expirado.\").",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNAUTHORIZED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "FORBIDDEN: o token não tem acesso à organização da marca no Cosmos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "FORBIDDEN"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 404,
        "description": "NOT_FOUND sem reason: o id não é de um reembolso desta marca; nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NOT_FOUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "NOT_FOUND",
          "message": "Nenhuma solicitação de reembolso com este id nesta marca. Nada foi alterado."
        }
      },
      {
        "status": 404,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). NOT_FOUND com reason SHEET_ROW_NOT_FOUND: o caso existe, mas a linha dele não está na planilha (pedido + carimbo a até 2 min do criado_em); nada alterado, o suporte é avisado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "NOT_FOUND"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "A linha do caso não foi achada na planilha.",
            "enum": [
              "SHEET_ROW_NOT_FOUND"
            ]
          }
        ],
        "example": {
          "code": "NOT_FOUND",
          "message": "A linha deste caso não está na planilha. Nada foi alterado.",
          "reason": "SHEET_ROW_NOT_FOUND"
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: o app está sem a URL do Cosmos (COSMOS_API_URL).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Cosmos API URL não configurada."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: falha ao conferir o token no Cosmos (\"Não foi possível conferir o token no Cosmos.\") ou ao consultar o caso (exemplo); nada alterado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar a solicitação. Nada foi alterado."
        }
      },
      {
        "status": 502,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). SHEETS_ERROR com reason SHEET_READ_FAILED: não deu para ler a planilha (exemplo) ou o cabeçalho não tem as colunas de status, data ou responsável (\"O cabeçalho da planilha não tem a coluna \\\"Status do reembolso\\\". Nada foi alterado.\"); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "A planilha, que aqui é a fonte, não pôde ser lida.",
            "enum": [
              "SHEET_READ_FAILED"
            ]
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "reason": "SHEET_READ_FAILED",
          "message": "Não foi possível ler a planilha. Nada foi alterado."
        }
      },
      {
        "status": 502,
        "description": "SHEETS_ERROR sem reason: a fila recusou a alteração; nada guardado, pode repetir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SHEETS_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível registrar a alteração (<motivo da fila>).\""
          }
        ],
        "example": {
          "code": "SHEETS_ERROR",
          "message": "Não foi possível registrar a alteração (a fila respondeu HTTP 400 INVALID_REQUEST)."
        }
      },
      {
        "status": 503,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou as planilhas com PLANILHAS=on); nada alterado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível atualizar o acompanhamento (<o que falta>) — nada foi alterado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível atualizar o acompanhamento (a fila do Metabase não está configurada (CXHUB_FILA_URL e CXHUB_FILA_TOKEN)) — nada foi alterado. Tente novamente."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: o Cosmos demorou para conferir o token (\"O Cosmos demorou para conferir o token.\") ou a entrada na fila ficou incerta (exemplo); pode repetir, repetir não duplica.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada da alteração na fila do Metabase (a fila respondeu HTTP 502). Repita a ação: repetir não duplica a alteração."
        }
      }
    ],
    "notes": [
      "O token do Cosmos vai no x-cosmos-token, com ou sem \"Bearer \"; sem ele a rota responde 401 antes de ler o corpo.",
      "Corpo estrito: só brand, idSolicitacao (UUID) e handledBy.",
      "Só as 6 marcas do Cosmos; as sem Cosmos dão 400 \"Marca inválida\".",
      "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas), a planilha vence: Realizado ou Cancelado dela vai à fila mesmo que o Metabase diga outra coisa; Pendente e texto livre nunca vão.",
      "Com Cancelado a data não vai; com Realizado, a data só vai se a célula for data válida (dd/mm/aaaa, aaaa-mm-dd ou serial do Sheets).",
      "Esta rota não tem 422: não há trava, só NO_CHANGE.",
      "Exceção não tratada vira 500 {\"code\": \"UNKNOWN_ERROR\", \"message\": \"Erro interno. Veja o log do app.\"} (roteador); método diferente de POST, 405 METHOD_NOT_ALLOWED."
    ],
    "sources": [
      "cxhub/app/api/refund/sync/route.ts",
      "cxhub/modules/reembolsos/actions/refundManagement.ts",
      "cxhub/modules/reembolsos/actions/refundAcesso.ts",
      "cxhub/modules/reembolsos/actions/refundExecucao.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoComum.ts",
      "cxhub/modules/reembolsos/actions/refundGestaoDeps.ts",
      "cxhub/modules/reembolsos/actions/refundSheetColumns.ts",
      "cxhub/modules/reembolsos/types/management.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-refund-execution.test.ts",
      "cxhub/__tests__/reembolsos/refundExecucao.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/cancellation/submit",
    "tag": "Cancelamento",
    "summary": "Registra uma solicitação de cancelamento",
    "description": "Entrega o caso CANCELAMENTO à fila do Metabase (o lote o leva à DAG em até 10 min) e o registro termina aí: desde 2026-12-11 as planilhas estão desligadas (com PLANILHAS=on, só depois da fila a linha vai à planilha de cancelamento da marca). Sem dedup: cada chamada aceita cria um caso novo. Com a trava REGISTRAR_FALHA_DA_TELA=on (desligada por padrão; 2026-11-27), o cancelamento do mesmo pedido nas últimas 24 h é barrado (DUPLICATE_CANCELLATION), como o reembolso.",
    "routeHeader": null,
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos, exatamente em minúsculas (sem normalização).",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "data",
          "type": "object",
          "required": true,
          "description": "Os dados do cancelamento, com as chaves em português como abaixo."
        },
        {
          "name": "data.Número do pedido (Shopify)",
          "type": "string",
          "required": true,
          "description": "Número do pedido; sem ele a fila recusa o caso (500)."
        },
        {
          "name": "data.Responsável",
          "type": "string",
          "required": false,
          "description": "Agente responsável; com o valor exato \"Bot\", a tratativa vira sempre Reembolso."
        },
        {
          "name": "data.Nome do(a) cliente",
          "type": "string",
          "required": false,
          "description": "Nome do cliente; nunca vai para a fila. Só a planilha o gravava: desde 2026-12-11 (planilhas desligadas) não é guardado, e com PLANILHAS=on volta a ir à planilha."
        },
        {
          "name": "data.Observações",
          "type": "string",
          "required": false,
          "description": "Observações; vão à fila só cifradas (observacoes_cifradas, com a CIFRA_CASO_KEY) e, com PLANILHAS=on, também à planilha. Sem a chave da cifra no app, ficam fora da fila (com PLANILHAS=on, só na planilha)."
        },
        {
          "name": "data.Número da NF",
          "type": "string",
          "required": false,
          "description": "Número da NF do pedido."
        },
        {
          "name": "data.CD de origem",
          "type": "string",
          "required": false,
          "description": "CD de origem do pedido."
        },
        {
          "name": "data.Tratativa",
          "type": "string",
          "required": false,
          "description": "Tratativa que acompanha o cancelamento; outro valor fica fora do caso (com PLANILHAS=on, vai só para a planilha).",
          "enum": [
            "Reenvio",
            "Reembolso"
          ]
        },
        {
          "name": "data.Status",
          "type": "string",
          "required": false,
          "description": "Aceito e ignorado: não chega à fila nem à planilha."
        },
        {
          "name": "data.Local da Tratativa",
          "type": "string",
          "required": false,
          "description": "Aceito e ignorado: não chega à fila nem à planilha."
        },
        {
          "name": "data.brand",
          "type": "string",
          "required": false,
          "description": "Ignorado: vale o brand de fora."
        }
      ],
      "example": {
        "brand": "lescent",
        "data": {
          "brand": "lescent",
          "Responsável": "Ana Souza",
          "Nome do(a) cliente": "Cliente Exemplo",
          "Número do pedido (Shopify)": "SH9000105LC",
          "Observações": "Cliente pediu o cancelamento pelo chat",
          "Número da NF": "123456",
          "CD de origem": "Unilog SP",
          "Status": "Solicitar na transportadora",
          "Local da Tratativa": "Transportador",
          "Tratativa": "Reembolso"
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "SUCCESS: o caso entrou na fila (com PLANILHAS=on, também a linha na planilha). Não repita (sem a trava REGISTRAR_FALHA_DA_TELA não há dedup).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso CANCELAMENTO entregue à fila."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Cancelamento registrado com sucesso",
          "idSolicitacao": "3b8e2d1c-5a4f-4e6b-9c7d-2f1a0b9c8d7e"
        }
      },
      {
        "status": 200,
        "description": "Só com PLANILHAS=on (desde 2026-12-11 as planilhas estão desligadas, e esta resposta não acontece). UNKNOWN_ERROR com reason SHEET_WRITE_FAILED: o caso entrou (ou pode ter entrado) na fila, mas a planilha falhou; o cancelamento ESTÁ registrado, NÃO repita (o suporte é avisado). Desde a v56, a linha que não entrou fica guardada e o cron do lote a grava sozinho (por até 3 dias): a mensagem diz \"a linha da planilha ficou para daqui a pouco\", o GET /api/planilha/linha com o idSolicitacao diz quando ela entrou, e o suporte só é avisado se o CX Hub desistir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"O cancelamento entrou na fila do Metabase, mas ...\" ou \"O cancelamento pode ter entrado na fila do Metabase (<motivo>), mas ...\", terminando em \"NÃO repita a solicitação.\""
          },
          {
            "name": "reason",
            "type": "string",
            "required": true,
            "description": "Distingue este caso (registrado) dos UNKNOWN_ERROR em que nada foi gravado.",
            "enum": [
              "SHEET_WRITE_FAILED"
            ]
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso entregue à fila."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "O cancelamento entrou na fila do Metabase, mas a planilha não foi atualizada. NÃO repita a solicitação.",
          "reason": "SHEET_WRITE_FAILED",
          "idSolicitacao": "3b8e2d1c-5a4f-4e6b-9c7d-2f1a0b9c8d7e"
        }
      },
      {
        "status": 200,
        "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: DUPLICATE_CANCELLATION, já há cancelamento do mesmo pedido (os mesmos dígitos e o mesmo lado, GC ou não) e marca nas últimas 24 h, na fila ou na raw; nada foi registrado. Quem refaz o formulário do reenvio depois de uma falha cai aqui: o cancelamento da 1ª tentativa vale.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "DUPLICATE_CANCELLATION"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Diz o pedido, quem pediu e quando (dd/mm/aaaa hh:mm:ss, hora de São Paulo)."
          }
        ],
        "example": {
          "code": "DUPLICATE_CANCELLATION",
          "message": "Já existe um cancelamento para o pedido 1000001 feito por Ana em 27/11/2026 09:00:00"
        }
      },
      {
        "status": 503,
        "description": "Só com a trava REGISTRAR_FALHA_DA_TELA=on: o dedup não pôde ser consultado (a fila fora; com o Data Mart fora, vale só a fila); nada foi registrado, e repetir é seguro.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Não foi possível consultar as solicitações recentes — nada foi registrado. Tente novamente.\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível consultar as solicitações recentes — nada foi registrado. Tente novamente."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: a entrada na fila não pôde ser confirmada (com PLANILHAS=on, a linha foi gravada na planilha); NÃO repita: confira na lista em alguns minutos ou avise o suporte.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Explica a incerteza com o motivo da fila."
          },
          {
            "name": "idSolicitacao",
            "type": "string (UUID)",
            "required": true,
            "description": "Id do caso que pode estar na fila."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "Não deu para confirmar a entrada do cancelamento na fila do Metabase (a fila respondeu HTTP 502). NÃO repita a solicitação: confira na lista em alguns minutos ou avise o suporte.",
          "idSolicitacao": "3b8e2d1c-5a4f-4e6b-9c7d-2f1a0b9c8d7e"
        }
      },
      {
        "status": 400,
        "description": "UNKNOWN_ERROR: falta brand ou data (\"Missing brand or data\") ou a marca não é uma das 6 (\"Invalid brand: <valor>\"); nada registrado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Invalid brand: apice"
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: falta configuração do app (a fila, ou as planilhas com PLANILHAS=on) ou a fila recusou o caso (ex.: sem número do pedido); nada foi gravado, pode repetir depois de corrigir.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"Erro ao registrar o cancelamento (<o que falta ou motivo da fila>).\""
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Erro ao registrar o cancelamento (fora do contrato da DAG: sem numero_pedido)."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: corpo que não é JSON ou exceção inesperada antes do registro.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Resultado.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      }
    ],
    "notes": [
      "Sem a trava REGISTRAR_FALHA_DA_TELA não há dedup: depois de SUCCESS, API_TIMEOUT ou SHEET_WRITE_FAILED, repetir cria outro caso e outra linha. Com ela, o dedup de 24 h (o mesmo do reembolso: tipo CANCELAMENTO, marca e pedido, na fila e na raw) responde DUPLICATE_CANCELLATION.",
      "Decida pelo code e pelo reason: o UNKNOWN_ERROR com reason SHEET_WRITE_FAILED vem com 200 e significa registrado.",
      "A rota só confere brand e data; os campos de data não são validados um a um, e o único que barra é o número do pedido (a fila recusa sem ele). Campo ausente vira campo vazio no caso (e célula vazia na planilha, com PLANILHAS=on).",
      "Status e Local da Tratativa são ignorados; com PLANILHAS=on, a planilha da Lescent recebe nessas colunas os valores fixos \"Solicitar na  transportadora\" (com espaço duplo) e \"Transportador\".",
      "Tratativa vai à fila só como Reenvio ou Reembolso (sem diferenciar maiúsculas); o nome do cliente nunca vai à fila, e as observações vão só cifradas.",
      "Só brand e data são lidos no topo (ex.: assincrono é ignorado); não há testMode.",
      "Pior caso calculado no código ≈ 41 s (fila até 16 s + planilha até 25 s, esta só com PLANILHAS=on); a rota declara maxDuration de 120 s.",
      "Método diferente de POST responde 405 {\"code\": \"METHOD_NOT_ALLOWED\", \"message\": \"Use POST nesta rota.\"} (roteador)."
    ],
    "sources": [
      "cxhub/app/api/cancellation/submit/route.ts",
      "cxhub/shared/lib/cancellation/processCancellation.ts",
      "cxhub/shared/lib/cancellation/types.ts",
      "cxhub/shared/lib/cancellation/casoDoCancelamento.ts",
      "cxhub/shared/lib/cancellation/buildCancellationRow.ts",
      "cxhub/shared/lib/cancellation/buildCancellationPayload.ts",
      "cxhub/shared/lib/backendDireto.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/airflow/contrato.ts",
      "cxhub/shared/lib/sheets/gravarLinha.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-cancellation-submit.test.ts",
      "cxhub/__tests__/shared/processCancellation.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/logistica/submit",
    "tag": "Logística",
    "summary": "Abre um ticket de logística no worker cx-ticketcreator",
    "description": "Confere orderId, issue e brand e repassa o corpo inteiro, com callerType = \"agent\", ao worker cx-ticketcreator (POST /gogroup-tickets-clind, com o segredo do app no x-webhook-secret). Devolve só o code normalizado e a message do worker; quem cria (ou recusa) o ticket é o worker.",
    "routeHeader": null,
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "orderId",
          "type": "string",
          "required": true,
          "description": "Número do pedido como a loja o mostra (o order_name)."
        },
        {
          "name": "issue",
          "type": "string",
          "required": true,
          "description": "Problema, no vocabulário do worker (sem acento); a rota não confere o valor.",
          "enum": [
            "Pedido Atrasado",
            "Acareacao",
            "Endereco Errado",
            "barra_entrega"
          ]
        },
        {
          "name": "brand",
          "type": "string",
          "required": true,
          "description": "Marca; só as 6 do Cosmos, exatamente em minúsculas.",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria"
          ]
        },
        {
          "name": "callerType",
          "type": "string",
          "required": false,
          "description": "Ignorado: a rota sempre envia \"agent\" ao worker.",
          "enum": [
            "agent"
          ]
        },
        {
          "name": "variables",
          "type": "object",
          "required": false,
          "description": "Repassado ao worker como veio; a rota não confere, e o formulário do CX Hub sempre envia."
        },
        {
          "name": "variables.executed_by",
          "type": "string",
          "required": false,
          "description": "Quem abriu o ticket; o CX Hub envia \"<nome do agente> — CXHub\"."
        },
        {
          "name": "variables.correct_address",
          "type": "object",
          "required": "condicional",
          "description": "Endereço corrigido; o CX Hub só envia quando issue é \"Endereco Errado\"."
        },
        {
          "name": "variables.correct_address.firstname",
          "type": "string",
          "required": "condicional",
          "description": "Primeiro nome do cliente (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.lastname",
          "type": "string",
          "required": "condicional",
          "description": "Sobrenome do cliente, vazio se não houver (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.address1",
          "type": "string",
          "required": "condicional",
          "description": "Logradouro (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.address2",
          "type": "string",
          "required": "condicional",
          "description": "Número (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.address3",
          "type": "string",
          "required": "condicional",
          "description": "Complemento (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.address4",
          "type": "string",
          "required": "condicional",
          "description": "Bairro (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.phone",
          "type": "string",
          "required": "condicional",
          "description": "Telefone do cliente (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.city",
          "type": "string",
          "required": "condicional",
          "description": "Cidade (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.zipcode",
          "type": "string",
          "required": "condicional",
          "description": "CEP só com dígitos (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.country_code",
          "type": "string",
          "required": "condicional",
          "description": "Valor fixo \"31\" enviado pelo CX Hub (vai sempre que correct_address vai).",
          "enum": [
            "31"
          ]
        },
        {
          "name": "variables.correct_address.state",
          "type": "string",
          "required": "condicional",
          "description": "Nome do estado por extenso, ex.: \"São Paulo\" (vai sempre que correct_address vai)."
        },
        {
          "name": "variables.correct_address.fullAddress",
          "type": "string",
          "required": "condicional",
          "description": "Endereço legível que o worker põe no e-mail à transportadora, campos separados por vírgula (vai sempre que correct_address vai)."
        }
      ],
      "example": {
        "orderId": "SH220183BB",
        "issue": "Endereco Errado",
        "brand": "kokeshi",
        "variables": {
          "executed_by": "Ana Souza — CXHub",
          "correct_address": {
            "firstname": "Cliente",
            "lastname": "Exemplo",
            "address1": "Rua das Flores",
            "address2": "120",
            "address3": "Apto 12",
            "address4": "Centro",
            "phone": "11900000000",
            "city": "São Paulo",
            "zipcode": "01001000",
            "country_code": "31",
            "state": "São Paulo",
            "fullAddress": "Rua das Flores, 120, Apto 12, Centro, São Paulo, São Paulo, 01001000"
          }
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "Ticket criado pelo worker. Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho do worker.",
            "enum": [
              "DELAY_TICKET_CREATED",
              "INVESTIGATION_CREATED",
              "ADDRESS_TICKET_CREATED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio (\"\" se ele não mandar)."
          }
        ],
        "example": {
          "code": "DELAY_TICKET_CREATED",
          "message": "Ticket de atraso criado para o pedido SH220183BB."
        }
      },
      {
        "status": 200,
        "description": "Informativo, sem ticket novo: já existe ticket (TICKET_EXISTS), ticket já concluído (TICKET_COMPLETED), pedido no prazo (ORDER_ON_TIME) ou pedido ainda não enviado (ORDER_NOT_SENT, que o worker escreve \"ORDER NO SENT\"). Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho do worker.",
            "enum": [
              "TICKET_EXISTS",
              "TICKET_COMPLETED",
              "ORDER_ON_TIME",
              "ORDER_NOT_SENT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio."
          }
        ],
        "example": {
          "code": "ORDER_NOT_SENT",
          "message": "Pedido ainda não foi enviado"
        }
      },
      {
        "status": 200,
        "description": "Rejeitado por regra de negócio do worker; repetir com o mesmo corpo dá o mesmo resultado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho do worker.",
            "enum": [
              "INVESTIGATION_INVALID",
              "AVARIA_INVALID",
              "BARRA_ENTREGA_INVALID",
              "ADDRESS_MISSING"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio."
          }
        ],
        "example": {
          "code": "ADDRESS_MISSING",
          "message": "Informe o endereço correto para abrir o ticket."
        }
      },
      {
        "status": 200,
        "description": "Escalação para atendimento humano: DELAY_ESCALATED, INVESTIGATION_EXPIRED, CARRIER_NOT_AUTOMATED, ou TICKET_DEADLINE_EXPIRED (o ESCALATE_TO_HUMAN do worker com ticket_id). Não repita.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho do worker.",
            "enum": [
              "DELAY_ESCALATED",
              "INVESTIGATION_EXPIRED",
              "CARRIER_NOT_AUTOMATED",
              "TICKET_DEADLINE_EXPIRED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio."
          }
        ],
        "example": {
          "code": "TICKET_DEADLINE_EXPIRED",
          "message": "agente_instructions: escalar para atendimento humano"
        }
      },
      {
        "status": 200,
        "description": "ORDER_FETCH_FAILED: o worker não achou o pedido (o ESCALATE_TO_HUMAN dele sem ticket_id); confira o orderId.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "ORDER_FETCH_FAILED"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio."
          }
        ],
        "example": {
          "code": "ORDER_FETCH_FAILED",
          "message": "pedido não encontrado"
        }
      },
      {
        "status": 200,
        "description": "UNKNOWN_ERROR: o worker respondeu 2xx com um code que a rota não conhece; a message é a do worker.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "A message do worker, como veio."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Situação não prevista para este pedido."
        }
      },
      {
        "status": 200,
        "description": "UNKNOWN_ERROR: o worker respondeu 2xx sem corpo JSON; o status repete o do worker.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      },
      {
        "status": 400,
        "description": "UNKNOWN_ERROR: falta orderId, issue ou brand (\"Missing required fields (orderId, issue, brand)\") ou a marca não é uma das 6 (\"Invalid brand: <valor>\"); o worker não foi chamado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Missing required fields (orderId, issue, brand)"
        }
      },
      {
        "status": 400,
        "description": "UNKNOWN_ERROR: o worker recusou o payload (HTTP 4xx, exceto 401, sem code conhecido; ex.: issue fora do vocabulário); o status repete o do worker, corrija o corpo.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: o app está sem TICKETCREATOR_URL (\"Ticket creator URL not configured\") ou sem TICKETCREATOR_SECRET (\"Ticket creator secret not configured\"); conferido antes de ler o corpo.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Uma das duas mensagens."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Ticket creator URL not configured"
        }
      },
      {
        "status": 500,
        "description": "UNKNOWN_ERROR: corpo que não é JSON, falha de rede ao chamar o worker, ou erro 5xx do worker sem code conhecido (aí o status repete o do worker).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      },
      {
        "status": 502,
        "description": "UNKNOWN_ERROR: o worker recusou o segredo do app (HTTP 401); é configuração do app, repetir não resolve.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "UNKNOWN_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Mensagem fixa."
          }
        ],
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível se conectar ao sistema."
        }
      },
      {
        "status": 504,
        "description": "API_TIMEOUT: o worker não respondeu dentro do TIMEOUT do app (padrão 10 s); o ticket pode ter sido criado.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Desfecho.",
            "enum": [
              "API_TIMEOUT"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Traz o timeout em segundos."
          }
        ],
        "example": {
          "code": "API_TIMEOUT",
          "message": "O sistema demorou para responder (timeout de 10s)."
        }
      }
    ],
    "notes": [
      "A resposta tem só code e message; o resto do que o worker devolve (ticket_id, data, action) é descartado.",
      "Decida pelo code: os desfechos de negócio vêm todos com 200, e um code conhecido vindo do worker com HTTP de erro também sai com 200.",
      "O corpo vai inteiro ao worker, sem reescrever o issue; campos extras passam junto e callerType é sempre sobrescrito por \"agent\".",
      "A rota só confere orderId, issue e brand (presença) e a marca; issue e variables quem valida é o worker.",
      "ESCALATE_TO_HUMAN do worker (em code ou em status) vira TICKET_DEADLINE_EXPIRED com ticket_id e ORDER_FETCH_FAILED sem ele.",
      "O formulário do CX Hub traduz os rótulos da tela: Pedido Atrasado → \"Pedido Atrasado\", Acareação → \"Acareacao\", Endereço Errado → \"Endereco Errado\", Barra Entrega → \"barra_entrega\".",
      "Não há dedup nesta rota; um comentário do código diz que o worker também aceita \"Avaria\" e \"Extravio\" e o TICKET_EXISTS sugere que ele barra duplicata, mas o worker não está neste repositório (não confirmado).",
      "Método diferente de POST responde 405 {\"code\": \"METHOD_NOT_ALLOWED\", \"message\": \"Use POST nesta rota.\"} (roteador)."
    ],
    "sources": [
      "cxhub/app/api/logistica/submit/route.ts",
      "cxhub/modules/logistica/types/logistica.ts",
      "cxhub/modules/logistica/actions/buildLogisticaPayload.ts",
      "cxhub/shared/lib/constants.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-logistica-submit.test.ts",
      "cxhub/__tests__/logistica/buildLogisticaPayload.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/solicitacoes",
    "tag": "Consultas",
    "summary": "Lista as solicitações de reenvio ou de reembolso, 20 por página.",
    "description": "Junta a raw de eventos (lida pelo Metabase) com os casos que ainda estão na fila e devolve uma página de 20, a mais recente primeiro. Sem pedido, cobre os últimos 30 dias; com pedido, todo o histórico dele. Só leitura: não grava nada.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "tipo",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Tipo da solicitação, sem diferença de maiúsculas.",
        "enum": [
          "REENVIO",
          "REEMBOLSO"
        ]
      },
      {
        "name": "marca",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Filtra por marca; maiúsculas e espaços nas pontas são ignorados.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "apice",
          "yenzah",
          "denavita",
          "gobeaute",
          "bncachos"
        ]
      },
      {
        "name": "pedido",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Número do pedido em qualquer formato (SH9000105LC, #9000105, GC104306BB): letras, dígitos, # e -, até 40 caracteres, com ao menos um dígito; compara os dígitos e o lado (o pedido da Gocreators só acha os casos GC, e o SH/#n nunca os acha) e tira a janela de 30 dias. Um GC fora do formato (GC104306BB-R-1) não acha nada."
      },
      {
        "name": "pagina",
        "in": "query",
        "type": "integer",
        "required": false,
        "description": "Página a partir de 1 (padrão 1), até 99999."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Página lida. A lista vazia vem com message \"Nenhuma solicitação encontrada.\"; a página além da última vem vazia com \"Esta página não existe mais: a lista tem N página(s).\".",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Vazia quando há linhas; texto explicativo quando a lista ou a página está vazia."
          },
          {
            "name": "solicitacoes",
            "type": "array",
            "required": true,
            "description": "As linhas da página, no máximo 20, a mais recente primeiro (o id desempata)."
          },
          {
            "name": "solicitacoes[].idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O id_solicitacao do caso."
          },
          {
            "name": "solicitacoes[].tipo",
            "type": "string",
            "required": true,
            "description": "O tipo pedido na query.",
            "enum": [
              "REENVIO",
              "REEMBOLSO"
            ]
          },
          {
            "name": "solicitacoes[].marca",
            "type": "string",
            "required": true,
            "description": "Marca do caso, em minúsculas.",
            "enum": [
              "lescent",
              "kokeshi",
              "bysamia",
              "aua",
              "barbours",
              "rituaria",
              "apice",
              "yenzah",
              "denavita",
              "gobeaute",
              "bncachos"
            ]
          },
          {
            "name": "solicitacoes[].numeroPedido",
            "type": "string",
            "required": true,
            "description": "Número do pedido como foi registrado."
          },
          {
            "name": "solicitacoes[].dataSolicitacao",
            "type": "string",
            "required": true,
            "description": "Quando a agente enviou, aaaa-mm-ddThh:mm:ss em hora de São Paulo, sem fuso."
          },
          {
            "name": "solicitacoes[].valor",
            "type": "number | null",
            "required": true,
            "description": "Valor em reais (o texto \"R$ 1.234,56\" do caso vira número); null quando não há ou não dá para ler."
          },
          {
            "name": "solicitacoes[].motivo",
            "type": "string | null",
            "required": true,
            "description": "Motivo registrado no caso."
          },
          {
            "name": "solicitacoes[].statusExecucao",
            "type": "string | null",
            "required": true,
            "description": "Status de execução atual, já com a atualização mais recente da fila por cima; null enquanto não há execução.",
            "enum": [
              "Realizado",
              "Cancelado",
              "Pendente"
            ]
          },
          {
            "name": "solicitacoes[].responsavel",
            "type": "string | null",
            "required": true,
            "description": "Quem registrou a solicitação."
          },
          {
            "name": "solicitacoes[].maisRecenteDoPedido",
            "type": "boolean",
            "required": true,
            "description": "true na solicitação mais recente do mesmo tipo para a marca e o pedido; no reembolso, só ela pode ser alterada."
          },
          {
            "name": "solicitacoes[].criadoEm",
            "type": "string | null",
            "required": true,
            "description": "O criado_em do caso (ISO 8601), o carimbo pelo qual se acha a linha na planilha."
          },
          {
            "name": "solicitacoes[].naPlanilha",
            "type": "boolean | null",
            "required": true,
            "description": "Se a linha está na planilha da marca; null quando não deu para saber (planilha fora, Google sem configuração, marca sem planilha ou sem criado_em). Desde 2026-12-11, com as planilhas desligadas, é sempre null e nenhuma planilha é lida (com PLANILHAS=on, volta a ser conferida)."
          },
          {
            "name": "solicitacoes[].situacaoNaFila",
            "type": "string | null",
            "required": true,
            "description": "Situação na fila quando a linha veio dela e não da raw; null na linha da raw e no caso já gravado.",
            "enum": [
              "pendente",
              "enviado",
              "recusado"
            ]
          },
          {
            "name": "paginacao.pagina",
            "type": "integer",
            "required": true,
            "description": "A página devolvida, a partir de 1."
          },
          {
            "name": "paginacao.porPagina",
            "type": "integer",
            "required": true,
            "description": "Tamanho da página, sempre 20."
          },
          {
            "name": "paginacao.total",
            "type": "integer",
            "required": true,
            "description": "Quantas solicitações a lista inteira (raw + fila) tem."
          },
          {
            "name": "paginacao.totalPaginas",
            "type": "integer",
            "required": true,
            "description": "Total de páginas, nunca menos de 1."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "",
          "solicitacoes": [
            {
              "idSolicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "tipo": "REEMBOLSO",
              "marca": "lescent",
              "numeroPedido": "SH9000105LC",
              "dataSolicitacao": "2026-10-28T18:55:12",
              "valor": 59.9,
              "motivo": "Extravio",
              "statusExecucao": null,
              "responsavel": "Ana",
              "maisRecenteDoPedido": true,
              "criadoEm": "2026-10-28T21:55:12.000Z",
              "naPlanilha": null,
              "situacaoNaFila": null
            }
          ],
          "paginacao": {
            "pagina": 1,
            "porPagina": 20,
            "total": 1,
            "totalPaginas": 1
          }
        }
      },
      {
        "status": 400,
        "description": "Parâmetro inválido, antes de qualquer chamada externa. Outras mensagens: \"Marca inválida: <marca>.\", \"Número do pedido inválido.\", \"pagina deve ser um número inteiro de 1 a 99999.\".",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "tipo deve ser REENVIO ou REEMBOLSO."
        }
      },
      {
        "status": 401,
        "description": "Sem token (a rota não recebeu Authorization) ou token recusado pelo Cosmos. Outra mensagem: \"Token do Cosmos inválido ou expirado.\".",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos diz que o token não tem acesso à organização conferida.",
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 502,
        "description": "O Cosmos respondeu algo inesperado ao conferir o token (ou COSMOS_API_URL falta), ou o Metabase falhou. Outra mensagem: \"Não foi possível ler a lista de solicitações.\".",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível conferir o token no Cosmos."
        }
      },
      {
        "status": 503,
        "description": "Metabase sem configuração no ambiente (METABASE_*) ou sem a tabela da raw. Outra mensagem: \"A base do Metabase ainda não tem a tabela de reenvio e reembolso neste ambiente.\".",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A lista lê a base do Metabase, que não está configurada neste ambiente (METABASE_*)."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não conferiu o token a tempo, ou o Metabase não respondeu (tempo esgotado ou inalcançável). Outra mensagem: \"O Metabase não respondeu.\".",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Cosmos demorou para conferir o token."
        }
      }
    ],
    "notes": [
      "Sem o x-cosmos-token, a gdk_ do gateway é tirada do Authorization antes da rota, e ela responde 401 \"Header Authorization ausente.\".",
      "O x-cosmos-token é o credentials.token do POST /api/auth/login, com ou sem o prefixo Bearer.",
      "O token é conferido no Cosmos na organização da marca filtrada; sem marca, ou com marca sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos), na da Lescent.",
      "Ordem das conferências: token presente (401), parâmetros (400), token no Cosmos (401/403/502/504), configuração do Metabase (503), leitura (502/503/504).",
      "No pedido, o # precisa ir codificado na URL (%23), senão vira fragmento e não chega ao servidor.",
      "A fila é complemento: se ela não responder, a lista sai só com a raw, sem aviso na resposta.",
      "Prazos internos: Cosmos 10 s (variável TIMEOUT), Metabase 5 s por consulta, planilha 15 s (só com PLANILHAS=on).",
      "Outro método no mesmo caminho: 405 {code: \"METHOD_NOT_ALLOWED\", message: \"Use GET nesta rota.\"} com o header Allow.",
      "Exceção não tratada vira 500 {code: \"UNKNOWN_ERROR\", message: \"Erro interno. Veja o log do app.\"} no roteador; pelo código, esta rota não deixa exceção escapar.",
      "Resposta com content-type application/json."
    ],
    "sources": [
      "cxhub/app/api/solicitacoes/route.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cxhub/shared/lib/airflow/listarCasos.ts",
      "cxhub/shared/lib/solicitacoes/types.ts",
      "cxhub/shared/lib/solicitacoes/paginacao.ts",
      "cxhub/shared/lib/sheets/presencaNaPlanilha.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/metabase/client.ts",
      "cxhub/shared/lib/constants.ts",
      "api/roteador.ts",
      "api/next-server.ts",
      "cxhub/__tests__/integration/api-solicitacoes.test.ts",
      "testes/api.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/registro",
    "tag": "Consultas",
    "summary": "Diz onde está cada caso: gravado, aguardando ou recusado.",
    "description": "Para até 20 ids de caso, consulta a raw numa query só pelo Metabase e, para os que a raw não tem, pergunta à fila se a DAG os recusou. Só leitura: não grava nada.",
    "routeHeader": "x-cosmos-token",
    "params": [
      {
        "name": "ids",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Os id_solicitacao separados por vírgula: de 1 a 20 distintos, cada um casando com ^[A-Za-z0-9-]{1,64}$."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Estado de cada id pedido.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "Sempre vazia."
          },
          {
            "name": "estados",
            "type": "object",
            "required": true,
            "description": "Um par por id pedido (sem repetição), com o id como chave."
          },
          {
            "name": "estados.<id>",
            "type": "string",
            "required": true,
            "description": "gravado: a raw tem o caso; recusado: a fila diz que a DAG o recusou; aguardando: o resto (na fila, no lote ou na réplica atrasada).",
            "enum": [
              "gravado",
              "aguardando",
              "recusado"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "",
          "estados": {
            "6f1c0e2a-1111-4222-8333-444455556666": "gravado",
            "7c23634b-102e-4eec-a69b-d5c6df2f5619": "aguardando"
          }
        }
      },
      {
        "status": 400,
        "description": "ids ausente, vazio, com mais de 20 ids distintos ou com algum id fora do formato; nada é chamado.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "ids deve ter de 1 a 20 ids de solicitação, separados por vírgula."
        }
      },
      {
        "status": 401,
        "description": "Sem token (a rota não recebeu Authorization) ou token recusado pelo Cosmos. Outra mensagem: \"Token do Cosmos inválido ou expirado.\".",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Header Authorization ausente."
        }
      },
      {
        "status": 403,
        "description": "O Cosmos diz que o token não tem acesso à organização da Lescent.",
        "example": {
          "code": "FORBIDDEN",
          "message": "O token não tem acesso a esta marca no Cosmos."
        }
      },
      {
        "status": 502,
        "description": "O Cosmos respondeu algo inesperado ao conferir o token (ou COSMOS_API_URL falta), ou o Metabase falhou. Outra mensagem: \"Não foi possível ler o registro no Metabase.\".",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível conferir o token no Cosmos."
        }
      },
      {
        "status": 503,
        "description": "Metabase sem configuração no ambiente.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "O Metabase não está configurado neste ambiente (METABASE_*)."
        }
      },
      {
        "status": 504,
        "description": "O Cosmos não conferiu o token a tempo, ou o Metabase não respondeu (tempo esgotado ou inalcançável). Outra mensagem: \"O Metabase não respondeu.\".",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Cosmos demorou para conferir o token."
        }
      }
    ],
    "notes": [
      "Sem o x-cosmos-token, a gdk_ do gateway é tirada do Authorization antes da rota, e ela responde 401 \"Header Authorization ausente.\".",
      "O token é sempre conferido na organização da Lescent no Cosmos (o usuário de serviço do CX Hub tem todas as marcas).",
      "Ordem das conferências: token presente (401), ids (400), token no Cosmos (401/403/502/504), configuração do Metabase (503), leitura (502/504).",
      "A fila nunca causa erro aqui: fora do ar ou sem configuração, o caso que a raw não tem fica aguardando.",
      "Um id que nunca existiu também volta aguardando; e um caso recusado sai da fila 7 dias depois, e a partir daí volta aguardando.",
      "O CX Hub pergunta isto a cada 10 min para a tag \"Gravado no Metabase\"; o lote leva o caso à raw em até 10 min, mais o atraso da réplica.",
      "Outro método no mesmo caminho: 405 {code: \"METHOD_NOT_ALLOWED\", message: \"Use GET nesta rota.\"} com o header Allow.",
      "Exceção não tratada vira 500 {code: \"UNKNOWN_ERROR\", message: \"Erro interno. Veja o log do app.\"} no roteador; pelo código, esta rota não deixa exceção escapar."
    ],
    "sources": [
      "cxhub/app/api/registro/route.ts",
      "cxhub/shared/lib/airflow/registro.ts",
      "cxhub/shared/lib/registro/types.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/cosmos/http.ts",
      "cxhub/shared/lib/metabase/client.ts",
      "api/roteador.ts",
      "cxhub/__tests__/integration/api-registro.test.ts",
      "testes/api.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/reenvio/existente",
    "tag": "Consultas",
    "summary": "Diz se o pedido já tem reenvio (ou, com tipo=REEMBOLSO, reembolso) e se um novo seria barrado, em qualquer das 11 marcas.",
    "description": "Responde antes do envio o que o POST do tipo decidiria. No reenvio (o padrão), o `POST /api/sheets/append` e o `POST /api/reenvio/bot`; no reembolso (`tipo=REEMBOLSO`, desde 18/12/2026), o `POST /api/refund/submit`. `bloqueiaNovo` é o mesmo bloqueio de 24 h deles, pela mesma função do dedup (a solicitação do mesmo tipo, da mesma marca e do mesmo pedido, não cancelada, na fila ou na raw), que levaria a `DUPLICATE_RESEND` ou a `DUPLICATE_REFUND`. Junto vem a lista das solicitações do tipo para o pedido: o que o CX Hub registrou (raw e fila, todo o histórico, inclusive o caso que ainda não foi ao lote) e o histórico de antes do CX Hub (as linhas da gold que vieram do Supabase). Sem atraso de carga: o caso aparece assim que a fila o recebe. Nas marcas sem Cosmos (apice, yenzah, denavita, gobeaute, bncachos) é a única consulta de reenvio que existe, porque não há ERP para perguntar. Rota nova, só no GoDeploy. Só leitura: não grava nada.",
    "routeHeader": null,
    "params": [
      {
        "name": "marca",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "A marca do pedido; maiúsculas e espaços nas pontas são ignorados.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "apice",
          "yenzah",
          "denavita",
          "gobeaute",
          "bncachos"
        ]
      },
      {
        "name": "pedido",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Número do pedido em qualquer formato (SH1607929AP, #1607929, 1607929): letras, dígitos, # e -, até 40 caracteres, com ao menos um dígito. Compara os dígitos. O pedido da Gocreators vai inteiro (GC107465BB; sem a sigla, vale a da marca) e só acha as solicitações do GC: a do GC não conta para o SH/#n de mesmos dígitos, nem o contrário. Um GC fora do formato (GC107465BB-R-1, que é um reenvio) é 400."
      },
      {
        "name": "tipo",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "O tipo da solicitação. Sem o parâmetro, REENVIO (o comportamento de antes de 18/12/2026, para quem já chama). Maiúsculas e espaços nas pontas são ignorados. Presente com outro valor, vazio inclusive, é 400.",
        "enum": [
          "REENVIO",
          "REEMBOLSO"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Consulta feita (o exemplo é o do reenvio). Sem nenhuma solicitação do tipo, vem com bloqueiaNovo false, solicitacoes vazio e message \"Nenhum reenvio registrado para o pedido.\" (ou \"Nenhum reembolso registrado para o pedido.\"). Se só a gold não responder, a resposta é 200 assim mesmo, com historicoLido false e só o registro do CX Hub na lista.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O resumo em uma frase, falando do tipo consultado (reenvio ou reembolso): quem barra e quando (hora de São Paulo), quantas solicitações há sem barrar, ou que não há nenhuma; e, se for o caso, que o histórico não respondeu."
          },
          {
            "name": "marca",
            "type": "string",
            "required": true,
            "description": "A marca consultada, em minúsculas."
          },
          {
            "name": "pedido",
            "type": "string",
            "required": true,
            "description": "O pedido como se compara: os dígitos no SH/#n (1607929) e o GC inteiro, com a sigla, no pedido da Gocreators (GC107465BB). Até a v24 eram sempre os dígitos."
          },
          {
            "name": "tipo",
            "type": "string",
            "required": true,
            "description": "O tipo consultado: o do parâmetro, em maiúsculas, ou REENVIO sem ele.",
            "enum": [
              "REENVIO",
              "REEMBOLSO"
            ]
          },
          {
            "name": "bloqueiaNovo",
            "type": "boolean",
            "required": true,
            "description": "true quando uma solicitação nova do tipo seria recusada agora: DUPLICATE_RESEND no reenvio, DUPLICATE_REFUND no reembolso. Há uma do mesmo tipo, da mesma marca e do mesmo pedido nas últimas 24 h, não cancelada, na fila ou na raw. É a mesma função do dedup do POST. Só vale as 24 h: para saber se o pedido já tem reembolso de qualquer data, leia solicitacoes."
          },
          {
            "name": "bloqueadoPor",
            "type": "object | null",
            "required": true,
            "description": "A solicitação que barra, ou null quando bloqueiaNovo é false."
          },
          {
            "name": "bloqueadoPor.idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O id_solicitacao do caso no CX Hub."
          },
          {
            "name": "bloqueadoPor.responsavel",
            "type": "string | null",
            "required": true,
            "description": "Quem registrou a solicitação."
          },
          {
            "name": "bloqueadoPor.solicitadoEm",
            "type": "string",
            "required": true,
            "description": "ISO 8601 em UTC: quando a fila recebeu o caso ou, para o caso já na raw, quando o lote o levou."
          },
          {
            "name": "solicitacoes",
            "type": "array",
            "required": true,
            "description": "As solicitações do tipo para o pedido, a mais recente primeiro (o id desempata): o registro do CX Hub e o histórico juntos. O caso que a DAG recusou não entra, porque nunca virou reenvio nem reembolso. Até 100 do CX Hub e 50 do histórico."
          },
          {
            "name": "solicitacoes[].fonte",
            "type": "string",
            "required": true,
            "description": "cxhub: registrado pelo CX Hub (raw ou fila); historico: a gold, de antes do CX Hub (as linhas do Supabase de 11/2025 a 10/2026, só nas 6 marcas do Cosmos, no reenvio e no reembolso).",
            "enum": [
              "cxhub",
              "historico"
            ]
          },
          {
            "name": "solicitacoes[].id",
            "type": "string",
            "required": true,
            "description": "O id_solicitacao do caso no CX Hub, ou a chave_unica da linha no histórico."
          },
          {
            "name": "solicitacoes[].numeroPedido",
            "type": "string",
            "required": true,
            "description": "O número do pedido como foi registrado (no histórico, o texto da planilha)."
          },
          {
            "name": "solicitacoes[].dataSolicitacao",
            "type": "string",
            "required": true,
            "description": "aaaa-mm-ddThh:mm:ss em hora de São Paulo, sem fuso."
          },
          {
            "name": "solicitacoes[].motivo",
            "type": "string | null",
            "required": true,
            "description": "O motivo registrado."
          },
          {
            "name": "solicitacoes[].statusExecucao",
            "type": "string | null",
            "required": true,
            "description": "No CX Hub, o status da última atualização, já com a mais recente da fila por cima: Realizado, Cancelado ou Pendente (no reenvio, a raw também tem Realizado Com Pendência e No Prazo). null sem execução: no reembolso, é o registrado que ainda não foi pago. No histórico, o texto que a planilha tinha (no reenvio, No Prazo, Em atraso, Realizado…; no reembolso, Realizado, Cancelado, Pendente, Não Realizado, Enviado financeiro…)."
          },
          {
            "name": "solicitacoes[].responsavel",
            "type": "string | null",
            "required": true,
            "description": "Quem registrou a solicitação."
          },
          {
            "name": "solicitacoes[].situacaoNaFila",
            "type": "string | null",
            "required": true,
            "description": "Só no CX Hub: pendente (na fila) ou enviado (num lote em andamento). null no caso já gravado e no histórico.",
            "enum": [
              "pendente",
              "enviado"
            ]
          },
          {
            "name": "reenvios",
            "type": "array",
            "required": "condicional",
            "description": "Só no REENVIO: a mesma lista de solicitacoes, com os mesmos campos. É o nome de antes do tipo, mantido para quem já chama (a trava de reenvio da Central de Tickets). No REEMBOLSO não vem."
          },
          {
            "name": "historicoLido",
            "type": "boolean",
            "required": true,
            "description": "false quando a gold não respondeu: a lista tem só o registro do CX Hub. O bloqueiaNovo não depende dela."
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "Um reenvio novo seria barrado: já existe um reenvio para o pedido feito por Ana em 24/11/2026 10:02:00.",
          "marca": "apice",
          "pedido": "1607929",
          "tipo": "REENVIO",
          "bloqueiaNovo": true,
          "bloqueadoPor": {
            "idSolicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "responsavel": "Ana",
            "solicitadoEm": "2026-11-24T13:02:00.000Z"
          },
          "solicitacoes": [
            {
              "fonte": "cxhub",
              "id": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "numeroPedido": "SH1607929AP",
              "dataSolicitacao": "2026-11-24T10:02:00",
              "motivo": "Extravio",
              "statusExecucao": null,
              "responsavel": "Ana",
              "situacaoNaFila": "pendente"
            },
            {
              "fonte": "cxhub",
              "id": "6f1c0e2a-1111-4222-8333-444455556666",
              "numeroPedido": "SH1607929AP",
              "dataSolicitacao": "2026-11-12T15:40:11",
              "motivo": "Avaria",
              "statusExecucao": "Cancelado",
              "responsavel": "Bia",
              "situacaoNaFila": null
            }
          ],
          "reenvios": [
            {
              "fonte": "cxhub",
              "id": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "numeroPedido": "SH1607929AP",
              "dataSolicitacao": "2026-11-24T10:02:00",
              "motivo": "Extravio",
              "statusExecucao": null,
              "responsavel": "Ana",
              "situacaoNaFila": "pendente"
            },
            {
              "fonte": "cxhub",
              "id": "6f1c0e2a-1111-4222-8333-444455556666",
              "numeroPedido": "SH1607929AP",
              "dataSolicitacao": "2026-11-12T15:40:11",
              "motivo": "Avaria",
              "statusExecucao": "Cancelado",
              "responsavel": "Bia",
              "situacaoNaFila": null
            }
          ],
          "historicoLido": true
        }
      },
      {
        "status": 200,
        "description": "O mesmo, com tipo=REEMBOLSO: o reembolso registrado há pouco, ainda na fila, já barra um novo e aparece na lista. Sem o campo reenvios.",
        "example": {
          "code": "SUCCESS",
          "message": "Um reembolso novo seria barrado: já existe um reembolso para o pedido feito por Bia em 18/12/2026 09:15:00.",
          "marca": "lescent",
          "pedido": "716185",
          "tipo": "REEMBOLSO",
          "bloqueiaNovo": true,
          "bloqueadoPor": {
            "idSolicitacao": "9d2e4b1a-3c5f-4a7e-8b6d-1f2a3b4c5d6e",
            "responsavel": "Bia",
            "solicitadoEm": "2026-12-18T12:15:00.000Z"
          },
          "solicitacoes": [
            {
              "fonte": "cxhub",
              "id": "9d2e4b1a-3c5f-4a7e-8b6d-1f2a3b4c5d6e",
              "numeroPedido": "SH716185LC",
              "dataSolicitacao": "2026-12-18T09:15:00",
              "motivo": "Devolução",
              "statusExecucao": null,
              "responsavel": "Bia",
              "situacaoNaFila": "pendente"
            },
            {
              "fonte": "historico",
              "id": "fonte_lescent_reembolso|1234",
              "numeroPedido": "716185",
              "dataSolicitacao": "2026-05-10T11:00:00",
              "motivo": "Avaria",
              "statusExecucao": "Realizado",
              "responsavel": "Carla",
              "situacaoNaFila": null
            }
          ],
          "historicoLido": true
        }
      },
      {
        "status": 400,
        "description": "Parâmetro inválido, antes de qualquer leitura. Outras mensagens: \"Marca inválida: <marca>.\", \"Informe o número do pedido: letras, dígitos, # e -, com ao menos um dígito (o da Gocreators, como GC107465BB).\" (também para um GC fora do formato), \"Tipo inválido: <tipo>. Use REENVIO ou REEMBOLSO.\" (com tipo= vazio, \"Tipo inválido: (vazio). …\").",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Informe a marca."
        }
      },
      {
        "status": 502,
        "description": "A fila do app ou o Metabase falharam ao ler o registro do CX Hub. Outra mensagem: \"Não foi possível ler o registro de reenvios.\" (no reembolso, \"… de reembolsos.\").",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível ler a fila do registro."
        }
      },
      {
        "status": 503,
        "description": "Metabase sem configuração no ambiente (METABASE_*) ou sem a tabela da raw. Outra mensagem: \"A base do Metabase ainda não tem a tabela de reenvio e reembolso neste ambiente.\".",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A consulta lê a base do Metabase, que não está configurada neste ambiente (METABASE_*)."
        }
      },
      {
        "status": 504,
        "description": "O Metabase não respondeu ao ler o registro do CX Hub (tempo esgotado ou inalcançável).",
        "example": {
          "code": "API_TIMEOUT",
          "message": "O Metabase não respondeu."
        }
      }
    ],
    "notes": [
      "Sem header da rota: basta a gdk_ do app cx-hub no Authorization (ou a sessão do navegador). Não pede o token do Cosmos.",
      "O bloqueiaNovo usa a mesma função do dedup do POST do tipo (solicitacaoRecenteNoRegistro, com REENVIO ou REEMBOLSO), então os dois nunca discordam. Cancelar a solicitação libera o pedido na hora, mesmo com o cancelamento ainda na fila.",
      "O tipo de antes (sem o parâmetro) é o REENVIO, com a resposta de sempre mais os campos tipo e solicitacoes. CANCELAMENTO não é aceito: ele não tem dedup nem lista.",
      "Nas marcas do Cosmos, o reenvio já criado no Cosmos (-R-n) se confere no GET /api/cosmos/resends. Esta rota diz o que foi registrado; ela não pergunta ao Cosmos.",
      "Não vê solicitação feita fora do CX Hub (uma linha digitada direto na planilha, um pedido criado à mão na loja, um reembolso pago sem registro): o histórico da gold vai só até o fim de 10/2026.",
      "O histórico só existe nas 6 marcas do Cosmos, no reenvio e no reembolso. Nas outras, a gold tem só os casos do CX Hub, que esta rota já lê da raw e da fila, mais frescos.",
      "No pedido, o # precisa ir codificado na URL (%23), senão vira fragmento e não chega ao servidor.",
      "Ordem das conferências: parâmetros (400), configuração do Metabase (503), leitura do registro (502/503/504). A gold que falha não muda o status.",
      "Prazos internos: Metabase 5 s por consulta, fila 8 s por leitura (com uma nova tentativa). As três leituras correm juntas.",
      "Outro método no mesmo caminho: 405 {code: \"METHOD_NOT_ALLOWED\", message: \"Use GET nesta rota.\"} com o header Allow.",
      "Exceção não tratada vira 500 {code: \"UNKNOWN_ERROR\", message: \"Erro interno. Veja o log do app.\"} no roteador; pelo código, esta rota não deixa exceção escapar.",
      "Resposta com content-type application/json."
    ],
    "sources": [
      "cxhub/app/api/reenvio/existente/route.ts",
      "cxhub/modules/reenvios/actions/reenviosDoPedido.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cxhub/shared/lib/airflow/raw.ts",
      "cxhub/shared/lib/airflow/listarCasos.ts",
      "cxhub/shared/lib/airflow/gold.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cxhub/shared/lib/metabase/client.ts",
      "api/roteador.ts",
      "cxhub/__tests__/reenvios/reenviosDoPedido.test.ts",
      "cxhub/__tests__/integration/api-reenvio-existente.test.ts",
      "testes/api.test.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/planilha/linha",
    "tag": "Consultas",
    "summary": "Diz se a linha da planilha de uma solicitação, que falhou na hora, já entrou.",
    "description": "Desde a v56 (16/12/2026), quando a linha de um reenvio, reembolso ou cancelamento não entra na planilha da marca na hora (quase sempre o limite de leitura do Google), o CX Hub a guarda e o cron do lote a grava de novo: a primeira tentativa 1 min depois, as seguintes em 10, 20, 40, 80 min e, daí em diante, de 2 em 2 h, por até 3 dias. A resposta do envio continua `SHEETS_ERROR` (ou `UNKNOWN_ERROR` no cancelamento) com `reason: SHEET_WRITE_FAILED` e o `idSolicitacao`, e o texto diz que a linha vai sozinha. Esta rota responde, por esse `idSolicitacao`, se a linha já entrou, e em que linha da aba. Lê o registro das tentativas no app, nunca a planilha. Rota nova, só no GoDeploy. Só leitura: não grava nada.",
    "routeHeader": null,
    "params": [
      {
        "name": "idSolicitacao",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "O idSolicitacao que a resposta do envio devolveu: letras, dígitos e -, até 64. No reembolso do bot que leva também o cancelamento, o mesmo id responde pelas duas linhas."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Consulta feita. Sem nenhuma linha pendente do id nos últimos 30 dias, vem com estado sem_registro e linhas vazio: a linha entrou na hora (ou a solicitação é mais velha que o registro).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre SUCCESS.",
            "enum": [
              "SUCCESS"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O estado em uma frase, com a hora de São Paulo e o número da linha quando ela entrou."
          },
          {
            "name": "idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O id consultado."
          },
          {
            "name": "estado",
            "type": "string",
            "required": true,
            "description": "gravada: a linha está na planilha (o CX Hub a gravou na nova tentativa, ou a achou lá); pendente: ainda não entrou, e o CX Hub tenta de novo; desistiu: 3 dias sem entrar, a linha está no log do app para repor à mão; fora: o caso foi cancelado depois da falha, e a linha não foi gravada; sem_registro: nenhuma linha do id ficou pendente. Com mais de uma linha, vale a primeira destas que aparecer: pendente, desistiu, fora, gravada.",
            "enum": [
              "gravada",
              "pendente",
              "desistiu",
              "fora",
              "sem_registro"
            ]
          },
          {
            "name": "linhas",
            "type": "array",
            "required": true,
            "description": "Cada linha que ficou pendente: a do id e a que foi junto na mesma resposta (o cancelamento do reembolso do bot). Nada da cliente."
          },
          {
            "name": "linhas[].idSolicitacao",
            "type": "string",
            "required": true,
            "description": "O id do caso da linha."
          },
          {
            "name": "linhas[].fluxo",
            "type": "string",
            "required": true,
            "description": "A planilha da linha.",
            "enum": [
              "reenvio",
              "reembolso",
              "cancelamento"
            ]
          },
          {
            "name": "linhas[].marca",
            "type": "string",
            "required": true,
            "description": "A marca, em minúsculas."
          },
          {
            "name": "linhas[].numeroPedido",
            "type": "string",
            "required": true,
            "description": "O número do pedido, como foi registrado."
          },
          {
            "name": "linhas[].estado",
            "type": "string",
            "required": true,
            "description": "O estado desta linha (os mesmos de estado, sem o sem_registro).",
            "enum": [
              "gravada",
              "pendente",
              "desistiu",
              "fora"
            ]
          },
          {
            "name": "linhas[].tentativas",
            "type": "number",
            "required": true,
            "description": "As tentativas do cron (a da hora não conta)."
          },
          {
            "name": "linhas[].guardadaEm",
            "type": "string",
            "required": true,
            "description": "ISO 8601 em UTC: quando a gravação da hora falhou."
          },
          {
            "name": "linhas[].proximaTentativaEm",
            "type": "string | null",
            "required": true,
            "description": "ISO 8601 em UTC, só na pendente: a partir de quando o cron tenta de novo (ele roda a cada 10 min)."
          },
          {
            "name": "linhas[].gravadaEm",
            "type": "string | null",
            "required": true,
            "description": "ISO 8601 em UTC, só na gravada: quando o cron a gravou (ou a achou na planilha)."
          },
          {
            "name": "linhas[].numeroDaLinha",
            "type": "number | null",
            "required": true,
            "description": "O número da linha na aba da marca, quando a gravação o soube."
          },
          {
            "name": "linhas[].motivo",
            "type": "string | null",
            "required": true,
            "description": "A última falha (pendente e desistiu), o porquê da fora, ou, na gravada, as fórmulas da operação que faltaram. Sem dado da cliente."
          },
          {
            "name": "linhas[].fila",
            "type": "string",
            "required": true,
            "description": "O que a fila do Metabase respondeu na hora da falha: enfileirado (o caso entrou) ou incerto (não deu para confirmar). A linha gravada com a fila incerta não completa o registro sozinha: confira o caso antes de dá-lo por resolvido.",
            "enum": [
              "enfileirado",
              "incerto"
            ]
          }
        ],
        "example": {
          "code": "SUCCESS",
          "message": "A linha entrou na planilha em 16/12/2026 15:20, na nova tentativa do CX Hub (reenvio, linha 34858).",
          "idSolicitacao": "8c81b5b3-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
          "estado": "gravada",
          "linhas": [
            {
              "idSolicitacao": "8c81b5b3-1a2b-4c3d-9e8f-0a1b2c3d4e5f",
              "fluxo": "reenvio",
              "marca": "apice",
              "numeroPedido": "SH1000001AP",
              "estado": "gravada",
              "tentativas": 1,
              "guardadaEm": "2026-12-16T18:10:40.000Z",
              "proximaTentativaEm": null,
              "gravadaEm": "2026-12-16T18:20:05.000Z",
              "numeroDaLinha": 34858,
              "motivo": null,
              "fila": "enfileirado"
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "idSolicitacao ausente ou fora do formato.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Informe o idSolicitacao que a resposta do envio devolveu (letras, dígitos e -, até 64)."
        }
      },
      {
        "status": 502,
        "description": "O registro das tentativas (o env.DB do app) não respondeu.",
        "example": {
          "code": "UNKNOWN_ERROR",
          "message": "Não foi possível ler a guarda das linhas pendentes."
        }
      },
      {
        "status": 503,
        "description": "O app está sem o registro das tentativas (fora do GoDeploy).",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A guarda das linhas pendentes não existe neste ambiente."
        }
      }
    ],
    "notes": [
      "Sem header da rota: basta a gdk_ do app cx-hub no Authorization (ou a sessão do navegador). Não pede o token do Cosmos.",
      "Só vale para o idSolicitacao de uma resposta SHEET_WRITE_FAILED. A linha que entrou na hora não passa por aqui (sem_registro).",
      "A linha não é guardada quando a fila do Metabase recusou o caso: a resposta manda repetir, e não há o que gravar depois.",
      "A nova tentativa confere a planilha antes de anexar, pelo pedido e pelo carimbo: a linha que alguém repôs à mão sai como gravada, sem duplicar.",
      "LINHAS_PENDENTES=off desliga a guarda e as novas tentativas sem deploy (volta a linha inteira no log do app e o aviso na hora). As planilhas desligadas (sem PLANILHAS=on) também param as tentativas.",
      "O extravios-gobeaute pergunta aqui pelos pedidos que ficaram em conferência por SHEET_WRITE_FAILED e avisa \"Resolvido\" no Slack quando todas as linhas entram com a fila enfileirado.",
      "Outro método no mesmo caminho: 405 {code: \"METHOD_NOT_ALLOWED\", message: \"Use GET nesta rota.\"} com o header Allow.",
      "Resposta com content-type application/json."
    ],
    "sources": [
      "cxhub/app/api/planilha/linha/route.ts",
      "cxhub/shared/lib/sheets/linhaPendente.ts",
      "cxhub/shared/lib/sheets/gravarLinha.ts",
      "api/linhasPendentes.ts",
      "worker.ts",
      "api/roteador.ts",
      "testes/linhasPendentes.test.ts",
      "testes/api.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/v1/casos",
    "tag": "Fila",
    "summary": "Entrega à fila de 1 a 10 casos novos (criação).",
    "description": "Guarda os casos no banco do app como pendente; o lote do cron os leva à DAG gobeaute_reenvio_reembolso_etl a cada 10 min. Idempotente por id_solicitacao: repetir um id não duplica nem sobrescreve. Um item inválido recusa a chamada inteira e nada é guardado.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "casos",
          "type": "array",
          "required": true,
          "description": "De 1 a 10 casos; o resto do caso (além dos campos abaixo) vai à DAG como veio."
        },
        {
          "name": "casos[].id_solicitacao",
          "type": "string",
          "required": true,
          "description": "Id único do caso, ^[A-Za-z0-9-]{1,64}$ (o CX Hub usa UUID); é a chave de idempotência."
        },
        {
          "name": "casos[].tipo",
          "type": "string",
          "required": true,
          "description": "Tipo do caso, sem diferença de maiúsculas.",
          "enum": [
            "REENVIO",
            "REEMBOLSO",
            "CANCELAMENTO"
          ]
        },
        {
          "name": "casos[].marca",
          "type": "string",
          "required": true,
          "description": "Marca do CX Hub, sem diferença de maiúsculas.",
          "enum": [
            "lescent",
            "kokeshi",
            "bysamia",
            "aua",
            "barbours",
            "rituaria",
            "apice",
            "yenzah",
            "denavita",
            "gobeaute",
            "bncachos"
          ]
        },
        {
          "name": "casos[].criado_em",
          "type": "string",
          "required": true,
          "description": "Quando a agente enviou, em ISO 8601 (aaaa-mm-ddThh:mm…); mande com fuso, como o CX Hub."
        },
        {
          "name": "casos[].numero_pedido",
          "type": "string",
          "required": true,
          "description": "Número do pedido em qualquer formato, com ao menos um dígito; as buscas comparam só os dígitos."
        },
        {
          "name": "casos[].responsavel",
          "type": "string",
          "required": false,
          "description": "Quem registrou; volta nas leituras (vazio vira null)."
        },
        {
          "name": "casos[].valor",
          "type": "number | string",
          "required": false,
          "description": "Valor como número ou texto BR (\"R$ 1.234,56\"); não conferido aqui, devolvido por GET /api/v1/casos/abertos."
        },
        {
          "name": "casos[].motivo",
          "type": "string",
          "required": false,
          "description": "Motivo da solicitação; não conferido aqui, devolvido por GET /api/v1/casos/abertos."
        },
        {
          "name": "casos[].observacoes_cifradas",
          "type": "string",
          "required": false,
          "description": "As observações do caso, cifradas pelo CX Hub: \"v1.\" + base64url (IV de 12 bytes, texto cifrado e tag de 16 bytes, AES-256-GCM), até 20 mil caracteres. A fila só confere o formato e nunca decifra. `observacoes` em claro é recusado (400). A DAG só grava o campo a partir da versão do PR #3262 do Airflow; antes dela, a criação o descarta."
        },
        {
          "name": "casos[].chave_pix_cifrada",
          "type": "string",
          "required": false,
          "description": "Só reembolso: a chave Pix cifrada como as observações, até 1000 caracteres. `chave_pix` em claro é recusado (400). Mesma regra de versão da DAG."
        }
      ],
      "example": {
        "casos": [
          {
            "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "tipo": "REEMBOLSO",
            "marca": "lescent",
            "criado_em": "2026-11-04T10:00:00-03:00",
            "numero_pedido": "SH9000105LC",
            "valor": 59.9,
            "motivo": "Produto avariado",
            "responsavel": "Ana"
          }
        ]
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "Casos guardados, ou já estavam na fila (mesma resposta nos dois casos).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre ENFILEIRADO.",
            "enum": [
              "ENFILEIRADO"
            ]
          },
          {
            "name": "ids",
            "type": "array",
            "required": true,
            "description": "Os id_solicitacao recebidos, sem repetição, na ordem em que vieram."
          }
        ],
        "example": {
          "code": "ENFILEIRADO",
          "ids": [
            "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c"
          ]
        }
      },
      {
        "status": 400,
        "description": "Corpo ou item inválido; nada é guardado. Outras mensagens: \"Corpo maior que 256 KB.\", \"JSON inválido. Confira a sintaxe do corpo.\", \"O corpo precisa ser um objeto JSON.\", \"\\\"casos\\\" precisa ser uma lista.\", \"\\\"casos\\\" precisa ter de 1 a 10 itens.\", \"casos[i] precisa ser um objeto.\", \"casos[i].id_solicitacao precisa casar com ^[A-Za-z0-9-]{1,64}$.\", \"casos[i].tipo precisa ser REENVIO, REEMBOLSO, CANCELAMENTO.\", \"casos[i].marca precisa ser lescent, kokeshi, bysamia, aua, barbours, rituaria, apice, yenzah, denavita, gobeaute.\", \"casos[i].criado_em precisa ser data e hora ISO 8601.\", \"casos[i].observacoes em claro não é aceito: mande observacoes_cifradas, cifrado pelo CX Hub.\" (o mesmo com chave_pix), \"casos[i].observacoes_cifradas fora do formato da cifra (v1.<base64url>).\", \"casos[i].observacoes_cifradas tem N caracteres, acima do teto de 20000.\" (o teto da chave_pix_cifrada é 1000) (i é o índice do item). A mensagem nunca traz o valor recusado.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "casos[1].numero_pedido precisa ter ao menos um dígito."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou diferente de todos os tokens aceitos; conferido antes de ler o corpo.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao gravar; nada fica pela metade (uma instrução só), e repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "A fila confere a identidade (id_solicitacao, tipo, marca, criado_em, numero_pedido) e que observações e chave Pix venham só cifradas; o resto do contrato da DAG é o contrato.ts do CX Hub, e a DAG pode recusar o caso no lote (situacao recusado, visível em GET /api/v1/casos/{id} e /api/v1/estado).",
      "Por que a fila barra o texto em claro, se a DAG também o recusa: o caso vai inteiro ao conf do run, que fica na tabela dag_run e na UI do Airflow. Recusado no lote, o texto (com chave Pix, CPF, telefone ou e-mail) já teria chegado lá. Barrado aqui, ele nem é guardado. Observação vazia ou null passa, como na DAG.",
      "tipo e marca são guardados normalizados (maiúsculas e minúsculas) para as buscas; o caso vai ao conf da DAG exatamente como veio.",
      "id_solicitacao e numero_pedido também aceitam número, que vira texto.",
      "Id repetido na mesma chamada ou já na fila é ignorado sem erro: vale o primeiro guardado.",
      "Limites: corpo de até 256 KB e de 1 a 10 casos por chamada (o reembolso do Bot manda 2: o reembolso e o cancelamento).",
      "O Content-Type não é conferido; o corpo precisa ser um objeto JSON.",
      "Caminho: pendente → enviado (no lote) → gravado ou recusado; gravado e recusado ficam 7 dias e depois são apagados.",
      "Ordem das respostas da fila: caminho desconhecido (404 NOT_FOUND), token (401), método (405 METHOD_NOT_ALLOWED com Allow: GET, POST)."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/validacao.ts",
      "servidor/http.ts",
      "servidor/banco.ts",
      "testes/fila.test.ts",
      "testes/ambiente.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/v1/casos",
    "tag": "Fila",
    "summary": "Lista os casos da fila de um tipo, marca e pedido.",
    "description": "Devolve os casos daquele tipo, marca e pedido que a fila ainda guarda, em qualquer situação, o mais novo primeiro (criado_em), no máximo 20. Só leitura; é o que o dedup de 24 h do CX Hub consulta.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [
      {
        "name": "tipo",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Tipo do caso, sem diferença de maiúsculas.",
        "enum": [
          "REENVIO",
          "REEMBOLSO",
          "CANCELAMENTO"
        ]
      },
      {
        "name": "marca",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Marca, sem diferença de maiúsculas.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "apice",
          "yenzah",
          "denavita",
          "gobeaute",
          "bncachos"
        ]
      },
      {
        "name": "pedido",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Só os dígitos do número do pedido (1 a 40 dígitos), comparados com os dígitos do numero_pedido guardado."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Casos encontrados (lista vazia quando não há nenhum).",
        "fields": [
          {
            "name": "casos",
            "type": "array",
            "required": true,
            "description": "No máximo 20, o mais novo primeiro."
          },
          {
            "name": "casos[].id_solicitacao",
            "type": "string",
            "required": true,
            "description": "Id do caso."
          },
          {
            "name": "casos[].tipo",
            "type": "string",
            "required": true,
            "description": "Tipo, em maiúsculas.",
            "enum": [
              "REENVIO",
              "REEMBOLSO",
              "CANCELAMENTO"
            ]
          },
          {
            "name": "casos[].marca",
            "type": "string",
            "required": true,
            "description": "Marca, em minúsculas."
          },
          {
            "name": "casos[].numero_pedido",
            "type": "string",
            "required": true,
            "description": "Número do pedido como veio no caso."
          },
          {
            "name": "casos[].criado_em",
            "type": "string",
            "required": true,
            "description": "O criado_em como veio no caso."
          },
          {
            "name": "casos[].responsavel",
            "type": "string | null",
            "required": true,
            "description": "Quem registrou, ou null."
          },
          {
            "name": "casos[].situacao",
            "type": "string",
            "required": true,
            "description": "Onde o caso está na fila.",
            "enum": [
              "pendente",
              "enviado",
              "gravado",
              "recusado"
            ]
          }
        ],
        "example": {
          "casos": [
            {
              "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "tipo": "REEMBOLSO",
              "marca": "lescent",
              "numero_pedido": "SH9000105LC",
              "criado_em": "2026-11-04T10:00:00-03:00",
              "responsavel": "Ana",
              "situacao": "pendente"
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "Parâmetro ausente ou inválido. Outras mensagens: \"\\\"marca\\\" precisa ser lescent, kokeshi, bysamia, aua, barbours, rituaria, apice, yenzah, denavita, gobeaute.\", \"\\\"pedido\\\" precisa ter só dígitos.\".",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "\"tipo\" precisa ser REENVIO, REEMBOLSO, CANCELAMENTO."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao ler; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Os três parâmetros são obrigatórios; para listar sem marca ou sem pedido, use GET /api/v1/casos/abertos.",
      "pedido aceita só dígitos: SH9000105LC vira 9000105 antes de chamar.",
      "A fila só tem os casos dos últimos dias: gravado e recusado são apagados 7 dias depois do lote; o histórico completo está na raw.",
      "Outro método que não GET ou POST: 405 METHOD_NOT_ALLOWED com Allow: GET, POST."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/validacao.ts",
      "testes/fila.test.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/v1/casos/abertos",
    "tag": "Fila",
    "summary": "Lista os casos de um tipo que a raw talvez ainda não mostre.",
    "description": "Devolve os casos pendente, enviado ou recusado e os gravados há menos de 1 h (o atraso da réplica), com valor e motivo, o mais novo primeiro, no máximo 50. É o que a lista de solicitações do CX Hub junta à raw. Só leitura.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [
      {
        "name": "tipo",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Tipo do caso, sem diferença de maiúsculas.",
        "enum": [
          "REENVIO",
          "REEMBOLSO"
        ]
      },
      {
        "name": "marca",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Filtra por marca, sem diferença de maiúsculas.",
        "enum": [
          "lescent",
          "kokeshi",
          "bysamia",
          "aua",
          "barbours",
          "rituaria",
          "apice",
          "yenzah",
          "denavita",
          "gobeaute",
          "bncachos"
        ]
      },
      {
        "name": "pedido",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Filtra pelos dígitos do pedido (só dígitos, 1 a 40)."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Casos encontrados (lista vazia quando não há nenhum).",
        "fields": [
          {
            "name": "casos",
            "type": "array",
            "required": true,
            "description": "No máximo 50, o mais novo primeiro (criado_em)."
          },
          {
            "name": "casos[].id_solicitacao",
            "type": "string",
            "required": true,
            "description": "Id do caso."
          },
          {
            "name": "casos[].tipo",
            "type": "string",
            "required": true,
            "description": "Tipo, em maiúsculas.",
            "enum": [
              "REENVIO",
              "REEMBOLSO"
            ]
          },
          {
            "name": "casos[].marca",
            "type": "string",
            "required": true,
            "description": "Marca, em minúsculas."
          },
          {
            "name": "casos[].numero_pedido",
            "type": "string",
            "required": true,
            "description": "Número do pedido como veio no caso."
          },
          {
            "name": "casos[].criado_em",
            "type": "string",
            "required": true,
            "description": "O criado_em como veio no caso."
          },
          {
            "name": "casos[].responsavel",
            "type": "string | null",
            "required": true,
            "description": "Quem registrou, ou null."
          },
          {
            "name": "casos[].situacao",
            "type": "string",
            "required": true,
            "description": "Onde o caso está; gravado só aparece até 1 h depois do lote.",
            "enum": [
              "pendente",
              "enviado",
              "gravado",
              "recusado"
            ]
          },
          {
            "name": "casos[].valor",
            "type": "number | string | null",
            "required": true,
            "description": "O valor como veio no caso (número ou texto \"R$ 1.234,56\"); qualquer outra coisa vira null."
          },
          {
            "name": "casos[].motivo",
            "type": "string | null",
            "required": true,
            "description": "O motivo como veio no caso; o que não for texto vira null."
          }
        ],
        "example": {
          "casos": [
            {
              "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "tipo": "REEMBOLSO",
              "marca": "lescent",
              "numero_pedido": "SH9000105LC",
              "criado_em": "2026-11-04T10:00:00-03:00",
              "responsavel": "Ana",
              "situacao": "pendente",
              "valor": 59.9,
              "motivo": "Produto avariado"
            },
            {
              "id_solicitacao": "a41d7e93-2c5b-4f10-8e6a-0b9c8d7e6f5a",
              "tipo": "REEMBOLSO",
              "marca": "kokeshi",
              "numero_pedido": "SH4002871KO",
              "criado_em": "2026-11-04T09:12:00-03:00",
              "responsavel": "Bruno",
              "situacao": "enviado",
              "valor": "R$ 1.234,56",
              "motivo": "Atraso"
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "tipo ausente ou fora de REENVIO/REEMBOLSO, ou marca/pedido inválidos. Outras mensagens: \"\\\"marca\\\" precisa ser lescent, kokeshi, bysamia, aua, barbours, rituaria, apice, yenzah, denavita, gobeaute.\", \"\\\"pedido\\\" precisa ter só dígitos.\".",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "\"tipo\" precisa ser REENVIO ou REEMBOLSO."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao ler; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "CANCELAMENTO não é aceito aqui (as listas só mostram reenvio e reembolso).",
      "O recusado continua na lista até ser apagado, 7 dias depois do lote; o gravado sai 1 h depois do lote.",
      "Sem dado pessoal: só identidade, situação, valor e motivo.",
      "O CX Hub trata 404 desta rota como fila vazia (compatibilidade com o app antes dela existir).",
      "Outro método: 405 METHOD_NOT_ALLOWED com Allow: GET."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/validacao.ts",
      "testes/fila.test.ts",
      "cxhub/shared/lib/fila/client.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/v1/casos/{id}",
    "tag": "Fila",
    "summary": "Lê um caso da fila pelo id_solicitacao.",
    "description": "Devolve o caso com esse id e a situação dele na fila, ou caso null quando a fila não o tem. Só leitura.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "O id_solicitacao (^[A-Za-z0-9-]{1,64}$), codificado na URL se preciso."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Sempre 200 quando o id é válido: caso preenchido, ou null se a fila não tem esse id.",
        "fields": [
          {
            "name": "caso",
            "type": "object | null",
            "required": true,
            "description": "O caso, ou null quando não está na fila."
          },
          {
            "name": "caso.id_solicitacao",
            "type": "string",
            "required": "condicional",
            "description": "Id do caso (presente quando caso não é null)."
          },
          {
            "name": "caso.tipo",
            "type": "string",
            "required": "condicional",
            "description": "Tipo, em maiúsculas (presente quando caso não é null).",
            "enum": [
              "REENVIO",
              "REEMBOLSO",
              "CANCELAMENTO"
            ]
          },
          {
            "name": "caso.marca",
            "type": "string",
            "required": "condicional",
            "description": "Marca, em minúsculas (presente quando caso não é null)."
          },
          {
            "name": "caso.numero_pedido",
            "type": "string",
            "required": "condicional",
            "description": "Número do pedido como veio (presente quando caso não é null)."
          },
          {
            "name": "caso.criado_em",
            "type": "string",
            "required": "condicional",
            "description": "O criado_em como veio (presente quando caso não é null)."
          },
          {
            "name": "caso.responsavel",
            "type": "string | null",
            "required": "condicional",
            "description": "Quem registrou, ou null (presente quando caso não é null)."
          },
          {
            "name": "caso.situacao",
            "type": "string",
            "required": "condicional",
            "description": "Onde o caso está na fila (presente quando caso não é null).",
            "enum": [
              "pendente",
              "enviado",
              "gravado",
              "recusado"
            ]
          }
        ],
        "example": {
          "caso": {
            "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "tipo": "REEMBOLSO",
            "marca": "lescent",
            "numero_pedido": "SH9000105LC",
            "criado_em": "2026-11-04T10:00:00-03:00",
            "responsavel": "Ana",
            "situacao": "recusado"
          }
        }
      },
      {
        "status": 400,
        "description": "id fora do formato.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "O id precisa casar com ^[A-Za-z0-9-]{1,64}$."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao ler; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Caso ausente não é 404: é 200 com {\"caso\": null}. A fila apaga gravado e recusado 7 dias depois do lote, então null não quer dizer que o caso não existe na raw.",
      "O id \"abertos\" é reservado: /api/v1/casos/abertos é outra rota.",
      "Não traz o motivo da recusa; ele aparece em recusados_recentes de GET /api/v1/estado.",
      "Outro método: 405 METHOD_NOT_ALLOWED com Allow: GET."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/http.ts",
      "testes/fila.test.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "POST",
    "path": "/api/v1/atualizacoes",
    "tag": "Fila",
    "summary": "Entrega à fila de 1 a 10 alterações de casos.",
    "description": "Guarda as alterações (cancelar, editar, concluir, sincronizar) como pendente; o lote as leva à DAG depois dos casos, na ordem de atualizado_em. Idempotente por id_atualizacao: repetir não duplica nem sobrescreve. Um item inválido recusa a chamada inteira e nada é guardado.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "atualizacoes",
          "type": "array",
          "required": true,
          "description": "De 1 a 10 alterações."
        },
        {
          "name": "atualizacoes[].id_atualizacao",
          "type": "string",
          "required": true,
          "description": "UUID da alteração; é a chave de idempotência."
        },
        {
          "name": "atualizacoes[].id_solicitacao",
          "type": "string",
          "required": true,
          "description": "O caso alterado (^[A-Za-z0-9-]{1,64}$); não precisa estar na fila, pode já estar só na raw."
        },
        {
          "name": "atualizacoes[].atualizado_em",
          "type": "string",
          "required": true,
          "description": "Instante em que o agente agiu, ISO 8601 com fuso (Z ou ±hh:mm); ordena as alterações do caso."
        },
        {
          "name": "atualizacoes[].campos",
          "type": "object",
          "required": true,
          "description": "As colunas que mudam (AtualizacaoCxhub); a fila confere que é um objeto e que observações e chave Pix venham só cifradas."
        },
        {
          "name": "atualizacoes[].campos.observacoes_cifradas",
          "type": "string",
          "required": false,
          "description": "As observações editadas, cifradas pelo CX Hub (\"v1.\" + base64url, AES-256-GCM), até 20 mil caracteres. O campo `observacoes` em claro recusa a chamada, mesmo com null. A DAG só aceita o campo a partir da versão do PR #3262 do Airflow; antes dela, a alteração que o traz é recusada no lote."
        },
        {
          "name": "atualizacoes[].campos.chave_pix_cifrada",
          "type": "string",
          "required": false,
          "description": "A chave Pix do reembolso, cifrada da mesma forma, até 1000 caracteres. O campo `chave_pix` em claro recusa a chamada, mesmo com null. Mesma regra de versão da DAG."
        },
        {
          "name": "atualizacoes[].campos.status_execucao",
          "type": "string",
          "required": false,
          "description": "Novo status de execução; não conferido pela fila.",
          "enum": [
            "Realizado",
            "Cancelado",
            "Pendente"
          ]
        },
        {
          "name": "atualizacoes[].campos.data_execucao",
          "type": "string",
          "required": false,
          "description": "Data da execução, dd/mm/aaaa ou aaaa-mm-dd; não conferida pela fila."
        },
        {
          "name": "atualizacoes[].campos.responsavel_execucao",
          "type": "string",
          "required": false,
          "description": "Quem executou ou cancelou; não conferido pela fila."
        }
      ],
      "example": {
        "atualizacoes": [
          {
            "id_atualizacao": "b8e1f0a2-3c4d-4e5f-8a6b-7c8d9e0f1a2b",
            "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "atualizado_em": "2026-11-04T13:05:00.000Z",
            "campos": {
              "status_execucao": "Cancelado",
              "responsavel_execucao": "Ana"
            }
          }
        ]
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "Alterações guardadas, ou já estavam na fila (mesma resposta nos dois casos).",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre ENFILEIRADO.",
            "enum": [
              "ENFILEIRADO"
            ]
          },
          {
            "name": "ids",
            "type": "array",
            "required": true,
            "description": "Os id_atualizacao recebidos, sem repetição, na ordem em que vieram."
          }
        ],
        "example": {
          "code": "ENFILEIRADO",
          "ids": [
            "b8e1f0a2-3c4d-4e5f-8a6b-7c8d9e0f1a2b"
          ]
        }
      },
      {
        "status": 400,
        "description": "Corpo ou item inválido; nada é guardado. Outras mensagens: \"Corpo maior que 256 KB.\", \"JSON inválido. Confira a sintaxe do corpo.\", \"O corpo precisa ser um objeto JSON.\", \"\\\"atualizacoes\\\" precisa ser uma lista.\", \"\\\"atualizacoes\\\" precisa ter de 1 a 10 itens.\", \"atualizacoes[i] precisa ser um objeto.\", \"atualizacoes[i].id_atualizacao precisa ser um UUID.\", \"atualizacoes[i].id_solicitacao precisa casar com ^[A-Za-z0-9-]{1,64}$.\", \"atualizacoes[i].campos precisa ser um objeto.\", \"atualizacoes[i].campos.observacoes em claro não é aceito: mande observacoes_cifradas, cifrado pelo CX Hub.\" (o mesmo com chave_pix), \"atualizacoes[i].campos.observacoes_cifradas fora do formato da cifra (v1.<base64url>).\", \"atualizacoes[i].campos.observacoes_cifradas tem N caracteres, acima do teto de 20000.\" (o teto da chave_pix_cifrada é 1000) (i é o índice do item). A mensagem nunca traz o valor recusado.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "atualizacoes[0].atualizado_em precisa ser data e hora ISO 8601 com fuso."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido; conferido antes de ler o corpo.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao gravar; nada fica pela metade, e repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "O conteúdo de campos é conferido pelo problemaNaAtualizacao do CX Hub antes de enfileirar, não pela fila; campo fora do contrato faz a DAG falhar o run. A exceção é o texto livre com dado do cliente: `observacoes` e `chave_pix` em claro, ou a cifra fora do formato, a fila recusa na entrada, porque o conf do run fica na tabela dag_run e na UI do Airflow.",
      "No conf da DAG, id_solicitacao, id_atualizacao e atualizado_em do item sobrescrevem chaves iguais dentro de campos.",
      "A alteração de um caso que ainda está pendente na fila espera o lote do caso; se o caso foi recusado, a alteração também é recusada (\"o caso foi recusado: …\").",
      "Caso inexistente (nem na raw, nem no lote) é recusado pela DAG, não por esta rota.",
      "Mande o atualizado_em real do momento (o CX Hub usa toISOString()): a DAG não aceita mais de 5 min depois do disparo do run (docs/fila-cxhub.md).",
      "Limites: corpo de até 256 KB e de 1 a 10 alterações por chamada.",
      "Outro método que não GET ou POST: 405 METHOD_NOT_ALLOWED com Allow: GET, POST."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/validacao.ts",
      "servidor/http.ts",
      "servidor/lote.ts",
      "cxhub/shared/lib/airflow/types.ts",
      "testes/fila.test.ts",
      "testes/ambiente.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/v1/atualizacoes",
    "tag": "Fila",
    "summary": "Lista as alterações que a fila guarda para até 20 casos.",
    "description": "Devolve todas as alterações guardadas para os casos pedidos, em qualquer situação, em ordem de atualizado_em (a mais antiga primeiro). Só leitura.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [
      {
        "name": "ids",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Os id_solicitacao separados por vírgula: de 1 a 20 distintos, cada um casando com ^[A-Za-z0-9-]{1,64}$."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Alterações encontradas (lista vazia quando não há nenhuma).",
        "fields": [
          {
            "name": "atualizacoes",
            "type": "array",
            "required": true,
            "description": "Todas as dos casos pedidos, sem limite de quantidade, por atualizado_em."
          },
          {
            "name": "atualizacoes[].id_atualizacao",
            "type": "string",
            "required": true,
            "description": "UUID da alteração."
          },
          {
            "name": "atualizacoes[].id_solicitacao",
            "type": "string",
            "required": true,
            "description": "O caso alterado."
          },
          {
            "name": "atualizacoes[].atualizado_em",
            "type": "string",
            "required": true,
            "description": "O atualizado_em como veio."
          },
          {
            "name": "atualizacoes[].campos",
            "type": "object",
            "required": true,
            "description": "O objeto campos como veio."
          },
          {
            "name": "atualizacoes[].situacao",
            "type": "string",
            "required": true,
            "description": "Onde a alteração está na fila.",
            "enum": [
              "pendente",
              "enviado",
              "gravado",
              "recusado"
            ]
          }
        ],
        "example": {
          "atualizacoes": [
            {
              "id_atualizacao": "b8e1f0a2-3c4d-4e5f-8a6b-7c8d9e0f1a2b",
              "id_solicitacao": "3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "atualizado_em": "2026-11-04T13:05:00.000Z",
              "campos": {
                "status_execucao": "Cancelado",
                "responsavel_execucao": "Ana"
              },
              "situacao": "pendente"
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "ids ausente, com mais de 20 ids distintos ou com algum fora do formato. Outras mensagens: \"\\\"ids\\\" aceita até 20 ids.\", \"Cada id precisa casar com ^[A-Za-z0-9-]{1,64}$.\".",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "\"ids\" precisa ter ao menos um id de caso."
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao ler; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Os ids são de caso (id_solicitacao), não de alteração; espaços nas pontas e repetidos são ignorados antes de contar os 20.",
      "Inclui as recusadas: quem calcula o status atual deve ignorá-las, como o CX Hub faz.",
      "Inclui as edições do backoffice (`/api/backoffice`), que entram nesta fila como alterações do caso, ao lado das do CX Hub (fila única).",
      "Alterações gravadas e recusadas ficam 7 dias e depois são apagadas.",
      "Outro método que não GET ou POST: 405 METHOD_NOT_ALLOWED com Allow: GET, POST."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/validacao.ts",
      "testes/fila.test.ts",
      "cxhub/shared/lib/fila/estado.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/v1/estado",
    "tag": "Fila",
    "summary": "Diagnóstico da fila: contagens, lotes, recusas e configuração.",
    "description": "Mostra quantos casos e alterações há em cada situação, o lote em andamento, o último terminado, os 10 recusados mais recentes, o resumo da última rodada do cron e a configuração, sem valor de segredo. Só leitura.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Estado atual da fila.",
        "fields": [
          {
            "name": "casos",
            "type": "object",
            "required": true,
            "description": "Contagem de casos por situação: pendente, enviado, gravado e recusado (sempre os quatro, com 0 quando não há)."
          },
          {
            "name": "atualizacoes",
            "type": "object",
            "required": true,
            "description": "Contagem de alterações por situação, com as mesmas quatro chaves."
          },
          {
            "name": "lote_em_andamento",
            "type": "object | null",
            "required": true,
            "description": "O lote montando ou disparado (um por vez), ou null."
          },
          {
            "name": "ultimo_lote",
            "type": "object | null",
            "required": true,
            "description": "O último lote terminado, ou null."
          },
          {
            "name": "<lote>.id",
            "type": "string",
            "required": true,
            "description": "O dag_run_id do lote, cxhub_lote__<aaaammddThhmmss> em UTC."
          },
          {
            "name": "<lote>.situacao",
            "type": "string",
            "required": true,
            "description": "Etapa do lote.",
            "enum": [
              "montando",
              "disparado",
              "terminado"
            ]
          },
          {
            "name": "<lote>.desfecho",
            "type": "string | null",
            "required": true,
            "description": "Como o lote terminou; null antes de terminar.",
            "enum": [
              "concluido",
              "falhou",
              "concluido_sem_resultado",
              "sem_resultado",
              "vazio",
              "falha_no_disparo",
              "disparo_recusado"
            ]
          },
          {
            "name": "<lote>.casos",
            "type": "integer",
            "required": true,
            "description": "Casos enviados no conf (0 até o disparo)."
          },
          {
            "name": "<lote>.atualizacoes",
            "type": "integer",
            "required": true,
            "description": "Alterações enviadas no conf (0 até o disparo)."
          },
          {
            "name": "<lote>.clears",
            "type": "integer",
            "required": true,
            "description": "Quantas vezes o run foi recolocado (no máximo 1)."
          },
          {
            "name": "<lote>.gravados",
            "type": "integer | null",
            "required": true,
            "description": "Itens gravados pela DAG; null antes de terminar."
          },
          {
            "name": "<lote>.recusados",
            "type": "integer | null",
            "required": true,
            "description": "Itens recusados; null antes de terminar."
          },
          {
            "name": "<lote>.erro",
            "type": "string | null",
            "required": true,
            "description": "Motivo da falha do lote, até 500 caracteres."
          },
          {
            "name": "<lote>.criado_em",
            "type": "string",
            "required": true,
            "description": "Quando o lote foi montado (ISO UTC)."
          },
          {
            "name": "<lote>.disparado_em",
            "type": "string | null",
            "required": true,
            "description": "Quando o Airflow aceitou o run (ISO UTC)."
          },
          {
            "name": "<lote>.terminado_em",
            "type": "string | null",
            "required": true,
            "description": "Quando o lote terminou (ISO UTC)."
          },
          {
            "name": "recusados_recentes",
            "type": "array",
            "required": true,
            "description": "Os 10 itens recusados mais recentes, casos e alterações juntos."
          },
          {
            "name": "recusados_recentes[].tipo",
            "type": "string",
            "required": true,
            "description": "Se é caso ou alteração.",
            "enum": [
              "caso",
              "atualizacao"
            ]
          },
          {
            "name": "recusados_recentes[].id",
            "type": "string",
            "required": true,
            "description": "O id_solicitacao (caso) ou o id_atualizacao (alteração)."
          },
          {
            "name": "recusados_recentes[].erro",
            "type": "string | null",
            "required": true,
            "description": "Motivo da recusa, até 500 caracteres."
          },
          {
            "name": "recusados_recentes[].terminado_em",
            "type": "string",
            "required": true,
            "description": "Quando foi recusado (ISO UTC)."
          },
          {
            "name": "ultima_rodada",
            "type": "object | null",
            "required": true,
            "description": "O resumo da última rodada do lote, no mesmo formato da resposta de POST /api/v1/interno/lote sem code e message; null antes da primeira."
          },
          {
            "name": "config.airflow",
            "type": "object | null",
            "required": true,
            "description": "dag_id, task e key do XCom lido; null quando falta AIRFLOW_BASE_URL, AIRFLOW_USER ou AIRFLOW_PASSWORD."
          },
          {
            "name": "config.lote_max",
            "type": "integer",
            "required": true,
            "description": "Máximo de itens por lote (padrão 200)."
          },
          {
            "name": "config.slack",
            "type": "boolean",
            "required": true,
            "description": "Se há um webhook https do Slack para os avisos."
          },
          {
            "name": "config.cron_chave",
            "type": "boolean",
            "required": true,
            "description": "Se a GODEPLOY_CRON_KEY está cadastrada."
          },
          {
            "name": "config.tokens",
            "type": "integer",
            "required": true,
            "description": "Quantos tokens o x-cxhub-fila-token aceita (nunca o valor)."
          },
          {
            "name": "config.problemas",
            "type": "array",
            "required": true,
            "description": "Problemas de configuração em texto, sem valor de segredo."
          }
        ],
        "example": {
          "casos": {
            "pendente": 0,
            "enviado": 3,
            "gravado": 41,
            "recusado": 1
          },
          "atualizacoes": {
            "pendente": 0,
            "enviado": 1,
            "gravado": 17,
            "recusado": 0
          },
          "lote_em_andamento": {
            "id": "cxhub_lote__20261104T132001",
            "situacao": "disparado",
            "desfecho": null,
            "casos": 3,
            "atualizacoes": 1,
            "clears": 0,
            "gravados": null,
            "recusados": null,
            "erro": null,
            "criado_em": "2026-11-04T13:20:01.204Z",
            "disparado_em": "2026-11-04T13:20:02.517Z",
            "terminado_em": null
          },
          "ultimo_lote": {
            "id": "cxhub_lote__20261104T130001",
            "situacao": "terminado",
            "desfecho": "concluido",
            "casos": 5,
            "atualizacoes": 2,
            "clears": 0,
            "gravados": 6,
            "recusados": 1,
            "erro": null,
            "criado_em": "2026-11-04T13:00:01.090Z",
            "disparado_em": "2026-11-04T13:00:02.311Z",
            "terminado_em": "2026-11-04T13:20:00.874Z"
          },
          "recusados_recentes": [
            {
              "tipo": "caso",
              "id": "c7e2b913-5a40-4d8e-9f21-3b6a5c4d2e10",
              "erro": "sem numero_pedido",
              "terminado_em": "2026-11-04T13:20:00.874Z"
            }
          ],
          "ultima_rodada": {
            "em": "2026-11-04T13:20:00.512Z",
            "andamento": {
              "lote": "cxhub_lote__20261104T130001",
              "livre": true,
              "estado": "success",
              "gravados": 6,
              "recusados": 1
            },
            "disparo": {
              "estado": "disparado",
              "lote": "cxhub_lote__20261104T132001",
              "casos": 3,
              "atualizacoes": 1
            },
            "limpeza": false,
            "avisos": 2
          },
          "config": {
            "airflow": {
              "dag_id": "gobeaute_reenvio_reembolso_etl",
              "task": "gravar",
              "key": "resultado"
            },
            "lote_max": 200,
            "slack": true,
            "cron_chave": true,
            "tokens": 2,
            "problemas": []
          }
        }
      },
      {
        "status": 401,
        "description": "x-cxhub-fila-token ausente ou inválido.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou ao ler; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Rota de diagnóstico, para quem opera a fila; o CX Hub não a usa no fluxo.",
      "Nos campos <lote>.*, <lote> é lote_em_andamento ou ultimo_lote.",
      "Exemplos de config.problemas: \"SLACK_ALERT_WEBHOOK_URL vazio: os avisos só vão para o log\", \"AIRFLOW_BASE_URL vazio: o lote não é disparado\", \"CXHUB_FILA_TOKENS vazio: toda chamada recebe 401\".",
      "O contrato em docs/fila-cxhub.md do CX Hub cita só as contagens e os lotes; recusados_recentes, ultima_rodada e config vêm do código.",
      "Outro método: 405 METHOD_NOT_ALLOWED com Allow: GET."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/fila.ts",
      "servidor/config.ts",
      "servidor/banco.ts",
      "servidor/lote.ts",
      "testes/fila.test.ts",
      "testes/aviso.test.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/v1/interno/lote",
    "tag": "Fila",
    "summary": "Roda uma rodada do lote: acompanha o run em andamento e dispara o próximo.",
    "description": "Acompanha o lote em andamento no Airflow e aplica o resultado por item (gravado ou recusado), monta e dispara o próximo lote com os pendentes (até LOTE_MAX), apaga uma vez por hora o que terminou há mais de 7 dias, roda a etapa do backoffice (confere na raw as edições gravadas) e avisa no Slack o que achou. As edições do backoffice são atualizações desta fila e sobem no mesmo lote que as do CX Hub. Na chamada do cron que rodou (200 ou 500), depois da resposta, pergunta ao Cosmos pelos reenvios \"a conferir\" da tela (até 10 por vez, os dos últimos 7 dias, em até 25 s) e resolve o caso e a linha deles (2026-12-07; veja o /api/sheets/append). Ao mesmo tempo, com teto próprio de 25 s, tenta de novo os reenvios da denavita, da gobeaute e da bncachos que ficaram pendentes no Bling (até 10 por vez, cada um a cada 9 min no máximo), marca a linha e o caso dos que saíram e devolve à operação os parados há 24 h (2026-12-08; veja o /api/sheets/append). Chamada pelo cron do GoDeploy a cada 10 min ou à mão; só uma rodada por vez.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [
      {
        "name": "X-Godeploy-Cron",
        "in": "header",
        "type": "string",
        "required": "condicional",
        "description": "Assinatura do cron do GoDeploy, no formato t=<10 dígitos>;sig=<64 hex>; só vale quando o x-cxhub-fila-token não vem ou não confere."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Rodada feita (code OK), mesmo que o Airflow esteja fora: o que aconteceu vai em andamento e disparo. Quando outra rodada está em curso, volta {\"code\": \"OUTRA_RODADA\", \"message\": \"Outra rodada do lote está em andamento: esta não fez nada.\"}, sem os outros campos.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "OK quando a rodada rodou; OUTRA_RODADA quando outra estava em curso.",
            "enum": [
              "OK",
              "OUTRA_RODADA"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": "condicional",
            "description": "Só no OUTRA_RODADA."
          },
          {
            "name": "em",
            "type": "string",
            "required": "condicional",
            "description": "Início da rodada (ISO UTC); ausente no OUTRA_RODADA."
          },
          {
            "name": "andamento",
            "type": "object",
            "required": "condicional",
            "description": "O que a rodada fez com o lote em andamento: lote (id ou null), livre (se dava para montar outro) e estado; ausente no OUTRA_RODADA."
          },
          {
            "name": "andamento.estado",
            "type": "string",
            "required": "condicional",
            "description": "nenhum, sem_airflow, retomado, nao_listado, sem_resposta, sem_resultado, erro, ou o estado do run no Airflow (queued, running, success, failed); conforme o caso vêm também gravados, recusados, devolvidos, sem_resultado, acao (clear ou \"clear adiado\"), erro ou disparo."
          },
          {
            "name": "disparo",
            "type": "object | null",
            "required": "condicional",
            "description": "O próximo lote: null quando o andamento não liberou; senão estado e, conforme o caso, lote, casos, atualizacoes, esperando, erro, ja_existia. Ausente no OUTRA_RODADA."
          },
          {
            "name": "disparo.estado",
            "type": "string",
            "required": "condicional",
            "description": "Desfecho do disparo.",
            "enum": [
              "disparado",
              "vazio",
              "sem_airflow",
              "sem_tempo",
              "dag_pausada",
              "sem_resposta",
              "id_repetido",
              "falha_no_disparo",
              "disparo_recusado",
              "erro"
            ]
          },
          {
            "name": "limpeza",
            "type": "boolean",
            "required": "condicional",
            "description": "Se a limpeza de hora em hora rodou nesta rodada; ausente no OUTRA_RODADA."
          },
          {
            "name": "backoffice",
            "type": "object",
            "required": "condicional",
            "description": "A etapa do backoffice: `conferencia` das edições gravadas na raw que o Metabase lê, com `estado` (nada, conferido, sem_metabase, sem_tempo, sem_resposta), `naRaw`, `atrasadas` (não apareceram em 6 h: saem da tela com aviso) e `esperando`; e `limpeza` (a autoria das edições que a fila já apagou, de hora em hora). Ausente no OUTRA_RODADA e quando a etapa falhou."
          },
          {
            "name": "avisos",
            "type": "integer",
            "required": "condicional",
            "description": "Quantas linhas de aviso a rodada mandou ao Slack (ou ao log); ausente no OUTRA_RODADA."
          }
        ],
        "example": {
          "code": "OK",
          "em": "2026-11-04T13:20:00.512Z",
          "andamento": {
            "lote": null,
            "livre": true,
            "estado": "nenhum"
          },
          "disparo": {
            "estado": "disparado",
            "lote": "cxhub_lote__20261104T132000",
            "casos": 2,
            "atualizacoes": 1
          },
          "limpeza": true,
          "backoffice": {
            "conferencia": {
              "estado": "nada"
            },
            "limpeza": true
          },
          "avisos": 0
        }
      },
      {
        "status": 401,
        "description": "Sem x-cxhub-fila-token válido e sem X-Godeploy-Cron aceito (ausente, fora do formato ou com t a mais de 5 min do relógio).",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 405,
        "description": "Método diferente de POST; conferido antes da autenticação. Vem com o header Allow: POST.",
        "example": {
          "code": "METHOD_NOT_ALLOWED",
          "message": "Use POST nesta rota."
        }
      },
      {
        "status": 429,
        "description": "X-Godeploy-Cron no formato certo, mas sem a assinatura conferida, a menos de 30 s da anterior aceita assim. Vem com o header retry-after: 30.",
        "example": {
          "code": "TOO_MANY_REQUESTS",
          "message": "Rodada recente: sem a assinatura conferida, o cron roda no máximo uma vez a cada 30 s."
        }
      },
      {
        "status": 500,
        "description": "Alguma etapa da rodada falhou (andamento, disparo, limpeza ou a do backoffice, pos_rodada): o corpo traz o mesmo resumo do 200 e a lista falhas; as outras etapas rodaram.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "Sempre INTERNAL_ERROR.",
            "enum": [
              "INTERNAL_ERROR"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "\"A rodada falhou em: <etapas>.\""
          },
          {
            "name": "falhas",
            "type": "array",
            "required": true,
            "description": "As etapas que falharam.",
            "enum": [
              "andamento",
              "disparo",
              "limpeza",
              "pos_rodada"
            ]
          }
        ],
        "example": {
          "code": "INTERNAL_ERROR",
          "message": "A rodada falhou em: disparo.",
          "em": "2026-11-04T13:20:00.512Z",
          "andamento": {
            "lote": null,
            "livre": true,
            "estado": "nenhum"
          },
          "disparo": {
            "estado": "erro"
          },
          "limpeza": false,
          "avisos": 0,
          "falhas": [
            "disparo"
          ]
        }
      },
      {
        "status": 503,
        "description": "O banco do app falhou antes da rodada começar (esquema, a vez da rodada ou a trava do cron); repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A fila não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Duas formas de entrar: o x-cxhub-fila-token (chamada à mão) ou o X-Godeploy-Cron do cron do GoDeploy (agendado */10 * * * *; o docs/fila-cxhub.md do CX Hub ainda diz 20 min).",
      "É também a rodada do backoffice (fila única): as edições dele sobem neste lote, ao lado das atualizações do CX Hub e depois do caso, e a etapa `backoffice` confere na raw as gravadas. O backoffice não tem lote próprio.",
      "A assinatura do X-Godeploy-Cron é conferida com a GODEPLOY_CRON_KEY contra vários esquemas candidatos, porque a plataforma não documenta o dela; sem conferir, o cabeçalho passa só pelo formato, pela janela de 5 min e pelo limite de uma rodada a cada 30 s.",
      "O corpo é ignorado (só é lido, até 64 KB, para a conferência da assinatura do cron).",
      "Só uma rodada por vez: a vez dura até 2 min e é devolvida no fim; a rodada não começa a montar nem a disparar depois de 25 s.",
      "Nunca há dois lotes ao mesmo tempo: enquanto o run anterior está queued ou running, disparo vem null.",
      "Lote vazio nunca é disparado, nem com a DAG pausada; o dag_run_id é cxhub_lote__<aaaammddThhmmss> (UTC), e 409 do Airflow conta como disparado (ja_existia: true).",
      "Os avisos vão ao Slack (SLACK_ALERT_WEBHOOK_URL), um por rodada; o docs/fila-cxhub.md do CX Hub ainda diz Google Chat, mas o código (v4) usa o Slack.",
      "O resumo de cada rodada também fica em ultima_rodada de GET /api/v1/estado."
    ],
    "sources": [
      "servidor/app.ts",
      "servidor/cron.ts",
      "servidor/lote.ts",
      "backoffice/servidor/conferencia.ts",
      "servidor/airflow.ts",
      "servidor/aviso.ts",
      "servidor/banco.ts",
      "servidor/http.ts",
      "servidor/tempo.ts",
      "servidor/config.ts",
      "testes/aviso.test.ts",
      "testes/ambiente.ts",
      "cx-hub (origin/main): docs/fila-cxhub.md"
    ]
  },
  {
    "method": "GET",
    "path": "/api/backoffice/eu",
    "tag": "Backoffice",
    "summary": "Quem chama, a janela de edição e o tamanho da página",
    "description": "Devolve o e-mail de quem chama (o `x-usuario-email`, ou o e-mail que o gateway põe no login do navegador), o nome tirado do e-mail (a sugestão para o responsável pela execução), a janela de edição em dias e o tamanho da página da lista. É a rota mais leve do backoffice: serve para conferir a chave e o autor antes de montar a tela.",
    "routeHeader": "x-usuario-email",
    "params": [],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Quem chama foi identificado.",
        "fields": [
          {
            "name": "email",
            "type": "string",
            "required": true,
            "description": "O autor das edições, em minúsculas."
          },
          {
            "name": "nome",
            "type": "string",
            "required": true,
            "description": "O nome tirado do e-mail (`ana.silva@...` vira `Ana Silva`)."
          },
          {
            "name": "papel",
            "type": "string",
            "required": true,
            "description": "`admin` quando o e-mail está no segredo `EMAILS_ADMIN` e a chamada vem da tela do backoffice-hub (`x-backoffice-hub-token`); `editor` em todo o resto, inclusive com o `x-backoffice-dados-token`.",
            "enum": [
              "editor",
              "admin"
            ]
          },
          {
            "name": "janelaDias",
            "type": "number",
            "required": true,
            "description": "Depois desse número de dias (30), o editor só edita o COD NFD da solicitação."
          },
          {
            "name": "tamanhoPagina",
            "type": "number",
            "required": true,
            "description": "Linhas por página da lista (50)."
          }
        ],
        "example": {
          "email": "ana.silva@exemplo.com",
          "nome": "Ana Silva",
          "papel": "editor",
          "janelaDias": 30,
          "tamanhoPagina": 50
        }
      },
      {
        "status": 400,
        "description": "O `x-usuario-email` veio fora do formato de e-mail. A chamada é recusada para não cair no dono da chave em silêncio.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "x-usuario-email precisa ser um e-mail."
        }
      },
      {
        "status": 401,
        "description": "Nem `x-usuario-email` nem o login do navegador; ou o `x-backoffice-hub-token` veio e não confere (`x-backoffice-hub-token não confere (confira o BACKOFFICE_HUB_TOKEN dos dois apps).`), ou o `x-backoffice-dados-token` (`x-backoffice-dados-token não confere (confira o BACKOFFICE_DADOS_TOKEN do cx-hub).`). Vale para todas as rotas do backoffice.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      }
    ],
    "notes": [],
    "sources": [
      "backoffice/servidor/rotas.ts",
      "backoffice/servidor/acesso.ts",
      "backoffice/shared/campos.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/backoffice/solicitacoes",
    "tag": "Backoffice",
    "summary": "Uma página da lista de reenvios ou reembolsos (gold + raw), por cursor",
    "description": "Lê pelo Metabase a `gold.fct_reenvio_reembolso_gobeaute`, com os casos do CX Hub que a raw já mudou e a gold ainda não mostra remontados da raw com as mesmas regras do dbt. Os casos que o CX Hub acabou de registrar e ainda estão na fila do app (antes da raw) entram do mesmo jeito, como se já estivessem na raw: aparecem, filtram, contam e se editam. A ordem é `data_solicitacao` desc, `chave_unica` desc, 50 por página. O que a fila do app ainda guarda e o Metabase ainda não mostra vem aplicado por cima, com `aguardando`: as edições do backoffice e as atualizações do CX Hub. Histórico e CX Hub juntos.",
    "routeHeader": "x-usuario-email",
    "params": [
      {
        "name": "tipo",
        "in": "query",
        "type": "string",
        "required": true,
        "description": "Tipo da solicitação, sem diferença de maiúsculas.",
        "enum": [
          "REENVIO",
          "REEMBOLSO"
        ]
      },
      {
        "name": "marca",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "A sigla da marca na gold: LE Lescent, KO Kokeshi, BS By Samia, AU Auá, BB Barbour's, RT Rituária, AP Ápice, YE Yenzah, DV Denavita, GB Gobeaute, BN BN Cachos. Maiúsculas não importam, e o final do número do pedido da loja vale pela sigla: DN (Denavita, SH433192DN) é DV, KS (Kokeshi) é KO e LC (Lescent) é LE.",
        "enum": [
          "LE",
          "KO",
          "BS",
          "AU",
          "BB",
          "RT",
          "AP",
          "YE",
          "DV",
          "GB",
          "BN",
          "DN",
          "KS",
          "LC"
        ]
      },
      {
        "name": "status",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Status da execução; `sem_status` são as linhas ainda sem status.",
        "enum": [
          "sem_status",
          "Pendente",
          "Realizado",
          "Cancelado"
        ]
      },
      {
        "name": "busca",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "Até 100 caracteres, procurados sem diferenciar maiúsculas em pedido, NF, chave da NF, atendimento, responsáveis, SKUs, NFD, motivo e chave da linha. `%` e `_` valem como texto."
      },
      {
        "name": "cursor",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "O `proximo` da página anterior (opaco). Sem ele, vem a primeira página."
      },
      {
        "name": "contar",
        "in": "query",
        "type": "string",
        "required": false,
        "description": "`1` traz o `total` do filtro. Use na primeira página; nas seguintes, a tela já sabe o total.",
        "enum": [
          "1"
        ]
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "A página. Cada linha tem as 38 colunas da gold (lista nas observações) e os campos abaixo.",
        "fields": [
          {
            "name": "itens[]",
            "type": "array",
            "required": true,
            "description": "As linhas da página, até 50."
          },
          {
            "name": "itens[].chave_unica",
            "type": "string",
            "required": true,
            "description": "O identificador da linha: `cxhub|<id_solicitacao>` no caso do CX Hub; outro formato no histórico."
          },
          {
            "name": "itens[].sistema_origem",
            "type": "string",
            "required": true,
            "description": "`CX Hub`, ou a origem do histórico (planilhas e Supabase)."
          },
          {
            "name": "itens[].editavel",
            "type": "boolean",
            "required": true,
            "description": "Se a linha se edita como um caso aberto (nenhuma trava vale para quem chama), já com as edições guardadas por cima. O admin passa as travas."
          },
          {
            "name": "itens[].bloqueio",
            "type": "string | null",
            "required": true,
            "description": "Por que a linha não se edita inteira (null quando se edita): o histórico, o caso finalizado, o antigo ou o reenvio no Cosmos. Diz também o que ainda se edita (o COD NFD) e se a linha ainda se cancela."
          },
          {
            "name": "itens[].campos",
            "type": "string[]",
            "required": true,
            "description": "Os campos (nomes do contrato da DAG) que quem chama edita nesta linha: todos os do tipo no caso aberto; só `cod_nfd` no caso com trava; nenhum no histórico. No reenvio da Ápice, com o `x-backoffice-dados-token`, também o `valor`, e o de mais de 30 dias e o Realizado vêm com todos. Campo fora daqui leva 422. Os dados do cliente seguem a `uf`."
          },
          {
            "name": "itens[].cancelavel",
            "type": "boolean",
            "required": true,
            "description": "O botão \"Cancelar solicitação\" (`status_execucao` Cancelado): o caso ainda não tem status final (Realizado ou Cancelado) e não está no Cosmos. Vale mesmo depois dos 30 dias."
          },
          {
            "name": "itens[].comoAdmin",
            "type": "string | null",
            "required": true,
            "description": "A trava que só o admin passa, quando quem chama é admin e ela vale (null fora disso): a tela avisa antes de editar."
          },
          {
            "name": "itens[].aguardando",
            "type": "object | null",
            "required": true,
            "description": "O que a fila do app ainda guarda e o Metabase ainda não mostra (edições do backoffice e atualizações do CX Hub): `situacao` (a mais atrasada: pendente, enviado ou gravado), `autor` (o e-mail, ou `CX Hub`) e `atualizadoEm` da mais nova, e `campos`."
          },
          {
            "name": "itens[].recusada",
            "type": "object | null",
            "required": true,
            "description": "A última edição do backoffice que a DAG recusou, sem outra mais nova por cima: `id`, `erro`, `autor`, `atualizadoEm`."
          },
          {
            "name": "itens[].reenvio_no_cosmos",
            "type": "boolean",
            "required": true,
            "description": "O Cosmos já registrou o reenvio (o CX Hub o criou pela automação): o editor edita só o COD NFD; o admin edita tudo, até o status e a data de execução, que vêm do Cosmos (desde 2026-12-15; mudá-los aqui não muda o Cosmos, e o Metabase pode voltar a mostrar os de lá, menos o Cancelado)."
          },
          {
            "name": "proximo",
            "type": "string | null",
            "required": true,
            "description": "O cursor da página seguinte, ou null na última."
          },
          {
            "name": "total",
            "type": "number | null",
            "required": true,
            "description": "Quantas linhas o filtro tem; só com `contar=1`."
          }
        ],
        "example": {
          "itens": [
            {
              "chave_unica": "cxhub|3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
              "sistema_origem": "CX Hub",
              "tipo": "REEMBOLSO",
              "marca": "Lescent",
              "sigla": "LE",
              "data_solicitacao": "2026-11-10T14:05:03.000000",
              "numero_pedido": "SH9000105LC",
              "valor_nf_tratado": 59.9,
              "escopo_reembolso": "LC01001 - 1",
              "motivo": "Produto avariado",
              "excecao_politica": false,
              "status_execucao": null,
              "data_execucao": null,
              "responsavel_execucao": null,
              "cod_nfd": null,
              "reenvio_no_cosmos": false,
              "editavel": true,
              "bloqueio": null,
              "campos": [
                "status_execucao",
                "data_execucao",
                "responsavel_execucao",
                "cod_nfd",
                "motivo",
                "escopo_reembolso",
                "valor"
              ],
              "cancelavel": true,
              "comoAdmin": null,
              "aguardando": {
                "situacao": "pendente",
                "autor": "ana.silva@exemplo.com",
                "atualizadoEm": "2026-11-11T13:20:00.000Z",
                "campos": [
                  "status_execucao",
                  "data_execucao"
                ]
              },
              "recusada": null
            }
          ],
          "proximo": "WyIyMDI2LTExLTEwVDEwOjAwOjAwLjAwMDAwMCIsImN4aHVifGFiYyJd",
          "total": 128
        }
      },
      {
        "status": 400,
        "description": "Filtro fora do esperado. Outras mensagens: `Marca desconhecida: X.`, `Status desconhecido: X.`, `Busca com mais de 100 caracteres.` e `Cursor inválido: volte para a primeira página.`",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "tipo precisa ser REENVIO ou REEMBOLSO."
        }
      },
      {
        "status": 401,
        "description": "Sem quem chama (ver `GET /api/backoffice/eu`).",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      },
      {
        "status": 502,
        "description": "O Metabase recusou a consulta (chave, permissão ou SQL): não melhora repetindo.",
        "example": {
          "code": "METABASE_ERROR",
          "message": "O Metabase não respondeu como esperado (HTTP 403). Tente de novo em instantes."
        }
      },
      {
        "status": 503,
        "description": "O Metabase não respondeu a tempo ou está fora (`METABASE_ERROR`), o app está sem a configuração do Metabase (`UNAVAILABLE`), ou o `env.DB` falhou. Repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "O app está sem a configuração do Metabase (METABASE_URL, METABASE_API_KEY e METABASE_DATABASE_ID)."
        }
      }
    ],
    "notes": [
      "As colunas de cada linha: chave_unica, sistema_origem, tipo, marca, sigla, data_solicitacao, numero_pedido, cod_nf_original, chave_nf, valor_nf_tratado, sku_produto_problema, produtos_reenvio, escopo_reembolso, motivo, area, uf_origem, uf_destino, status_ocorrencia, transportadora, transportadora_reenvio, ticket_transportadora, lote, erp, parcial_completo, pedido_devolvido_operacao, responsavel_atendimento, origem_solicitacao, id_atendimento, tipo_solicitacao, excecao_politica, status_execucao, data_execucao, responsavel_execucao, cod_nfd, chave_nfd, prazo_execucao, data_pedido, carregado_em.",
      "Datas vêm como texto: `data_solicitacao` em hora de São Paulo, sem fuso; `data_execucao`, `prazo_execucao` e `data_pedido` como aaaa-mm-dd; `carregado_em` em UTC.",
      "O `cod_nfd` sai só com o número da NF de devolução, como a gold o guarda (macro `rr_cod_nfd_numero` do dbt, PR #3262 do Airflow): ponto de milhar sai (\"123.456\" vira 123456), rótulo e número vira o número (\"NF 12345\" vira 12345) e uma lista de NFDs com 4 ou mais dígitos cada fica como veio. Texto de situação (\"Pendente\", \"% NÃO FATURA\"), data e valor saem vazios: a gold os guarda na `situacao_nfd`, que esta rota não traz. O caso que a gold ainda não mostra sai com a mesma regra. O `status_execucao` \"Realizado com pendência\" e \"No Prazo\" (que só a carga do histórico grava) sai na grafia da gold.",
      "A paginação é por cursor porque o Metabase não pagina SQL nativo, e OFFSET num filtro que muda pula ou repete linha. Para o botão Anterior, guarde a pilha de cursores.",
      "O caso que o CX Hub acabou de registrar aparece na hora: enquanto está na fila do app (até o lote o levar à raw, a cada 10 min), a consulta o soma à raw. Caso que a DAG recusou sai da lista.",
      "A atualização do CX Hub entra por cima enquanto está na fila (pendente ou no lote); a edição do backoffice, até a raw que o Metabase lê mostrá-la (ou até 6 h depois de gravada)."
    ],
    "sources": [
      "backoffice/servidor/rotas.ts",
      "backoffice/servidor/fila.ts",
      "backoffice/servidor/gold.ts",
      "backoffice/servidor/raw.ts",
      "backoffice/shared/tipos.ts",
      "backoffice/shared/marcas.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/backoffice/solicitacoes/{chave}",
    "tag": "Backoffice",
    "summary": "Um caso: a linha, as edições guardadas, o cliente e o que a edição precisa",
    "description": "Devolve a linha (com as edições por cima), o que a fila do app ainda guarda para ela (as edições do backoffice e as atualizações do CX Hub que o Metabase ainda não mostra) e, no reenvio, os dados do cliente. O caso que ainda está na fila do app, antes da raw, também é achado. Se a linha se edita, traz também os motivos (da rota dados), o pedido no Data Mart (os itens que viram checkbox) e, no reenvio, o catálogo da marca para o mimo. O que não veio traz o porquê em `motivosErro`, `pedidoErro` ou `catalogoErro`, sem impedir o resto.",
    "routeHeader": "x-usuario-email",
    "params": [
      {
        "name": "chave",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "A `chave_unica` da linha, codificada na URL (`cxhub%7C<id_solicitacao>`)."
      },
      {
        "name": "x-backoffice-dados-token",
        "in": "header",
        "type": "string",
        "required": false,
        "description": "O segredo `BACKOFFICE_DADOS_TOKEN`: abre o `sigilo` e o `cliente`. Sem ele, os dois vêm null. Errado: 401."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O caso.",
        "fields": [
          {
            "name": "caso",
            "type": "object",
            "required": true,
            "description": "A linha, no formato de um item da lista (com `editavel`, `bloqueio`, `aguardando` e `recusada`)."
          },
          {
            "name": "edicoes[]",
            "type": "array",
            "required": true,
            "description": "O que a fila do app guarda para a linha, na ordem do lote (a da DAG): `id`, `campos`, `autor` (o e-mail, ou `CX Hub`), `atualizadoEm` (UTC), `situacao` (pendente, enviado, gravado, recusado), `erro` e `doBackoffice`. Vêm as atualizações do CX Hub ainda na fila e as edições do backoffice até a raw mostrá-las; a recusada do backoffice fica 7 dias. Em `campos`, a `observacoes_cifradas` e a `chave_pix_cifrada` vêm como `(cifrado)`, nunca com a cifra (vazio, que apaga o campo, vem vazio): o texto só sai decifrado em `sigilo`."
          },
          {
            "name": "edicoes[].doBackoffice",
            "type": "boolean",
            "required": true,
            "description": "true na edição feita pelo backoffice (só ela se desfaz em `DELETE /api/backoffice/edicoes/{id}`); false na atualização do CX Hub."
          },
          {
            "name": "cliente",
            "type": "object | null",
            "required": true,
            "description": "Só no reenvio: `nome`, `telefone`, `cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `atualizadoEm` e `autor`. Só vem na chamada com o `x-backoffice-dados-token` ou o `x-backoffice-hub-token`; sem token, null. Também null se nunca foi guardado, se passou de 60 dias da última gravação ou se a cifra não abre. Na Ápice, o endereço e o CEP entram sozinhos no registro do reenvio (autor `CX Hub`, sem nome nem telefone); de quem não manda o endereço em partes, ele vem inteiro no `logradouro`, com o resto vazio."
          },
          {
            "name": "sigilo",
            "type": "object | null",
            "required": true,
            "description": "As observações e a chave Pix do caso, decifradas com a CIFRA_CASO_KEY deste app: `observacoes`, `chavePix` (só no reembolso) e `erro`. Só vem na chamada com o `x-backoffice-dados-token` (as integrações) ou o `x-backoffice-hub-token` (a tela do backoffice-hub), e só no caso do CX Hub; fora disso, null. A cifra é a da raw (ou do caso ainda na fila), com as atualizações ainda na fila por cima, a mais nova vencendo. Sem nada guardado, os dois vêm null."
          },
          {
            "name": "sigilo.erro",
            "type": "string | null",
            "required": true,
            "description": "Por que não deu para ler: o Metabase falhou, o app está sem a chave da cifra, ou a cifra não abre com a chave deste app (outra chave a cifrou). O resto do caso vem assim mesmo, e o texto decifrado nunca vai ao log."
          },
          {
            "name": "motivos",
            "type": "string[] | null",
            "required": true,
            "description": "A lista de motivos do tipo do caso (só no caso que se edita)."
          },
          {
            "name": "motivosErro",
            "type": "string | null",
            "required": true,
            "description": "Por que os motivos não vieram."
          },
          {
            "name": "pedido",
            "type": "object | null",
            "required": true,
            "description": "O pedido da Shopify no Data Mart (só no caso que se edita): `numero`, `total`, `frete`, `desconto` e `itens[]`."
          },
          {
            "name": "pedido.itens[]",
            "type": "array",
            "required": false,
            "description": "Cada linha: `id`, `sku`, `nome`, `quantidade`, `preco` (unitário), `liquidoCentavos` (a linha depois do desconto rateado) e `componentes[]` (os itens do kit: `sku`, `nome`, `quantidade`, `peso`)."
          },
          {
            "name": "pedidoErro",
            "type": "string | null",
            "required": true,
            "description": "Por que o pedido não veio (a Gobeaute, por exemplo, não está no Data Mart)."
          },
          {
            "name": "catalogo",
            "type": "array | null",
            "required": true,
            "description": "Só no reenvio que se edita: os produtos da marca para o mimo, `sku`, `nome`, `preco` e `brinde`, com os brindes primeiro."
          },
          {
            "name": "catalogoErro",
            "type": "string | null",
            "required": true,
            "description": "Por que o catálogo não veio."
          }
        ],
        "example": {
          "caso": {
            "chave_unica": "cxhub|3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "tipo": "REEMBOLSO",
            "sigla": "LE",
            "numero_pedido": "SH9000105LC",
            "valor_nf_tratado": 59.9,
            "excecao_politica": false,
            "editavel": true,
            "bloqueio": null,
            "campos": [
              "status_execucao",
              "data_execucao",
              "responsavel_execucao",
              "cod_nfd",
              "motivo",
              "escopo_reembolso",
              "valor"
            ],
            "cancelavel": true,
            "comoAdmin": null,
            "aguardando": {
              "situacao": "pendente",
              "autor": "CX Hub",
              "atualizadoEm": "2026-11-11T13:20:00.000Z",
              "campos": [
                "responsavel_execucao"
              ]
            },
            "recusada": null
          },
          "edicoes": [
            {
              "id": "6b0d2f4e-1c3a-4e5f-8a7b-9c0d1e2f3a4b",
              "campos": {
                "responsavel_execucao": "Ana Silva"
              },
              "autor": "CX Hub",
              "atualizadoEm": "2026-11-11T13:20:00.000Z",
              "situacao": "pendente",
              "erro": null,
              "doBackoffice": false
            }
          ],
          "cliente": null,
          "sigilo": {
            "observacoes": "Cliente pediu o reembolso no Pix.",
            "chavePix": "cliente@exemplo.com",
            "erro": null
          },
          "motivos": [
            "Extravio",
            "Produto avariado"
          ],
          "motivosErro": null,
          "pedido": {
            "numero": "9000105",
            "total": 74.9,
            "frete": 15,
            "desconto": 0,
            "itens": [
              {
                "id": "15873249210531",
                "sku": "LC01001",
                "nome": "Sérum Facial",
                "quantidade": 1,
                "preco": 59.9,
                "liquidoCentavos": 5990,
                "componentes": []
              }
            ]
          },
          "pedidoErro": null,
          "catalogo": null,
          "catalogoErro": null
        }
      },
      {
        "status": 401,
        "description": "Sem quem chama.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      },
      {
        "status": 404,
        "description": "Nenhuma linha com essa chave na gold nem na raw.",
        "example": {
          "code": "NOT_FOUND",
          "message": "Solicitação não encontrada no Metabase."
        }
      },
      {
        "status": 502,
        "description": "O Metabase recusou a consulta.",
        "example": {
          "code": "METABASE_ERROR",
          "message": "O Metabase não respondeu como esperado (HTTP 403). Tente de novo em instantes."
        }
      },
      {
        "status": 503,
        "description": "O Metabase fora, sem a configuração dele ou o `env.DB` falhou. Repetir é seguro.",
        "example": {
          "code": "METABASE_ERROR",
          "message": "O Metabase não respondeu como esperado (tempo esgotado). Tente de novo em instantes."
        }
      }
    ],
    "notes": [
      "No kit, o que se marca é sempre o componente, nunca o kit: o `id` do componente para a edição é `<id da linha>.<n>` (1, 2...), na ordem de `componentes[]`.",
      "As observações e a chave Pix ficam na gold só cifradas (AES-256-GCM): só este app tem a chave e as decifra, e só para quem manda um dos tokens, porque o login deste app deixa entrar qualquer pessoa do grupo.",
      "Para ler o `sigilo` e o `cliente`, a integração manda o `x-backoffice-dados-token` (o segredo `BACKOFFICE_DADOS_TOKEN`), além da `gdk_` e do `x-usuario-email`. Ele não dá admin. Não grave esses dados em log nem em planilha."
    ],
    "sources": [
      "backoffice/servidor/rotas.ts",
      "backoffice/servidor/edicoes.ts",
      "backoffice/servidor/gold.ts",
      "servidor/cifra.ts",
      "backoffice/servidor/fila.ts",
      "backoffice/servidor/pedido.ts",
      "backoffice/servidor/catalogo.ts",
      "backoffice/shared/itens.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/backoffice/solicitacoes/{chave}/edicoes",
    "tag": "Backoffice",
    "summary": "Guarda uma edição (vai à DAG no próximo lote) e/ou os dados do cliente",
    "description": "O servidor confere tudo de novo e guarda só o que mudou em relação ao que a linha mostra (Metabase + o que a fila guarda). A edição entra na fila do app como uma atualização do caso, pendente, ao lado das que o CX Hub manda, e o lote da fila a leva à DAG `gobeaute_reenvio_reembolso_etl` em até 10 min. Se o caso ainda está na fila, os dois sobem juntos, a criação antes; se ele está num lote em andamento, a edição espera o resultado dele. Até o Metabase mostrá-la, a lista a aplica por cima (`aguardando`). Os dados do cliente, só no reenvio, ficam no app e nunca vão à DAG.",
    "routeHeader": "x-usuario-email",
    "params": [
      {
        "name": "chave",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "A `chave_unica` da linha, codificada na URL."
      },
      {
        "name": "x-backoffice-dados-token",
        "in": "header",
        "type": "string",
        "required": false,
        "description": "O segredo `BACKOFFICE_DADOS_TOKEN`: necessário para mandar o `cliente` (senão 403), e abre o `sigilo` e o `cliente` da resposta. No reenvio da Ápice, passa a trava dos 30 dias, muda o status do Realizado e grava o `valor`. Errado: 401."
      }
    ],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "campos",
          "type": "object",
          "required": false,
          "description": "Os campos que se digitam, pelo nome do contrato da DAG. Só os do tipo do caso; campo fora da lista dá 400."
        },
        {
          "name": "campos.status_execucao",
          "type": "string",
          "required": false,
          "description": "Status da execução.",
          "enum": [
            "Pendente",
            "Realizado",
            "Cancelado"
          ]
        },
        {
          "name": "campos.data_execucao",
          "type": "string",
          "required": false,
          "description": "aaaa-mm-dd, não depois de hoje em São Paulo; vazio limpa."
        },
        {
          "name": "campos.responsavel_execucao",
          "type": "string",
          "required": false,
          "description": "Até 120 caracteres."
        },
        {
          "name": "campos.motivo_atraso",
          "type": "string",
          "required": false,
          "description": "Por que o caso não andou, até 300 caracteres; vazio apaga. Vai em claro à DAG e ao Metabase: não ponha dado de cliente."
        },
        {
          "name": "campos.cod_nfd",
          "type": "string",
          "required": false,
          "description": "Só o número da NF de devolução, até 60 caracteres, na forma que a gold guarda (macro `rr_cod_nfd_numero`): ponto de milhar sai (\"123.456\" vira 123456), rótulo e número vira o número (\"NF 12345\" vira 12345) e uma lista de NFDs com 4 ou mais dígitos cada fica como veio. É esse número que vai à DAG. Texto de situação (\"Pendente\", \"Bonificação\"), data ou valor: 400. Vazio apaga."
        },
        {
          "name": "campos.motivo",
          "type": "string",
          "required": false,
          "description": "Um da lista `motivos` do caso (a rota dados confere de novo)."
        },
        {
          "name": "campos.uf",
          "type": "string",
          "required": false,
          "description": "Só no reenvio: a UF de destino (sigla); vazio limpa."
        },
        {
          "name": "campos.valor",
          "type": "number | string",
          "required": "condicional",
          "description": "Número (212.42) ou texto no formato 1.234,56 (\"212.42\" em texto é recusado), maior que zero. No reembolso, só com exceção à política (`excecao_politica`) e até o total do pedido; sem a exceção, sai dos itens marcados no escopo. No reenvio, só na Ápice e com o `x-backoffice-dados-token`: é o valor da NF de reenvio, até 5% acima do total do pedido (ou R$ 1, o que for maior; acima disso, 400 com o motivo no `message`), e vale mesmo que o pedido ainda não esteja no Data Mart."
        },
        {
          "name": "itens",
          "type": "object",
          "required": false,
          "description": "Os itens do pedido marcados, por campo: `escopo_reembolso` no reembolso; `skus` e `produtos_reenvio` no reenvio. Esses campos nunca se digitam."
        },
        {
          "name": "itens.<campo>.itens[]",
          "type": "array",
          "required": true,
          "description": "Os itens marcados, até 200: `{ id, quantidade }`. O `id` é o do item do pedido; no kit, o do componente, `<id da linha>.<n>`. A quantidade vai de 1 à comprada; no `skus`, não conta."
        },
        {
          "name": "itens.<campo>.frete",
          "type": "boolean",
          "required": false,
          "description": "Só no `escopo_reembolso`, e só se o pedido cobrou frete."
        },
        {
          "name": "itens.<campo>.mimos[]",
          "type": "array",
          "required": false,
          "description": "Só no `produtos_reenvio`: `{ sku, quantidade }` do catálogo da marca, de 1 a 10 unidades, até 50 mimos. O mimo já registrado pode ficar mesmo fora do catálogo."
        },
        {
          "name": "cliente",
          "type": "object",
          "required": false,
          "description": "Só no reenvio: `nome`, `telefone`, `cep` (8 dígitos), `logradouro`, `numero`, `complemento`, `bairro` e `cidade`, todos texto. Substitui os guardados por inteiro. Ficam no app, cifrados, por 60 dias. Só com o `x-backoffice-dados-token` ou o `x-backoffice-hub-token`; sem token, 403."
        }
      ],
      "example": {
        "campos": {
          "status_execucao": "Realizado",
          "data_execucao": "2026-11-10",
          "responsavel_execucao": "Ana Silva",
          "motivo": "Produto avariado"
        },
        "itens": {
          "escopo_reembolso": {
            "itens": [
              {
                "id": "15873249210531",
                "quantidade": 1
              }
            ],
            "frete": true
          }
        }
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "Guardado (`code: OK`), com o detalhe do caso atualizado, no formato do `GET` do caso. Sem nada diferente do que a linha já mostra, `code: SEM_MUDANCA` (`Nada mudou.`), sem guardar nada.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "`OK` ou `SEM_MUDANCA`.",
            "enum": [
              "OK",
              "SEM_MUDANCA"
            ]
          },
          {
            "name": "message",
            "type": "string",
            "required": true,
            "description": "O que foi feito: a edição a caminho do Metabase e/ou os dados do cliente guardados."
          },
          {
            "name": "caso, edicoes, cliente, motivos, pedido, catalogo…",
            "type": "object",
            "required": true,
            "description": "O mesmo detalhe do `GET /api/backoffice/solicitacoes/{chave}`, depois de guardar."
          }
        ],
        "example": {
          "code": "OK",
          "message": "Salvo: a edição chega ao Metabase no próximo lote, em até 10 min.",
          "caso": {
            "chave_unica": "cxhub|3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "status_execucao": "Realizado",
            "valor_nf_tratado": 74.9,
            "escopo_reembolso": "LC01001 - 1;Frete",
            "editavel": false,
            "bloqueio": "Reembolso já efetuado (status Realizado): só o COD NFD ainda se edita.",
            "campos": [
              "cod_nfd"
            ],
            "cancelavel": false,
            "comoAdmin": null,
            "aguardando": {
              "situacao": "pendente",
              "autor": "ana.silva@exemplo.com",
              "atualizadoEm": "2026-11-11T13:20:00.000Z",
              "campos": [
                "status_execucao",
                "data_execucao",
                "responsavel_execucao",
                "motivo",
                "escopo_reembolso",
                "valor"
              ]
            },
            "recusada": null
          },
          "edicoes": [
            {
              "id": "6f1c0e2a-1111-4222-8333-444455556666",
              "campos": {
                "status_execucao": "Realizado",
                "data_execucao": "2026-11-10",
                "responsavel_execucao": "Ana Silva",
                "motivo": "Produto avariado",
                "escopo_reembolso": "LC01001 - 1;Frete",
                "valor": 74.9
              },
              "autor": "ana.silva@exemplo.com",
              "atualizadoEm": "2026-11-11T13:20:00.000Z",
              "situacao": "pendente",
              "erro": null,
              "doBackoffice": true
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "Algo do corpo não confere. Outras mensagens: o campo que não se edita no tipo; o COD NFD que não é número (\"COD NFD: só o número da NF de devolução (ex.: 12345 ou NF 12.345). A situação da NFD (\\\"Pendente\\\", \\\"Bonificação\\\"...) ainda não se edita aqui.\"); o valor digitado sem exceção à política; o valor acima do total do pedido; o item que não é do pedido (ou o SKU do kit); o mimo fora do catálogo; os dados do cliente num reembolso; o CEP sem 8 dígitos; o JSON inválido; o corpo acima de 16 KB.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "Motivo fora da lista da rota de dados."
        }
      },
      {
        "status": 401,
        "description": "Sem quem chama.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      },
      {
        "status": 403,
        "description": "Chamada de navegador (com `Origin`) sem `x-backoffice: 1` ou de outra origem (a chamada de servidor, sem `Origin`, não passa por essa conferência); ou os dados do cliente sem um dos tokens. Nada foi guardado.",
        "example": {
          "code": "FORBIDDEN",
          "message": "Cabeçalho x-backoffice ausente."
        }
      },
      {
        "status": 404,
        "description": "A linha não existe no Metabase.",
        "example": {
          "code": "NOT_FOUND",
          "message": "Solicitação não encontrada no Metabase."
        }
      },
      {
        "status": 422,
        "description": "Algum campo enviado não está nos `campos` da linha para quem chama: a mensagem diz a trava (histórico, mais de 30 dias, cancelado, reembolso realizado, reenvio no Cosmos, ou o status Realizado do reenvio, que só o admin muda) e os campos recusados. Os dados do cliente seguem a `uf`. Também quando os itens ou o valor dependem do pedido e ele não está no Data Mart.",
        "example": {
          "code": "NOT_EDITABLE",
          "message": "Solicitação com mais de 30 dias: só o COD NFD ainda se edita, e ela ainda se cancela. Não se edita aqui: Motivo."
        }
      },
      {
        "status": 503,
        "description": "Não deu para conferir o motivo (rota dados) ou o mimo (catálogo), o Metabase está fora, o `env.DB` falhou, ou vieram dados do cliente com o app sem a CIFRA_CASO_KEY. Nada foi guardado; repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "Não deu para conferir o motivo. Lista de motivos indisponível (a rota de dados não respondeu a tempo)."
        }
      }
    ],
    "notes": [
      "Mande só o que mudou: o que é igual ao que a linha já mostra é ignorado. A mesma seleção de itens que o texto registrado já representa também não muda nada.",
      "O que se edita é o `campos` da linha (decisões de 11/11 e 23/11/2026). O histórico e o que não é reenvio nem reembolso não se editam. As travas: o reenvio que o Cosmos registrou, o status Cancelado, o reembolso Realizado e a solicitação com mais de 30 dias. Com trava, o editor edita só o `cod_nfd` (a NFD chega quando a devolução volta ao CD), e o caso sem status final, fora do Cosmos, ainda se cancela (`status_execucao` Cancelado). No reenvio Realizado, os outros campos se editam e só o admin muda o status.",
      "Admin: quem está no segredo `EMAILS_ADMIN`, e só na chamada da tela do backoffice-hub (`x-backoffice-hub-token`). Passa as travas, e desde 2026-12-15 também no reenvio do Cosmos, onde edita o status e a data de execução: o Cosmos não muda, e, pela nota abaixo, o Metabase pode voltar a mostrar os de lá (o Cancelado fica; com ERP_DO_COSMOS=on, a conferência do ERP também pode reescrever o status). Na chamada sem o token, o mesmo e-mail é editor.",
      "A integração com o `x-backoffice-dados-token` (desde 2026-12-28), só no reenvio da Ápice: edita o caso com mais de 30 dias, muda o status do Realizado e grava o `valor`. O Cancelado segue travado, e no resto ela é editor. Antes de voltar um Realizado a Pendente, confira se o reenvio já existe no ERP: outro robô pode pegar o caso e reenviar. Ao voltar, mande `data_execucao` vazia: ela não se apaga sozinha.",
      "Devolver o caso à operação (os robôs do reenvio da Ápice): `status_execucao` Pendente, `responsavel_execucao` vazio e o porquê no `motivo_atraso`.",
      "Marcar Cancelado (ou Realizado no reembolso) trava a linha na hora; a edição ainda pendente se desfaz com `DELETE /api/backoffice/edicoes/{id}`.",
      "Reembolso: os itens marcados no escopo dão o valor (preço × quantidade menos a parte no desconto do pedido, mais o frete), nunca acima do total do pedido. Com exceção à política, o valor é digitado e os itens mudam só o escopo.",
      "Reenvio das marcas com Cosmos: quando há o pedido `-R-n` no Cosmos, o dbt tira dele o status e a data de execução, e isso prevalece sobre a edição.",
      "A edição e as atualizações do CX Hub sobem na ordem do `atualizado_em` (a da edição é a hora em que foi salva): para o mesmo campo, a mais nova vence, na DAG e na tela."
    ],
    "sources": [
      "backoffice/servidor/edicoes.ts",
      "backoffice/servidor/fila.ts",
      "backoffice/shared/campos.ts",
      "backoffice/shared/itens.ts",
      "backoffice/servidor/acesso.ts"
    ]
  },
  {
    "method": "DELETE",
    "path": "/api/backoffice/edicoes/{id}",
    "tag": "Backoffice",
    "summary": "Desfaz uma edição pendente ou dispensa uma recusada",
    "description": "Tira da fila do app a edição do backoffice que ainda não foi a um lote (pendente) ou a que a DAG recusou. A enviada ou gravada não volta, porque já está a caminho do Metabase: para mudar, faça outra edição por cima. A atualização que o CX Hub mandou à fila não se desfaz por aqui.",
    "routeHeader": "x-usuario-email",
    "params": [
      {
        "name": "id",
        "in": "path",
        "type": "string",
        "required": true,
        "description": "O `id` da edição (de `edicoes[]` no `GET` do caso)."
      }
    ],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Descartada.",
        "example": {
          "code": "OK",
          "message": "Edição descartada."
        }
      },
      {
        "status": 401,
        "description": "Sem quem chama.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      },
      {
        "status": 403,
        "description": "Chamada de navegador sem a proteção de escrita, ou o `id` é de uma atualização do CX Hub (`doBackoffice: false`): `Esta atualização veio do CX Hub: aqui só se desfaz edição feita pelo backoffice.`",
        "example": {
          "code": "FORBIDDEN",
          "message": "Origem da requisição não permitida."
        }
      },
      {
        "status": 404,
        "description": "A edição não está mais na fila do app (a fila apaga o que terminou há mais de 7 dias).",
        "example": {
          "code": "NOT_FOUND",
          "message": "Edição não encontrada (talvez já tenha chegado ao Metabase)."
        }
      },
      {
        "status": 409,
        "description": "A edição já foi enviada à DAG.",
        "example": {
          "code": "CONFLICT",
          "message": "A edição já foi enviada ao Metabase e não pode ser desfeita. Faça outra edição por cima."
        }
      }
    ],
    "notes": [
      "Desfazer a pendente é uma instrução só no banco: ou ela sai antes do lote pegá-la, ou o lote a pegou e a resposta é 409."
    ],
    "sources": [
      "backoffice/servidor/edicoes.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/backoffice/estado",
    "tag": "Backoffice",
    "summary": "Diagnóstico das edições, da fila e dos lotes",
    "description": "As edições do backoffice em cada situação da fila do app (e a conferência das gravadas na raw), a fila inteira (casos e atualizações, as do CX Hub também), o lote em andamento, os 5 últimos lotes terminados, o resumo da última rodada do cron e a configuração do backoffice (sem valor de segredo). O lote e a rodada são os da fila (`POST /api/v1/interno/lote`): o backoffice não tem lote próprio.",
    "routeHeader": "x-usuario-email",
    "params": [],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "O diagnóstico.",
        "fields": [
          {
            "name": "edicoes",
            "type": "object",
            "required": true,
            "description": "As edições do backoffice por situação na fila (`pendente`, `enviado`, `gravado`, `recusado`) e, em `conferencia`, as gravadas por estado da conferência na raw: `esperando`, `na_raw` e `atrasada` (não apareceu em 6 h)."
          },
          {
            "name": "fila",
            "type": "object",
            "required": true,
            "description": "A fila do app inteira, por situação: `casos` e `atualizacoes` (do CX Hub e do backoffice)."
          },
          {
            "name": "loteEmAndamento",
            "type": "object | null",
            "required": true,
            "description": "O lote da fila montando ou disparado: `id`, `situacao`, `casos`, `atualizacoes`, `clears`, `disparado_em`, `criado_em`."
          },
          {
            "name": "ultimosLotes[]",
            "type": "array",
            "required": true,
            "description": "Os 5 últimos terminados: `id`, `desfecho`, `casos`, `atualizacoes`, `gravados`, `recusados`, `erro`, `terminado_em`."
          },
          {
            "name": "ultimaRodada",
            "type": "object | null",
            "required": true,
            "description": "O resumo da última rodada (o mesmo corpo do `POST /api/v1/interno/lote`, com a etapa do backoffice em `backoffice`)."
          },
          {
            "name": "configuracao",
            "type": "object",
            "required": true,
            "description": "`metabase` e `rotaDados` (configurados ou não) e `problemas` (o que falta, sem valor). O Airflow e o Slack são da fila: estão no `GET /api/v1/estado`."
          }
        ],
        "example": {
          "edicoes": {
            "pendente": 1,
            "enviado": 0,
            "gravado": 2,
            "recusado": 0,
            "conferencia": {
              "esperando": 1,
              "na_raw": 1,
              "atrasada": 0
            }
          },
          "fila": {
            "casos": {
              "pendente": 3,
              "enviado": 0,
              "gravado": 412,
              "recusado": 1
            },
            "atualizacoes": {
              "pendente": 2,
              "enviado": 0,
              "gravado": 87,
              "recusado": 0
            }
          },
          "loteEmAndamento": null,
          "ultimosLotes": [
            {
              "id": "cxhub_lote__20261111T221000",
              "desfecho": "concluido",
              "casos": 4,
              "atualizacoes": 2,
              "gravados": 6,
              "recusados": 0,
              "erro": null,
              "terminado_em": "2026-11-11T22:20:01.512Z"
            }
          ],
          "ultimaRodada": {
            "em": "2026-11-11T22:20:00.401Z",
            "andamento": {
              "lote": "cxhub_lote__20261111T221000",
              "livre": true,
              "estado": "success",
              "gravados": 6,
              "recusados": 0
            },
            "disparo": {
              "estado": "disparado",
              "lote": "cxhub_lote__20261111T222000",
              "casos": 3,
              "atualizacoes": 3
            },
            "limpeza": false,
            "backoffice": {
              "conferencia": {
                "estado": "conferido",
                "naRaw": 1,
                "atrasadas": 0,
                "esperando": 1
              },
              "limpeza": false
            },
            "avisos": 0
          },
          "configuracao": {
            "metabase": true,
            "rotaDados": true,
            "problemas": []
          }
        }
      },
      {
        "status": 401,
        "description": "Sem quem chama.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "Sem o usuário: mande x-usuario-email (chamada de servidor) ou entre pelo login do GoDeploy."
        }
      }
    ],
    "notes": [],
    "sources": [
      "backoffice/servidor/rotas.ts",
      "backoffice/servidor/conferencia.ts",
      "servidor/lote.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/backoffice/interno/clientes",
    "tag": "Backoffice",
    "summary": "Importa os dados do cliente guardados no app backoffice-hub",
    "description": "Grava no `env.DB` deste app os dados do cliente do reenvio que o app backoffice-hub guardou no dele até a tela de lá passar a chamar este backend (fila única, 2026-12-03). O GoDeploy não deixa um app ler o banco de outro, então é o cron de lá que manda as linhas, em páginas de até 100, uma vez. Só a chamada da tela do backoffice-hub: os dados são pessoais, ficam cifrados e saem 60 dias depois do `atualizado_em` da linha.",
    "routeHeader": "x-backoffice-hub-token",
    "params": [],
    "requestBody": {
      "contentType": "application/json",
      "fields": [
        {
          "name": "clientes",
          "type": "array",
          "required": true,
          "description": "De 1 a 100 linhas da tabela `clientes` do backoffice-hub."
        },
        {
          "name": "clientes[].chave_unica",
          "type": "string",
          "required": true,
          "description": "A linha da gold: `cxhub|<id_solicitacao>`."
        },
        {
          "name": "clientes[].nome",
          "type": "string",
          "required": true,
          "description": "Os dados do cliente: `nome`, `telefone`, `cep` (8 dígitos, guardado como 00000-000), `logradouro`, `numero`, `complemento`, `bairro` e `cidade`, com os limites de tamanho do `POST /api/backoffice/solicitacoes/{chave}/edicoes`. Campo fora dessa lista recusa a linha."
        },
        {
          "name": "clientes[].atualizado_em",
          "type": "string",
          "required": true,
          "description": "Quando a linha foi gravada lá, ISO em UTC com milissegundos. A linha só substitui a daqui quando é mais nova."
        },
        {
          "name": "clientes[].autor",
          "type": "string",
          "required": true,
          "description": "O e-mail de quem gravou lá (guardado em minúsculas)."
        }
      ],
      "example": {
        "clientes": [
          {
            "chave_unica": "cxhub|3f9a2c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c",
            "nome": "Cliente Exemplo",
            "telefone": "(11) 90000-0000",
            "cep": "01310-100",
            "logradouro": "Av. Exemplo",
            "numero": "100",
            "complemento": "",
            "bairro": "Centro",
            "cidade": "São Paulo",
            "atualizado_em": "2026-11-20T12:00:00.000Z",
            "autor": "ana.silva@exemplo.com"
          }
        ]
      }
    },
    "responses": [
      {
        "status": 200,
        "description": "A página foi lida. A linha inválida é recusada sozinha, com o motivo (só o nome do campo, nunca o valor), e as outras seguem.",
        "fields": [
          {
            "name": "recebidos",
            "type": "number",
            "required": true,
            "description": "Quantas linhas vieram."
          },
          {
            "name": "gravados",
            "type": "number",
            "required": true,
            "description": "Linhas novas aqui, ou mais novas que a daqui."
          },
          {
            "name": "mantidos",
            "type": "number",
            "required": true,
            "description": "A daqui já era igual ou mais nova: nada mudou. Repetir a página dá só mantidos."
          },
          {
            "name": "recusados",
            "type": "array",
            "required": true,
            "description": "`posicao` na lista, `chave` (null quando nem a chave veio) e `erro`."
          }
        ],
        "example": {
          "code": "OK",
          "recebidos": 2,
          "gravados": 1,
          "mantidos": 0,
          "recusados": [
            {
              "posicao": 1,
              "chave": "cxhub|7c1d2e3f-0a9b-4c8d-8e7f-6a5b4c3d2e1f",
              "erro": "CEP: precisa ter 8 dígitos."
            }
          ]
        }
      },
      {
        "status": 400,
        "description": "O corpo não é um objeto JSON, passou de 256 KB, ou `clientes` não é uma lista de 1 a 100 linhas.",
        "example": {
          "code": "INVALID_REQUEST",
          "message": "clientes: uma lista de 1 a 100 linhas."
        }
      },
      {
        "status": 401,
        "description": "O `x-backoffice-hub-token` veio e não confere, ou o app está sem o `BACKOFFICE_HUB_TOKEN`.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-backoffice-hub-token não confere (confira o BACKOFFICE_HUB_TOKEN dos dois apps)."
        }
      },
      {
        "status": 403,
        "description": "Sem o `x-backoffice-hub-token`.",
        "example": {
          "code": "FORBIDDEN",
          "message": "Só a tela do backoffice-hub importa dados do cliente (x-backoffice-hub-token)."
        }
      },
      {
        "status": 503,
        "description": "O `env.DB` falhou, ou o app está sem a CIFRA_CASO_KEY. O que já foi gravado fica; repetir a página é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "O app não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "Não tem autor: vale o token, não a pessoa. O cron do backoffice-hub chama com a `gdk_` deste app e o token, sem `x-usuario-email`."
    ],
    "sources": [
      "backoffice/servidor/importacao.ts",
      "backoffice/servidor/acesso.ts",
      "backoffice/shared/campos.ts"
    ]
  },
  {
    "method": "POST",
    "path": "/api/interno/rota-dados",
    "tag": "Cache da rota dados",
    "summary": "Renova a cache das listas da rota dados (o cron, a cada 5 min)",
    "description": "Busca ao vivo no app `rota-dados-cxhub` as listas das três origens (`reenvio`, `reembolso`, `logistica`) e guarda cada resposta boa na cache do `env.DB`. Quem lê pela cache: o `GET /api/resend/data`, as marcas que o bot aceita e os motivos do backoffice. Depois da resposta (200 ou 502), a mesma rodada renova em segundo plano a cópia do catálogo de cada marca sem Cosmos (`apice`, `yenzah`, `denavita`) que tenha mais de 1 h, lida no Data Mart com teto de 25 s; a marca que falhou espera 15 min para tentar de novo. O resultado vai ao log (`cache do catálogo: …`), não à resposta.",
    "routeHeader": "x-cxhub-fila-token",
    "params": [],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Ao menos uma origem renovou.",
        "fields": [
          {
            "name": "code",
            "type": "string",
            "required": true,
            "description": "`OK`.",
            "enum": [
              "OK"
            ]
          },
          {
            "name": "em",
            "type": "string (ISO 8601)",
            "required": true,
            "description": "Quando a rodada começou, em UTC."
          },
          {
            "name": "renovadas",
            "type": "number",
            "required": true,
            "description": "Quantas origens renovaram (até 3)."
          },
          {
            "name": "origens",
            "type": "object",
            "required": true,
            "description": "Por origem: `estado` (renovada ou falhou), `status`, `ms` e, na que falhou, `erro`."
          }
        ],
        "example": {
          "code": "OK",
          "em": "2026-11-11T22:05:00.214Z",
          "renovadas": 3,
          "origens": {
            "reenvio": {
              "estado": "renovada",
              "status": 200,
              "ms": 812
            },
            "reembolso": {
              "estado": "renovada",
              "status": 200,
              "ms": 640
            },
            "logistica": {
              "estado": "renovada",
              "status": 200,
              "ms": 655
            }
          }
        }
      },
      {
        "status": 401,
        "description": "Sem o `x-cxhub-fila-token` certo e sem o cron.",
        "example": {
          "code": "UNAUTHORIZED",
          "message": "x-cxhub-fila-token ausente ou inválido."
        }
      },
      {
        "status": 405,
        "description": "Método que não é POST.",
        "example": {
          "code": "METHOD_NOT_ALLOWED",
          "message": "Use POST nesta rota."
        }
      },
      {
        "status": 429,
        "description": "Cron sem assinatura conferida a menos de 30 s do anterior nesta rota.",
        "example": {
          "code": "TOO_MANY_REQUESTS",
          "message": "Rodada recente: sem a assinatura conferida, o cron roda no máximo uma vez a cada 30 s."
        }
      },
      {
        "status": 502,
        "description": "Nenhuma origem renovou (a rota dados fora ou a credencial recusada). A cache fica como estava.",
        "example": {
          "code": "FALHOU",
          "em": "2026-11-11T22:05:00.214Z",
          "renovadas": 0,
          "origens": {
            "reenvio": {
              "estado": "falhou",
              "status": 502,
              "ms": 304,
              "erro": "App de configuração do formulário inalcançável"
            }
          }
        }
      },
      {
        "status": 503,
        "description": "O `env.DB` falhou. Repetir é seguro.",
        "example": {
          "code": "UNAVAILABLE",
          "message": "A cache não conseguiu ler ou gravar agora. Repetir é seguro."
        }
      }
    ],
    "notes": [
      "A validade de quem lê: com a cache até 15 min, a rota dados não é chamada; mais velha, busca ao vivo e guarda; com a rota dados fora, serve a última resposta boa por até 24 h, com aviso no log.",
      "Uma origem que falha não impede as outras, e a cache dela fica como estava."
    ],
    "sources": [
      "api/cacheDaRotaDados.ts",
      "cxhub/shared/lib/formDataApi.ts",
      "servidor/cron.ts"
    ]
  },
  {
    "method": "GET",
    "path": "/api/saude",
    "tag": "Saúde",
    "summary": "O estado de cada função do CX Hub (o Monitor da Black lê a cada 5 min)",
    "description": "Devolve, em até ~4 s, o nível (`ok`, `alerta` ou `erro`) de 19 componentes, cada um com o último sucesso, a última tentativa, os erros da última hora, os pendentes e um detalhe curto. O desfecho de cada função é anotado onde ela termina: o `code` do corpo dos envios (como a Central de Tickets lê), o resumo da rodada do lote, a lista de pedidos da busca, cada chamada real aos serviços externos. O `HEAD` responde o mesmo status, sem corpo. Basta a `gdk_` do app `cx-hub` (nenhum header da rota).",
    "routeHeader": null,
    "params": [],
    "requestBody": null,
    "responses": [
      {
        "status": 200,
        "description": "Nenhum componente crítico em `erro` (um `alerta` nunca gera 503).",
        "fields": [
          {
            "name": "ok",
            "type": "boolean",
            "required": true,
            "description": "`true` quando nenhum componente crítico está em `erro`."
          },
          {
            "name": "gerado_em",
            "type": "string (ISO 8601)",
            "required": true,
            "description": "Quando a leitura foi feita, em UTC, sem milissegundos."
          },
          {
            "name": "componentes[].id",
            "type": "string",
            "required": true,
            "description": "O id estável do componente (o monitor guarda o histórico por ele).",
            "enum": [
              "app",
              "fila_rodada",
              "fila_entrega",
              "reenvio",
              "reembolso",
              "cancelamento",
              "bot_reenvio",
              "consulta_pedido",
              "cache_rota_dados",
              "backoffice",
              "cotacao_bot",
              "dep_airflow",
              "dep_cosmos",
              "dep_sheets",
              "dep_datamart",
              "dep_gateway",
              "dep_rota_dados",
              "dep_bling",
              "dep_cotacao_site"
            ]
          },
          {
            "name": "componentes[].nome",
            "type": "string",
            "required": true,
            "description": "O nome para gente."
          },
          {
            "name": "componentes[].nivel",
            "type": "string",
            "required": true,
            "description": "`ok`, `alerta` ou `erro`.",
            "enum": [
              "ok",
              "alerta",
              "erro"
            ]
          },
          {
            "name": "componentes[].ultimo_sucesso",
            "type": "string (ISO 8601) | null",
            "required": true,
            "description": "A última vez que a função terminou bem. Na `fila_entrega`, o fim do último lote que gravou na raw."
          },
          {
            "name": "componentes[].ultima_tentativa",
            "type": "string (ISO 8601) | null",
            "required": true,
            "description": "A última vez que a função rodou, com qualquer desfecho."
          },
          {
            "name": "componentes[].erros_ultima_hora",
            "type": "number",
            "required": true,
            "description": "As falhas do sistema na última hora (o dado recusado de quem chama não conta). Na `fila_entrega`, os lotes que terminaram sem resultado."
          },
          {
            "name": "componentes[].pendentes",
            "type": "number | null",
            "required": true,
            "description": "Na `fila_entrega`, os casos e as atualizações ainda a caminho da raw; `null` quando a fila não pôde ser lida. Nos outros, 0."
          },
          {
            "name": "componentes[].detalhe",
            "type": "string",
            "required": true,
            "description": "Frase curta (até 120 caracteres), sem dado de cliente: só contagens, horários de Brasília e códigos HTTP."
          },
          {
            "name": "componentes[].critico",
            "type": "boolean",
            "required": true,
            "description": "Crítico em `erro` faz a rota responder 503."
          },
          {
            "name": "componentes[].tipo",
            "type": "string",
            "required": true,
            "description": "`app`, `cron`, `demanda` ou `dependencia`.",
            "enum": [
              "app",
              "cron",
              "demanda",
              "dependencia"
            ]
          }
        ],
        "example": {
          "ok": true,
          "gerado_em": "2026-11-17T17:40:05Z",
          "componentes": [
            { "id": "app", "nome": "Worker e banco do CX Hub", "nivel": "ok", "ultimo_sucesso": null, "ultima_tentativa": null, "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "Worker e banco respondendo", "critico": true, "tipo": "app" },
            { "id": "fila_rodada", "nome": "Rodada do lote da fila (cron a cada 10 min)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:40:03Z", "ultima_tentativa": "2026-11-17T17:40:03Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "última execução às 14:40", "critico": true, "tipo": "cron" },
            { "id": "fila_entrega", "nome": "Entrega dos casos ao Airflow (raw)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:40:03Z", "ultima_tentativa": "2026-11-17T17:40:03Z", "erros_ultima_hora": 0, "pendentes": 4, "detalhe": "4 item(ns) na fila; último lote gravado às 14:40", "critico": true, "tipo": "demanda" },
            { "id": "reenvio", "nome": "Registro de reenvio (POST /api/sheets/append)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:38:51Z", "ultima_tentativa": "2026-11-17T17:38:51Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "último sucesso às 14:38", "critico": true, "tipo": "demanda" },
            { "id": "reembolso", "nome": "Registro de reembolso (POST /api/refund/submit)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:31:12Z", "ultima_tentativa": "2026-11-17T17:31:12Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "último sucesso às 14:31", "critico": true, "tipo": "demanda" },
            { "id": "cancelamento", "nome": "Registro de cancelamento (POST /api/cancellation/submit)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T15:02:40Z", "ultima_tentativa": "2026-11-17T15:02:40Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "sem chamadas desde 12:02", "critico": true, "tipo": "demanda" },
            { "id": "bot_reenvio", "nome": "Reenvio pelo bot do Typebot (POST /api/reenvio/bot)", "nivel": "alerta", "ultimo_sucesso": "2026-11-17T17:20:09Z", "ultima_tentativa": "2026-11-17T17:20:09Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "registrou sem a automação (Cosmos fora) às 14:20", "critico": true, "tipo": "demanda" },
            { "id": "consulta_pedido", "nome": "Busca de pedido (Cosmos, Shopify e Data Mart)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:39:58Z", "ultima_tentativa": "2026-11-17T17:39:58Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "último sucesso às 14:39", "critico": true, "tipo": "demanda" },
            { "id": "cache_rota_dados", "nome": "Cache da rota dados (cron a cada 5 min)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:40:04Z", "ultima_tentativa": "2026-11-17T17:40:04Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "última execução às 14:40", "critico": false, "tipo": "cron" },
            { "id": "backoffice", "nome": "Edições do backoffice (salvar e desfazer)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T13:10:44Z", "ultima_tentativa": "2026-11-17T13:10:44Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "sem chamadas desde 10:10", "critico": false, "tipo": "demanda" },
            { "id": "cotacao_bot", "nome": "Cotação de frete do bot no site da Gobeaute (COTACAO_NO_BOT)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:20:12Z", "ultima_tentativa": "2026-11-17T17:20:12Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "último sucesso às 14:20", "critico": false, "tipo": "demanda" },
            { "id": "dep_airflow", "nome": "Airflow", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:40:03Z", "ultima_tentativa": "2026-11-17T17:40:03Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "respondeu às 14:40", "critico": false, "tipo": "dependencia" },
            { "id": "dep_cosmos", "nome": "Cosmos", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:39:58Z", "ultima_tentativa": "2026-11-17T17:39:58Z", "erros_ultima_hora": 1, "pendentes": 0, "detalhe": "respondeu às 14:39", "critico": false, "tipo": "dependencia" },
            { "id": "dep_sheets", "nome": "Google Planilhas", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:38:51Z", "ultima_tentativa": "2026-11-17T17:38:51Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "respondeu às 14:38", "critico": false, "tipo": "dependencia" },
            { "id": "dep_datamart", "nome": "Data Mart (Metabase Gobeaute)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:36:20Z", "ultima_tentativa": "2026-11-17T17:36:20Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "respondeu às 14:36", "critico": false, "tipo": "dependencia" },
            { "id": "dep_gateway", "nome": "gateway de integrações (Shopify e Intelipost)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:12:07Z", "ultima_tentativa": "2026-11-17T17:12:07Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "respondeu às 14:12", "critico": false, "tipo": "dependencia" },
            { "id": "dep_rota_dados", "nome": "Rota dados (rota-dados-cxhub)", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:40:04Z", "ultima_tentativa": "2026-11-17T17:40:04Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "respondeu às 14:40", "critico": false, "tipo": "dependencia" },
            { "id": "dep_bling", "nome": "Reenvio no Bling (bling-resender)", "nivel": "ok", "ultimo_sucesso": null, "ultima_tentativa": null, "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "sem uso registrado ainda", "critico": false, "tipo": "dependencia" },
            { "id": "dep_cotacao_site", "nome": "Cotação de frete do site da Gobeaute", "nivel": "ok", "ultimo_sucesso": "2026-11-17T17:20:11Z", "ultima_tentativa": "2026-11-17T17:20:11Z", "erros_ultima_hora": 0, "pendentes": 0, "detalhe": "último sucesso às 14:20", "critico": false, "tipo": "dependencia" }
          ]
        }
      },
      {
        "status": 405,
        "description": "Método que não é GET nem HEAD.",
        "example": {
          "code": "METHOD_NOT_ALLOWED",
          "message": "Use GET, HEAD nesta rota."
        }
      },
      {
        "status": 503,
        "description": "Algum componente crítico está em `erro`. O corpo é o mesmo do 200, com `ok: false`. Com o banco do app fora, o `app` vem em `erro` e os outros em `alerta`, \"sem dados\".",
        "example": {
          "ok": false,
          "gerado_em": "2026-11-17T18:55:00Z",
          "componentes": [
            { "id": "fila_entrega", "nome": "Entrega dos casos ao Airflow (raw)", "nivel": "erro", "ultimo_sucesso": "2026-11-17T17:40:03Z", "ultima_tentativa": "2026-11-17T17:50:02Z", "erros_ultima_hora": 0, "pendentes": 12, "detalhe": "12 item(ns) na fila, o mais antigo desde 14:41; a DAG está pausada", "critico": true, "tipo": "demanda" }
          ]
        }
      }
    ],
    "notes": [
      "Críticos (o `erro` deles gera 503): `app`, `fila_rodada`, `fila_entrega`, `reenvio`, `reembolso`, `cancelamento`, `bot_reenvio` e `consulta_pedido`. Os outros só informam.",
      "Quando vira erro: a rodada do lote 30 min sem sucesso (alerta em 15); um item na fila há mais de 60 min (alerta em 30, ou um lote sem resultado na última hora); 3 falhas na hora sem nenhum registro nos envios e no bot (alerta: 1 falha, ou o bot que registrou sem a automação porque o Cosmos ou a Shopify caiu); 5 buscas na hora sem achar nenhum pedido; a cache 30 min sem renovar; 3 falhas do backoffice na hora; 3 cotações do bot sem resposta do site na hora (`cotacao_bot`, só com o COTACAO_NO_BOT em simular ou ligado); 2 falhas seguidas de um serviço (alerta: 1 falha, ou resposta lenta).",
      "O que é dado de quem chama não conta como falha: o 400, o 409 e o 422 dos envios, o pedido duplicado, o estoque, o token vencido do Cosmos. O ensaio (`testMode: true`) não conta.",
      "Os serviços são medidos nas chamadas reais. Sem nenhuma chamada há 15 min, a rota faz uma sonda só de leitura: a DAG no Airflow e `select 1` no Data Mart. O Cosmos não tem sonda (a leitura barata exige login).",
      "O `dep_gateway` mede os hosts da SHOPIFY_GATEWAY_URL e da INTELIPOST_GATEWAY_URL (desde 23/11/2026; antes, o do integrations-gateway): a Shopify e, desde 19/11/2026, a Intelipost ao vivo (a NF que o Data Mart ainda não tem; de 08 a 10/12/2026, também a cotação do bot). O 400 e o 404 da Intelipost (envio que não existe) não contam como falha; a chave recusada (401/403), o limite (429) e o 5xx contam.",
      "O `dep_cotacao_site` (10/12/2026) mede o host da API de cotação do site da Gobeaute (cotacao.gobeaute.com.br, URL fixa no código), a cotação do frete do bot. O 4xx de dado não conta como falha; a chave recusada (401/403), o limite (429), o 5xx e o tempo esgotado contam, e a resposta acima de 3 s é lenta. Não tem sonda: com o COTACAO_NO_BOT desligado, fica em `ok` com \"sem uso registrado ainda\".",
      "O `dep_bling` (08/12/2026) mede o host da BLING_RESENDER_URL: a busca, a NFD e o reenvio da denavita, da gobeaute e da bncachos no Bling. O 4xx de negócio (o 422 dos SKUs, o pedido que ele não acha) e o 202 da NFD pendente não contam como falha; a chave recusada (401/403), o limite (429), o 5xx e o tempo esgotado contam, e a resposta acima de 10 s é lenta. Não tem sonda: com o REENVIO_NO_BLING desligado, fica em `ok` com \"sem uso registrado ainda\".",
      "O estado fica no `env.DB` (`saude_estado`, `saude_janela`, `saude_meta`), gravado no fim de cada requisição, em segundo plano. As janelas com mais de 48 h são apagadas."
    ],
    "sources": [
      "api/saude/rota.ts",
      "api/saude/regras.ts",
      "api/saude/registro.ts",
      "api/saude/medidor.ts",
      "api/saude/pontos.ts"
    ]
  }
];
