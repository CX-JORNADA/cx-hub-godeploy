import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    aplicarTrocasDeSku,
    notaDaTrocaDeSku,
    skusRenomeadosDoPedido,
    sqlDosSkusRenomeados,
    trocasDeSkuDoPedido,
    type TrocaDeSku,
} from '@modules/reenvios/actions/skuAtual';
import { dadoDeEntregaQueFalta, buildCosmosResendBody } from '@modules/reenvios/actions/cosmosResend';
import { RESEND_DATA } from '../helpers/resend-fixtures';

const AGORA = 1_800_000_000_000;
const PRAZO = AGORA + 10_000;
const COSMOS_URL = 'https://cosmos.test/api/v3';

/** O catálogo do Cosmos por SKU, como o `GET /products?sku=` responde. */
function cosmosComProdutos(porSku: Record<string, Array<{ id: number; sku: string; active: boolean }>>) {
    return vi.fn(async (url: string | URL | Request) => {
        const sku = new URL(String(url)).searchParams.get('sku') ?? '';
        return new Response(JSON.stringify(porSku[sku] ?? []), { status: 200 });
    }) as unknown as typeof fetch;
}

describe('o SKU atual (2026-12-15)', () => {
    beforeEach(() => {
        vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    describe('sqlDosSkusRenomeados', () => {
        it('acha o pedido pelo order_number, por índice, e compara o SKU do item com o do catálogo atual, pela variante (v54)', () => {
            const sql = sqlDosSkusRenomeados('kokeshi', '926558');

            expect(sql).toContain("from gold.fct_shopify_orders where brand = 'kokeshi' and order_number = 926558");
            // A variante pela chave primária do catálogo, nunca pelo texto do SKU.
            expect(sql).toContain("join raw.shopify_products p on p.variant_id = d.variant_id and p.brand = 'kokeshi'");
            expect(sql).toContain('upper(trim(p.sku)) <> upper(trim(d.sku))');
            // Nada da regra das vendas de 120 dias, que passava de 12 s com o cache frio.
            expect(sql).not.toContain('interval');
            expect(sql).not.toContain('lateral');
        });
    });

    describe('skusRenomeadosDoPedido', () => {
        it('devolve os pares do Data Mart, sem repetir o SKU antigo', async () => {
            const consultar = vi.fn().mockResolvedValue([['KS03009', 'KS03044'], ['ks03009', 'KS03044'], ['KS02005', 'KS03046']]);

            const pares = await skusRenomeadosDoPedido('kokeshi', 'SH1953171KS', PRAZO, { consultar, agora: () => AGORA });

            expect(pares).toEqual([{ de: 'ks03009', para: 'KS03044' }, { de: 'KS02005', para: 'KS03046' }]);
            expect(consultar.mock.calls[0][0]).toContain('order_number = 1953171');
            expect(consultar.mock.calls[0][1]).toEqual({ timeoutMs: 10_000 });
        });

        it('a By Samia vai ao Data Mart como by_samia', async () => {
            const consultar = vi.fn().mockResolvedValue([]);

            await skusRenomeadosDoPedido('bysamia', 'SH39996BS', PRAZO, { consultar, agora: () => AGORA });

            expect(consultar.mock.calls[0][0]).toContain("brand = 'by_samia'");
        });

        it('o pedido GC não tem variante da Shopify da marca: nem consulta', async () => {
            const consultar = vi.fn();

            expect(await skusRenomeadosDoPedido('barbours', 'GC104306BB', PRAZO, { consultar, agora: () => AGORA })).toEqual([]);
            expect(consultar).not.toHaveBeenCalled();
        });

        it('o Data Mart fora ⇒ null (segue como veio)', async () => {
            const consultar = vi.fn().mockRejectedValue(new Error('Metabase não respondeu'));

            expect(await skusRenomeadosDoPedido('kokeshi', 'SH1953171KS', PRAZO, { consultar, agora: () => AGORA })).toBeNull();
        });

        it('sem prazo ⇒ null, sem consultar', async () => {
            const consultar = vi.fn();

            expect(await skusRenomeadosDoPedido('kokeshi', 'SH1953171KS', AGORA + 100, { consultar, agora: () => AGORA })).toBeNull();
            expect(consultar).not.toHaveBeenCalled();
        });
    });

    describe('trocasDeSkuDoPedido', () => {
        it('a troca vale quando o SKU novo existe ativo no Cosmos: os ids do antigo e o do novo', async () => {
            const consultar = vi.fn().mockResolvedValue([['KS03009', 'KS03044']]);
            const f = cosmosComProdutos({
                KS03009: [{ id: 11, sku: 'KS03009', active: true }],
                KS03044: [{ id: 22, sku: 'KS03044', active: true }],
            });

            const trocas = await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', PRAZO, { consultar, fetch: f, agora: () => AGORA });

            expect(trocas).toEqual([{ de: 'KS03009', para: 'KS03044', deIds: [11], paraId: 22 }]);
            expect(String(vi.mocked(f).mock.calls[0][0])).toBe(`${COSMOS_URL}/organizations/4/products?sku=KS03009`);
        });

        it('o SKU novo inativo no Cosmos ⇒ nenhuma troca', async () => {
            const consultar = vi.fn().mockResolvedValue([['KS03009', 'KS03044']]);
            const f = cosmosComProdutos({
                KS03009: [{ id: 11, sku: 'KS03009', active: true }],
                KS03044: [{ id: 22, sku: 'KS03044', active: false }],
            });

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', PRAZO, { consultar, fetch: f, agora: () => AGORA })).toEqual([]);
        });

        it('a busca por SKU que devolve outro SKU não conta', async () => {
            const consultar = vi.fn().mockResolvedValue([['KS03009', 'KS03044']]);
            const f = cosmosComProdutos({
                KS03009: [{ id: 11, sku: 'KS030090', active: true }],
                KS03044: [{ id: 22, sku: 'KS03044', active: true }],
            });

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', PRAZO, { consultar, fetch: f, agora: () => AGORA })).toEqual([]);
        });

        it('o teto da troca é 4 s desde o início, mesmo com prazo maior (v53): o Data Mart e o Cosmos recebem só o que sobra dele', async () => {
            let agora = AGORA;
            const consultar = vi.fn(async () => {
                agora += 1_500; // o Data Mart levou 1,5 s
                return [['KS03009', 'KS03044']];
            });
            const timeouts: number[] = [];
            const original = globalThis.setTimeout;
            vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
                timeouts.push(ms ?? 0);
                return original(fn, ms);
            }) as typeof setTimeout);
            const f = cosmosComProdutos({
                KS03009: [{ id: 11, sku: 'KS03009', active: true }],
                KS03044: [{ id: 22, sku: 'KS03044', active: true }],
            });

            const trocas = await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', AGORA + 12_000, { consultar, fetch: f, agora: () => agora });

            expect(trocas).toHaveLength(1);
            expect(consultar).toHaveBeenCalledWith(expect.any(String), { timeoutMs: 4_000 });
            expect(timeouts).toEqual([2_500, 2_500]);
        });

        it('o Data Mart que gasta os 4 s ⇒ nem pergunta ao Cosmos, e segue como veio', async () => {
            let agora = AGORA;
            const consultar = vi.fn(async () => {
                agora += 4_000;
                return [['KS03009', 'KS03044']];
            });
            const f = cosmosComProdutos({ KS03009: [{ id: 11, sku: 'KS03009', active: true }] });

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', AGORA + 12_000, { consultar, fetch: f, agora: () => agora })).toEqual([]);
            expect(f).not.toHaveBeenCalled();
        });

        it('o Cosmos fora ⇒ nenhuma troca', async () => {
            const consultar = vi.fn().mockResolvedValue([['KS03009', 'KS03044']]);
            const f = vi.fn().mockRejectedValue(new TypeError('fetch failed')) as unknown as typeof fetch;

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', PRAZO, { consultar, fetch: f, agora: () => AGORA })).toEqual([]);
        });

        it('nenhum SKU renomeado ⇒ nem pergunta ao Cosmos', async () => {
            const consultar = vi.fn().mockResolvedValue([]);
            const f = vi.fn() as unknown as typeof fetch;

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', 'token', PRAZO, { consultar, fetch: f, agora: () => AGORA })).toEqual([]);
            expect(f).not.toHaveBeenCalled();
        });

        it('sem token ⇒ nada', async () => {
            const consultar = vi.fn();

            expect(await trocasDeSkuDoPedido('kokeshi', 'SH1953171KS', undefined, PRAZO, { consultar })).toEqual([]);
            expect(consultar).not.toHaveBeenCalled();
        });
    });

    describe('aplicarTrocasDeSku', () => {
        const TROCA: TrocaDeSku = { de: 'KS03009', para: 'KS03044', deIds: [7], paraId: 70 };
        const DADOS = { ...RESEND_DATA, produtoReenviar: 'KS03009 - 2;KS030091 - 1', comentarios: 'COMENT' };

        it('troca o produto, o SKU no "Qual produto deve ser reenviado?" (palavra inteira) e põe a nota', () => {
            const { data, trocadas } = aplicarTrocasDeSku(DADOS, [TROCA]);

            expect(trocadas).toEqual([TROCA]);
            expect(data.apiData!.resendProducts).toEqual([{ product_id: 70, quantity: 2, unit_price: '49.90' }]);
            expect(data.produtoReenviar).toBe('KS03044 - 2;KS030091 - 1');
            expect(data.comentarios).toBe(`COMENT | ${notaDaTrocaDeSku([TROCA])}`);
            expect(notaDaTrocaDeSku([TROCA])).toBe('[CXHub] SKU antigo trocado pelo atual (a variante da Shopify mudou de SKU): KS03009 → KS03044');
        });

        it('sem item do SKU antigo, devolve o mesmo objeto', () => {
            const { data, trocadas } = aplicarTrocasDeSku(DADOS, [{ ...TROCA, deIds: [8] }]);

            expect(trocadas).toEqual([]);
            expect(data).toBe(DADOS);
        });
    });
});

