// O reenvio da Denavita e da Gobeaute no Bling (2026-12-08): o plano (SKUs e transportadora), a etapa comum à chamada e
// ao cron (`levarAoBling`, com um bling-resender falso no fetch), a chamada com a guarda falsa e os textos da linha.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChamadaAoBling } from '@shared/lib/bling/blingResender';
import { colunaDoCabecalho } from '@shared/lib/sheets/cabecalhos';
import {
    COMENTARIO_DO_PENDENTE_NO_BLING,
    execucaoDoBling,
    idDaShopify,
    levarAoBling,
    mensagemDoRegistroNoBling,
    NFD_SEM_CONFIRMACAO,
    NOTA_DO_PENDENTE_NO_BLING,
    planoDoReenvioNoBling,
    reenviaNoBling,
    reenviarNoBling,
    skusDoProdutoReenviar,
    trocouATransportadora,
    usarGuardaDoBling,
    valoresDaOperacaoNoBling,
    type DepsDoReenvioNoBling,
    type GuardaDoBling,
    type ReenviarNoBlingInput,
} from '@modules/reenvios/actions/reenvioNoBling';
import type { ResendSubmissionData } from '@modules/reenvios/types';
import { RESEND_DATA } from '../helpers/resend-fixtures';

const BASE = 'https://bling-resender.exemplo';

const DADOS: ResendSubmissionData = {
    ...RESEND_DATA,
    numeroPedido: 'SH1234567DN',
    produtoReenviar: 'DN-COLAGENO-30 - 2;DN-MIMO - 1',
    ReenvioCompleto: 'Não',
    transportadoraOriginal: 'Loggi',
    transportadoraReenvio: 'Loggi',
    automacao: '',
};

// ─── O bling-resender falso ──────────────────────────────────────────────────────────────────────

type Rota = 'busca' | 'emissao' | 'reenvio';
let respostas: Record<Rota, Array<[number, unknown]>>;
let chamadas: Array<{ rota: Rota; corpo: unknown }>;

function rotaDaUrl(url: string): Rota {
    if (url.includes('/orders/search/')) return 'busca';
    if (url.includes('/orders/return-invoice/')) return 'emissao';
    return 'reenvio';
}

function responder(rota: Rota, ...lista: Array<[number, unknown]>) {
    respostas[rota].push(...lista);
}

const NFD_AUTORIZADA = { returnInvoiceId: 1, blingNfeId: '900', situacao: 5 };
const NFD_PENDENTE = { returnInvoiceId: 1, blingNfeId: '900', situacao: 1 };

function chamada(): ChamadaAoBling {
    return { acesso: { ok: true, base: BASE, chave: 'k' }, marca: 'denavita', emNomeDe: 'agente@exemplo.com', prazo: Date.now() + 60_000 };
}

const semDormir = async () => {};

beforeEach(() => {
    respostas = { busca: [], emissao: [], reenvio: [] };
    chamadas = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        const rota = rotaDaUrl(String(url));
        chamadas.push({ rota, corpo: init.body ? JSON.parse(String(init.body)) : undefined });
        const proxima = respostas[rota].shift();
        if (!proxima) throw new Error(`sem resposta preparada para ${rota}`);
        return new Response(JSON.stringify(proxima[1]), { status: proxima[0] });
    }));
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
    usarGuardaDoBling(null);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

// ─── O plano ─────────────────────────────────────────────────────────────────────────────────────

