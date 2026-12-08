import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../app/api/reenvio/bot/route';
import { createRequest } from '../helpers/api-test-utils';
import { createNormalizedOrder, createNormalizedProduct } from '../helpers/factories';
import { tarefasPendentes } from '../../../api/next-server';
import { retirarPendentes } from '../../../api/saude/registro';
import type { ResendSubmissionData } from '@modules/reenvios/types';

/**
 * A cotação na Intelipost no reenvio do bot (2026-12-08, `COTACAO_NO_BOT`), pela rota inteira, com a Intelipost falsa
 * no fetch: o cadastro da conta (`GET /info`) e uma pergunta por transportadora (`POST /quote_by_product`). O Cosmos, a
 * montagem e a postagem são falsos, como nos outros testes do bot: o que está sob teste é a decisão da rota.
 */

vi.mock('@shared/lib/cosmos/server', () => ({
    getCosmosServiceToken: vi.fn(),
    fetchNormalizedCosmosOrder: vi.fn(),
    __resetCosmosTokenCache: vi.fn(),
}));

vi.mock('@modules/reenvios/actions/buildBotResendData', () => ({
    buildBotResendData: vi.fn(),
    stripAutomation: vi.fn((data: ResendSubmissionData) => {
        const { apiData: _descartado, ...resto } = data;
        return { ...resto, valorReenvio: '', status: '', codNfd: '', automacao: '', erp: '' };
    }),
}));

vi.mock('@modules/reenvios/actions/postResendWebhook', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@modules/reenvios/actions/postResendWebhook')>();
    return { ...actual, postResendWebhook: vi.fn() };
});

vi.mock('@shared/lib/alerts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/alerts')>();
    return { ...actual, sendAlert: vi.fn().mockResolvedValue(true) };
});

import { getCosmosServiceToken, fetchNormalizedCosmosOrder } from '@shared/lib/cosmos/server';
import { buildBotResendData } from '@modules/reenvios/actions/buildBotResendData';
import { postResendWebhook } from '@modules/reenvios/actions/postResendWebhook';
import { sendAlert } from '@shared/lib/alerts';

const mFetchOrder = vi.mocked(fetchNormalizedCosmosOrder);
const mToken = vi.mocked(getCosmosServiceToken);
const mBuild = vi.mocked(buildBotResendData);
const mPost = vi.mocked(postResendWebhook);
const mAlert = vi.mocked(sendAlert);

// ─── Fixtures (fictícias) ────────────────────────────────────────────

const URL_BOT = 'http://localhost/api/reenvio/bot';
const BOT_SECRET = 'segredo-do-bot-123';
const SERVICE_TOKEN = 'token-de-servico-mintado-no-servidor';
const GATEWAY = 'https://gateway.exemplo.test/v1';
const CHAVE = 'chave-ficticia-da-cotacao';
const INTELIPOST = `${GATEWAY}/intelipost/lescent`;
const METABASE = 'https://metabase.exemplo.test';
const CEP = '01310-100';

/** O cadastro da conta lescent em 04/12/2026: sem Loggi, PAC nem DiasLog SP. */
const CADASTRO = [
    { id: 2, name: 'Correios Sedex' },
    { id: 19145, name: 'Logan Express' },
    { id: 528, name: 'Diálogo' },
    { id: 4682, name: 'DiasLog Standard' },
    { id: 17867, name: 'J&T Express' },
    { id: 20565, name: 'Log Serviços' },
    { id: 18105, name: 'Anjun Express' },
];

const ORDER = createNormalizedOrder({ cdOrigem: 'ES', produtos: [createNormalizedProduct({ product_id: 5001, sku: 'SKU-A' })] });

function apiData(carrierId: number, carrierServiceName: string) {
    return {
        carrierId,
        carrierServiceName,
        shippingCost: '15.00',
        discountAmount: '0',
        resendProducts: [{ product_id: 5001, quantity: 2, unit_price: '75.00' }],
        shippingAddress: {
            street: 'Rua Exemplo', number: '10', complement: '', neighborhood: 'Centro', city: 'São Paulo', state: 'SP', postal_code: CEP,
        },
    };
}

