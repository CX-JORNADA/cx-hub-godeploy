import type { SupportedBrand } from '../constants';
import { BRAND_CODE_NA_INTELIPOST } from '../datamart/nfDaIntelipostServer';
import { numeroDasLeituras } from '../datamart/pedido';
import { consultarDataMart, literalSql } from '../metabase/index';
import { pareceGc } from '../pedido/numeroDaLoja';
import { acessoAoGateway, pausaDepoisDoLimite } from '../shopify/gateway';
import { servicoDesativado } from '../servicosDesativados';
import {
    API_COTACAO_SITE,
    cepDigitos,
    corpoDaCotacao,
    cotadasPelaIntelipost,
    decidirCotacao,
    intelipostRespondeu,
    leituraDaCotacao,
    opcoesDaCotacao,
    originalSemCotar,
    remessaDaLinha,
    servicoDoNome,
    type CotacaoDoSite,
    type DecisaoDaCotacao,
    type FontesDaCotacao,
    type ItemCotacao,
    type OpcaoDaCotacao,
    type OpcaoDoSite,
    type OriginalDaCotacao,
    type Remessa,
} from './cotacao';
import {
    chamarNaFila,
    corpoDaIntelipost,
    leituraDaIntelipost,
    METODO_INTELIPOST,
    origemDoCd,
    type CotacaoDaIntelipost,
    type OpcaoDaIntelipost,
    type RespostaDaChamada,
    type RespostaDaIntelipost,
} from './cotacaoDaIntelipost';

/**
 * A cotação do reenvio do bot na API de cotação do site da Gobeaute (2026-12-10) e na Intelipost
 * (de 08 a 10/12, e de novo desde 2026-12-28), ao mesmo tempo. As regras estão em `cotacao.ts` e `cotacaoDaIntelipost.ts`;
 * aqui ficam as chamadas, a remessa no Data Mart e a memória.
 *
 * ⚠️ **Server-only** (lê a `COTACAO_GOBEAUTE_API_KEY`, as `INTELIPOST_GATEWAY_*` e o Data Mart): importe pelo caminho completo. O CEP é dado da
 * cliente: o inteiro nunca vai ao log, e a chave, a lugar nenhum.
 *
 * A memória (a guarda, no `env.DB`, instalada pelo `worker.ts`: `api/cacheDaCotacao.ts`): a resposta do site vale 3 dias
 * por marca e CEP de 8 dígitos (pedido do usuário em 07/12/2026: "se tiver um mesmo cep para um outro pedido, só
 * reutiliza"). O peso não entra na chave: o preço guardado é o do primeiro pedido, e serve de desempate. A resposta sem
 * nenhuma opção não vale da memória: o site é perguntado de novo (2026-12-24); "sem resposta" nunca é guardada.
 * Sem guarda (os testes do CX Hub), não há memória: cada cotação pergunta ao site. A Intelipost não tem memória.
 */

const LOG = '[Cotação no bot]';

/** Até quando a resposta guardada do site vale para a mesma marca e o mesmo CEP. */
export const VALIDADE_DA_COTACAO_MS = 3 * 24 * 60 * 60 * 1000;
/** Teto de cada chamada ao site e à Intelipost (o da Central). */
export const COTACAO_TIMEOUT_MS = 8_000;
/** Teto da remessa no Data Mart: sem ela, 1 kg. */
export const COTACAO_DATAMART_TIMEOUT_MS = 4_000;
/** Teto da cotação inteira: o Data Mart e duas chamadas ao site. Quem chama ainda limita pelo prazo dele. */
export const PRAZO_DA_COTACAO_MS = 25_000;
/** Abaixo disto de prazo, a cotação nem começa: sem resposta. */
const MIN_PRAZO_MS = 2_000;

export interface CotacaoGuardada {
    opcoes: OpcaoDoSite[];
    /** Quando o site respondeu (ms). */
    em: number;
}

/** Onde a memória da cotação mora entre isolates (o `env.DB`). Erro da guarda vira "sem memória", nunca falha da cotação. */
export interface GuardaDaCotacao {
    /** A resposta guardada desta chave com `em` a partir de `desde`, ou null. */
    ler(chave: string, desde: number): Promise<CotacaoGuardada | null>;
    guardar(chave: string, cotacao: CotacaoGuardada): Promise<void>;
}

