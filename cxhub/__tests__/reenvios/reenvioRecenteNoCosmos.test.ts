import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    reenvioNoCosmosDesde,
    reenvioRecenteNoCosmos,
    reenviosDoPedidoNoCosmos,
    sqlDoReenvioNaIntelipost,
    notaDoReenvioExistente,
    TETO_DA_CONSULTA_AO_COSMOS_MS,
    type DepsDoReenvioRecente,
} from '@modules/reenvios/actions/reenvioRecenteNoCosmos';

const COSMOS_URL = 'https://cosmos.test/api/v3';
// 19/11/2026 14:32 UTC (11:32 em SP), a hora do 1º timeout do SH1585904KS
const AGORA = new Date('2026-11-19T14:32:22Z');
// Cabem as duas consultas inteiras (8 s cada) e o Data Mart.
const PRAZO = AGORA.getTime() + 20_000;

/** Um pedido da listagem do Cosmos, só com o que a consulta lê. */
function pedido(externalId: string, criadoEm: string, extra: Record<string, unknown> = {}) {
    return { id: 1, external_id: externalId, origin: 'resend', status: 'erp', canceled_at: null, created_at: criadoEm, ...extra };
}

function respostaJson(corpo: unknown, status = 200) {
    return new Response(JSON.stringify(corpo), { status });
}

/** Um `fetch` que aborta quando o signal dispara, como o real no timeout. */
function semResposta(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
}

