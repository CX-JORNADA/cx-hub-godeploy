import { BRAND_TO_ORG_ID, type SupportedBrand } from '../../../shared/lib/constants';
import { MARCA_NO_DATA_MART } from '../../../shared/lib/datamart/pedidoDaShopifyServer';
import { consultarDataMart, literalSql } from '../../../shared/lib/metabase/index';
import { lerNumeroDaLoja } from '../../../shared/lib/pedido/numeroDaLoja';
import type { ResendSubmissionData } from '../types/index';

/**
 * O SKU antigo trocado pelo atual antes do `POST /resend` (decisão deste app em 2026-12-15, depois da conversa com o
 * Cosmos: "tem que usar o SKU atualizado").
 *
 * A marca renomeia o SKU de uma variante da Shopify (a do Chuva de Ozônio era KS03009 e virou KS03044 em 17/06/2026). O
 * catálogo do Cosmos guarda os dois produtos, os dois ativos, e o reenvio que copia o item do pedido original leva o
 * `product_id` do antigo. O Cosmos cria o `-R-n`, e o ERP dele (a loja Shopify do CD) o recusa: não há mais variante com
 * aquele SKU. Desde 08/12, todo reenvio com SKU antigo travava assim, sem NF.
 *
 * Como saber que mudou: pela **variante** do item no pedido original, nunca pelo texto do SKU. A variante que hoje vende
 * com outro SKU foi renomeada. O KS03020 passou 2 dias na variante do sabonete e é outro produto de verdade (o Sérum
 * Booster): por isso vale o SKU da venda mais recente da variante, e só com pelo menos 2 vendas nos últimos 120 dias.
 * A fonte é a `gold.shopify_order_items` do Data Mart.
 *
 * Fica de fora o que não tem variante no pedido: o componente de kit (o kit é uma variante só) e o pedido GC, que não
 * vem da Shopify da marca. Esses seguem como vieram.
 *
 * Nunca lança, nem atrasa o reenvio além do teto: o que não deu para conferir segue como veio, com o motivo no log.
 *
 * ⚠️ Server-only (Data Mart e Cosmos com o token de quem pede): fora do barrel.
 */

const LOG = '[SKU atual]';
/** A janela das vendas que dizem qual é o SKU de hoje da variante. */
const JANELA_DAS_VENDAS_DIAS = 120;
/** O mínimo de vendas com o SKU novo na variante, para um SKU de passagem (o KS03020) não valer como o atual. */
const MINIMO_DE_VENDAS = 2;
/**
 * O teto da troca inteira (o Data Mart e as leituras no Cosmos), contado do início, que é junto do dedup (v53,
 * 2026-12-15). Com o teto da conferência (12 s), um reenvio da Kokeshi esperou 12 s pelo Data Mart e levou 14 s: as
 * variantes mais vendidas têm dezenas de milhares de linhas na janela, e o índice em `variant_id` não evita ler cada uma.
 * Com o cache quente a consulta leva ~0,2 s; frio, passa do teto, e o reenvio segue como veio, como em toda falha.
 */
export const TETO_DA_TROCA_DE_SKU_MS = 4_000;
/** Cada leitura de produto no Cosmos: a busca por SKU responde em menos de 1 s. */
const TETO_DA_LEITURA_NO_COSMOS_MS = 5_000;
/** O mínimo que precisa sobrar do prazo para começar uma leitura. */
const MINIMO_PARA_LER_MS = 500;

export interface SkuRenomeado {
    /** O SKU do item no pedido original */
    de: string;
    /** O SKU que a mesma variante vende hoje */
    para: string;
}

export interface TrocaDeSku extends SkuRenomeado {
    /** Os produtos do Cosmos com o SKU antigo (o reenvio que usar um deles é trocado) */
    deIds: number[];
    /** O produto ativo do Cosmos com o SKU atual */
    paraId: number;
}

export interface DepsDoSkuAtual {
    consultar?: typeof consultarDataMart;
    fetch?: typeof fetch;
    agora?: () => number;
}

/**
 * Os itens do pedido original cuja variante vende hoje com outro SKU. O pedido é achado pelo `order_number`, por índice,
 * como em `sqlDoPedidoDaShopify`; o SKU de hoje é o da venda mais recente da variante na janela.
 */
