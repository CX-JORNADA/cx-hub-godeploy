import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * O bot com as marcas da rota dados e as marcas sem Cosmos (ADR-015).
 *
 * De ponta a ponta dentro da rota: o `buildBotResendData`, o `buildSubmissionData` e o adapter da Shopify são os
 * REAIS; a rota dados, o gateway da Shopify (pelo `fetch`), o Cosmos e o transporte são simulados. A régua: a marca
 * sem Cosmos **nunca** chega ao Cosmos (INV-07) e a solicitação dela é sempre registrada, sem automação.
 */

vi.mock('@shared/lib/formDataApi', () => ({ buscarDadosDoFormulario: vi.fn() }));
vi.mock('@shared/lib/cosmos/server', () => ({
    getCosmosServiceToken: vi.fn(),
    fetchNormalizedCosmosOrder: vi.fn(),
    __resetCosmosTokenCache: vi.fn(),
}));
vi.mock('@modules/reenvios/actions/postResendWebhook', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@modules/reenvios/actions/postResendWebhook')>()),
    postResendWebhook: vi.fn(),
}));
vi.mock('@shared/lib/alerts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/alerts')>()),
    sendAlert: vi.fn(),
}));

import { POST } from '../../app/api/reenvio/bot/route';
import { buscarDadosDoFormulario } from '@shared/lib/formDataApi';
import { getCosmosServiceToken, fetchNormalizedCosmosOrder } from '@shared/lib/cosmos/server';
import { postResendWebhook } from '@modules/reenvios/actions/postResendWebhook';
import { sendAlert } from '@shared/lib/alerts';
import { createRequest } from '../helpers/api-test-utils';

const mRotaDados = vi.mocked(buscarDadosDoFormulario);
const mToken = vi.mocked(getCosmosServiceToken);
const mFetchOrder = vi.mocked(fetchNormalizedCosmosOrder);
const mPost = vi.mocked(postResendWebhook);
const mAlerta = vi.mocked(sendAlert);

const URL = 'http://localhost/api/reenvio/bot';
const BOT_SECRET = 'segredo-do-bot-123';
const GATEWAY = 'https://api.gateway.test/v1';

function post(body: unknown) {
    return POST(createRequest(URL, { method: 'POST', body, headers: { 'x-bot-secret': BOT_SECRET } }));
}

/** O corpo da Central de Fluxos (fluxo Ápice extravio/avaria), com dado de mentira. */
function corpo(brand: string, extra: Record<string, unknown> = {}) {
    return {
        brand,
        testMode: false,
        handledBy: 'Typebot',
        sourceChannel: 'CHAT_ATENDIMENTO',
        customer: { name: 'Cliente Teste' },
        order: { ecommerceOrderId: '1724179' },
        reshipment: {
            isFullReshipment: true,
            requiresReturn: false,
            reason: 'Avaria confirmada pela transportadora',
            carrier: { name: 'Anjun Express' },
        },
        notes: 'Registrado automaticamente pela Central de Fluxos.',
        ...extra,
    };
}

/** Um pedido no formato GraphQL do gateway, com dado de mentira. */
const no = (name: string) => ({
    id: 'gid://shopify/Order/9001', legacyResourceId: '9001', name, createdAt: '2026-11-01T12:00:00Z',
    email: 'cliente@exemplo.com', displayFinancialStatus: 'PAID',
    currentTotalPriceSet: { shopMoney: { amount: '159.80' } },
    totalShippingPriceSet: { shopMoney: { amount: '19.90' } },
    customer: { firstName: 'Cliente', lastName: 'Teste', phone: null },
    shippingAddress: {
        name: 'Cliente Teste', address1: 'Rua A, 10', address2: 'Centro', city: 'Contagem', zip: '32146-027',
        province: 'Minas Gerais', provinceCode: 'MG', phone: '+5531999990000',
    },
    shippingLines: { edges: [{ node: { title: 'NORMAL_ANJUN' } }] },
    customAttributes: [],
    lineItems: { edges: [{ node: {
        id: 'gid://shopify/LineItem/555', name: 'Sérum', sku: 'AP001', vendor: 'Apice Cosmeticos', quantity: 2,
        originalUnitPriceSet: { shopMoney: { amount: '69.95' } }, totalDiscountSet: { shopMoney: { amount: '10.00' } },
    } }] },
    fulfillments: [],
});