function deps(fetchImpl: (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>, linhas: unknown[][] | Error = []) {
    const f = vi.fn(fetchImpl);
    const consultar = vi.fn(async (_sql: string, _opcoes?: { timeoutMs?: number }) => {
        if (linhas instanceof Error) throw linhas;
        return linhas;
    });
    const d: DepsDoReenvioRecente = { fetch: f as unknown as typeof fetch, consultar, agora: () => AGORA.getTime() };
    return { d, f, consultar };
}

describe('reenvioRecenteNoCosmos (o pedido já tem reenvio antes do POST /resend)', () => {
    beforeEach(() => {
        vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    describe('o Cosmos responde', () => {
        it('reenvio do pedido das últimas 24 h ⇒ existe, pela listagem de reenvios da org com o token de quem pediu', async () => {
            const { d, f, consultar } = deps(async () => respostaJson([pedido('SH1585904KS-R-1', '2026-11-19T11:32:33.441-03:00')]));

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(r).toEqual({ tipo: 'existe', externalId: 'SH1585904KS-R-1', criadoEm: '2026-11-19T11:32:33.441-03:00', fonte: 'cosmos' });
            expect(f).toHaveBeenCalledTimes(1);
            const [url, init] = f.mock.calls[0];
            expect(url).toBe(`${COSMOS_URL}/organizations/4/orders?external_id=1585904&per_page=100`);
            expect(init?.method).toBe('GET');
            expect(init?.headers).toMatchObject({ Authorization: 'Bearer tok' });
            expect(consultar).not.toHaveBeenCalled();
        });

        it('o número vem só com os dígitos, mesmo no formato da tela (#SHOPIFY…), e casa os dois formatos do Cosmos', async () => {
            const { d, f } = deps(async () => respostaJson([pedido('#SHOPIFY220183-R-1', '2026-11-19T10:00:00-03:00')]));

            const r = await reenvioRecenteNoCosmos('rituaria', '#SHOPIFY220183', 'tok', PRAZO, AGORA, d);

            expect(String(f.mock.calls[0][0])).toContain('/organizations/9/orders?external_id=220183&');
            expect(r).toMatchObject({ tipo: 'existe', externalId: '#SHOPIFY220183-R-1' });
        });

        it('dois reenvios ⇒ vale o mais recente', async () => {
            const { d } = deps(async () => respostaJson([
                pedido('SH1585904KS-R-1', '2026-11-19T11:32:33-03:00'),
                pedido('SH1585904KS-R-2', '2026-11-19T11:33:39-03:00'),
            ]));

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(r).toMatchObject({ tipo: 'existe', externalId: 'SH1585904KS-R-2' });
        });

        it.each([
            ['cancelado pelo status', pedido('SH1585904KS-R-1', '2026-11-19T11:00:00-03:00', { status: 'cancelled' })],
            ['cancelado pela data', pedido('SH1585904KS-R-1', '2026-11-19T11:00:00-03:00', { canceled_at: '2026-11-19T11:05:00-03:00' })],
            ['de mais de 24 h', pedido('SH1585904KS-R-1', '2026-11-18T11:00:00-03:00')],
            ['de outro pedido com número parecido (a busca é ILIKE)', pedido('SH15859041KS-R-1', '2026-11-19T11:00:00-03:00')],
        ])('reenvio %s não conta ⇒ nenhum', async (_caso, item) => {
            const { d, consultar } = deps(async () => respostaJson([item]));

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(r).toEqual({ tipo: 'nenhum' });
            expect(consultar).not.toHaveBeenCalled();
        });

        it('lista vazia ⇒ nenhum', async () => {
            const { d } = deps(async () => respostaJson([]));
            expect(await reenvioRecenteNoCosmos('barbours', '2858486', 'tok', PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
        });
    });

    describe('o Cosmos não responde: tenta de novo, depois o Data Mart', () => {
        it('5xx na 1ª e lista na 2ª ⇒ usa a 2ª', async () => {
            const { d, f } = deps(vi.fn()
                .mockResolvedValueOnce(new Response(null, { status: 503 }))
                .mockResolvedValueOnce(respostaJson([pedido('SH2858486BB-R-1', '2026-11-19T14:31:48-03:00')])));

            const r = await reenvioRecenteNoCosmos('barbours', '2858486', 'tok', PRAZO, AGORA, d);

            expect(f).toHaveBeenCalledTimes(2);
            expect(r).toMatchObject({ tipo: 'existe', externalId: 'SH2858486BB-R-1', fonte: 'cosmos' });
        });

        it('cada tentativa tem teto próprio e aborta nele; sem resposta nas duas e sem o Data Mart ⇒ indefinido', async () => {
            vi.useFakeTimers({ now: AGORA });
            try {
                const { d, f } = deps(semResposta, []);

                const pendente = reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, { ...d, agora: Date.now });
                await vi.advanceTimersByTimeAsync(TETO_DA_CONSULTA_AO_COSMOS_MS);
                expect(f).toHaveBeenCalledTimes(2);
                await vi.advanceTimersByTimeAsync(TETO_DA_CONSULTA_AO_COSMOS_MS);
                const r = await pendente;

                expect(f.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
                expect(r).toEqual({ tipo: 'indefinido', motivo: `o Cosmos não respondeu em ${TETO_DA_CONSULTA_AO_COSMOS_MS} ms` });
            } finally {
                vi.useRealTimers();
            }
        });

        it('o Cosmos calado nas duas e o reenvio no Data Mart ⇒ existe, pelo Data Mart', async () => {
            const { d, consultar } = deps(async () => new Response(null, { status: 502 }), [['SH716185LC-R-1', '2026-11-19T10:05:00-03:00']]);

            const r = await reenvioRecenteNoCosmos('lescent', '716185', 'tok', PRAZO, AGORA, d);

            expect(r).toEqual({ tipo: 'existe', externalId: 'SH716185LC-R-1', criadoEm: '2026-11-19T10:05:00-03:00', fonte: 'datamart' });
            expect(consultar).toHaveBeenCalledTimes(1);
            expect(consultar.mock.calls[0][0]).toBe(sqlDoReenvioNaIntelipost('lescent', '716185', new Date('2026-11-18T14:32:22Z')));
        });

        it('a BySamia é by_samia na Intelipost', async () => {
            const { d, consultar } = deps(async () => new Response(null, { status: 502 }), []);

            await reenvioRecenteNoCosmos('bysamia', '52988', 'tok', PRAZO, AGORA, d);

            expect(consultar.mock.calls[0][0]).toContain("brand_code = 'by_samia'");
        });

        it('o Data Mart sem o reenvio ⇒ indefinido (ele recebe os novos com atraso), com o motivo do Cosmos', async () => {
            const { d } = deps(async () => new Response(null, { status: 503 }), []);

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(r).toEqual({ tipo: 'indefinido', motivo: 'o Cosmos respondeu HTTP 503' });
        });

        it('o Data Mart fora ⇒ indefinido', async () => {
            const { d } = deps(async () => { throw new TypeError('fetch failed'); }, new Error('Metabase não respondeu em 5s'));

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(r).toEqual({ tipo: 'indefinido', motivo: 'o Cosmos ficou inalcançável' });
        });

        it('o Data Mart só conta o reenvio do próprio pedido', async () => {
            const { d } = deps(async () => new Response(null, { status: 503 }), [['SH15859041KS-R-1', '2026-11-19T10:00:00-03:00']]);

            expect(await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d)).toMatchObject({ tipo: 'indefinido' });
        });

        it('401 não se repete: vai direto ao Data Mart', async () => {
            const { d, f, consultar } = deps(async () => new Response(null, { status: 401 }), []);

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d);

            expect(f).toHaveBeenCalledTimes(1);
            expect(consultar).toHaveBeenCalledTimes(1);
            expect(r).toEqual({ tipo: 'indefinido', motivo: 'o Cosmos respondeu HTTP 401' });
        });

        it('sem prazo ⇒ indefinido sem consultar nada', async () => {
            const { d, f, consultar } = deps(async () => respostaJson([]));

            const r = await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', AGORA.getTime() + 100, AGORA, d);

            expect(r).toEqual({ tipo: 'indefinido', motivo: 'o prazo acabou antes da consulta ao Cosmos' });
            expect(f).not.toHaveBeenCalled();
            expect(consultar).not.toHaveBeenCalled();
        });
    });

    describe('sem o que procurar, fica como antes', () => {
        it.each([
            ['sem token', { token: undefined, pedido: '1585904' }],
            ['sem número de pedido', { token: 'tok', pedido: '' }],
        ])('%s ⇒ nenhum, sem consultar', async (_caso, { token, pedido: numero }) => {
            const { d, f, consultar } = deps(async () => respostaJson([]));

            expect(await reenvioRecenteNoCosmos('kokeshi', numero, token, PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
            expect(f).not.toHaveBeenCalled();
            expect(consultar).not.toHaveBeenCalled();
        });

        it('sem COSMOS_API_URL ⇒ nenhum (o executarNoCosmos recusa sozinho)', async () => {
            vi.stubEnv('COSMOS_API_URL', '');
            const { d, f } = deps(async () => respostaJson([]));

            expect(await reenvioRecenteNoCosmos('kokeshi', '1585904', 'tok', PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
            expect(f).not.toHaveBeenCalled();
        });
    });

    it('a nota da linha segue o formato das notas da conferência', () => {
        expect(notaDoReenvioExistente('SH1585904KS-R-1')).toBe('[REENVIO JÁ EXISTIA NO COSMOS: SH1585904KS-R-1]');
    });

    it('o SQL procura por igualdade (o índice do sales_order_number) os -R-1 a -R-10 nos dois formatos, com marca e data', () => {
        const sql = sqlDoReenvioNaIntelipost('kokeshi', '1585904', new Date('2026-11-18T14:32:22Z'));

        expect(sql).not.toMatch(/\blike\b/i);
        expect(sql).toContain("where sales_order_number in ('SH1585904KS-R-1', '#SHOPIFY1585904-R-1', 'SH1585904KS-R-2', ");
        expect(sql).toContain("'SH1585904KS-R-10', '#SHOPIFY1585904-R-10')");
        expect(sql.match(/'[^']*-R-\d+'/g)).toHaveLength(20);
        expect(sql).toContain("and brand_code = 'kokeshi' and created_iso >= '2026-11-18T14:32:22.000Z'");
    });

    it.each([
        ['lescent', 'SH716185LC-R-1'],
        ['barbours', 'SH716185BB-R-1'],
        ['rituaria', 'SH716185RT-R-1'],
        ['bysamia', 'SH716185BS-R-1'],
        ['aua', 'SH716185AU-R-1'],
    ] as const)('a sigla de %s no SH do reenvio', (marca, sh) => {
        expect(sqlDoReenvioNaIntelipost(marca, '716185', new Date('2026-11-18T00:00:00Z'))).toContain(`'${sh}'`);
    });
});

describe('reenvioNoCosmosDesde (só o Cosmos: a confirmação depois do POST sem resposta e o cron do "a conferir")', () => {
    const DESDE = Date.parse('2026-11-19T14:30:00Z');

    beforeEach(() => {
        vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('pergunta de novo até o reenvio aparecer, com a pausa entre as perguntas', async () => {
        const { d, f, consultar } = deps(vi.fn()
            .mockResolvedValueOnce(respostaJson([]))
            .mockResolvedValueOnce(respostaJson([pedido('SH1585904KS-R-1', '2026-11-19T11:32:40-03:00')])));
        const esperar = vi.fn(async () => {});

        const r = await reenvioNoCosmosDesde('kokeshi', '1585904', 'tok', DESDE, PRAZO, { intervaloMs: 4_000, deps: { ...d, esperar } });

        expect(r).toEqual({ tipo: 'existe', externalId: 'SH1585904KS-R-1', criadoEm: '2026-11-19T11:32:40-03:00', fonte: 'cosmos' });
        expect(f).toHaveBeenCalledTimes(2);
        expect(esperar).toHaveBeenCalledWith(4_000);
        expect(consultar).not.toHaveBeenCalled();
    });

    it('o reenvio de antes do `desde` não conta, nem o cancelado', async () => {
        const { d } = deps(async () => respostaJson([
            pedido('SH1585904KS-R-1', '2026-11-19T11:29:00-03:00'),
            pedido('SH1585904KS-R-2', '2026-11-19T11:31:00-03:00', { status: 'cancelled' }),
        ]));

        expect(await reenvioNoCosmosDesde('kokeshi', '1585904', 'tok', DESDE, PRAZO, { deps: d })).toEqual({ tipo: 'nenhum' });
    });

    it('com `ate`, o reenvio criado depois não conta (é de outro caso do mesmo pedido)', async () => {
        const { d } = deps(async () => respostaJson([pedido('SH1585904KS-R-1', '2026-11-19T11:40:00-03:00')]));
        const ate = Date.parse('2026-11-19T14:35:00Z');

        expect(await reenvioNoCosmosDesde('kokeshi', '1585904', 'tok', DESDE, PRAZO, { ate, deps: d })).toEqual({ tipo: 'nenhum' });
    });

    it('sem intervalo, pergunta uma vez', async () => {
        const { d, f } = deps(async () => respostaJson([]));

        expect(await reenvioNoCosmosDesde('kokeshi', '1585904', 'tok', DESDE, PRAZO, { deps: d })).toEqual({ tipo: 'nenhum' });
        expect(f).toHaveBeenCalledTimes(1);
    });

    it('sem resposta até o prazo ⇒ indefinido, e nunca o Data Mart (ele não sabe do reenvio de minutos atrás)', async () => {
        let agora = AGORA.getTime();
        const { d, consultar } = deps(async () => new Response(null, { status: 503 }), [['SH1585904KS-R-1', '2026-11-19T11:32:40-03:00']]);
        const esperar = vi.fn(async (ms: number) => { agora += ms; });

        const r = await reenvioNoCosmosDesde('kokeshi', '1585904', 'tok', DESDE, AGORA.getTime() + 10_000, {
            intervaloMs: 4_000, deps: { ...d, agora: () => agora, esperar },
        });

        expect(r).toEqual({ tipo: 'indefinido', motivo: 'o Cosmos respondeu HTTP 503' });
        expect(consultar).not.toHaveBeenCalled();
    });

    it.each([
        ['sem token', '1585904', undefined],
        ['sem pedido', '', 'tok'],
    ])('%s ⇒ indefinido, sem consultar', async (_, numero, token) => {
        const { d, f } = deps(async () => respostaJson([]));

        expect(await reenvioNoCosmosDesde('kokeshi', numero, token, DESDE, PRAZO, { deps: d })).toMatchObject({ tipo: 'indefinido' });
        expect(f).not.toHaveBeenCalled();
    });
});

// O reenvio travado no ERP barra um novo (decisão deste app em 2026-12-15): o SH1909662KS ficou com o R-1 e o R-2.
describe('reenvioRecenteNoCosmos com o reenvio travado no ERP (ERP_DO_COSMOS)', () => {
    /** O R-1 de um mês antes (fora das 24 h), travado no ERP, com o id para o detalhe. */
    const TRAVADO = pedido('SH1909662KS-R-1', '2026-10-19T19:10:00-03:00', { id: 77, erp_status: 'integration_error' });
    const DETALHE = { id: 77, erp_status: 'integration_error', invoice_error: 'SKU sem saldo: KS03020 (CD-ES)' };

    /** A listagem e o detalhe do Cosmos, cada um pelo caminho dele. */
    function cosmos(listagem: unknown[], detalhe: unknown = DETALHE, statusDoDetalhe = 200) {
        return deps(async (url) => (String(url).includes('/orders?')
            ? respostaJson(listagem)
            : respostaJson(detalhe, statusDoDetalhe)));
    }

    beforeEach(() => {
        vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('on: o travado de qualquer idade ⇒ travado, com o motivo lido no detalhe do pedido', async () => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d, f } = cosmos([TRAVADO]);

        const r = await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d);

        expect(r).toEqual({
            tipo: 'travado',
            externalId: 'SH1909662KS-R-1',
            criadoEm: '2026-10-19T19:10:00-03:00',
            motivo: { curto: 'sem saldo no CD: KS03020 (CD-ES)', texto: 'SKU sem saldo: KS03020 (CD-ES)', semSaldo: true },
        });
        expect(f).toHaveBeenCalledTimes(2);
        expect(String(f.mock.calls[1][0])).toBe(`${COSMOS_URL}/organizations/4/orders/77`);
        expect(f.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer tok' });
    });

    it('on: o travado vale mais que um reenvio recente que seguiu (os dois sairiam)', async () => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d } = cosmos([TRAVADO, pedido('SH1909662KS-R-2', '2026-11-19T10:53:00-03:00', { id: 78, erp_status: 'waiting' })]);

        const r = await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d);

        expect(r).toMatchObject({ tipo: 'travado', externalId: 'SH1909662KS-R-1' });
    });

    it('on: o detalhe que não responde não solta a trava, só tira o motivo', async () => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d } = cosmos([TRAVADO], { error: 'boom' }, 500);

        const r = await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d);

        expect(r).toMatchObject({ tipo: 'travado', externalId: 'SH1909662KS-R-1', motivo: null });
    });

    it('on: sem o detalhe, o no_balance da listagem já diz que faltou saldo (o que decide não registrar)', async () => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d } = cosmos([{ ...TRAVADO, erp_status: 'no_balance' }], { error: 'boom' }, 500);

        const r = await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d);

        expect(r).toMatchObject({ tipo: 'travado', motivo: { curto: 'sem saldo no CD', texto: '', semSaldo: true } });
    });

    it.each([
        ['cancelado', { status: 'cancelled' }],
        ['com canceled_at', { canceled_at: '2026-11-01T10:00:00-03:00' }],
    ])('on: o travado %s não conta (fica como antes: nenhum, porque é de mais de 24 h)', async (_nome, extra) => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d, f } = cosmos([{ ...TRAVADO, ...extra }]);

        expect(await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
        expect(f).toHaveBeenCalledTimes(1);
    });

    it.each(['integrated', 'invoiced', 'waiting', undefined])('on: o reenvio com o erp_status %s não é travado', async (erpStatus) => {
        vi.stubEnv('ERP_DO_COSMOS', 'on');
        const { d } = cosmos([{ ...TRAVADO, erp_status: erpStatus }]);

        expect(await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
    });

    it('simular (o padrão): fica tudo como antes, e o log diz o que barraria', async () => {
        const { d, f } = cosmos([TRAVADO]);

        const r = await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d);

        expect(r).toEqual({ tipo: 'nenhum' });
        expect(f).toHaveBeenCalledTimes(1);
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('simular — barraria o novo reenvio, porque o SH1909662KS-R-1'));
    });

    it('off: nem olha o ERP', async () => {
        vi.stubEnv('ERP_DO_COSMOS', 'off');
        const { d } = cosmos([TRAVADO]);

        expect(await reenvioRecenteNoCosmos('kokeshi', '1909662', 'tok', PRAZO, AGORA, d)).toEqual({ tipo: 'nenhum' });
        expect(console.warn).not.toHaveBeenCalled();
    });
});

