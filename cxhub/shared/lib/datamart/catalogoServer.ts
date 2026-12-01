import { consultarDataMart, literalSql, MetabaseError } from '../metabase/index';
import { montarCatalogo, type CatalogoItem, type LinhaDoDataMart, type LinhaDoTiny, type MarcaDoCatalogo } from './catalogo';

/**
 * A leitura do catálogo das marcas sem Cosmos no Data Mart, pelo Metabase (ADR-016), com uma cópia por marca: na memória
 * do isolate e, no app do GoDeploy, também na guarda que o worker instala (`usarGuardaDoCatalogo`: o env.DB, renovado
 * pelo cron). Ver "A cópia guardada", abaixo.
 *
 * ⚠️ **Server-only** (lê `METABASE_API_KEY` pelo cliente do Metabase): fora do barrel de propósito. Importe por
 * `@shared/lib/datamart/catalogoServer`.
 */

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
 * passa disso com ele frio: os 5 s padrão do Metabase ficariam no limite. Em 2026-12-01, com a réplica disputando disco,
 * levou 27 s (25 s só lendo do disco). Por isso a tela quase nunca a roda: ela lê a cópia guardada, que o cron renova
 * com teto próprio (`TETOS_DO_CRON`, em `api/cacheDoCatalogo.ts`).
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

/** Os tetos de uma leitura ao vivo: a tela usa os padrões; o cron, que não tem ninguém esperando, pode esperar mais. */
export interface TetosDaLeitura {
    /** O catálogo e, na Ápice, a cópia do cadastro do Tiny (padrão: os 5 s do cliente do Metabase) */
    padraoMs?: number;
    /** As vendas no varejo da Ápice (padrão: `TETO_DAS_VENDAS_NO_VAREJO_MS`) */
    vendasNoVarejoMs?: number;
}

/**
 * A leitura ao vivo no Data Mart, sem cópia nenhuma: o catálogo e, na Ápice, o cadastro e as vendas do Tiny do varejo.
 * Falha do Metabase, em qualquer das consultas, sobe como `MetabaseError`: sem a prova do varejo, a Ápice não monta um
 * catálogo que o robô do Olist recusaria.
 */
export async function lerCatalogoNoDataMart(marca: MarcaDoCatalogo, tetos: TetosDaLeitura = {}): Promise<CatalogoItem[]> {
    const padrao = tetos.padraoMs === undefined ? {} : { timeoutMs: tetos.padraoMs };
    const [linhas, tiny, vendidos] = await Promise.all([
        consultar(sqlDoCatalogo(marca), `catálogo da ${marca}`, padrao),
        marca === 'apice' ? consultar(SQL_DO_TINY_DA_APICE, 'Tiny da Ápice', padrao) : Promise.resolve([]),
        marca === 'apice'
            ? consultar(SQL_VENDIDOS_NO_VAREJO_DA_APICE, 'vendas no varejo da Ápice', {
                timeoutMs: tetos.vendasNoVarejoMs ?? TETO_DAS_VENDAS_NO_VAREJO_MS,
            })
            : Promise.resolve([]),
    ]);
    return montarCatalogo(marca, linhas.map(linhaDoDataMart), tiny.map(linhaDoTiny), vendidos.map(([codigo]) => texto(codigo)));
}

// ─── A cópia guardada (adaptação do app GoDeploy, 2026-12-01) ────────────────────────────────────────────────────────
//
// Em 01/12/2026 a réplica do Data Mart ficou sem folga de disco, e as vendas no varejo da Ápice passaram de ~2,3 s para
// ~27 s: a tela pedia o catálogo, esperava 15 s e recebia 502 em quase toda chamada. A cópia em memória não segurava,
// porque cada isolate do Worker tem a sua e começa vazio. Agora a cópia mora numa guarda que sobrevive aos isolates (o
// env.DB, instalado pelo worker com `usarGuardaDoCatalogo`), o cron a renova de hora em hora fora da tela, e a tela só lê
// o Data Mart ao vivo quando a cópia passa de `VALIDADE_DO_CATALOGO_MS`. Se essa leitura falhar, vale a cópia velha até
// `VALIDADE_MAXIMA_DO_CATALOGO_MS`. Ela foi montada com a prova do varejo do dia em que foi lida, então a regra do Olist
// continua valendo.

/** Até quando a cópia vale sem tentar o Data Mart de novo (o cron a renova a cada hora; isto é a folga dele). */
export const VALIDADE_DO_CATALOGO_MS = 6 * 60 * 60 * 1000;