let guarda: GuardaDaCotacao | null = null;

export function usarGuardaDaCotacao(nova: GuardaDaCotacao | null): void {
    guarda = nova;
}

/** A chave da resposta guardada: a marca e o CEP de 8 dígitos (o caminho e o destino da pergunta). */
export function chaveDaCotacao(marca: string, destino: string): string {
    return `${marca}|${destino}`;
}

/**
 * A remessa mais recente do pedido com peso, pelo índice `(shopify_order_number, brand_code)` (o da NF), ou pelo
 * `sales_order_number` no pedido da Gocreators.
 */
export function sqlDaRemessa(marca: SupportedBrand, numero: string): string {
    const filtro = pareceGc(numero) ? `sales_order_number = ${literalSql(numero)}` : `shopify_order_number = ${literalSql(numero)}`;
    return `select dispatched_weight, invoice_products_value, origin_zip_code, sales_channel from gold.fct_intelipost_orders
where ${filtro} and brand_code = ${literalSql(BRAND_CODE_NA_INTELIPOST[marca])} and dispatched_weight > 0
order by created_iso desc nulls last limit 1`;
}

/** O pedido do reenvio, como a cotação precisa dele. */
export interface PedidoParaCotar {
    marca: SupportedBrand | 'apice';
    numeroPedido: string;
    /** A transportadora que o reenvio usaria: o `service_name` do Cosmos e o nome da coluna. */
    original: { serviceName: string; nome: string };
    /** O CEP de entrega do reenvio (o endereço novo do bot ou o do pedido). */
    destino: string;
    /** O CD do pedido ('ES', 'RJ'): a origem na Intelipost quando o Data Mart não tem a remessa. */
    cd?: string;
    itens: ItemCotacao[];
    /** O instante (ms) em que a cotação tem de terminar. */
    prazo: number;
    /** Nunca trocar (`carrier.fixa`). */
    fixa?: boolean;
    /** Os serviços que nunca são a troca (`carrier.vetadas`). */
    vetadas?: readonly string[];
}

/** A resposta do site numa cotação, agora ou da memória. */
interface RespostaDoSite {
    site: CotacaoDoSite;
    daMemoria: boolean;
}

export interface CotacaoDoReenvio {
    decisao: DecisaoDaCotacao;
    original: OriginalDaCotacao;
    /** As opções para o CEP (`opcoesDaCotacao`; vazia quando ninguém foi perguntado, respondeu ou trouxe alguma). */
    opcoes: OpcaoDaCotacao[];
    /**
     * De onde veio a resposta: o site agora, a memória de 3 dias, só a Intelipost (o site não respondeu), nenhuma pergunta
     * (a original é dos Correios) ou nenhuma resposta (a cotação ficou sem resposta antes ou depois de perguntar).
     */
    fonte: 'site' | 'memoria' | 'intelipost' | 'correios' | 'nenhuma';
    fontes: FontesDaCotacao;
    /** Por que a Intelipost não disse se a original atende (`fontes.intelipost` é `falhou`). */
    falhaDaIntelipost?: string;
    /** O peso foi o de reserva (1 kg), sem a remessa no Data Mart. Só quando alguém foi perguntado agora. */
    pesoEstimado: boolean;
    /** O que não saiu como devia sem mudar a decisão (o Data Mart, a memória): vai na mesma linha do log. */
    notas: string[];
    ms: number;
}

export interface DepsDaCotacao {
    busca?: (url: string, init: RequestInit) => Promise<Response>;
    consultar?: (sql: string, opcoes: { timeoutMs?: number }) => Promise<unknown[][]>;
    agora?: () => number;
    esperar?: (ms: number) => Promise<void>;
}

const mensagemDe = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);

