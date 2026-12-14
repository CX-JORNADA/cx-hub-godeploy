import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../app/api/reenvio/bot/route';
import { createRequest } from '../helpers/api-test-utils';
import { createNormalizedOrder, createNormalizedProduct } from '../helpers/factories';
import { tarefasPendentes } from '../../../api/next-server';
import { retirarPendentes } from '../../../api/saude/registro';
import type { ResendSubmissionData } from '@modules/reenvios/types';

/**
 * A cotação do frete no reenvio do bot (`COTACAO_NO_BOT`; pela API de cotação do site desde 2026-12-10), pela rota
 * inteira, com o site falso no fetch: uma pergunta por reenvio (`POST {API}/{marca}`). O Cosmos, a montagem e a postagem
 * são falsos, como nos outros testes do bot: o que está sob teste é a decisão da rota.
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
const CHAVE = 'chave-ficticia-da-cotacao';
const SITE = 'https://cotacao.gobeaute.com.br/api/v1/quote';
const METABASE = 'https://metabase.exemplo.test';
const CEP = '01310-100';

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
        timestamp: '10/12/2026 10:00:00', dataSolicitacao: '10/12/2026', data_criacao: '01/12/2026',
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
const SEDEX = () => submissao('Sedex', 27, 'EXPRESSO_CORREIOS_SEDEX');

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

// ─── O site falso ────────────────────────────────────────────────────

type Resposta = { status: number; corpo: unknown };
const q = (service_code: string, service: string, price: number, days: number) =>
    ({ service_code, name: service_code.startsWith('EXPRESSO_') ? 'Expresso' : 'Normal', service, price, days, quote_id: 1 });
const quotes = (...lista: unknown[]): Resposta => ({ status: 200, corpo: { quotes: lista } });

/** A DiasLog Standard (a original) vem na resposta, com a J&T mais barata. */
const ORIGINAL_ATENDE = quotes(q('NORMAL_DIASLOG_STANDARD', 'DiasLog Standard', 12.9, 5), q('NORMAL_J&T', 'J&T', 6.9, 3));
/** A original fora da resposta: a J&T (a mais barata) é a troca. */
const TROCA_PELA_JT = quotes(q('NORMAL_J&T', 'J&T', 6.9, 3), q('EXPRESSO_ANJUN_EXPRESS', 'Anjun Express', 19.9, 1));
const NENHUMA = quotes();
const CHAVE_RECUSADA: Resposta = { status: 401, corpo: { message: 'invalid api key' } };
const FORA: Resposta = { status: 503, corpo: { error: 'indisponivel' } };

interface Falsa {
    urls: string[];
    corpos: Array<Record<string, any>>;
    chaves: string[];
}

