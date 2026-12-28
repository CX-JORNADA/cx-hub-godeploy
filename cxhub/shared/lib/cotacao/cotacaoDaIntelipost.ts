import { pausaDepoisDoLimite } from '../shopify/gateway';
import { servicoDesativado } from '../servicosDesativados';
import { CAIXA, cepComHifen, mensagemDaCotacao, NOME_DO_SERVICO, numeroOuNulo, pesoPorUnidade, servicoDoNome, type ItemCotacao, type Remessa } from './cotacao';

/**
 * A pergunta à Intelipost na cotação do bot (2026-12-28), puro: os ids, o corpo, a leitura da resposta
 * e a fila no ritmo do GoAccess. A decisão com as duas fontes está em `cotacao.ts`; as chamadas, em `cotacaoServer.ts`.
 *
 * Por que ela voltou (o lote de 24/12/2026, 580 pedidos): o site só devolve o que o checkout venderia, a melhor opção de
 * cada modalidade. "Não veio no site" foi lido como "não atende o CEP", e 14 reenvios pedidos por J&T saíram por outra
 * transportadora, com a Intelipost cotando a J&T para os 580. E o preço do site é o frete da cliente, não o custo.
 *
 * As perguntas (as da Central, `src/cxhub/cotacao.ts` de lá): `POST {INTELIPOST_GATEWAY_URL}/{marca}/quote_by_product`.
 * - com o `delivery_method_id` de uma transportadora: ela atende o CEP?
 * - sem o id: a melhor de cada modalidade da conta da marca. Quem falta nela pode atender: só a pergunta com o id nega.
 */

/** O serviço do Cosmos sem a modalidade → o `delivery_method_id` (a coluna `intelipost_id` da `carriers` do Cosmos). */
export const METODO_INTELIPOST: Readonly<Record<string, number>> = {
    'J&T': 17867,
    DIASLOG_STANDARD: 4682,
    LOGAN_EXPRESS: 19145,
    DIALOGO_STANDARD: 528,
    ANJUN_EXPRESS: 18105,
    LOG_SERVICOS: 20565,
    LOGGI_STANDARD: 264,
    CORREIOS_SEDEX: 2,
    DIASLOG_SP: 21196,
    CORREIOS_PAC: 1,
    DISSUDES_STANDARD: 14,
    MAGALOG: 20892,
};

const servicoDoMetodo = (id: number) => Object.keys(METODO_INTELIPOST).find(s => METODO_INTELIPOST[s] === id) || '';

/** De onde o reenvio sai quando o Data Mart não tem a remessa: o CEP do CD. Na Ápice, o ES é a Estoca. */
export function origemDoCd(marca: string, cd: string | null | undefined): string {
    if (String(cd ?? '').replace(/^CD\s+/i, '').trim().toUpperCase() === 'RJ') return '21535501';
    return marca === 'apice' ? '29161389' : '29170740';
}

/** O corpo do `quote_by_product`: com o `id`, uma transportadora; sem ele (null), as que a conta da marca oferece. */
export function corpoDaIntelipost(
    origem: string, destino: string, itens: ItemCotacao[], remessa: Remessa | null, id: number | null, sessao: string,
): Record<string, unknown> {
    const { total, unitario } = pesoPorUnidade(itens, remessa);
    const products = unitario != null
        ? itens.map(i => ({ sku_id: i.sku, quantity: i.quantidade, weight: unitario, cost_of_goods: Math.round(i.preco * 100) / 100, ...CAIXA }))
        : [{ sku_id: 'PEDIDO', quantity: 1, weight: total, cost_of_goods: remessa?.valor || 0, ...CAIXA }];
    return {
        origin_zip_code: cepComHifen(origem),
        destination_zip_code: cepComHifen(destino),
        products,
        additional_information: { ...(id ? { delivery_method_ids: [id] } : {}), ...(remessa?.canal ? { sales_channel: remessa.canal } : {}) },
        identification: { session: sessao },
    };
}

/** Uma transportadora que a Intelipost cotou para o CEP. */
export interface OpcaoDaIntelipost {
    servico: string;
    nome: string;
    /** O custo da transportadora (`provider_shipping_cost`), não o frete da cliente. */
    custo: number | null;
    /** Em dias úteis. */
    prazoDias: number | null;
}

/** O que a Intelipost respondeu a uma pergunta: as que atendem (vazia = nenhuma), ou a falha. */
export type CotacaoDaIntelipost = { ok: true; opcoes: OpcaoDaIntelipost[] } | { ok: false; mensagem: string };

const NAO_ATENDE = 'quote.no.delivery.options';

/**
 * A resposta em opções. O 400 com a key `quote.no.delivery.options` é "nenhuma atende"; o resto fora do 200 é falha. O
 * serviço sai do id ou, sem um conhecido, do nome (o mesmo do site). A desativada fica de fora: ela nunca atende.
 */