export function sqlDosSkusRenomeados(marcaNoDataMart: string, numero: string): string {
    const marca = literalSql(marcaNoDataMart);
    return `with do_pedido as (
  select distinct i.variant_id, i.sku from gold.shopify_order_items i
  where i.order_id = (select order_id from gold.fct_shopify_orders where brand = ${marca} and order_number = ${numero} order by order_id desc limit 1)
    and i.variant_id is not null and coalesce(trim(i.sku), '') <> ''
)
select d.sku as sku_do_pedido, u.sku as sku_atual
from do_pedido d
join lateral (
  select i.sku, max(i.created_at) as ultima, count(*) as vendas from gold.shopify_order_items i
  where i.variant_id = d.variant_id and i.brand = ${marca} and coalesce(trim(i.sku), '') <> ''
    and i.created_at >= now() - interval '${JANELA_DAS_VENDAS_DIAS} days'
  group by i.sku order by max(i.created_at) desc limit 1
) u on true
where upper(trim(u.sku)) <> upper(trim(d.sku)) and u.vendas >= ${MINIMO_DE_VENDAS}`;
}

const mesmoSku = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** Os SKUs renomeados do pedido, no Data Mart. `null` = não deu para saber (o motivo vai ao log). */
export async function skusRenomeadosDoPedido(
    brand: SupportedBrand,
    numeroPedido: string,
    prazo: number,
    deps: DepsDoSkuAtual = {},
): Promise<SkuRenomeado[] | null> {
    const lido = lerNumeroDaLoja(numeroPedido, brand);
    const marca = MARCA_NO_DATA_MART.get(brand);
    // O GC não tem variante da Shopify da marca: segue como veio.
    if (!lido || lido.prefixo === 'GC' || !marca || !/^\d{1,12}$/.test(lido.digitos)) return [];
    const restante = prazo - (deps.agora ?? Date.now)();
    if (restante < MINIMO_PARA_LER_MS) {
        console.warn(`${LOG} ${brand} ${numeroPedido}: sem prazo para conferir os SKUs no Data Mart — segue como veio`);
        return null;
    }
    try {
        const linhas = await (deps.consultar ?? consultarDataMart)(sqlDosSkusRenomeados(marca, lido.digitos), { timeoutMs: restante });
        const pares = new Map<string, SkuRenomeado>();
        for (const [de, para] of linhas) {
            if (typeof de !== 'string' || typeof para !== 'string' || !de.trim() || !para.trim()) continue;
            pares.set(de.trim().toUpperCase(), { de: de.trim(), para: para.trim() });
        }
        return [...pares.values()];
    } catch (erro) {
        console.warn(`${LOG} ${brand} ${numeroPedido}: não deu para conferir os SKUs no Data Mart (${descrever(erro)}) — segue como veio`);
        return null;
    }
}

interface ProdutoNoCosmos {
    id: number;
    sku: string;
    active: boolean;
}