/** Instala o site (e, com `remessa`, o Data Mart) no fetch. O resto do mundo responde 404. */
function siteFalso(responder: (chamada: number) => Resposta, opcoes: { remessa?: unknown[] } = {}): Falsa {
    const f: Falsa = { urls: [], corpos: [], chaves: [] };
    const json = (status: number, corpo: unknown) =>
        new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
        const url = String(entrada instanceof Request ? entrada.url : entrada);
        if (url.startsWith(`${SITE}/`)) {
            f.urls.push(url);
            f.corpos.push(JSON.parse(String(init?.body)));
            f.chaves.push(new Headers(init?.headers).get('x-api-key') || '');
            const r = responder(f.urls.length);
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

describe('POST /api/reenvio/bot — a cotação do site (COTACAO_NO_BOT)', () => {
    beforeEach(() => {
        vi.stubEnv('TIMEOUT', '10000');
        vi.stubEnv('BOT_RESEND_SECRET', BOT_SECRET);
        vi.stubEnv('BOT_RESEND_EXECUTE', undefined as unknown as string);
        vi.stubEnv('COTACAO_GOBEAUTE_API_KEY', CHAVE);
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

    it('a original veio na resposta: executa por ela, numa pergunta só, com a chave no x-api-key', async () => {
        const f = siteFalso(() => ORIGINAL_ATENDE);
        const res = await post();

        expect(res.status).toBe(200);
        expect(f.urls).toEqual([`${SITE}/lescent`]);
        expect(f.chaves).toEqual([CHAVE]);
        const arg = postado();
        expect(arg.token).toBe(SERVICE_TOKEN);
        expect(arg.data.apiData).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
        expect(arg.data.comentarios).toBe('relato da cliente');
        expect(linhaDaCotacao()).toContain('original DiasLog Standard atende; fonte site; 2 opções do site');
    });

    it('a original fora da resposta: troca pela de menor frete, com a anotação e a coluna', async () => {
        siteFalso(() => TROCA_PELA_JT);
        const res = await post();

        expect(res.status).toBe(200);
        const arg = postado();
        expect(arg.token).toBe(SERVICE_TOKEN);
        expect(arg.data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
        expect(arg.data.transportadoraReenvio).toBe('J&T Express');
        expect(arg.data.comentarios).toBe('relato da cliente | [CXHub] Original DiasLog Standard não atende o CEP 01310-xxx na '
            + 'cotação do site; reenvio por J&T Express (cotação: frete R$ 6,90, 3 dias)');
        expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'ok' }));
        // A troca volta na resposta de verdade (pedido do extravios-gobeaute, 08/12): a transportadora que saiu e o porquê.
        expect((await res.json()).cotacao).toMatchObject({
            modo: 'ligado', decisao: 'troca', original: 'DiasLog Standard', transportadora: 'J&T Express', porque: 'nao_atende', fonte: 'site',
        });
    });

    it('a original dos Correios (Sedex): segue por ela sem perguntar ao site', async () => {
        mBuild.mockReturnValue({ brand: 'lescent', submissionData: SEDEX(), shouldSend: true });
        const f = siteFalso(() => TROCA_PELA_JT);
        const res = await post();

        expect(f.urls).toEqual([]);
        expect(postado().data.apiData).toMatchObject({ carrierId: 27, carrierServiceName: 'EXPRESSO_CORREIOS_SEDEX' });
        expect((await res.json()).cotacao).toMatchObject({ decisao: 'original_atende', fonte: 'correios', atendem: [] });
        expect(linhaDaCotacao()).toContain('original Sedex dos Correios (fica sem cotar); fonte correios; segue com a original');
    });

    it('nenhuma opção: registra sem automação, com o motivo na linha e sem aviso ao time', async () => {
        siteFalso(() => NENHUMA);
        const res = await post();

        expect(res.status).toBe(200);
        const arg = postado();
        expect(arg.data.apiData).toBeUndefined();
        expect(arg.data.automacao).toBe('');
        expect(arg.token).toBeUndefined();
        expect(arg.data.comentarios).toContain('[CXHub] Nenhuma transportadora atende o CEP na cotação do site — registrado sem automação');
        expect(arg.data.comentarios).toContain('CEP 01310-xxx; original DiasLog Standard fora da cotação; o site não trouxe nenhuma opção');
        const corpo = await res.json();
        expect(corpo.reason).toBe('CARRIER_NO_COVERAGE');
        expect(corpo.cotacao).toMatchObject({ decisao: 'nenhuma_atende', original: 'DiasLog Standard' });
        expect(mAlert).not.toHaveBeenCalled();
    });

    it('só opções fora do mapa da marca: nenhuma atende, com os nomes delas', async () => {
        siteFalso(() => quotes(q('NORMAL_RODONAVES', 'Rodonaves', 15.9, 7)));
        await post();
        expect(postado().data.comentarios).toContain('o site trouxe só transportadoras sem cadastro no mapa do CX Hub: Rodonaves');
    });

    it('nenhuma com retryNoCoverage: nada gravado, CARRIER_NO_COVERAGE com o motivo e a cotação, sem aviso', async () => {
        siteFalso(() => NENHUMA);
        const res = await post({ ...CORPO, retryNoCoverage: true });

        expect(res.status).toBe(200);
        expect(mPost).not.toHaveBeenCalled();
        const corpo = await res.json();
        expect(corpo).toMatchObject({ code: 'CARRIER_NO_COVERAGE', reason: 'CARRIER_NO_COVERAGE', sentToAPI: false });
        expect(corpo.message).toContain('nada foi registrado');
        expect(corpo.message).toContain('CEP 01310-xxx; original DiasLog Standard fora da cotação');
        expect(corpo.cotacao).toMatchObject({ decisao: 'nenhuma_atende' });
        expect(JSON.stringify(corpo)).not.toContain('01310-100');
        expect(mAlert).not.toHaveBeenCalled();

        // Só o `true` de verdade: a string registra sem automação, como sem o campo.
        await post({ ...CORPO, retryNoCoverage: 'true' });
        expect(postado().data.apiData).toBeUndefined();
    });

    it('a chave recusada: 424, nada gravado, uma pergunta só, aviso ao time e a saúde em erro', async () => {
        const f = siteFalso(() => CHAVE_RECUSADA);
        const res = await post();

        expect(res.status).toBe(424);
        const corpo = await res.json();
        expect(corpo).toMatchObject({ code: 'CARRIER_QUOTE_UNAVAILABLE', reason: 'CARRIER_QUOTE_UNAVAILABLE', sentToAPI: false });
        expect(corpo.message).toContain('site da Gobeaute');
        // A decisão vem também fora do modo de teste, sem o CEP inteiro nem a chave.
        expect(corpo.cotacao).toMatchObject({ modo: 'ligado', decisao: 'sem_resposta', original: 'DiasLog Standard', fonte: 'nenhuma' });
        expect(JSON.stringify(corpo)).not.toContain('01310-100');
        expect(JSON.stringify(corpo)).not.toContain(CHAVE);
        expect(mPost).not.toHaveBeenCalled();
        expect(f.urls).toHaveLength(1);
        expect(mAlert).toHaveBeenCalledTimes(1);
        expect(mAlert.mock.calls[0][0]).toMatchObject({ reason: 'CARRIER_QUOTE_UNAVAILABLE', detalhe: expect.stringContaining('invalid api key') });
        expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'erro' }));
    });

    it('o site fora uma vez: a nova tentativa responde e o reenvio sai', async () => {
        const f = siteFalso(n => (n === 1 ? FORA : TROCA_PELA_JT));
        const res = await post();
        expect(res.status).toBe(200);
        expect(f.urls).toHaveLength(2);
        expect(postado().data.apiData).toMatchObject({ carrierId: 29 });
    });

    it('o site fora duas vezes: 424', async () => {
        const f = siteFalso(() => FORA);
        const res = await post();
        expect(res.status).toBe(424);
        expect(f.urls).toHaveLength(2);
        expect(mAlert.mock.calls[0][0]).toMatchObject({ detalhe: 'a cotação do site não respondeu (indisponivel)' });
    });

    it('o corpo da pergunta: o CEP e os SKUs com o peso da remessa no Data Mart; sem ela, 1 kg', async () => {
        vi.stubEnv('METABASE_URL', METABASE);
        vi.stubEnv('METABASE_API_KEY', 'chave-ficticia-do-metabase');
        vi.stubEnv('METABASE_DATABASE_ID', '43');
        const comRemessa = siteFalso(() => ORIGINAL_ATENDE, { remessa: [0.6, 150] });
        await post();
        expect(comRemessa.corpos[0]).toEqual({
            zipcode: '01310-100',
            skus: [{ sku: 'SKU-A', weight: 0.3, price: 75, quantity: 2, width: 15, height: 15, length: 15 }],
            cart: { promocode: null },
        });

        mPost.mockClear();
        const semRemessa = siteFalso(() => ORIGINAL_ATENDE);
        await post();
        expect(semRemessa.corpos[0]).toMatchObject({ skus: [{ weight: 0.5 }] });
    });

    it('o log tem uma linha por cotação, sem o CEP inteiro e sem a chave', async () => {
        siteFalso(() => TROCA_PELA_JT);
        await post();

        const linhas = oQueFoiAoLog().split('\n').filter(l => l.startsWith('[Cotação no bot]'));
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toContain('lescent SH220183LC (ligado): original DiasLog Standard fora da cotação; fonte site; 2 opções do site '
            + '(J&T Normal frete R$ 6,90, 3 dias; Anjun Express Expresso frete R$ 19,90, 1 dia)');
        expect(linhas[0]).toContain('troca por J&T Express (frete R$ 6,90, 3 dias); CEP 01310-xxx; peso de 1 kg');
        const log = oQueFoiAoLog();
        expect(log).not.toContain('01310-100');
        expect(log).not.toContain('01310100');
        expect(log).not.toContain(CHAVE);
    });

    describe('simular', () => {
        beforeEach(() => vi.stubEnv('COTACAO_NO_BOT', 'simular'));

        it('cota depois da resposta e só registra no log o que faria: o reenvio sai pela original', async () => {
            const f = siteFalso(() => TROCA_PELA_JT);
            const res = await post();

            expect(res.status).toBe(200);
            expect((await res.json()).cotacao).toBeUndefined();
            const arg = postado();
            expect(arg.data.apiData).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
            expect(arg.data.comentarios).toBe('relato da cliente');
            await tarefasPendentes();
            expect(f.urls).toHaveLength(1);
            expect(linhaDaCotacao()).toContain('(simular): original DiasLog Standard fora da cotação');
            expect(linhaDaCotacao()).toContain('faria: troca por J&T Express');
            expect(retirarPendentes()).toContainEqual(expect.objectContaining({ componente: 'cotacao_bot', resultado: 'ok' }));
        });

        it('sem resposta não recusa nada: o reenvio segue pela original', async () => {
            siteFalso(() => CHAVE_RECUSADA);
            const res = await post();
            expect(res.status).toBe(200);
            expect(postado().data.apiData).toMatchObject({ carrierId: 37 });
            await tarefasPendentes();
            expect(linhaDaCotacao()).toContain('faria: sem resposta');
            expect(mAlert).not.toHaveBeenCalled();
        });

        it('no modo de teste, cota antes e devolve a decisão no apiPreview.cotacao, sem aplicar', async () => {
            mPost.mockResolvedValue({ body: { code: 'SUCCESS_TEST_MODE', message: 'teste', sentToAPI: false }, status: 200 });
            siteFalso(() => TROCA_PELA_JT);
            const res = await post({ ...CORPO, testMode: true });

            const corpo = await res.json();
            expect(corpo.apiPreview).toMatchObject({ carrierId: 37, carrierServiceName: 'EXPRESSO_DIASLOG_STANDARD' });
            expect(corpo.apiPreview.cotacao).toEqual({
                modo: 'simular', decisao: 'troca', original: 'DiasLog Standard', transportadora: 'J&T Express', porque: 'nao_atende',
                fonte: 'site',
                atendem: [
                    { nome: 'J&T', modalidade: 'Normal', preco: 6.9, prazoDias: 3 },
                    { nome: 'Anjun Express', modalidade: 'Expresso', preco: 19.9, prazoDias: 1 },
                ],
                pesoEstimado: true,
            });
            expect(corpo.cotacao).toEqual(corpo.apiPreview.cotacao);
            expect(JSON.stringify(corpo)).not.toContain(CHAVE);
            // O ensaio não conta na saúde.
            expect(retirarPendentes().filter(o => o.componente === 'cotacao_bot')).toEqual([]);
        });
    });

    it('ligado no modo de teste: aplica a troca e a mostra no apiPreview', async () => {
        mPost.mockResolvedValue({ body: { code: 'SUCCESS_TEST_MODE', message: 'teste', sentToAPI: false }, status: 200 });
        siteFalso(() => TROCA_PELA_JT);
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
        siteFalso(() => TROCA_PELA_JT);
        const corpo = await (await post()).json();

        expect(mPost).toHaveBeenCalledTimes(2);
        expect(mPost.mock.calls[1][0].data.apiData).toBeUndefined();
        expect(corpo.reason).toBe('ERP_REFUSED');
        expect(corpo.cotacao).toMatchObject({ modo: 'ligado', decisao: 'troca', transportadora: 'J&T Express' });
    });

    it('ligado no modo de teste, sem resposta: o 424 traz a cotação, com o motivo', async () => {
        siteFalso(() => CHAVE_RECUSADA);
        const res = await post({ ...CORPO, testMode: true });
        expect(res.status).toBe(424);
        expect((await res.json()).cotacao).toMatchObject({ decisao: 'sem_resposta', motivo: 'a cotação do site não respondeu (invalid api key)' });
    });

    it('desligado (o secret ausente ou com outro valor): nenhuma chamada ao site, e o reenvio segue como antes', async () => {
        for (const valor of [undefined, 'on']) {
            vi.stubEnv('COTACAO_NO_BOT', valor as unknown as string);
            mPost.mockClear();
            const f = siteFalso(() => CHAVE_RECUSADA);
            const res = await post();
            expect(res.status).toBe(200);
            expect(f.urls).toHaveLength(0);
            expect(postado().data.apiData).toMatchObject({ carrierId: 37 });
        }
    });

    it('sem a COTACAO_GOBEAUTE_API_KEY: ligado vira sem resposta (424), sem chamar ninguém', async () => {
        vi.stubEnv('COTACAO_GOBEAUTE_API_KEY', undefined as unknown as string);
        const f = siteFalso(() => TROCA_PELA_JT);
        const res = await post();
        expect(res.status).toBe(424);
        expect(f.urls).toHaveLength(0);
        expect(mAlert.mock.calls[0][0]).toMatchObject({ detalhe: 'sem a COTACAO_GOBEAUTE_API_KEY' });
    });

    // 2026-12-08: a DiasLog SP (21196) está desativada (CD SP fechado em 03/2026). Os testes usam uma resposta em que ela
    // vem e é a mais barata: ela nunca é escolhida, e a original desativada vai à troca.
    describe('a DiasLog SP desativada', () => {
        const SP_MAIS_BARATA = quotes(q('NORMAL_DIASLOG_SP', 'DiasLog SP', 5.9, 3), q('NORMAL_J&T', 'J&T', 11, 6));
        const DIASLOG_SP = () => submissao('Diaslog', 31, 'EXPRESSO_DIASLOG_SP');

        function linhaDoServicoDesativado(): string {
            return oQueFoiAoLog().split('\n').find(l => l.startsWith('[Serviço desativado]')) ?? '';
        }

        it('o nome "Diaslog" (a chave da SP): troca pela de menor frete, nunca pela SP, com o porquê na linha', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_SP(), shouldSend: true });
            siteFalso(() => SP_MAIS_BARATA);
            const res = await post();

            expect(res.status).toBe(200);
            const arg = postado();
            expect(arg.data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(arg.data.transportadoraReenvio).toBe('J&T Express');
            expect(arg.data.comentarios).toBe('relato da cliente | [CXHub] Original Diaslog: DiasLog SP desativada (CD SP fechado '
                + 'em 03/2026); reenvio por J&T Express (cotação: frete R$ 11,00, 6 dias)');
            expect(linhaDaCotacao()).toContain('original Diaslog desativada (nunca usada)');
            expect(linhaDoServicoDesativado()).toBe('[Serviço desativado] lescent SH220183LC: EXPRESSO_DIASLOG_SP barrado → '
                + 'troca por J&T (frete R$ 11,00, 6 dias) (cotação)');
            expect(oQueFoiAoLog()).not.toContain('01310-100');
        });

        it('o pedido NORMAL_DIASLOG_SP (o par cru do pedido): troca também, nunca a SP', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: submissao('Dias Log SP', 30, 'NORMAL_DIASLOG_SP'), shouldSend: true });
            siteFalso(() => SP_MAIS_BARATA);
            await post();

            expect(postado().data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(linhaDoServicoDesativado()).toContain('NORMAL_DIASLOG_SP barrado → troca por J&T');
        });

        it('nenhuma outra: registro sem automação, e o motivo diz que a original está desativada', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: DIASLOG_SP(), shouldSend: true });
            siteFalso(() => quotes(q('NORMAL_DIASLOG_SP', 'DiasLog SP', 5.9, 3)));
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
            siteFalso(() => SP_MAIS_BARATA);
            const corpo = await (await post({ ...CORPO, testMode: true })).json();

            expect(corpo.apiPreview).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(corpo.apiPreview.cotacao).toMatchObject({ decisao: 'troca', original: 'Diaslog', transportadora: 'J&T Express', porque: 'desativada' });
            expect(linhaDoServicoDesativado()).toContain('(ensaio)');
        });
    });

    // 2026-12-14: a Logan não coleta mais na Unilog (aviso do time de transportes). O site ainda pode trazê-la, e a mais
    // barata: ela nunca é a troca, e o pedido que foi por ela vai à troca.
    describe('a Logan desativada', () => {
        const LOGAN_MAIS_BARATA = quotes(q('NORMAL_LOGAN_EXPRESS', 'Logan Express', 5.9, 2), q('NORMAL_J&T', 'J&T', 11, 6));

        it('o pedido que foi pela Logan: troca pela de menor frete, nunca pela Logan, com o porquê na linha', async () => {
            mBuild.mockReturnValue({ brand: 'lescent', submissionData: submissao('Logan', 33, 'EXPRESSO_LOGAN_EXPRESS'), shouldSend: true });
            siteFalso(() => LOGAN_MAIS_BARATA);
            const res = await post();

            expect(res.status).toBe(200);
            const arg = postado();
            expect(arg.data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(arg.data.comentarios).toBe('relato da cliente | [CXHub] Original Logan: Logan desativada (não coleta mais na '
                + 'Unilog desde 14/12/2026); reenvio por J&T Express (cotação: frete R$ 11,00, 6 dias)');
            expect(oQueFoiAoLog()).toContain('[Serviço desativado] lescent SH220183LC: EXPRESSO_LOGAN_EXPRESS barrado → troca por J&T');
        });

        it('a original fora da resposta e a Logan a mais barata dela: a troca é a J&T', async () => {
            siteFalso(() => LOGAN_MAIS_BARATA);
            await post();

            expect(postado().data.apiData).toMatchObject({ carrierId: 29, carrierServiceName: 'EXPRESSO_J&T' });
            expect(linhaDaCotacao()).toContain('opções do site (J&T Normal frete R$ 11,00, 6 dias)');
            expect(linhaDaCotacao()).not.toContain('Logan');
        });
    });
});
