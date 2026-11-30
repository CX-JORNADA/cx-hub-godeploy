import { consultarDataMart, literalSql } from '../metabase/index';
import { montarCatalogo, type CatalogoItem, type LinhaDoDataMart, type LinhaDoTiny, type MarcaDoCatalogo } from './catalogo';

/**
 * A leitura do catálogo das marcas sem Cosmos no Data Mart, pelo Metabase (ADR-016), com cache em memória por marca.
 *
 * ⚠️ **Server-only** (lê `METABASE_API_KEY` pelo cliente do Metabase): fora do barrel de propósito. Importe por
 * `@shared/lib/datamart/catalogoServer`.
 */

/** Quanto o catálogo de uma marca fica guardado: o cadastro muda pouco, e a tela o pede a cada reenvio. */
export const VALIDADE_DO_CATALOGO_MS = 6 * 60 * 60 * 1000;

/** O `/api/dataset` do Metabase corta a consulta avulsa em 2.000 linhas, sem erro. */
const LIMITE_DE_LINHAS_DO_METABASE = 2000;

/** Os avulsos da marca, ordenados pelo SKU (a ordem desempata a deduplicação). */
export function sqlDoCatalogo(marca: MarcaDoCatalogo): string {
    return `select sku, nome, ativo, codigo_shopify, preco_loja_ref
from gold.dim_produto_gobeauty
where marca = ${literalSql(marca)} and is_kit = false
order by sku collate "C"`;
}

/**
 * Os códigos numéricos do Tiny da Ápice, um por linha: o nome da linha ativa mais recente (pela `data_criacao`, que é
 * texto `dd/mm/aaaa hh:mm:ss`) e se o código está ativo em alguma empresa. Só os numéricos, porque o SKU da Ápice no
 * catálogo é sempre numérico.
 */
export const SQL_DO_TINY_DA_APICE = `select distinct on (codigo) codigo, nome,
  bool_or(coalesce(situacao, '') <> 'I') over (partition by codigo) as ativo
from api.vw_tiny_cadastro_produtos
where empresa like 'AP COSMETICS%' and codigo ~ '^[0-9]+$'
order by codigo,
  (coalesce(situacao, '') <> 'I') desc,
  case when data_criacao ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2}$'
    then to_timestamp(data_criacao, 'DD/MM/YYYY HH24:MI:SS') end desc nulls last,
  empresa, id`;

/** Quantos dias de venda no varejo provam que o SKU ainda existe no Tiny (a prova que a cópia do cadastro não dá). */
export const DIAS_DE_VENDA_NO_VAREJO = 180;

/**
 * A consulta das vendas leva ~2,3 s com o banco aquecido (medido em 2026-11-30, ~1,35 milhão de itens em 180 dias) e
 * passa disso com ele frio: os 5 s padrão do Metabase ficariam no limite. Ela roda junto das outras duas, e o catálogo
 * fica 6 h guardado, então o teto maior só pesa na primeira leitura.
 */
export const TETO_DAS_VENDAS_NO_VAREJO_MS = 15_000;

/**
 * Os códigos numéricos vendidos no Tiny do varejo da Ápice (as empresas `AP COSMETICS` do ES, do RJ e de SP) nos últimos
 * `DIAS_DE_VENDA_NO_VAREJO` dias. São as tabelas de pedidos do Tiny, que o Data Mart atualiza todo dia, ao contrário da
 * cópia do cadastro (parada em 16/09/2025). O pedido entra pela data (índice) e os itens pelo `id_pedido`.
 */
export const SQL_VENDIDOS_NO_VAREJO_DA_APICE = ['es', 'rj', 'sp']
    .map((cd) => `select i.codigo_produto from api.tiny_pedidos_ap_cosmetics_${cd}_itens i
where i.codigo_produto ~ '^[0-9]+$'
  and i.id_pedido in (select p.id_pedido from api.tiny_pedidos_ap_cosmetics_${cd} p where p.data_pedido >= current_date - ${DIAS_DE_VENDA_NO_VAREJO})`)
    .join('\nunion\n');

const texto = (valor: unknown): string => (valor === null || valor === undefined ? '' : String(valor));

function linhaDoDataMart([sku, nome, ativo, codigoShopify, preco]: unknown[]): LinhaDoDataMart {
    return {
        sku: texto(sku),
        nome: texto(nome),
        ativo: ativo === true,
        codigoShopify: codigoShopify === null || codigoShopify === undefined ? null : String(codigoShopify),
        preco: typeof preco === 'number' || typeof preco === 'string' ? preco : null,
    };
}

function linhaDoTiny([codigo, nome, ativo]: unknown[]): LinhaDoTiny {
    return { codigo: texto(codigo), nome: texto(nome), ativo: ativo === true };
}

async function consultar(sql: string, oQue: string, opcoes: { timeoutMs?: number } = {}): Promise<unknown[][]> {
    const linhas = await consultarDataMart(sql, opcoes);
    if (linhas.length >= LIMITE_DE_LINHAS_DO_METABASE) {
        console.warn(`[Catálogo] ${oQue}: ${linhas.length} linhas, o limite do Metabase — o catálogo pode ter vindo cortado`);
    }
    return linhas;
}

const guardados = new Map<MarcaDoCatalogo, { validoAte: number; produtos: CatalogoItem[] }>();

/**
 * O catálogo da marca: do cache, se foi lido há menos de `VALIDADE_DO_CATALOGO_MS`, ou do Data Mart (a Ápice lê também o
 * cadastro e as vendas do Tiny do varejo). Falha do Metabase, em qualquer das consultas, sobe como `MetabaseError` e nada
 * é guardado: sem a prova do varejo, a Ápice não monta um catálogo que o robô do Olist recusaria.
 */
export async function catalogoDaMarca(marca: MarcaDoCatalogo, agora: number = Date.now()): Promise<CatalogoItem[]> {
    const guardado = guardados.get(marca);
    if (guardado && guardado.validoAte > agora) return guardado.produtos;

    const [linhas, tiny, vendidos] = await Promise.all([
        consultar(sqlDoCatalogo(marca), `catálogo da ${marca}`),
        marca === 'apice' ? consultar(SQL_DO_TINY_DA_APICE, 'Tiny da Ápice') : Promise.resolve([]),
        marca === 'apice'
            ? consultar(SQL_VENDIDOS_NO_VAREJO_DA_APICE, 'vendas no varejo da Ápice', { timeoutMs: TETO_DAS_VENDAS_NO_VAREJO_MS })
            : Promise.resolve([]),
    ]);
    const produtos = montarCatalogo(marca, linhas.map(linhaDoDataMart), tiny.map(linhaDoTiny), vendidos.map(([codigo]) => texto(codigo)));
    guardados.set(marca, { validoAte: agora + VALIDADE_DO_CATALOGO_MS, produtos });
    return produtos;
}

/** Esvazia o cache (testes). */
export function esquecerCatalogos(): void {
    guardados.clear();
}