/** O gateway falso: responde pelo `q` das variables (ou com uma resposta fixa). */
function gateway(porBusca: Record<string, unknown[]>, resposta?: { status: number; json: unknown }) {
    return vi.spyOn(global, 'fetch').mockImplementation(async (_input, init) => {
        if (resposta) return new Response(JSON.stringify(resposta.json), { status: resposta.status });
        const { variables } = JSON.parse(String(init?.body)) as { variables: { q: string } };
        const nos = porBusca[variables.q] ?? [];
        return new Response(JSON.stringify({ data: { orders: { edges: nos.map((node) => ({ node })) } } }), { status: 200 });
    });
}

const rotaDadosCom = (marcas: string[]) => ({
    status: 200,
    body: { marcas, 'responsáveis': ['Ana'], motivos: [], transportadoras_reenvio: [] },
});

beforeEach(() => {
    vi.stubEnv('TIMEOUT', '10000');
    vi.stubEnv('BOT_RESEND_SECRET', BOT_SECRET);
    vi.stubEnv('SHOPIFY_GATEWAY_URL', `${GATEWAY}/shopify`);
    vi.stubEnv('SHOPIFY_GATEWAY_KEY', 'igw_chave_de_teste');
    mRotaDados.mockReset().mockResolvedValue(rotaDadosCom(['lescent', 'kokeshi', 'apice', 'yenzah', 'denavita', 'gobeaute']));
    mToken.mockReset();
    mFetchOrder.mockReset();
    mAlerta.mockReset().mockResolvedValue(true);
    mPost.mockReset().mockResolvedValue({
        body: { code: 'SUCCESS_SHEETS_ONLY', message: 'Reenvio registrado.', sentToAPI: false, idSolicitacao: 'id-1' },
        status: 200,
    });
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('POST /api/reenvio/bot — as marcas vêm da rota dados', () => {
    it('marca que a rota dados não lista ⇒ 400 INVALID_PAYLOAD, sem consultar pedido nem registrar', async () => {
        const fetchSpy = gateway({});

        const res = await post(corpo('aua'));

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body).toMatchObject({ code: 'UNKNOWN_ERROR', reason: 'INVALID_PAYLOAD' });
        expect(body.message).toBe('Invalid brand: aua (não está entre as marcas de reenvio da rota dados)');
        expect(mFetchOrder).not.toHaveBeenCalled();
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(mPost).not.toHaveBeenCalled();
    });

    it('marca que a rota dados lista mas o código não conhece ⇒ 400 do mesmo jeito', async () => {
        mRotaDados.mockResolvedValue(rotaDadosCom(['gocase']));

        const res = await post(corpo('gocase'));

        expect(res.status).toBe(400);
        expect(mPost).not.toHaveBeenCalled();
    });

    it('rota dados fora ⇒ as marcas do código, e a Ápice é aceita', async () => {
        mRotaDados.mockResolvedValue({ status: 504, body: { error: 'O app de configuração do formulário não respondeu a tempo' } });
        gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });

        const res = await post(corpo('apice'));

        expect(res.status).toBe(200);
        expect(mPost).toHaveBeenCalledTimes(1);
        expect(mPost.mock.calls[0][0].brand).toBe('apice');
    });

    it('rota dados fora e marca desconhecida ⇒ 400 "marca desconhecida"', async () => {
        mRotaDados.mockResolvedValue({ status: 500, body: { error: 'App de configuração do formulário não configurado' } });

        const res = await post(corpo('gocase'));

        expect(res.status).toBe(400);
        expect((await res.json()).message).toBe('Invalid brand: gocase (marca desconhecida)');
    });

    it('sem marca ⇒ 400 sem nem consultar a rota dados', async () => {
        const res = await post(corpo(''));

        expect(res.status).toBe(400);
        expect(mRotaDados).not.toHaveBeenCalled();
    });
});