/** Uma chamada com o teto dela. Nunca lança: a falha volta como `{ falha }`. */
async function chamar(
    busca: NonNullable<DepsDaCotacao['busca']>, url: string, init: RequestInit, timeoutMs: number,
): Promise<RespostaDaChamada> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const r = await busca(url, { ...init, signal: controller.signal });
        return { status: r.status, corpo: await r.json().catch(() => null), retryAfter: r.headers.get('retry-after') };
    } catch (erro) {
        return { falha: erro instanceof Error && erro.name === 'AbortError' ? `sem resposta em ${Math.round(timeoutMs / 1000)} s` : 'falha de rede' };
    } finally {
        clearTimeout(timer);
    }
}

/** A falha que vale perguntar de novo: a de rede ou de tempo, o limite (429) e o 5xx. */
function passageira(r: RespostaDaChamada): boolean {
    return 'falha' in r || r.status === 429 || r.status >= 500;
}

/**
 * A remessa no Data Mart, com o que sobra do prazo (até 4 s). Sem ela (pedido sem envio ou Data Mart fora), null; a falha
 * vai às `notas`, para a linha única do log.
 */
async function remessaDoPedido(
    p: PedidoParaCotar, consultar: NonNullable<DepsDaCotacao['consultar']>, agora: () => number, notas: string[],
): Promise<Remessa | null> {
    // Na Ápice, a Intelipost não traz o `shopify_order_number`, o índice desta leitura: fica 1 kg.
    if (p.marca === 'apice') return null;
    const numero = numeroDasLeituras(p.numeroPedido, p.marca);
    const timeoutMs = Math.min(COTACAO_DATAMART_TIMEOUT_MS, p.prazo - agora() - COTACAO_TIMEOUT_MS);
    if (!numero || timeoutMs < 500) return null;
    try {
        const linhas = await consultar(sqlDaRemessa(p.marca, numero), { timeoutMs });
        return remessaDaLinha(linhas[0]);
    } catch (erro) {
        notas.push(`remessa sem resposta do Data Mart (${mensagemDe(erro).slice(0, 100)})`);
        return null;
    }
}

/** O que as perguntas de uma cotação dividem. `remessa` lê o Data Mart uma vez só, na primeira chamada. */
interface Contexto {
    p: PedidoParaCotar;
    destino: string;
    remessa: () => Promise<Remessa | null>;
    busca: NonNullable<DepsDaCotacao['busca']>;
    agora: () => number;
    esperar: (ms: number) => Promise<void>;
    notas: string[];
}

/** O site: a memória ou a pergunta, com uma nova tentativa na falha passageira ("a rotina tenta de novo sozinha", 07/12/2026). */
async function perguntarAoSite({ p, destino, remessa, busca, agora, esperar, notas }: Contexto): Promise<RespostaDoSite> {
    const semPergunta = (mensagem: string): RespostaDoSite => ({ site: { ok: false, mensagem, semPergunta: true }, daMemoria: false });
    const chave = process.env.COTACAO_GOBEAUTE_API_KEY?.trim();
    if (!chave) return semPergunta('sem a COTACAO_GOBEAUTE_API_KEY');

    const chaveGuardada = chaveDaCotacao(p.marca, destino);
    if (guarda) {
        const guardada = await guarda.ler(chaveGuardada, agora() - VALIDADE_DA_COTACAO_MS).catch(erro => {
            notas.push(`memória sem resposta (${mensagemDe(erro).slice(0, 100)})`);
            return null;
        });
        // O serviço desativado sai também da resposta guardada (2026-12-14). A `leituraDaCotacao` só filtra a resposta
        // nova, e a memória vale 3 dias: a guardada antes de o serviço entrar na lista o escolheria, e a porta do Cosmos
        // registraria o reenvio sem automação, em vez de ele ir à próxima opção.
        if (guardada) {
            const opcoes = guardada.opcoes.filter(o => !servicoDesativado(o.servico, p.marca));
            // Sem opção, pergunta de novo (2026-12-24): a vazia de quando a Logan estava desativada barraria o reenvio.
            if (opcoes.length) return { site: { ok: true, opcoes }, daMemoria: true };
        }
    }

    const init: RequestInit = {
        method: 'POST',
        headers: { 'x-api-key': chave, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(corpoDaCotacao(destino, p.itens, await remessa())),
    };
    const url = `${API_COTACAO_SITE}/${p.marca}`;
    let r: RespostaDaChamada | null = null;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
        const restante = p.prazo - agora();
        if (restante < MIN_PRAZO_MS) break;
        r = await chamar(busca, url, init, Math.min(COTACAO_TIMEOUT_MS, restante));
        if (!passageira(r) || tentativa === 1) break;
        // Só o limite pede espera (o Retry-After, até 3 s); a queda e o 5xx tentam de novo na hora.
        const pausa = !('falha' in r) && r.status === 429 ? pausaDepoisDoLimite(r.retryAfter) : 0;
        if (p.prazo - agora() - pausa < MIN_PRAZO_MS) break;
        if (pausa) await esperar(pausa);
    }
    if (!r) return semPergunta('sem tempo para cotar');
    const site = 'falha' in r ? { ok: false as const, mensagem: r.falha } : leituraDaCotacao(r.status, r.corpo, p.marca);
    if (site.ok && guarda) {
        await guarda.guardar(chaveGuardada, { opcoes: site.opcoes, em: agora() })
            .catch(erro => console.error(`${LOG} não guardou a cotação: ${mensagemDe(erro)}`));
    }
    return { site, daMemoria: false };
}