describe('o plano do reenvio', () => {
    it('os SKUs distintos do produto a reenviar, com o hífen do SKU preservado', () => {
        expect(skusDoProdutoReenviar('DN-COLAGENO-30 - 2;DN-MIMO - 1;DN-COLAGENO-30 - 1')).toEqual(['DN-COLAGENO-30', 'DN-MIMO']);
        expect(skusDoProdutoReenviar(' ; ')).toEqual([]);
        expect(skusDoProdutoReenviar('SEMQTD')).toEqual(['SEMQTD']);
    });

    it('a transportadora só conta como trocada quando é outra ("Dias Log" e "Diaslog" são a mesma)', () => {
        expect(trocouATransportadora('Dias Log', 'Diaslog')).toBe(false);
        expect(trocouATransportadora('Loggi', 'Correios')).toBe(true);
        expect(trocouATransportadora('Loggi', '')).toBe(false);
    });

    it('vão os SKUs e, só quando a agente trocou, a transportadora', () => {
        expect(planoDoReenvioNoBling(DADOS)).toEqual({ tipo: 'ok', corpo: { skus: ['DN-COLAGENO-30', 'DN-MIMO'] } });
        expect(planoDoReenvioNoBling({ ...DADOS, transportadoraReenvio: 'Correios' })).toEqual({
            tipo: 'ok', corpo: { skus: ['DN-COLAGENO-30', 'DN-MIMO'], freteTransportadora: 'Correios' },
        });
    });

    it('sem SKU, só o reenvio completo vai (o pedido inteiro); mais de 50 SKUs vai para a operação', () => {
        expect(planoDoReenvioNoBling({ ...DADOS, produtoReenviar: '', ReenvioCompleto: 'Sim' })).toEqual({ tipo: 'ok', corpo: {} });
        expect(planoDoReenvioNoBling({ ...DADOS, produtoReenviar: '' }).tipo).toBe('sem_itens');
        const muitos = Array.from({ length: 51 }, (_, i) => `SKU${i} - 1`).join(';');
        expect(planoDoReenvioNoBling({ ...DADOS, produtoReenviar: muitos }).tipo).toBe('sem_itens');
    });

    it('só a Denavita, a Gobeaute e a BN Cachos, e só com REENVIO_NO_BLING=on', () => {
        vi.stubEnv('REENVIO_NO_BLING', 'off');
        expect(reenviaNoBling('denavita')).toBe(false);
        vi.stubEnv('REENVIO_NO_BLING', ' ON ');
        expect(reenviaNoBling('denavita')).toBe(true);
        expect(reenviaNoBling('gobeaute')).toBe(true);
        expect(reenviaNoBling('bncachos')).toBe(true);
        expect(reenviaNoBling('apice')).toBe(false);
        expect(reenviaNoBling('kokeshi')).toBe(false);
    });

    it('o id da Shopify é o número inteiro positivo', () => {
        expect(idDaShopify(6201234567890)).toBe('6201234567890');
        expect(idDaShopify('42')).toBe('42');
        expect(idDaShopify('gid://shopify/Order/1')).toBeUndefined();
        expect(idDaShopify(0)).toBeUndefined();
    });
});

// ─── levarAoBling ────────────────────────────────────────────────────────────────────────────────