/** Os produtos do Cosmos com o SKU (a busca do catálogo por `?sku=`). `null` = sem resposta. Nunca lança. */
async function produtosDoSku(
    brand: SupportedBrand,
    sku: string,
    token: string,
    prazo: number,
    deps: DepsDoSkuAtual,
): Promise<ProdutoNoCosmos[] | null> {
    const baseUrl = process.env.COSMOS_API_URL;
    const restante = Math.min(TETO_DA_LEITURA_NO_COSMOS_MS, prazo - (deps.agora ?? Date.now)());
    if (!baseUrl || restante < MINIMO_PARA_LER_MS) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), restante);
    try {
        const res = await (deps.fetch ?? fetch)(
            `${baseUrl}/organizations/${BRAND_TO_ORG_ID[brand]}/products?sku=${encodeURIComponent(sku)}`,
            { method: 'GET', headers: { Authorization: `Bearer ${token}`, accept: 'application/json' }, signal: controller.signal },
        );
        if (res.status !== 200) {
            await res.body?.cancel().catch(() => { });
            return null;
        }
        const corpo = await res.json().catch(() => null);
        if (!Array.isArray(corpo)) return null;
        return corpo.flatMap((p) => {
            const id = Number((p as { id?: unknown })?.id);
            const doSku = (p as { sku?: unknown })?.sku;
            if (!Number.isInteger(id) || typeof doSku !== 'string') return [];
            return [{ id, sku: doSku, active: (p as { active?: unknown }).active === true }];
        });
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * As trocas que valem para o pedido: o SKU renomeado cujo novo existe ativo no Cosmos. O reenvio só muda se usar um dos
 * produtos do SKU antigo (`aplicarTrocasDeSku`). Nunca lança; sem conferir, nenhuma troca.
 */
export async function trocasDeSkuDoPedido(
    brand: SupportedBrand,
    numeroPedido: string,
    token: string | undefined,
    prazo: number,
    deps: DepsDoSkuAtual = {},
): Promise<TrocaDeSku[]> {
    if (!token || !numeroPedido) return [];
    const ate = Math.min(prazo, (deps.agora ?? Date.now)() + TETO_DA_TROCA_DE_SKU_MS);
    const renomeados = await skusRenomeadosDoPedido(brand, numeroPedido, ate, deps);
    if (!renomeados?.length) return [];
    const trocas: TrocaDeSku[] = [];
    for (const par of renomeados) {
        const [antigos, atuais] = await Promise.all([
            produtosDoSku(brand, par.de, token, ate, deps),
            produtosDoSku(brand, par.para, token, ate, deps),
        ]);
        const deIds = (antigos ?? []).filter((p) => mesmoSku(p.sku, par.de)).map((p) => p.id);
        const atual = (atuais ?? []).find((p) => mesmoSku(p.sku, par.para) && p.active);
        if (!atual || !deIds.length) {
            const porque = antigos === null || atuais === null ? 'o Cosmos não respondeu' : !atual ? `o ${par.para} não está ativo no Cosmos` : `o ${par.de} não está no Cosmos`;
            console.warn(`${LOG} ${brand} ${numeroPedido}: ${par.de} virou ${par.para} na Shopify, mas ${porque} — segue como veio`);
            continue;
        }
        trocas.push({ ...par, deIds: deIds.filter((id) => id !== atual.id), paraId: atual.id });
    }
    return trocas.filter((t) => t.deIds.length > 0);
}

/** A nota da troca, nos comentários do caso e da linha. */
export function notaDaTrocaDeSku(trocas: ReadonlyArray<SkuRenomeado>): string {
    const lista = trocas.map((t) => `${t.de} → ${t.para}`).join(', ');
    return `[CXHub] SKU antigo trocado pelo atual (a variante da Shopify mudou de SKU): ${lista}`;
}

/**
 * O reenvio com o produto do SKU atual no lugar do antigo, e o SKU trocado também no "Qual produto deve ser reenviado?"
 * (o que a planilha e o Metabase mostram), com a nota nos comentários. Sem item do SKU antigo, devolve o mesmo objeto.
 */
export function aplicarTrocasDeSku(
    data: ResendSubmissionData,
    trocas: ReadonlyArray<TrocaDeSku>,
): { data: ResendSubmissionData; trocadas: TrocaDeSku[] } {
    const produtos = data.apiData?.resendProducts;
    if (!data.apiData || !produtos?.length || !trocas.length) return { data, trocadas: [] };
    const trocadas = trocas.filter((t) => produtos.some((p) => t.deIds.includes(p.product_id)));
    if (!trocadas.length) return { data, trocadas: [] };
    const resendProducts = produtos.map((p) => {
        const troca = trocadas.find((t) => t.deIds.includes(p.product_id));
        return troca ? { ...p, product_id: troca.paraId } : p;
    });
    const produtoReenviar = trocadas.reduce(
        (texto, t) => texto.replace(new RegExp(`(?<![A-Za-z0-9])${escaparRegex(t.de)}(?![A-Za-z0-9])`, 'gi'), t.para),
        data.produtoReenviar ?? '',
    );
    return {
        data: {
            ...data,
            produtoReenviar,
            comentarios: [data.comentarios, notaDaTrocaDeSku(trocadas)].filter(Boolean).join(' | '),
            apiData: { ...data.apiData, resendProducts },
        },
        trocadas,
    };
}

function escaparRegex(texto: string): string {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function descrever(erro: unknown): string {
    return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