function submissao(transportadora: string, carrierId: number, servico: string): ResendSubmissionData {
    return {
        timestamp: '08/12/2026 10:00:00', dataSolicitacao: '08/12/2026', data_criacao: '01/12/2026',
        tipoSolicitacao: 'Reenvio', responsavel: 'Bot', origemReclamacao: 'Chat Atendimento', idAtendimento: 'TKT-1',
        cdOrigem: 'CD ES', nomeCliente: 'Cliente Exemplo', telefoneCliente: '', enderecoCliente: '', cep: CEP, estado: 'SP',
        numeroPedido: 'SH220183LC', numeroNF: '123', chaveNF: '', cosmosId: '999',
        produtoComProblema: 'SKU-A', produtoReenviar: 'SKU-A - 2', loteProduto: '', problemaProduto: 'Extravio',
        transportadoraOriginal: transportadora, transportadoraReenvio: transportadora, devolucao: 'Não', ticketTransportadora: '',
        statusPedido: 'Extraviado', ReenvioCompleto: 'Sim', valorReenvio: '150,00',
        status: 'Realizado', codNfd: 'Pendente', automacao: 'Automação', erp: '',
        comentarios: 'relato da cliente',
        apiData: apiData(carrierId, servico),
    };
}

const DIASLOG_STANDARD = () => submissao('DiasLog Standard', 37, 'EXPRESSO_DIASLOG_STANDARD');
const LOGGI = () => submissao('Loggi', 21, 'EXPRESSO_LOGGI_STANDARD');

const CORPO = {
    brand: 'lescent',
    handledBy: 'Bot',
    sourceChannel: 'CHAT_ATENDIMENTO',
    supportTicketId: 'TKT-1',
    order: { ecommerceOrderId: 'SH220183LC' },
    reshipment: { isFullReshipment: true, reason: 'Extravio', carrier: { name: 'Diaslog' } },
};

function post(corpo: unknown = CORPO) {
    return POST(createRequest(URL_BOT, { method: 'POST', body: corpo, headers: { 'x-bot-secret': BOT_SECRET } }));
}

// ─── A Intelipost falsa ──────────────────────────────────────────────

type Resposta = { status: number; corpo: unknown };
const atende = (id: number, preco: number, prazo: number): Resposta => ({
    status: 200,
    corpo: { content: { delivery_options: [{ delivery_method_id: id, provider_shipping_cost: preco, delivery_estimate_business_days: prazo }] } },
});
const NAO_ATENDE: Resposta = { status: 400, corpo: { messages: [{ key: 'quote.no.delivery.options', text: 'Sem opções de entrega viável' }] } };
const SEM_ESCRITA: Resposta = { status: 403, corpo: { error: 'write_not_allowed' } };

interface Falsa {
    perguntas: number[];
    corpos: Array<Record<string, any>>;
    autorizacoes: string[];
    infos: number;
}

/**
 * Instala a Intelipost (e, com `remessa`, o Data Mart) no fetch. O resto do mundo responde 404. `cadastro` troca o da
 * conta (o padrão é o de 04/12/2026).
 */
function intelipost(
    responder: (id: number) => Resposta,
    opcoes: { remessa?: unknown[]; cadastro?: Array<{ id: number; name: string }> } = {},
): Falsa {
    const f: Falsa = { perguntas: [], corpos: [], autorizacoes: [], infos: 0 };
    const json = (status: number, corpo: unknown) =>
        new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
        const url = String(entrada instanceof Request ? entrada.url : entrada);
        const auth = new Headers(init?.headers).get('authorization');
        if (url === `${INTELIPOST}/info`) {
            f.infos++;
            f.autorizacoes.push(auth || '');
            return json(200, { status: 'OK', content: { delivery_methods: opcoes.cadastro ?? CADASTRO } });
        }
        if (url === `${INTELIPOST}/quote_by_product`) {
            const corpo = JSON.parse(String(init?.body));
            const id = corpo.additional_information.delivery_method_ids[0];
            f.perguntas.push(id);
            f.corpos.push(corpo);
            f.autorizacoes.push(auth || '');
            const r = responder(id);
            return json(r.status, r.corpo);
        }
        if (url === `${METABASE}/api/dataset` && opcoes.remessa) {
            return json(202, { status: 'completed', data: { rows: [opcoes.remessa] } });
        }
        return json(404, { error: 'not_found' });
    }));
    return f;
}