describe('levarAoBling', () => {
    const estado = { shopifyOrderId: '42', corpo: { skus: ['DN-COLAGENO-30'] }, reenviosAntes: null, nfdPedida: false };

    it('sem NFD: guarda o pedido, emite, cria o reenvio e guarda a contagem de antes logo depois da busca', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);
        responder('emissao', [200, NFD_AUTORIZADA]);
        responder('reenvio', [200, { name: '#1021-R-1' }]);
        const aoLerReenvios = vi.fn(async () => {});
        const aoPedirNfd = vi.fn(async () => { expect(chamadas.map(c => c.rota)).toEqual(['busca']); });

        const r = await levarAoBling(chamada(), estado, { esperarNfdMs: 0, aoLerReenvios, aoPedirNfd });

        expect(r).toEqual({ tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: NFD_AUTORIZADA, reenviosAntes: 0 });
        expect(aoLerReenvios).toHaveBeenCalledWith(0);
        expect(aoPedirNfd).toHaveBeenCalledTimes(1);
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'emissao', 'reenvio']);
        expect(chamadas[2].corpo).toEqual({ shopifyOrderId: '42', skus: ['DN-COLAGENO-30'] });
    });

    it('a NFD pedida sem resposta (o 429 do Bling num 502) não fica pendente: o reenvio sai em seguida', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);
        responder('emissao', [502, { error: 'Bling API error 429: TOO_MANY_REQUESTS' }]);
        responder('reenvio', [200, { name: '#1021-R-1' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toEqual({
            tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: null, reenviosAntes: 0,
        });
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'emissao', 'reenvio']);
    });

    it('com a NFD já pedida, não pede outra, nem com a busca sem ela: vai direto ao reenvio', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);
        responder('reenvio', [202, {}]);
        const aoPedirNfd = vi.fn(async () => {});

        expect(await levarAoBling(chamada(), { ...estado, reenviosAntes: 0, nfdPedida: true }, { esperarNfdMs: 0, aoPedirNfd })).toMatchObject({
            tipo: 'pendente', reenviosAntes: 0,
        });
        expect(aoPedirNfd).not.toHaveBeenCalled();
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'reenvio']);
    });

    it('sem guardar o pedido da NFD, não a pede: fica pendente, sem POST', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0, aoPedirNfd: async () => { throw new Error('D1_ERROR'); } })).toEqual({
            tipo: 'pendente', motivo: 'o env.DB não guardou o pedido da NFD, que não foi feito', reenviosAntes: 0,
        });
        expect(chamadas.map(c => c.rota)).toEqual(['busca']);
    });

    it('o 409 da NFD vai à operação com o texto do bling-resender (a NFD que já existe, desde a v43 dele), sem o reenvio', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);
        responder('emissao', [409, { error: 'NFD de devolução já emitida para este pedido' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({
            tipo: 'manual', motivo: 'a emissão da NFD: HTTP 409 (NFD de devolução já emitida para este pedido)', avisar: false,
        });
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'emissao']);
    });

    it('a NFD não transmitida (422 natureza) vai à operação com aviso, sem repetir e sem o reenvio', async () => {
        responder('busca', [200, { returnInvoice: null, reshipmentsCount: 0 }]);
        responder('emissao', [422, { stage: 'natureza', returnInvoiceId: 1, blingNfeId: '900', message: 'natureza de operação' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 25_000, dormir: semDormir })).toMatchObject({
            tipo: 'manual', motivo: expect.stringContaining('id 900 no Bling'), avisar: true,
        });
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'emissao']);
    });

    it('o pendente leva o motivo que o bling-resender deu no 202', async () => {
        responder('busca', [200, { returnInvoice: NFD_PENDENTE, reshipmentsCount: 0 }]);
        responder('reenvio', [202, { message: 'natureza de operação errada' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({
            tipo: 'pendente', motivo: 'a NFD de devolução ainda não foi autorizada (Pendente; natureza de operação errada)',
        });
    });

    it('o 409 do reenvio continua sendo o pedido com mais de um pedido no Bling', async () => {
        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 0 }]);
        responder('reenvio', [409, { error: 'more than one Bling order' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({
            tipo: 'manual', motivo: 'o pedido da Shopify tem mais de um pedido no Bling', avisar: false,
        });
    });

    it('com a NFD já emitida, não emite outra', async () => {
        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 0 }]);
        responder('reenvio', [200, { name: '#1021-R-1' }]);

        expect((await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).tipo).toBe('criado');
        expect(chamadas.map(c => c.rota)).toEqual(['busca', 'reenvio']);
    });

    it('o 202 é tentado de novo enquanto a espera dura; acabou a espera, fica pendente', async () => {
        responder('busca', [200, { returnInvoice: NFD_PENDENTE, reshipmentsCount: 0 }]);
        responder('reenvio', [202, {}], [202, {}], [200, { name: '#1021-R-1' }]);
        const dormir = vi.fn(semDormir);

        const r = await levarAoBling(chamada(), estado, { esperarNfdMs: 25_000, intervaloMs: 5, dormir });

        expect(r.tipo).toBe('criado');
        expect(dormir).toHaveBeenCalledTimes(2);

        responder('busca', [200, { returnInvoice: NFD_PENDENTE, reshipmentsCount: 0 }]);
        responder('reenvio', [202, {}]);
        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0, dormir })).toEqual({
            tipo: 'pendente', motivo: 'a NFD de devolução ainda não foi autorizada (Pendente)', reenviosAntes: 0,
        });
    });

    it('a contagem acima da de antes é o POST sem resposta que criou: criado, sem outro POST', async () => {
        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 1 }]);

        const r = await levarAoBling(chamada(), { ...estado, reenviosAntes: 0 }, { esperarNfdMs: 0 });

        expect(r).toEqual({ tipo: 'criado', pedidoNovo: null, nfd: NFD_AUTORIZADA, reenviosAntes: 0 });
        expect(chamadas.map(c => c.rota)).toEqual(['busca']);
    });

    it('o pedido que já tinha reenvio antes da primeira tentativa vai para a operação', async () => {
        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 1 }]);

        const r = await levarAoBling(chamada(), estado, { esperarNfdMs: 0 });

        expect(r).toMatchObject({ tipo: 'manual', avisar: false, reenviosAntes: 1 });
        expect(chamadas.map(c => c.rota)).toEqual(['busca']);
    });

    it('a NFD rejeitada não sai mais: operação, sem POST', async () => {
        responder('busca', [200, { returnInvoice: { ...NFD_AUTORIZADA, situacao: 4 }, reshipmentsCount: 0 }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({
            tipo: 'manual', motivo: 'a NFD de devolução está Rejeitada no Bling',
        });
    });

    it('sem resposta (a busca ou o reenvio) fica pendente; a chave recusada vai à operação com aviso', async () => {
        responder('busca', [503, {}]);
        expect((await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).tipo).toBe('pendente');

        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 0 }]);
        responder('reenvio', [504, {}]);
        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({ tipo: 'pendente', reenviosAntes: 0 });

        responder('busca', [401, { error: 'Unauthorized' }]);
        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({ tipo: 'manual', avisar: true });
    });

    it('o 422 do reenvio (SKU fora do pedido, por exemplo) vai à operação com o texto dele', async () => {
        responder('busca', [200, { returnInvoice: NFD_AUTORIZADA, reshipmentsCount: 0 }]);
        responder('reenvio', [422, { message: 'SKU DN-MIMO não está no pedido' }]);

        expect(await levarAoBling(chamada(), estado, { esperarNfdMs: 0 })).toMatchObject({
            tipo: 'manual', motivo: 'o reenvio: HTTP 422 (SKU DN-MIMO não está no pedido)', avisar: false,
        });
    });
});