describe('POST /api/reenvio/bot — marca sem Cosmos', () => {
    it('pedido achado na Shopify ⇒ só registro, com os dados do pedido e sem nenhuma chamada ao Cosmos', async () => {
        const fetchSpy = gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });

        const res = await post(corpo('apice'));

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body).toEqual({ code: 'SUCCESS_SHEETS_ONLY', message: 'Reenvio registrado.', sentToAPI: false, idSolicitacao: 'id-1' });
        expect(mToken).not.toHaveBeenCalled();
        expect(mFetchOrder).not.toHaveBeenCalled();
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(fetchSpy.mock.calls[0][0]).toBe(`${GATEWAY}/shopify/apice`);

        const enviado = mPost.mock.calls[0][0];
        expect(enviado).toMatchObject({ brand: 'apice', testMode: false });
        expect(enviado.token).toBeUndefined();
        expect(typeof enviado.timeoutMs).toBe('number');
        expect(enviado.idSolicitacao).toBeTruthy();
        expect(enviado.data.apiData).toBeUndefined();
        expect(enviado.data.automacao).toBe('');
        // O número do pedido da linha é o nome do pedido na Shopify, como a tela grava.
        expect(enviado.data.numeroPedido).toBe('SH1724179AP');
        expect(enviado.data.produtoReenviar).toContain('AP001');
        expect(enviado.data.transportadoraReenvio).toBe('Anjun Express');
        // Registrar é o caminho normal dessas marcas: nada no Chat, e nenhuma causa anotada na linha.
        expect(enviado.data.comentarios).not.toContain('[CXHub]');
        expect(mAlerta).not.toHaveBeenCalled();
    });

    it('a Gobeaute busca o pedido na loja dela (SH{n}GB) e também só registra', async () => {
        const fetchSpy = gateway({ 'name:SH1041GB': [no('SH1041GB')] });

        const res = await post(corpo('gobeaute', { order: { ecommerceOrderId: '1041' } }));

        expect(res.status).toBe(200);
        expect(fetchSpy.mock.calls[0][0]).toBe(`${GATEWAY}/shopify/gobeaute`);
        expect(mPost.mock.calls[0][0]).toMatchObject({ brand: 'gobeaute' });
        expect(mPost.mock.calls[0][0].data.apiData).toBeUndefined();
        expect(mFetchOrder).not.toHaveBeenCalled();
    });

    it('para o reenvio no Bling (2026-12-08): o id do pedido na Shopify, o e-mail de quem chama e um prazo de duas postagens', async () => {
        gateway({ 'name:SH1041GB': [no('SH1041GB')] });
        const antes = Date.now();

        const res = await POST(createRequest(URL, {
            method: 'POST',
            body: corpo('gobeaute', { order: { ecommerceOrderId: '1041' } }),
            headers: { 'x-bot-secret': BOT_SECRET, 'x-godeploy-user-email': 'Dono.Da.Chave@Exemplo.com' },
        }));

        expect(res.status).toBe(200);
        const enviado = mPost.mock.calls[0][0];
        expect(enviado).toMatchObject({ shopifyOrderId: '9001', emNomeDe: 'dono.da.chave@exemplo.com' });
        expect(enviado.foraDoBling).toBeUndefined();
        // A segunda postagem que o orçamento reserva nunca acontece na marca sem Cosmos: o Bling usa esse tempo.
        expect(enviado.prazoDoBling).toBeGreaterThanOrEqual(antes + 2 * (enviado.timeoutMs as number));
        // O prazo da fila fixado aqui vencia durante o Bling, e o reenvio saía sem registro (2026-12-22, SH426881DN).
        expect(enviado).not.toHaveProperty('prazoFila');
    });

    it('o registro que degradou (pedido não achado) não vai ao Bling', async () => {
        gateway({});

        await post(corpo('denavita'));

        expect(mPost.mock.calls[0][0].foraDoBling).toBe('o bot não confirmou o pedido na Shopify');
    });

    // Até 2026-12-17 o pedido sem NF de venda voltava 422 ORDER_NOT_INVOICED; agora o registro o grava com a nota (no
    // `processResend`), e para o bot é um registro como os outros: sem reason novo e sem aviso.
    it('pedido sem NF de venda no Data Mart ⇒ registrado como os outros, sem reason e sem aviso', async () => {
        gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });
        mPost.mockResolvedValue({ body: { code: 'SUCCESS_SHEETS_ONLY', message: 'Solicitação registrada.', sentToAPI: false }, status: 200 });

        const res = await post(corpo('apice'));

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(body.reason).toBeUndefined();
        expect(mAlerta).not.toHaveBeenCalled();
    });

    it('pedido não achado no gateway nem no Data Mart ⇒ registra com o que o bot mandou, ORDER_NOT_FOUND e sem aviso', async () => {
        gateway({});

        const res = await post(corpo('yenzah'));

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.reason).toBe('ORDER_NOT_FOUND');
        expect(body.message).toContain('Pedido 1724179 não foi encontrado na Shopify nem no Data Mart');
        expect(mPost).toHaveBeenCalledTimes(1);
        expect(mPost.mock.calls[0][0].data.comentarios).toContain('[CXHub] Pedido 1724179 não foi encontrado na Shopify');
        expect(mFetchOrder).not.toHaveBeenCalled();
        expect(mAlerta).not.toHaveBeenCalled();
    });

    it('pedido fora dos 60 dias do gateway ⇒ vem do Data Mart e é registrado com os dados dele, sem aviso', async () => {
        const METABASE = 'https://metabase.test';
        vi.stubEnv('METABASE_URL', METABASE);
        vi.stubEnv('METABASE_API_KEY', 'chave');
        vi.stubEnv('METABASE_DATABASE_ID', '43');
        const linha = [
            '7613222846686', '#1607929', '2026-09-09T18:10:22Z', 'cliente@exemplo.com', 'paid', 345.12, 345.12, 0,
            'Cliente Teste', null, '+5591999990000', 'Cliente', 'Teste', 'Rua A, 10', 'Centro', 'Belém', '66000-000', 'PA',
            JSON.stringify([{ id: 1, sku: '20911', name: 'Óleo Árabe Noor Elixir 60ml', vendor: 'Apice', quantity: 1, price: '59.90', total_discount: '0.00', discount_allocations: [] }]),
            JSON.stringify([{ title: 'NORMAL_ANJUN_EXPRESS' }]), '[]', '[]',
        ];
        vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
            if (String(input) === `${METABASE}/api/dataset`) {
                return new Response(JSON.stringify({ status: 'completed', data: { rows: [linha] } }), { status: 202 });
            }
            return new Response(JSON.stringify({ data: { orders: { edges: [] } } }), { status: 200 });
        });

        const res = await post(corpo('apice', { order: { ecommerceOrderId: '1607929' } }));

        expect(res.status).toBe(200);
        expect((await res.json()).reason).toBeUndefined();
        const enviado = mPost.mock.calls[0][0];
        expect(enviado.data.numeroPedido).toBe('#1607929');
        expect(enviado.data.produtoReenviar).toContain('20911');
        expect(enviado.data.comentarios).not.toContain('[CXHub]');
        expect(mAlerta).not.toHaveBeenCalled();
    });

    it('gateway fora (chave recusada) ⇒ registra com o que o bot mandou, SHOPIFY_UNAVAILABLE, e avisa no Chat', async () => {
        gateway({}, { status: 401, json: { error: 'invalid_key' } });

        const res = await post(corpo('denavita'));

        expect(res.status).toBe(200);
        expect((await res.json()).reason).toBe('SHOPIFY_UNAVAILABLE');
        expect(mPost).toHaveBeenCalledTimes(1);
        expect(mAlerta).toHaveBeenCalledTimes(1);
        expect(mAlerta.mock.calls[0][0]).toMatchObject({ reason: 'SHOPIFY_UNAVAILABLE', brand: 'denavita', detalhe: 'Shopify gateway error: 401' });
    });

    it('sem a SHOPIFY_GATEWAY_KEY ⇒ registra mesmo assim (SHOPIFY_UNAVAILABLE), sem chamar o gateway', async () => {
        vi.stubEnv('SHOPIFY_GATEWAY_KEY', '');
        const fetchSpy = gateway({});

        const res = await post(corpo('apice'));

        expect(res.status).toBe(200);
        expect((await res.json()).reason).toBe('SHOPIFY_UNAVAILABLE');
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(mPost).toHaveBeenCalledTimes(1);
    });

    it('o interruptor BOT_RESEND_EXECUTE=off não muda nada: não há automação a desligar, e o pedido é buscado', async () => {
        vi.stubEnv('BOT_RESEND_EXECUTE', 'off');
        gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });

        const res = await post(corpo('apice'));

        const body = await res.json();
        expect(body.reason).toBeUndefined();
        expect(mPost.mock.calls[0][0].data.produtoReenviar).toContain('AP001');
    });

    it('reenvio parcial com SKU que não está no pedido ⇒ 422 INVALID_ITEMS, nada registrado', async () => {
        gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });

        const res = await post(corpo('apice', {
            reshipment: {
                isFullReshipment: false, requiresReturn: false, reason: 'Troca', carrier: { name: 'J&T' },
                items: [{ sku: 'XX999', quantity: 1 }],
            },
        }));

        expect(res.status).toBe(422);
        expect((await res.json()).reason).toBe('INVALID_ITEMS');
        expect(mPost).not.toHaveBeenCalled();
    });

    it('reenvio parcial que confere ⇒ registra só o item pedido e ecoa os itens', async () => {
        gateway({ 'name:SH1724179AP': [no('SH1724179AP')] });

        const res = await post(corpo('apice', {
            reshipment: {
                isFullReshipment: false, requiresReturn: false, reason: 'Troca', carrier: { name: 'J&T' },
                items: [{ sku: 'AP001', quantity: 1, lineItemId: 555 }],
            },
        }));

        expect(res.status).toBe(200);
        expect((await res.json()).items).toEqual([{ sku: 'AP001', quantity: 1 }]);
        expect(mPost.mock.calls[0][0].data.ReenvioCompleto).toBe('Não');
    });
});