/** Até quando a cópia velha ainda serve quando o Data Mart falha: o cadastro muda pouco, e sem ela a tela não tem mimo. */
export const VALIDADE_MAXIMA_DO_CATALOGO_MS = 7 * 24 * 60 * 60 * 1000;

/** Quanto o isolate confia no que já leu da guarda antes de ler de novo (para enxergar a renovação do cron). */
export const VALIDADE_NA_MEMORIA_MS = 5 * 60 * 1000;

export interface CatalogoGuardado {
    produtos: CatalogoItem[];
    /** Quando foi lido do Data Mart (ms) */
    lidoEm: number;
}

/** Onde a cópia mora entre isolates. Sem guarda (os testes do CX Hub), vale só a memória, como antes. */
export interface GuardaDoCatalogo {
    ler(marca: MarcaDoCatalogo): Promise<CatalogoGuardado | null>;
    guardar(marca: MarcaDoCatalogo, guardado: CatalogoGuardado): Promise<void>;
}

let guarda: GuardaDoCatalogo | null = null;

export function usarGuardaDoCatalogo(nova: GuardaDoCatalogo | null): void {
    guarda = nova;
}

const naMemoria = new Map<MarcaDoCatalogo, { confiarAte: number; guardado: CatalogoGuardado }>();

const horas = (ms: number) => Math.round(ms / 360_000) / 10;

/** A guarda que não responde não derruba o catálogo: vira "sem cópia", e a leitura segue para o Data Mart. */
async function lerDaGuarda(marca: MarcaDoCatalogo): Promise<CatalogoGuardado | null> {
    if (!guarda) return null;
    try {
        return await guarda.ler(marca);
    } catch (erro) {
        console.error(`[Catálogo] a cópia guardada da ${marca} não respondeu: ${erro instanceof Error ? erro.message : String(erro)}`);
        return null;
    }
}

async function guardarNaGuarda(marca: MarcaDoCatalogo, guardado: CatalogoGuardado): Promise<void> {
    if (!guarda) return;
    try {
        await guarda.guardar(marca, guardado);
    } catch (erro) {
        console.error(`[Catálogo] não guardou a cópia da ${marca}: ${erro instanceof Error ? erro.message : String(erro)}`);
    }
}

/**
 * O catálogo da marca, nesta ordem:
 * 1. a memória do isolate, por até `VALIDADE_NA_MEMORIA_MS`;
 * 2. a cópia da guarda (ou a da memória, sem guarda) com menos de `VALIDADE_DO_CATALOGO_MS`;
 * 3. o Data Mart ao vivo, que renova a guarda;
 * 4. se o Data Mart falhar, a cópia velha com menos de `VALIDADE_MAXIMA_DO_CATALOGO_MS`, com aviso no log.
 *
 * Sem cópia nenhuma, a falha do Metabase sobe como `MetabaseError` (a rota responde 502), e nada é guardado.
 */
export async function catalogoDaMarca(marca: MarcaDoCatalogo, agora: number = Date.now()): Promise<CatalogoItem[]> {
    const daMemoria = naMemoria.get(marca);
    if (daMemoria && daMemoria.confiarAte > agora && agora - daMemoria.guardado.lidoEm < VALIDADE_DO_CATALOGO_MS) {
        return daMemoria.guardado.produtos;
    }

    const daGuarda = await lerDaGuarda(marca);
    const copia = daGuarda && (!daMemoria || daGuarda.lidoEm >= daMemoria.guardado.lidoEm) ? daGuarda : daMemoria?.guardado ?? null;
    if (copia && agora - copia.lidoEm < VALIDADE_DO_CATALOGO_MS) {
        naMemoria.set(marca, { confiarAte: agora + VALIDADE_NA_MEMORIA_MS, guardado: copia });
        return copia.produtos;
    }

    try {
        const novo: CatalogoGuardado = { produtos: await lerCatalogoNoDataMart(marca), lidoEm: agora };
        naMemoria.set(marca, { confiarAte: agora + VALIDADE_NA_MEMORIA_MS, guardado: novo });
        await guardarNaGuarda(marca, novo);
        return novo.produtos;
    } catch (falha) {
        if (falha instanceof MetabaseError && copia && agora - copia.lidoEm < VALIDADE_MAXIMA_DO_CATALOGO_MS) {
            console.warn(`[Catálogo] o Data Mart falhou na ${marca} (${falha.message}); servindo a cópia de ${horas(agora - copia.lidoEm)} h`);
            return copia.produtos;
        }
        throw falha;
    }
}

/** Esvazia a memória do isolate (testes). A guarda fica como está: quem a instalou a esvazia. */
export function esquecerCatalogos(): void {
    naMemoria.clear();
}