// ─── reenviarNoBling (a chamada) ─────────────────────────────────────────────────────────────────

function guardaFalsa(sobre: Partial<GuardaDoBling> = {}): GuardaDoBling & { [k in keyof GuardaDoBling]: ReturnType<typeof vi.fn> } {
    return {
        reservar: vi.fn(async () => ({ tipo: 'reservado' as const })),
        anotarReenviosAntes: vi.fn(async () => {}),
        anotarNfdPedida: vi.fn(async () => {}),
        concluir: vi.fn(async () => {}),
        ...sobre,
    } as never;
}

function depsFalsas(sobre: Partial<DepsDoReenvioNoBling> = {}): DepsDoReenvioNoBling {
    return {
        agora: () => 1_000,
        idNaShopify: vi.fn(async () => ({ tipo: 'achado' as const, id: '42' })),
        levar: vi.fn(async () => ({ tipo: 'criado' as const, pedidoNovo: '#1021-R-1', nfd: null, reenviosAntes: 0 })),
        avisar: vi.fn(async () => {}),
        ...sobre,
    };
}

const INPUT: ReenviarNoBlingInput = {
    marca: 'denavita',
    dados: DADOS,
    idSolicitacao: 'caso-1',
    criadoEm: new Date('2026-12-08T13:00:00Z'),
    emNomeDe: 'Agente@Exemplo.com ',
    prazo: Date.now() + 60_000,
};