// 2026-12-23: a Loggi não coleta mais na Estoca, e a linha da Ápice ia para o Grok Bot e para a operação com "Loggi".
describe('POST /api/reenvio/bot — a Loggi desativada na Ápice', () => {
    const SITE = 'https://cotacao.gobeaute.com.br/api/v1/quote/apice';
    const quote = (service_code: string, service: string, price: number, days: number) =>
        ({ service_code, name: 'Normal', service, price, days, quote_id: 'q' });
    const pedindo = (name?: string) => {
        const c = corpo('apice');
        return { ...c, reshipment: { ...c.reshipment, carrier: name ? { name } : undefined } };
    };
    /** O gateway da Shopify com o pedido e o site da cotação com a resposta dada. */
    function comSite(site: () => Response, frete = 'NORMAL_ANJUN') {
        const pedido = { ...no('SH1724179AP'), shippingLines: { edges: [{ node: { title: frete } }] } };
        return vi.spyOn(global, 'fetch').mockImplementation(async (input) => String(input) === SITE
            ? site()
            : new Response(JSON.stringify({ data: { orders: { edges: [{ node: pedido }] } } }), { status: 200 }));
    }
    const chamadasAoSite = (spy: ReturnType<typeof comSite>) => spy.mock.calls.filter(([u]) => String(u) === SITE);
    const linha = () => mPost.mock.calls[0][0].data;

    beforeEach(() => {
        vi.stubEnv('COTACAO_NO_BOT', 'ligado');
        vi.stubEnv('COTACAO_GOBEAUTE_API_KEY', 'chave-de-teste');
    });

    it('vai à cotação e sai pela de menor frete, com o porquê na linha e na resposta; a Logan vale na Ápice', async () => {
        const spy = comSite(() => Response.json({ quotes: [
            quote('NORMAL_LOGGI_STANDARD', 'Loggi Standard', 1, 1), quote('NORMAL_J&T', 'J&T', 11, 6), quote('NORMAL_LOGAN_EXPRESS', 'Logan Express', 9, 4),
        ] }));

        const res = await post(pedindo('Loggi'));

        expect(await res.json()).toMatchObject({
            code: 'SUCCESS_SHEETS_ONLY',
            cotacao: { decisao: 'troca', original: 'Loggi', transportadora: 'Logan Express', porque: 'desativada' },
        });
        expect(linha().transportadoraReenvio).toBe('Logan Express');
        expect(linha().comentarios).toContain('[CXHub] Original Loggi: Loggi desativada (não coleta mais na Estoca); reenvio por Logan Express (cotação: frete R$ 9,00, 4 dias)');
        expect(linha().automacao).toBe('');
        expect(JSON.parse(String(chamadasAoSite(spy)[0][1]?.body))).toMatchObject({ zipcode: '32146-027', skus: [{ sku: 'AP001', quantity: 2 }] });
    });

    it('o bot sem transportadora num pedido da Loggi: também troca', async () => {
        comSite(() => Response.json({ quotes: [quote('NORMAL_J&T', 'J&T', 11, 6)] }), 'NORMAL_LOGGI_STANDARD');

        await post(pedindo());

        expect(linha().transportadoraReenvio).toBe('J&T');
    });

    it.each([
        ['o site não traz opção', () => Response.json({ quotes: [] }), 'o site não trouxe opção para o CEP'],
        ['o site não responde', () => new Response('{}', { status: 500 }), 'sem cotação'],
    ])('%s ⇒ registra pelo Sedex, nunca pela Loggi', async (_caso, site, porque) => {
        comSite(site);

        const res = await post(pedindo('Loggi'));

        expect(res.status).toBe(200);
        expect(linha().transportadoraReenvio).toBe('Correios Sedex');
        expect(linha().comentarios).toContain(porque);
    });

    it('pedido não achado ⇒ registra pelo Sedex, sem cotar', async () => {
        const spy = gateway({});

        await post(pedindo('Loggi'));

        expect(linha().transportadoraReenvio).toBe('Correios Sedex');
        expect(spy.mock.calls.some(([u]) => String(u) === SITE)).toBe(false);
    });

    // 2026-12-28: quem chama não aceita a troca, e a Loggi não pode ser usada.
    it.each([
        ['fixa', { fixa: true }],
        ['a reserva vetada', { vetadas: ['CORREIOS_SEDEX'] }],
    ])('%s ⇒ CARRIER_NO_COVERAGE, sem gravar nada', async (_caso, escolha) => {
        comSite(() => Response.json({ quotes: [] }));
        const c = pedindo('Loggi');

        const res = await post({ ...c, reshipment: { ...c.reshipment, carrier: { name: 'Loggi', ...escolha } } });

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ code: 'CARRIER_NO_COVERAGE', reason: 'CARRIER_NO_COVERAGE', sentToAPI: false });
        expect(mPost).not.toHaveBeenCalled();
    });

    it.each(['J&T', 'Logan', 'DiasLog'])('%s segue como veio, sem cotar', async (nome) => {
        const spy = comSite(() => Response.json({ quotes: [] }));

        const res = await post(pedindo(nome));

        expect(linha().transportadoraReenvio).toBe(nome);
        expect((await res.json()).cotacao).toBeUndefined();
        expect(chamadasAoSite(spy)).toHaveLength(0);
    });
});
