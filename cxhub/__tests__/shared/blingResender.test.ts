// O cliente do bling-resender (2026-12-08): a configuração lida a cada chamada, os cabeçalhos que ele exige, e cada
// resposta nos três desfechos (recusado, sem resposta, sucesso). O fetch é falso.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    acessoAoBlingResender,
    buscarNoBling,
    criarReenvioNoBling,
    emitirNfdNoBling,
    nfdQueNaoSai,
    situacaoDaNfd,
    type ChamadaAoBling,
} from '@shared/lib/bling/blingResender';

const BASE = 'https://bling-resender.exemplo';

function chamada(sobre: Partial<ChamadaAoBling> = {}): ChamadaAoBling {
    return {
        acesso: { ok: true, base: BASE, chave: 'chave-de-teste' },
        marca: 'denavita',
        emNomeDe: 'agente@exemplo.com',
        prazo: Date.now() + 30_000,
        ...sobre,
    };
}

function resposta(status: number, corpo: unknown): Response {
    return new Response(corpo === undefined ? 'não é json' : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
}

let fetchFalso: ReturnType<typeof vi.fn>;

beforeEach(() => {
    fetchFalso = vi.fn();
    vi.stubGlobal('fetch', fetchFalso);
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe('acessoAoBlingResender', () => {
    it('sem a URL, fora de https ou sem a chave, o serviço fica desligado com o motivo', () => {
        vi.stubEnv('BLING_RESENDER_URL', '');
        vi.stubEnv('BLING_RESENDER_API_KEY', 'k');
        expect(acessoAoBlingResender()).toEqual({ ok: false, motivo: 'BLING_RESENDER_URL ausente' });
        vi.stubEnv('BLING_RESENDER_URL', 'http://bling-resender.exemplo');
        expect(acessoAoBlingResender()).toEqual({ ok: false, motivo: 'BLING_RESENDER_URL fora de https' });
        vi.stubEnv('BLING_RESENDER_URL', BASE);
        vi.stubEnv('BLING_RESENDER_API_KEY', '  ');
        expect(acessoAoBlingResender()).toEqual({ ok: false, motivo: 'BLING_RESENDER_API_KEY ausente' });
    });

    it('com as duas, a base sem a barra do fim', () => {
        vi.stubEnv('BLING_RESENDER_URL', `${BASE}/`);
        vi.stubEnv('BLING_RESENDER_API_KEY', ' chave ');
        expect(acessoAoBlingResender()).toEqual({ ok: true, base: BASE, chave: 'chave' });
    });
});

describe('buscarNoBling', () => {
    it('manda a chave e o X-On-Behalf-Of, e lê a NFD e a contagem de reenvios', async () => {
        fetchFalso.mockResolvedValue(resposta(200, {
            returnInvoice: { returnInvoiceId: 7, blingNfeId: '987', situacao: 5 },
            reshipmentsCount: 1,
            customer: { name: 'não vai ao log' },
        }));

        const r = await buscarNoBling(chamada(), '6201234567890');

        expect(r).toEqual({ tipo: 'achado', nfd: { returnInvoiceId: 7, blingNfeId: '987', situacao: 5 }, reenvios: 1 });
        const [url, init] = fetchFalso.mock.calls[0];
        expect(url).toBe(`${BASE}/orders/search/denavita?numeroLoja=6201234567890`);
        expect(init.method).toBe('GET');
        expect(init.headers).toMatchObject({ Authorization: 'Bearer chave-de-teste', 'X-On-Behalf-Of': 'agente@exemplo.com' });
    });

    it('sem NFD é null; sem a contagem, vale como resposta ilegível (não dá para conferir um POST sem resposta)', async () => {
        fetchFalso.mockResolvedValueOnce(resposta(200, { returnInvoice: null, reshipmentsCount: 0 }));
        expect(await buscarNoBling(chamada(), '1')).toEqual({ tipo: 'achado', nfd: null, reenvios: 0 });
        fetchFalso.mockResolvedValueOnce(resposta(200, { returnInvoice: null }));
        expect((await buscarNoBling(chamada(), '1')).tipo).toBe('sem_resposta');
    });

    it('4xx é recusa, com o status e o texto dele; 5xx, rede e corpo ilegível são falta de resposta', async () => {
        fetchFalso.mockResolvedValueOnce(resposta(404, { error: 'Pedido não encontrado no Bling' }));
        expect(await buscarNoBling(chamada(), '1')).toEqual({
            tipo: 'recusado', status: 404, motivo: 'a busca do pedido: HTTP 404 (Pedido não encontrado no Bling)',
        });
        fetchFalso.mockResolvedValueOnce(resposta(502, {}));
        expect((await buscarNoBling(chamada(), '1')).tipo).toBe('sem_resposta');
        fetchFalso.mockRejectedValueOnce(new TypeError('fetch failed'));
        expect(await buscarNoBling(chamada(), '1')).toEqual({ tipo: 'sem_resposta', motivo: 'falha de rede' });
        fetchFalso.mockResolvedValueOnce(resposta(200, undefined));
        expect((await buscarNoBling(chamada(), '1')).tipo).toBe('sem_resposta');
    });

    it('com o prazo vencido, nem chama', async () => {
        expect(await buscarNoBling(chamada({ prazo: Date.now() - 1 }), '1')).toEqual({ tipo: 'sem_resposta', motivo: 'o tempo acabou antes da chamada' });
        expect(fetchFalso).not.toHaveBeenCalled();
    });
});

describe('emitirNfdNoBling', () => {
    it('POST com o id do pedido; devolve a NFD', async () => {
        fetchFalso.mockResolvedValue(resposta(200, { returnInvoiceId: 8, blingNfeId: '555', situacao: 1 }));

        expect(await emitirNfdNoBling(chamada(), '42')).toEqual({ tipo: 'emitida', nfd: { returnInvoiceId: 8, blingNfeId: '555', situacao: 1 } });
        const [url, init] = fetchFalso.mock.calls[0];
        expect(url).toBe(`${BASE}/orders/return-invoice/denavita`);
        expect(JSON.parse(init.body)).toEqual({ shopifyOrderId: '42' });
    });

    it('o 422 (pedido sem NF de venda, por exemplo) é recusa', async () => {
        fetchFalso.mockResolvedValue(resposta(422, { message: 'Pedido sem NF de venda' }));
        expect(await emitirNfdNoBling(chamada(), '42')).toMatchObject({ tipo: 'recusado', status: 422 });
    });

    it('o 422 com stage natureza diz qual nota corrigir, sem emitir outra, e pede o aviso', async () => {
        fetchFalso.mockResolvedValueOnce(resposta(422, { stage: 'natureza', returnInvoiceId: 8, blingNfeId: 555, message: 'natureza' }));
        expect(await emitirNfdNoBling(chamada(), '42')).toEqual({
            tipo: 'recusado', status: 422, avisar: true,
            motivo: 'a NFD de devolução (id 555 no Bling) foi criada, mas não transmitida: a natureza de operação da conta está errada. '
                + 'Corrija e transmita essa nota, sem emitir outra',
        });
    });

    it('o 409 leva o texto do bling-resender; sem texto, diz os dois sentidos (mais de um pedido ou a NFD que já existe)', async () => {
        fetchFalso.mockResolvedValueOnce(resposta(409, { error: 'NFD de devolução já emitida para este pedido' }));
        expect(await emitirNfdNoBling(chamada(), '42')).toEqual({
            tipo: 'recusado', status: 409, motivo: 'a emissão da NFD: HTTP 409 (NFD de devolução já emitida para este pedido)',
        });

        fetchFalso.mockResolvedValueOnce(resposta(409, {}));
        expect(await emitirNfdNoBling(chamada(), '42')).toEqual({
            tipo: 'recusado', status: 409, motivo: 'a emissão da NFD: HTTP 409 (mais de um pedido no Bling, ou a NFD de devolução já existe)',
        });
    });
});

describe('criarReenvioNoBling', () => {
    it('manda os SKUs e a transportadora; o 200 traz o pedido novo', async () => {
        fetchFalso.mockResolvedValue(resposta(200, { name: '#1021-R-1', shopifyOrderId: '777' }));

        const r = await criarReenvioNoBling(chamada(), '42', { skus: ['DN-COLAGENO'], freteTransportadora: 'Correios' });

        expect(r).toEqual({ tipo: 'criado', pedidoNovo: '#1021-R-1', shopifyOrderIdNovo: '777' });
        expect(JSON.parse(fetchFalso.mock.calls[0][1].body)).toEqual({ shopifyOrderId: '42', skus: ['DN-COLAGENO'], freteTransportadora: 'Correios' });
    });

    it('o 202, e o 200 com pending true, são a NFD ainda sem autorização: nada foi criado', async () => {
        fetchFalso.mockResolvedValueOnce(resposta(202, { message: 'NFD em processamento' }));
        expect(await criarReenvioNoBling(chamada(), '42', {})).toEqual({ tipo: 'aguardando_nfd', mensagem: 'NFD em processamento' });
        fetchFalso.mockResolvedValueOnce(resposta(200, { pending: true }));
        expect((await criarReenvioNoBling(chamada(), '42', {})).tipo).toBe('aguardando_nfd');
    });

    it('o 500 pode ter criado: sem resposta, nunca recusa', async () => {
        fetchFalso.mockResolvedValue(resposta(500, { error: 'Shopify timeout' }));
        expect(await criarReenvioNoBling(chamada(), '42', {})).toEqual({ tipo: 'sem_resposta', motivo: 'o reenvio: HTTP 500 (Shopify timeout)' });
    });
});

describe('a situação da NFD', () => {
    it('cancelada, rejeitada e denegada não saem mais; o resto tem nome', () => {
        for (const situacao of [2, 4, 9]) expect(nfdQueNaoSai({ returnInvoiceId: 1, blingNfeId: '1', situacao })).toBe(true);
        for (const situacao of [1, 5, 8]) expect(nfdQueNaoSai({ returnInvoiceId: 1, blingNfeId: '1', situacao })).toBe(false);
        expect(nfdQueNaoSai(null)).toBe(false);
        expect(situacaoDaNfd({ returnInvoiceId: 1, blingNfeId: '1', situacao: 4 })).toBe('Rejeitada');
        expect(situacaoDaNfd(null)).toBe('sem situação');
    });
});