describe('reenviarNoBling', () => {
    beforeEach(() => {
        vi.stubEnv('BLING_RESENDER_URL', BASE);
        vi.stubEnv('BLING_RESENDER_API_KEY', 'k');
    });

    it('reserva o pedido, lê o id na Shopify, leva ao Bling e guarda o desfecho', async () => {
        const g = guardaFalsa();
        usarGuardaDoBling(g);
        const d = depsFalsas();

        expect(await reenviarNoBling(INPUT, d)).toEqual({ tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: null });

        expect(g.reservar).toHaveBeenCalledWith(expect.objectContaining({
            idSolicitacao: 'caso-1', marca: 'denavita', chavePedido: 'SH1234567', emNomeDe: 'Agente@Exemplo.com',
            corpo: { skus: ['DN-COLAGENO-30', 'DN-MIMO'] }, criadoEm: INPUT.criadoEm.getTime(),
        }), 1_000);
        expect(d.idNaShopify).toHaveBeenCalledWith('denavita', 'SH1234567DN', INPUT.prazo);
        expect(d.levar).toHaveBeenCalledWith(
            expect.objectContaining({ marca: 'denavita', emNomeDe: 'Agente@Exemplo.com', prazo: INPUT.prazo }),
            { shopifyOrderId: '42', corpo: { skus: ['DN-COLAGENO-30', 'DN-MIMO'] }, reenviosAntes: null, nfdPedida: false },
            expect.objectContaining({ esperarNfdMs: 25_000 }),
        );
        expect(g.concluir).toHaveBeenCalledWith('caso-1', {
            situacao: 'criado', shopifyOrderId: '42', reenviosAntes: 0, motivo: null, pedidoNovo: '#1021-R-1',
        }, 1_000);
        // O pedido da NFD vai à guarda da solicitação.
        await vi.mocked(d.levar).mock.calls[0][2].aoPedirNfd?.();
        expect(g.anotarNfdPedida).toHaveBeenCalledWith('caso-1', 1_000);
    });

    it('o id que o bot já leu poupa a leitura', async () => {
        usarGuardaDoBling(guardaFalsa());
        const d = depsFalsas();
        await reenviarNoBling({ ...INPUT, shopifyOrderId: '77' }, d);
        expect(d.idNaShopify).not.toHaveBeenCalled();
        expect(vi.mocked(d.levar).mock.calls[0][1].shopifyOrderId).toBe('77');
    });

    it('sem a configuração: operação e aviso; sem o e-mail ou sem SKU: operação, sem reservar', async () => {
        const g = guardaFalsa();
        usarGuardaDoBling(g);
        vi.stubEnv('BLING_RESENDER_API_KEY', '');
        const d = depsFalsas();
        expect(await reenviarNoBling(INPUT, d)).toEqual({ tipo: 'manual', motivo: 'o bling-resender não está configurado (BLING_RESENDER_API_KEY ausente)' });
        expect(d.avisar).toHaveBeenCalledTimes(1);

        vi.stubEnv('BLING_RESENDER_API_KEY', 'k');
        expect((await reenviarNoBling({ ...INPUT, emNomeDe: undefined }, d)).tipo).toBe('manual');
        expect((await reenviarNoBling({ ...INPUT, dados: { ...DADOS, produtoReenviar: '' } }, d)).tipo).toBe('manual');
        expect(g.reservar).not.toHaveBeenCalled();
    });

    it('sem o env.DB não vai ao Bling (ninguém acompanharia o pendente)', async () => {
        const d = depsFalsas();
        expect(await reenviarNoBling(INPUT, d)).toEqual({ tipo: 'manual', motivo: 'sem o env.DB para acompanhar o reenvio' });
        expect(d.levar).not.toHaveBeenCalled();
    });

    it('outra solicitação do pedido: criado ⇒ registra com ele; no Bling agora ou pendente ⇒ em andamento', async () => {
        const d = depsFalsas();
        usarGuardaDoBling(guardaFalsa({ reservar: vi.fn(async () => ({ tipo: 'ocupado' as const, situacao: 'criado' as const, pedidoNovo: '#1021-R-1' })) }));
        expect(await reenviarNoBling(INPUT, d)).toEqual({ tipo: 'ja_criado', pedidoNovo: '#1021-R-1' });
        usarGuardaDoBling(guardaFalsa({ reservar: vi.fn(async () => ({ tipo: 'ocupado' as const, situacao: 'pendente' as const, pedidoNovo: null })) }));
        expect(await reenviarNoBling(INPUT, d)).toEqual({ tipo: 'em_andamento' });
        expect(d.levar).not.toHaveBeenCalled();
    });

    it('a Shopify fora deixa pendente (o cron lê de novo); o pedido que não existe vai à operação', async () => {
        const g = guardaFalsa();
        usarGuardaDoBling(g);
        const falha = depsFalsas({ idNaShopify: vi.fn(async () => ({ tipo: 'falha' as const, motivo: 'o pedido não foi lido na Shopify (HTTP 502)' })) });
        expect(await reenviarNoBling(INPUT, falha)).toEqual({ tipo: 'pendente', motivo: 'o pedido não foi lido na Shopify (HTTP 502)' });
        expect(g.concluir).toHaveBeenLastCalledWith('caso-1', expect.objectContaining({ situacao: 'pendente', shopifyOrderId: null }), 1_000);

        const sumiu = depsFalsas({ idNaShopify: vi.fn(async () => ({ tipo: 'nao_encontrado' as const })) });
        expect(await reenviarNoBling(INPUT, sumiu)).toEqual({ tipo: 'manual', motivo: 'o pedido não foi achado na Shopify' });
        expect(falha.levar).not.toHaveBeenCalled();
    });

    it('o pendente que o env.DB não guardou vai à operação; o manual com aviso avisa', async () => {
        usarGuardaDoBling(guardaFalsa({ concluir: vi.fn(async () => { throw new Error('D1_ERROR'); }) }));
        const pendente = depsFalsas({ levar: vi.fn(async () => ({ tipo: 'pendente' as const, motivo: 'a NFD de devolução ainda não foi autorizada (Pendente)', reenviosAntes: 0 })) });
        expect(await reenviarNoBling(INPUT, pendente)).toEqual({
            tipo: 'manual', motivo: 'a NFD de devolução ainda não foi autorizada (Pendente), e o env.DB não guardou a pendência',
        });

        usarGuardaDoBling(guardaFalsa());
        const recusado = depsFalsas({ levar: vi.fn(async () => ({ tipo: 'manual' as const, motivo: 'o bling-resender recusou a chave do CX Hub (HTTP 401)', reenviosAntes: null, avisar: true })) });
        expect((await reenviarNoBling(INPUT, recusado)).tipo).toBe('manual');
        expect(recusado.avisar).toHaveBeenCalledWith('o bling-resender recusou a chave do CX Hub (HTTP 401)', INPUT);
    });
});