describe('reenviosDoPedidoNoCosmos (a listagem para a conferência do ERP no cron)', () => {
    beforeEach(() => vi.stubEnv('COSMOS_API_URL', COSMOS_URL));
    afterEach(() => vi.unstubAllEnvs());

    it('os reenvios do pedido, cancelados inclusive, com o id e o erp_status', async () => {
        const { d } = deps(async () => respostaJson([
            pedido('SH1909662KS-R-1', '2026-12-11T19:10:00-03:00', { id: 77, erp_status: 'integration_error' }),
            pedido('SH1909662KS-R-2', '2026-12-15T10:53:00-03:00', { id: 78, status: 'cancelled', erp_status: null }),
            pedido('SH1909662KS', '2026-11-01T10:00:00-03:00', { origin: 'shopify' }),
        ]));

        const r = await reenviosDoPedidoNoCosmos('kokeshi', 'SH1909662KS', 'tok', 8_000, d.fetch);

        expect(r).toEqual({
            ok: true,
            reenvios: [
                { id: 77, externalId: 'SH1909662KS-R-1', criadoEm: '2026-12-11T19:10:00-03:00', cancelado: false, erpStatus: 'integration_error' },
                { id: 78, externalId: 'SH1909662KS-R-2', criadoEm: '2026-12-15T10:53:00-03:00', cancelado: true, erpStatus: null },
            ],
        });
    });

    it('o Cosmos que não responde ⇒ ok: false com o motivo', async () => {
        const { d } = deps(async () => respostaJson({ error: 'x' }, 503));

        expect(await reenviosDoPedidoNoCosmos('kokeshi', 'SH1909662KS', 'tok', 8_000, d.fetch))
            .toEqual({ ok: false, motivo: 'o Cosmos respondeu HTTP 503' });
    });
});