/** Tudo o que foi ao console, numa string só: a chave e o CEP inteiro nunca podem estar aqui. */
function oQueFoiAoLog(): string {
    const espias = [console.log, console.warn, console.error, console.info] as unknown as Array<{ mock?: { calls: unknown[][] } }>;
    return espias.flatMap(e => e.mock?.calls ?? []).map(args => args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');
}

function linhaDaCotacao(): string {
    return oQueFoiAoLog().split('\n').find(l => l.startsWith('[Cotação no bot]')) ?? '';
}

function postado() {
    expect(mPost).toHaveBeenCalledTimes(1);
    return mPost.mock.calls[0][0];
}

// ─── Suíte ───────────────────────────────────────────────────────────

describe('POST /api/reenvio/bot — a cotação na Intelipost (COTACAO_NO_BOT)', () => {
    beforeEach(() => {
        vi.stubEnv('TIMEOUT', '10000');
        vi.stubEnv('BOT_RESEND_SECRET', BOT_SECRET);
        vi.stubEnv('BOT_RESEND_EXECUTE', undefined as unknown as string);
        vi.stubEnv('INTELIPOST_GATEWAY_URL', GATEWAY);
        vi.stubEnv('INTELIPOST_GATEWAY_KEY', CHAVE);
        vi.stubEnv('INTELIPOST_COTACAO_KEY', undefined as unknown as string);
        vi.stubEnv('COTACAO_NO_BOT', 'ligado');
        for (const metodo of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, metodo).mockImplementation(() => {});
        retirarPendentes();

        mToken.mockReset().mockResolvedValue(SERVICE_TOKEN);
        mFetchOrder.mockReset().mockResolvedValue(ORDER);
        mBuild.mockReset().mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_STANDARD(), shouldSend: true });
        mPost.mockReset().mockResolvedValue({ body: { code: 'SUCCESS', message: 'reenvio executado', sentToAPI: true }, status: 200 });
        mAlert.mockClear();
    });

    afterEach(async () => {
        await tarefasPendentes();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('a original atende: executa por ela, e ela é a primeira perguntada, com a chave no Bearer', async () => {
        const f = intelipost(id => (id === 4682 ? atende(4682, 18, 5) : atende(id, 9, 3)));
        const res = await post();

        expect(res.status).toBe(200);
        expect(f.infos).toBe(1);
        expect(f.perguntas[0]).toBe(4682);
        expect([...f.perguntas].sort()).toEqual(CADASTRO.map(m => m.id).sort());
        expect(f.autorizacoes.every(a => a === `Bearer ${CHAVE}`)).toBe(true);
        const arg = postado();
        expect(arg.token).toBe(SERVICE_TOKEN);
        expect(arg.data.apiData).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
        expect(arg.data.comentarios).toBe('relato da cliente');
        expect(linhaDaCotacao()).toContain('original DiasLog Standard atende');
    });

    it('a original não atende e outras atendem: troca pela de menor custo, com a anotação e a coluna', async () => {
        intelipost(id => (id === 17867 ? atende(17867, 11, 6) : id === 2 ? atende(2, 32, 2) : NAO_ATENDE));
        const res = await post();

        expect(res.status).toBe(200);
        const arg = postado();
        expect(arg.token).toBe(SERVICE_TOKEN);
        expect(arg.data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
        expect(arg.data.transportadoraReenvio).toBe('J&T Express');
        expect(arg.data.comentarios).toBe('relato da cliente | [CXHub] Original DiasLog Standard não atende o CEP 01310-xxx na '
            + 'Intelipost; reenvio por J&T Express (cotação: R$ 11,00, 6 dias úteis)');
        expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'ok' }));
        // A troca volta na resposta de verdade (pedido do extravios-gobeaute, 08/12): a transportadora que saiu e o porquê.
        expect((await res.json()).cotacao).toMatchObject({
            modo: 'ligado', decisao: 'troca', original: 'DiasLog Standard', transportadora: 'J&T Express', porque: 'nao_atende',
        });
    });

    it('nenhuma atende: registra sem automação, com o motivo na linha e sem aviso ao time', async () => {
        intelipost(() => NAO_ATENDE);
        const res = await post();

        expect(res.status).toBe(200);
        const arg = postado();
        expect(arg.data.apiData).toBeUndefined();
        expect(arg.data.automacao).toBe('');
        expect(arg.token).toBeUndefined();
        expect(arg.data.comentarios).toContain('[CXHub] Nenhuma transportadora atende o CEP na Intelipost — registrado sem automação');
        expect(arg.data.comentarios).toContain('CEP 01310-xxx; original DiasLog Standard não atende; não atendem:');
        const corpo = await res.json();
        expect(corpo.reason).toBe('CARRIER_NO_COVERAGE');
        expect(corpo.cotacao).toMatchObject({ decisao: 'nenhuma_atende', original: 'DiasLog Standard' });
        expect(mAlert).not.toHaveBeenCalled();
    });

    it('nenhuma atende com retryNoCoverage: nada gravado, CARRIER_NO_COVERAGE com o motivo e a cotação, sem aviso', async () => {
        intelipost(() => NAO_ATENDE);
        const res = await post({ ...CORPO, retryNoCoverage: true });

        expect(res.status).toBe(200);
        expect(mPost).not.toHaveBeenCalled();
        const corpo = await res.json();
        expect(corpo).toMatchObject({ code: 'CARRIER_NO_COVERAGE', reason: 'CARRIER_NO_COVERAGE', sentToAPI: false });
        expect(corpo.message).toContain('nada foi registrado');
        expect(corpo.message).toContain('CEP 01310-xxx; original DiasLog Standard não atende');
        expect(corpo.cotacao).toMatchObject({ decisao: 'nenhuma_atende' });
        expect(JSON.stringify(corpo)).not.toContain('01310-100');
        expect(mAlert).not.toHaveBeenCalled();

        // Só o `true` de verdade: a string registra sem automação, como sem o campo.
        await post({ ...CORPO, retryNoCoverage: 'true' });
        expect(postado().data.apiData).toBeUndefined();
    });

    it('sem resposta (a chave sem escrita): 424, nada gravado, aviso ao time e a saúde em erro', async () => {
        const f = intelipost(() => SEM_ESCRITA);
        const res = await post();

        expect(res.status).toBe(424);
        const corpo = await res.json();
        expect(corpo).toMatchObject({ code: 'CARRIER_QUOTE_UNAVAILABLE', reason: 'CARRIER_QUOTE_UNAVAILABLE', sentToAPI: false });
        // A decisão vem também fora do modo de teste, sem o CEP inteiro nem a chave.
        expect(corpo.cotacao).toMatchObject({ modo: 'ligado', decisao: 'sem_resposta', original: 'DiasLog Standard' });
        expect(JSON.stringify(corpo)).not.toContain('01310-100');
        expect(JSON.stringify(corpo)).not.toContain(CHAVE);
        expect(mPost).not.toHaveBeenCalled();
        // A chave recusada vale para todas: depois das 4 que já estavam abertas (a concorrência), ninguém mais é perguntado.
        expect(f.perguntas[0]).toBe(4682);
        expect(f.perguntas).toHaveLength(4);
        expect(mAlert).toHaveBeenCalledTimes(1);
        expect(mAlert.mock.calls[0][0]).toMatchObject({ reason: 'CARRIER_QUOTE_UNAVAILABLE', detalhe: expect.stringContaining('write_not_allowed') });
        expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'erro' }));
    });

    it('a original Loggi está fora do cadastro: não é perguntada e o reenvio troca', async () => {
        mBuild.mockReturnValue({ brand: 'lescent', submissionData: LOGGI(), shouldSend: true });
        const f = intelipost(id => (id === 4682 ? atende(4682, 14, 5) : id === 17867 ? atende(17867, 16, 4) : NAO_ATENDE));
        await post();

        expect(f.perguntas).not.toContain(264);
        const arg = postado();
        expect(arg.data.apiData).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
        expect(arg.data.comentarios).toContain('Original Loggi não atende o CEP 01310-xxx na Intelipost (fora do cadastro da conta); '
            + 'reenvio por DiasLog Standard');
    });

    it('a original DiasLog Standard pergunta pelo serviço exato (4682), não pela DiasLog SP', async () => {
        const f = intelipost(id => atende(id, 10, 5));
        await post();
        expect(f.perguntas[0]).toBe(4682);
        expect(f.perguntas).not.toContain(21196);
    });

    it('o corpo da pergunta: origem, peso e canal da remessa no Data Mart; sem ela, o CD do pedido e 1 kg', async () => {
        vi.stubEnv('METABASE_URL', METABASE);
        vi.stubEnv('METABASE_API_KEY', 'chave-ficticia-do-metabase');
        vi.stubEnv('METABASE_DATABASE_ID', '43');
        const comRemessa = intelipost(id => atende(id, 10, 5), { remessa: [0.6, 150, '21535501', 'LESCENT-RJ'] });
        await post();
        expect(comRemessa.corpos[0]).toMatchObject({
            origin_zip_code: '21535-501',
            destination_zip_code: '01310-100',
            additional_information: { delivery_method_ids: [4682], sales_channel: 'LESCENT-RJ' },
            products: [{ sku_id: 'SKU-A', quantity: 2, weight: 0.3, cost_of_goods: 75 }],
        });

        mPost.mockClear();
        const semRemessa = intelipost(id => atende(id, 10, 5));
        await post();
        expect(semRemessa.corpos[0]).toMatchObject({ origin_zip_code: '29170-740', products: [{ weight: 0.5 }] });
        expect(semRemessa.corpos[0].additional_information).toEqual({ delivery_method_ids: [4682] });
    });

    it('o log tem uma linha por cotação, sem o CEP inteiro e sem a chave', async () => {
        intelipost(id => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE));
        await post();

        const linhas = oQueFoiAoLog().split('\n').filter(l => l.startsWith('[Cotação no bot]'));
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toContain('lescent SH220183LC (ligado): original DiasLog Standard não atende');
        expect(linhas[0]).toContain('troca por J&T Express (R$ 11,00, 6 dias úteis); CEP 01310-xxx');
        const log = oQueFoiAoLog();
        expect(log).not.toContain('01310-100');
        expect(log).not.toContain('01310100');
        expect(log).not.toContain(CHAVE);
    });

    describe('simular', () => {
        beforeEach(() => vi.stubEnv('COTACAO_NO_BOT', 'simular'));

        it('cota depois da resposta e só registra no log o que faria: o reenvio sai pela original', async () => {
            const f = intelipost(id => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE));
            const res = await post();

            expect(res.status).toBe(200);
            expect((await res.json()).cotacao).toBeUndefined();
            const arg = postado();
            expect(arg.data.apiData).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
            expect(arg.data.comentarios).toBe('relato da cliente');
            await tarefasPendentes();
            expect(f.perguntas.length).toBe(CADASTRO.length);
            expect(linhaDaCotacao()).toContain('(simular): original DiasLog Standard não atende');
            expect(linhaDaCotacao()).toContain('faria: troca por J&T Express');
            expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'ok' }));
        });

        it('sem resposta não recusa nada: o reenvio segue pela original', async () => {
            intelipost(() => SEM_ESCRITA);
            const res = await post();
            expect(res.status).toBe(200);
            expect(postado().data.apiData).toMatchObject({ carrierId: 37 });
            await tarefasPendentes();
            expect(linhaDaCotacao()).toContain('faria: sem resposta');
            expect(mAlert).not.toHaveBeenCalled();
        });

        it('no modo de teste, cota antes e devolve a decisão no apiPreview.cotacao, sem aplicar', async () => {
            mPost.mockResolvedValue({ body: { code: 'SUCCESS_TEST_MODE', message: 'teste', sentToAPI: false }, status: 200 });
            intelipost(id => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE));
            const res = await post({ ...CORPO, testMode: true });

            const corpo = await res.json();
            expect(corpo.apiPreview).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
            expect(corpo.apiPreview.cotacao).toMatchObject({
                modo: 'simular', decisao: 'troca', original: 'DiasLog Standard', transportadora: 'J&T Express', porque: 'nao_atende',
                atendem: [{ nome: 'J&T Express', preco: 11, prazoDias: 6 }],
            });
            expect(corpo.cotacao).toEqual(corpo.apiPreview.cotacao);
            expect(JSON.stringify(corpo)).not.toContain(CHAVE);
            // O ensaio não conta na saúde.
            expect(retirarPendentes().filter(o => o.componente === 'cotacao_bot')).toEqual([]);
        });
    });

    it('ligado no modo de teste: aplica a troca e a mostra no apiPreview', async () => {
        mPost.mockResolvedValue({ body: { code: 'SUCCESS_TEST_MODE', message: 'teste', sentToAPI: false }, status: 200 });
        intelipost(id => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE));
        const corpo = await (await post({ ...CORPO, testMode: true })).json();
        expect(corpo.apiPreview).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
        expect(corpo.apiPreview.cotacao).toMatchObject({ modo: 'ligado', decisao: 'troca' });
        // No ensaio, a decisão vem nos dois lugares.
        expect(corpo.cotacao).toEqual(corpo.apiPreview.cotacao);
    });

    it('o ERP recusa depois da troca: o registro sem automação também traz a cotação', async () => {
        mPost
            .mockResolvedValueOnce({ body: { code: 'API_ERROR', message: 'transportadora inválida', sentToAPI: false }, status: 200 })
            .mockResolvedValueOnce({ body: { code: 'SUCCESS_SHEETS_ONLY', message: 'registrado', sentToAPI: false }, status: 200 });
        intelipost(id => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE));
        const corpo = await (await post()).json();

        expect(mPost).toHaveBeenCalledTimes(2);
        expect(mPost.mock.calls[1][0].data.apiData).toBeUndefined();
        expect(corpo.reason).toBe('ERP_REFUSED');
        expect(corpo.cotacao).toMatchObject({ modo: 'ligado', decisao: 'troca', transportadora: 'J&T Express' });
    });

    it('ligado no modo de teste, sem resposta: o 424 traz a cotação', async () => {
        intelipost(() => SEM_ESCRITA);
        const res = await post({ ...CORPO, testMode: true });
        expect(res.status).toBe(424);
        expect((await res.json()).cotacao).toMatchObject({ decisao: 'sem_resposta', semResposta: expect.arrayContaining(['DiasLog Standard']) });
    });

    it('desligado (o secret ausente ou com outro valor): nenhuma chamada à Intelipost, e o reenvio segue como antes', async () => {
        for (const valor of [undefined, 'on']) {
            vi.stubEnv('COTACAO_NO_BOT', valor as unknown as string);
            mPost.mockClear();
            const f = intelipost(() => SEM_ESCRITA);
            const res = await post();
            expect(res.status).toBe(200);
            expect(f.infos + f.perguntas.length).toBe(0);
            expect(postado().data.apiData).toMatchObject({ carrierId: 37 });
        }
    });

    it('sem a chave do gateway: ligado vira sem resposta (424), sem chamar ninguém', async () => {
        vi.stubEnv('INTELIPOST_GATEWAY_KEY', undefined as unknown as string);
        const f = intelipost(() => NAO_ATENDE);
        const res = await post();
        expect(res.status).toBe(424);
        expect(f.infos).toBe(0);
        expect(mAlert.mock.calls[0][0]).toMatchObject({ detalhe: 'sem a INTELIPOST_GATEWAY_KEY' });
    });

    // 2026-12-08: a DiasLog SP (21196) está desativada (CD SP fechado em 03/2026). Os testes usam um cadastro COM ela e uma
    // resposta em que ela atende e é a mais barata: até a v38, a original cadastrada que atende ficava, e o reenvio saía por
    // ela. Agora ela conta como "não atende", nunca é perguntada nem escolhida.
    describe('a DiasLog SP desativada', () => {
        const COM_A_SP = [...CADASTRO, { id: 21196, name: 'DiasLog SP' }];
        const SP_MAIS_BARATA = (id: number) => (id === 21196 ? atende(21196, 5, 3) : id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE);
        const DIASLOG_SP = () => submissao('Diaslog', 31, 'EXPRESSO_DIASLOG_SP');

        function linhaDoServicoDesativado(): string {
            return oQueFoiAoLog().split('\n').find(l => l.startsWith('[Serviço desativado]')) ?? '';
        }

        it('o nome "Diaslog" (a chave da SP): troca pela de menor custo, sem perguntar pela SP, com o porquê na linha', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_SP(), shouldSend: true });
            const f = intelipost(SP_MAIS_BARATA, { cadastro: COM_A_SP });
            const res = await post();

            expect(res.status).toBe(200);
            expect(f.perguntas).not.toContain(21196);
            const arg = postado();
            expect(arg.data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(arg.data.transportadoraReenvio).toBe('J&T Express');
            expect(arg.data.comentarios).toBe('relato da cliente | [CXHub] Original Diaslog: DiasLog SP desativada (CD SP fechado '
                + 'em 03/2026); reenvio por J&T Express (cotação: R$ 11,00, 6 dias úteis)');
            expect(linhaDaCotacao()).toContain('original Diaslog desativada (não perguntada)');
            expect(linhaDoServicoDesativado()).toBe('[Serviço desativado] lescent SH220183LC: EXPRESSO_DIASLOG_SP barrado → '
                + 'troca por J&T Express (R$ 11,00, 6 dias úteis) (cotação)');
            expect(oQueFoiAoLog()).not.toContain('01310-100');
        });

        it('o pedido NORMAL_DIASLOG_SP (o par cru do pedido): troca também, nunca a SP', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: submissao('Dias Log SP', 30, 'NORMAL_DIASLOG_SP'), shouldSend: true });
            const f = intelipost(SP_MAIS_BARATA, { cadastro: COM_A_SP });
            await post();

            expect(f.perguntas).not.toContain(21196);
            expect(postado().data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(linhaDoServicoDesativado()).toContain('NORMAL_DIASLOG_SP barrado → troca por J&T Express');
        });

        it('nenhuma outra atende: registro sem automação, e o motivo diz que a original está desativada', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_SP(), shouldSend: true });
            intelipost(id => (id === 21196 ? atende(21196, 5, 3) : NAO_ATENDE), { cadastro: COM_A_SP });
            const res = await post();

            const arg = postado();
            expect(arg.data.apiData).toBeUndefined();
            expect(arg.data.comentarios).toContain('original Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026)');
            expect((await res.json()).reason).toBe('CARRIER_NO_COVERAGE');
            expect(linhaDoServicoDesativado()).toContain('→ nenhuma atende o CEP: registro sem automação (cotação)');
            expect(mAlert).not.toHaveBeenCalled();
        });

        it('a prévia diz o porquê: desativada', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_SP(), shouldSend: true });
            mPost.mockResolvedValue({ body: { code: 'SUCCESS_TEST_MODE', message: 'teste', sentToAPI: false }, status: 200 });
            intelipost(SP_MAIS_BARATA, { cadastro: COM_A_SP });
            const corpo = await (await post({ ...CORPO, testMode: true })).json();

            expect(corpo.apiPreview).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(corpo.apiPreview.cotacao).toMatchObject({ decisao: 'troca', original: 'Diaslog', transportadora: 'J&T Express', porque: 'desativada' });
            expect(linhaDoServicoDesativado()).toContain('(ensaio)');
        });
    });
});