// ─── O que a solicitação registra ────────────────────────────────────────────────────────────────

describe('o que vai à linha, à fila e à resposta', () => {
    const letra = (cabecalho: string) => colunaDoCabecalho('reenvio', 'denavita', cabecalho) as string;

    it('na Denavita, o reenvio criado marca o checkbox, as datas, o executor e o comentário', () => {
        expect(valoresDaOperacaoNoBling('denavita', { tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: NFD_AUTORIZADA }, '08/12/2026')).toEqual({
            [letra('Reenvio Feito')]: 'TRUE',
            [letra('Data de Execução')]: '08/12/2026',
            [letra('Executor')]: 'Automação',
            [letra('Data NFD')]: '08/12/2026',
            [letra('Responsável Reenvio')]: 'Automação',
            [letra('Comentários Gerais')]: '08/12/2026 CX Hub: reenvio #1021-R-1 criado no Bling',
        });
    });

    it('o pendente e o manual só comentam; a Gobeaute não tem planilha', () => {
        expect(valoresDaOperacaoNoBling('denavita', { tipo: 'pendente', motivo: 'x' }, '08/12/2026')).toEqual({
            [letra('Comentários Gerais')]: `08/12/2026 ${COMENTARIO_DO_PENDENTE_NO_BLING}`,
        });
        expect(valoresDaOperacaoNoBling('gobeaute', { tipo: 'criado', pedidoNovo: null, nfd: null }, '08/12/2026')).toEqual({});
    });

    it('a execução da fila e a mensagem de cada desfecho', () => {
        expect(execucaoDoBling({ tipo: 'criado', pedidoNovo: null, nfd: null }, '08/12/2026')).toEqual({
            status_execucao: 'Realizado', data_execucao: '08/12/2026', responsavel_execucao: 'Automação',
        });
        expect(execucaoDoBling({ tipo: 'pendente', motivo: 'x' }, '08/12/2026')).toEqual({ status_execucao: 'Pendente', responsavel_execucao: 'Automação' });
        // O manual vai à operação como Pendente, sem responsável (2026-12-21), como o cron faz depois de 24 h.
        expect(execucaoDoBling({ tipo: 'manual', motivo: 'SKU "KLAR03" não encontrado na Shopify.' }, '08/12/2026'))
            .toEqual({ status_execucao: 'Pendente', responsavel_execucao: '' });
        expect(execucaoDoBling(null, '08/12/2026')).toBeNull();
        expect(mensagemDoRegistroNoBling({ tipo: 'pendente', motivo: 'a NFD ainda não foi autorizada' }, 'ok')).toContain('Não crie à mão.');
        expect(mensagemDoRegistroNoBling({ tipo: 'manual', motivo: 'SKU recusado' }, 'ok')).toBe(
            'Reenvio registrado, mas não foi criado no Bling (SKU recusado): a operação faz à mão.',
        );
        expect(NOTA_DO_PENDENTE_NO_BLING).toContain('NÃO crie à mão');
    });

    it('o reenvio criado sem a NFD na resposta não afirma a NFD: sem a data dela, e a mensagem pede para conferir', () => {
        expect(valoresDaOperacaoNoBling('denavita', { tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: null }, '08/12/2026')).not.toHaveProperty(letra('Data NFD'));
        expect(mensagemDoRegistroNoBling({ tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: null }, 'ok')).toBe(
            `O reenvio #1021-R-1 foi criado no Bling (${NFD_SEM_CONFIRMACAO}). ok`,
        );
        expect(mensagemDoRegistroNoBling({ tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: NFD_AUTORIZADA }, 'ok')).toBe(
            'O reenvio #1021-R-1 foi criado no Bling, com a NFD de devolução. ok',
        );
    });
});