export function leituraDaIntelipost(status: number, corpo: unknown, marca?: string): CotacaoDaIntelipost {
    const c = corpo as { content?: { delivery_options?: unknown } | null; messages?: unknown } | null;
    if (status === 400 && Array.isArray(c?.messages) && c.messages.some(m => (m as { key?: unknown } | null)?.key === NAO_ATENDE)) {
        return { ok: true, opcoes: [] };
    }
    if (status !== 200) return { ok: false, mensagem: [`HTTP ${status}`, mensagemDaCotacao(corpo)].filter(Boolean).join(' ') };
    const lista = c?.content?.delivery_options;
    if (!Array.isArray(lista)) return { ok: false, mensagem: 'resposta sem delivery_options' };
    const opcoes: OpcaoDaIntelipost[] = [];
    for (const item of lista) {
        const o = (item ?? {}) as Record<string, unknown>;
        const nome = String(o.delivery_method_name ?? '').trim().slice(0, 80);
        const servico = servicoDoMetodo(Number(o.delivery_method_id)) || servicoDoNome(nome);
        if (!servico || servicoDesativado(servico, marca)) continue;
        const opcao = {
            servico, nome: nome || NOME_DO_SERVICO[servico] || servico,
            custo: numeroOuNulo(o.provider_shipping_cost), prazoDias: numeroOuNulo(o.delivery_estimate_business_days),
        };
        const i = opcoes.findIndex(x => x.servico === servico);
        if (i === -1) opcoes.push(opcao);
        else if ((opcao.custo ?? Infinity) < (opcoes[i].custo ?? Infinity)) opcoes[i] = opcao;
    }
    return { ok: true, opcoes };
}

/** Tudo o que a Intelipost disse numa cotação. */
export interface RespostaDaIntelipost {
    /** A pergunta com o id da original. null: não foi feita (a original está desativada ou não tem id). */
    original: CotacaoDaIntelipost | null;
    /** A pergunta sem o id: as opções da conta da marca. */
    conta: CotacaoDaIntelipost;
    /** A segunda rodada: a resposta pelo id de cada serviço que só o site trouxe e a Intelipost cotou. */
    peloId: ReadonlyMap<string, OpcaoDaIntelipost>;
}

// ─── A fila do GoAccess ──────────────────────────────────────────────────────

/** Uma chamada: o status, o corpo e o Retry-After, ou a falha de rede ou de tempo. */
export type RespostaDaChamada = { status: number; corpo: unknown; retryAfter: string | null } | { falha: string };

/** O limite do GoAccess por chave: 10 consultas a cada 10 s. */
const CONSULTAS = 10;
const JANELA_MS = 10_000;
/** Com menos do que isto de prazo, a consulta não começa. */
const MIN_CONSULTA_MS = 1_000;

/**
 * O ritmo do isolate, dividido entre as cotações dele: só horários, nunca a Promise de uma requisição.
 * shortcut: não enxerga os outros isolates nem a NF ao vivo, que usa a mesma chave; quem passar do limite leva o 429 e
 * volta para a fila. Se os 429 aparecerem no log, contar no env.DB.
 */
export const ritmoDoGoAccess = { inicios: [] as number[], pausaAte: 0 };

/** Espera a vez de uma consulta. false: o prazo acaba antes dela. */
async function vez(fim: number, agora: () => number, esperar: (ms: number) => Promise<void>): Promise<boolean> {
    const r = ritmoDoGoAccess;
    for (;;) {
        const t = agora();
        while (r.inicios.length && r.inicios[0] <= t - JANELA_MS) r.inicios.shift();
        const livreEm = Math.max(t, r.pausaAte, r.inicios.length >= CONSULTAS ? r.inicios[0] + JANELA_MS : 0);
        if (fim - livreEm < MIN_CONSULTA_MS) return false;
        if (livreEm === t) {
            r.inicios.push(t);
            return true;
        }
        await esperar(livreEm - t);
    }
}

/**
 * Uma consulta na fila. O 429 volta para ela, com a pausa do Retry-After (até 3 s) para todas; a falha passageira (rede,
 * tempo, 5xx) tem uma nova tentativa, como no site.
 */
export async function chamarNaFila(
    chamar: () => Promise<RespostaDaChamada>, fim: number, agora: () => number, esperar: (ms: number) => Promise<void>,
): Promise<RespostaDaChamada> {
    let ultima: RespostaDaChamada = { falha: 'sem tempo para perguntar (limite de consultas do GoAccess)' };
    let passageiras = 0;
    while (await vez(fim, agora, esperar)) {
        ultima = await chamar();
        if (!('falha' in ultima) && ultima.status === 429) {
            ritmoDoGoAccess.pausaAte = Math.max(ritmoDoGoAccess.pausaAte, agora() + pausaDepoisDoLimite(ultima.retryAfter));
        } else if (!('falha' in ultima || ultima.status >= 500) || passageiras++ > 0) break;
    }
    return ultima;
}