describe('dadoDeEntregaQueFalta (2026-12-15)', () => {
    const corpo = (mudar: Record<string, string>) => {
        const base = buildCosmosResendBody(RESEND_DATA)!;
        return { order: { ...base.order, shipping_address: { ...base.order.shipping_address, ...mudar } } };
    };

    it('com tudo, nada falta', () => {
        expect(dadoDeEntregaQueFalta(corpo({}))).toBeNull();
    });

    it.each([
        [{ phone: '' }, 'o telefone da cliente (com DDD)'],
        [{ phone: '99990000' }, 'o telefone da cliente (com DDD)'],
        [{ name: ' ' }, 'o nome da cliente'],
        [{ street: '' }, 'o endereço de entrega (rua, cidade e UF)'],
        [{ city: '' }, 'o endereço de entrega (rua, cidade e UF)'],
        [{ postal_code: '0100100' }, 'o CEP de entrega'],
    ])('%o ⇒ falta %s', (mudar, falta) => {
        expect(dadoDeEntregaQueFalta(corpo(mudar))).toBe(falta);
    });

    it('o número e o bairro podem faltar: o ERP não os exige', () => {
        expect(dadoDeEntregaQueFalta(corpo({ number: '', neighborhood: '' }))).toBeNull();
    });

    it('o telefone com +55 vale', () => {
        expect(dadoDeEntregaQueFalta(corpo({ phone: '+5511999990000' }))).toBeNull();
    });
});