/** A Intelipost pelo GoAccess: uma pergunta por chamada, com o id de uma transportadora ou sem ele (null). */
async function perguntarAIntelipost({ p, destino, remessa, busca, agora, esperar }: Contexto, id: number | null): Promise<CotacaoDaIntelipost> {
    const acesso = acessoAoGateway('intelipost');
    if (!acesso.ok) return { ok: false, mensagem: acesso.motivo };
    const daRemessa = await remessa();
    const init: RequestInit = {
        method: 'POST',
        headers: { Authorization: `Bearer ${acesso.chave}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(corpoDaIntelipost(daRemessa?.origem || origemDoCd(p.marca, p.cd), destino, p.itens, daRemessa, id, `cxhub-bot-${agora()}`)),
    };
    const url = `${acesso.base}/${p.marca}/quote_by_product`;
    const r = await chamarNaFila(() => chamar(busca, url, init, Math.min(COTACAO_TIMEOUT_MS, p.prazo - agora())), p.prazo, agora, esperar);
    return 'falha' in r ? { ok: false, mensagem: r.falha } : leituraDaIntelipost(r.status, r.corpo, p.marca);
}

/**
 * A cotação do reenvio: a original dos Correios fica sem perguntar; senão, o site (a memória ou a pergunta) e a
 * Intelipost ao mesmo tempo, com uma segunda rodada só para o custo das que vieram só no site; e a
 * decisão. **Nunca lança**: o que der errado vira "sem resposta".
 * `podeUsar`: o serviço tem chave no `CARRIER_MAP` da marca (sem ela, o reenvio não tem o id do Cosmos).
 */
export async function cotarReenvio(
    p: PedidoParaCotar,
    podeUsar: (servico: string) => boolean,
    deps: DepsDaCotacao = {},
): Promise<CotacaoDoReenvio> {
    const agora = deps.agora ?? Date.now;
    const inicio = agora();
    const servico = servicoDoNome(p.original.serviceName);
    const original: OriginalDaCotacao = { servico, nome: p.original.nome || servico };
    const notas: string[] = [];
    const base = {
        original, opcoes: [] as OpcaoDaCotacao[], fonte: 'nenhuma' as const, pesoEstimado: false, notas,
        fontes: { intelipost: 'nao_perguntada', site: 'nao_perguntado' } as FontesDaCotacao,
    };
    const semResposta = (motivo: string): CotacaoDoReenvio => ({ ...base, decisao: { tipo: 'sem_resposta', motivo }, ms: agora() - inicio });

    try {
        if (originalSemCotar(servico)) {
            return { ...base, fonte: 'correios', decisao: decidirCotacao({ original, site: null, podeUsar }), ms: agora() - inicio };
        }
        const destino = cepDigitos(p.destino);
        if (destino.length !== 8) return semResposta('CEP de entrega sem 8 dígitos');
        if (p.prazo - inicio < MIN_PRAZO_MS) return semResposta('sem tempo para cotar');

        let lida: Promise<Remessa | null> | null = null;
        const contexto: Contexto = {
            p, destino, agora, notas,
            remessa: () => (lida ??= remessaDoPedido(p, deps.consultar ?? consultarDataMart, agora, notas)),
            busca: deps.busca ?? ((url: string, init: RequestInit) => fetch(url, init)),
            esperar: deps.esperar ?? ((ms: number) => new Promise<void>(ok => setTimeout(ok, ms))),
        };
        const falhaInesperada = (motivo: unknown) => {
            console.error(`${LOG} ${p.marca} ${p.numeroPedido}: falha inesperada na cotação: ${mensagemDe(motivo)}`);
            return { ok: false as const, mensagem: `falha inesperada: ${mensagemDe(motivo)}` };
        };

        // As duas fontes juntas: a falha de uma não derruba a outra.
        const idDaOriginal = servicoDesativado(servico) ? 0 : METODO_INTELIPOST[servico] ?? 0;
        const [r1, r2, r3] = await Promise.allSettled([
            perguntarAoSite(contexto),
            idDaOriginal ? perguntarAIntelipost(contexto, idDaOriginal) : null,
            perguntarAIntelipost(contexto, null),
        ]);
        const doSite = r1.status === 'fulfilled' ? r1.value : { site: falhaInesperada(r1.reason), daMemoria: false };
        const { site } = doSite;
        const daOriginal = r2.status === 'fulfilled' ? r2.value : falhaInesperada(r2.reason);
        const conta = r3.status === 'fulfilled' ? r3.value : falhaInesperada(r3.reason);

        const peloId = new Map<string, OpcaoDaIntelipost>();
        const intelipost: RespostaDaIntelipost = { original: daOriginal, conta, peloId };
        const cotadas = cotadasPelaIntelipost(intelipost);
        const daPergunta = daOriginal ?? conta;
        const falhaDaIntelipost = !daPergunta.ok && !cotadas.has(servico) ? daPergunta.mensagem : undefined;
        if (daOriginal && !daOriginal.ok) notas.push(`Intelipost sem resposta pela original (${daOriginal.mensagem})`);
        if (!conta.ok) notas.push(`Intelipost sem resposta pelas opções da conta (${conta.mensagem})`);

        // A segunda rodada: o custo das que só o site trouxe. A original já foi perguntada pelo id.
        const soNoSite = site.ok && intelipostRespondeu(intelipost)
            ? site.opcoes.filter(o => METODO_INTELIPOST[o.servico] && !cotadas.has(o.servico) && !(daOriginal && o.servico === servico))
            : [];
        await Promise.all(soNoSite.map(async o => {
            const r = await perguntarAIntelipost(contexto, METODO_INTELIPOST[o.servico]).catch(falhaInesperada);
            const cotada = r.ok ? r.opcoes.find(x => x.servico === o.servico) : undefined;
            if (cotada) peloId.set(o.servico, cotada);
            else notas.push(`${o.nome} sem custo pelo id (${r.ok ? 'a Intelipost não a cota para o CEP' : r.mensagem})`);
        }));

        const respondeu = intelipostRespondeu(intelipost);
        const perguntadoAgora = respondeu || (site.ok && !doSite.daMemoria);
        return {
            ...base,
            opcoes: opcoesDaCotacao(site, intelipost),
            fonte: site.ok ? (doSite.daMemoria ? 'memoria' : 'site') : respondeu ? 'intelipost' : 'nenhuma',
            fontes: {
                intelipost: falhaDaIntelipost === undefined ? 'ok' : 'falhou',
                site: !site.ok ? 'falhou' : doSite.daMemoria ? 'memoria' : 'ok',
            },
            falhaDaIntelipost,
            pesoEstimado: perguntadoAgora && !(await contexto.remessa()),
            decisao: decidirCotacao({ original, site, podeUsar, intelipost, fixa: p.fixa, vetadas: p.vetadas }),
            ms: agora() - inicio,
        };
    } catch (erro) {
        console.error(`${LOG} ${p.marca} ${p.numeroPedido}: falha inesperada na cotação: ${mensagemDe(erro)}`);
        return semResposta(`falha inesperada na cotação (${mensagemDe(erro)})`);
    }
}
