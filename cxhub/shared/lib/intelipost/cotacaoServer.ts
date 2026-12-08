import type { SupportedBrand } from '../constants';
import { BRAND_CODE_NA_INTELIPOST } from '../datamart/nfDaIntelipostServer';
import { numeroDasLeituras } from '../datamart/pedido';
import { consultarDataMart, literalSql } from '../metabase/index';
import { pareceGc } from '../pedido/numeroDaLoja';
import { acessoAoGateway, baseDoServicoNoGateway, type AcessoAoGateway } from '../shopify/gateway';
import {
    cadastroDaInfo,
    candidatosDoCadastro,
    CEP_DO_CD,
    cepDigitos,
    chamarNaFila,
    corpoDaCotacao,
    cotarUmaPorUma,
    decidirCotacao,
    filaDoGoAccess,
    idDoServico,
    LIMITE_DO_GOACCESS,
    remessaDaLinha,
    SEM_TEMPO_NA_FILA,
    servicoDoNome,
    type Candidata,
    type DecisaoDaCotacao,
    type ItemCotacao,
    type MetodoDoCadastro,
    type OriginalDaCotacao,
    type Remessa,
    type RespostaDaChamada,
    type Veredito,
} from './cotacao';
import { CONTA_INTELIPOST_NO_GATEWAY } from './gateway';

/**
 * A cotação do reenvio do bot na Intelipost, pelo GoAccess (2026-12-08). As regras estão em `cotacao.ts`; aqui ficam as
 * chamadas, a remessa no Data Mart e a memória.
 *
 * ⚠️ **Server-only** (lê a `INTELIPOST_GATEWAY_URL`, a `INTELIPOST_GATEWAY_KEY` ou a `INTELIPOST_COTACAO_KEY`, e o Data
 * Mart): importe pelo caminho completo. O CEP é dado da cliente: o inteiro nunca vai ao log, e a chave, a lugar nenhum.
 *
 * A memória (a guarda, no `env.DB`, instalada pelo `worker.ts`: `api/cacheDaCotacao.ts`):
 * - o cadastro da conta vale 6 h (o da Central). Se a Intelipost não responder, vale o guardado, mesmo velho;
 * - o veredito de cada transportadora (atende, com o prazo e o custo, ou não atende) vale 3 dias, por conta, origem, CEP
 *   de 8 dígitos e transportadora (pedido do usuário em 07/12/2026: "se tiver um mesmo cep para um outro pedido, só
 *   reutiliza"). O peso não entra na chave: o custo guardado é o do primeiro pedido, e serve de desempate. "Sem
 *   resposta" nunca é guardado: a próxima cotação pergunta de novo.
 * Sem guarda (os testes do CX Hub), não há memória: cada cotação pergunta tudo.
 */

const LOG = '[Cotação no bot]';

/** Até quando o cadastro guardado vale sem perguntar de novo. */
export const VALIDADE_DO_CADASTRO_MS = 6 * 60 * 60 * 1000;
/** Até quando o veredito guardado de uma transportadora vale. */
export const VALIDADE_DO_VEREDITO_MS = 3 * 24 * 60 * 60 * 1000;
/** Teto de cada chamada ao GoAccess (o da Central). */
export const COTACAO_TIMEOUT_MS = 8_000;
/** Quantas perguntas abertas de uma vez (o da Central): a fila segura o ritmo de 10 a cada 10 s. */
export const COTACAO_CONCORRENCIA = 4;
/** Teto da remessa no Data Mart: sem ela, a origem do CD e 1 kg. */
export const COTACAO_DATAMART_TIMEOUT_MS = 4_000;
/** Teto da cotação inteira, a trava de segurança (o da Central). Quem chama ainda limita pelo prazo dele. */
export const PRAZO_DA_COTACAO_MS = 60_000;
/** Abaixo disto de prazo, a cotação nem começa: sem resposta. */
const MIN_PRAZO_MS = 2_000;

export interface CadastroGuardado {
    metodos: MetodoDoCadastro[];
    lidoEm: number;
}

export interface VereditoGuardado {
    resultado: 'atende' | 'nao_atende';
    prazoDias: number | null;
    preco: number | null;
    /** Quando a Intelipost respondeu (ms). */
    em: number;
}

/** Onde a memória da cotação mora entre isolates (o `env.DB`). Erro da guarda vira "sem memória", nunca falha da cotação. */
export interface GuardaDaCotacao {
    lerCadastro(conta: string): Promise<CadastroGuardado | null>;
    guardarCadastro(conta: string, cadastro: CadastroGuardado): Promise<void>;
    /** Os vereditos guardados destas chaves com `em` a partir de `desde`. */
    lerVereditos(chaves: string[], desde: number): Promise<Map<string, VereditoGuardado>>;
    guardarVereditos(lista: Array<[string, VereditoGuardado]>): Promise<void>;
}

let guarda: GuardaDaCotacao | null = null;

export function usarGuardaDaCotacao(nova: GuardaDaCotacao | null): void {
    guarda = nova;
}

/** A chave do veredito guardado: a conta, a origem, o CEP de 8 dígitos e a transportadora. */
export function chaveDoVeredito(conta: string, origem: string, destino: string, id: number): string {
    return `${conta}|${origem}|${destino}|${id}`;
}

/**
 * A base da Intelipost no GoAccess e a chave da cotação: a `INTELIPOST_COTACAO_KEY`, quando houver (uma chave só para a
 * cotação, com as 10 consultas dela, sem disputar o limite com a NF ao vivo), ou a `INTELIPOST_GATEWAY_KEY`. A que for
 * usada precisa da escrita liberada no GoAccess (é um POST).
 */
export function acessoACotacao(): AcessoAoGateway {
    const propria = process.env.INTELIPOST_COTACAO_KEY?.trim();
    if (!propria) return acessoAoGateway('intelipost');
    const base = baseDoServicoNoGateway(process.env.INTELIPOST_GATEWAY_URL, 'intelipost');
    return base ? { ok: true, base, chave: propria } : { ok: false, motivo: 'sem a INTELIPOST_GATEWAY_URL (https)' };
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
    marca: SupportedBrand;
    numeroPedido: string;
    /** A transportadora que o reenvio usaria: o `service_name` do Cosmos e o nome da coluna. */
    original: { serviceName: string; nome: string };
    /** O CEP de entrega do reenvio (o endereço novo do bot ou o do pedido). */
    destino: string;
    /** O CD do pedido no Cosmos ('ES', 'RJ'): a origem quando o Data Mart não tem a remessa. */
    cd: string;
    itens: ItemCotacao[];
    /** O instante (ms) em que a cotação tem de terminar. */
    prazo: number;
}

export interface CotacaoDoReenvio {
    decisao: DecisaoDaCotacao;
    original: OriginalDaCotacao;
    vereditos: Veredito[];
    /** De onde veio o cadastro: a memória, a Intelipost agora, a memória velha (a Intelipost não respondeu) ou nenhum. */
    cadastro: 'memoria' | 'intelipost' | 'memoria_velha' | 'nenhum';
    /** A origem saiu do CD do pedido, sem a remessa no Data Mart. */
    origemEstimada: boolean;
    /** O peso é o de reserva (1 kg), sem a remessa no Data Mart. */
    pesoEstimado: boolean;
    /** O que não saiu como devia sem mudar a decisão (o Data Mart, o cadastro): vai na mesma linha do log. */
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

/** Uma chamada ao GoAccess com o teto dela. Nunca lança: a falha volta como `{ falha }`. */
async function chamar(
    busca: NonNullable<DepsDaCotacao['busca']>, url: string, init: RequestInit, timeoutMs: number,
): Promise<RespostaDaChamada> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const r = await busca(url, { ...init, signal: controller.signal });
        return { status: r.status, corpo: await r.json().catch(() => null), retryAfter: r.headers.get('retry-after') };
    } catch (erro) {
        return { falha: erro instanceof Error && erro.name === 'AbortError' ? `sem resposta em ${timeoutMs / 1000} s` : 'falha de rede' };
    } finally {
        clearTimeout(timer);
    }
}

async function lerCadastroGuardado(conta: string): Promise<CadastroGuardado | null> {
    if (!guarda) return null;
    try {
        return await guarda.lerCadastro(conta);
    } catch (erro) {
        console.error(`${LOG} o cadastro guardado da conta ${conta} não respondeu: ${mensagemDe(erro)}`);
        return null;
    }
}

/**
 * A remessa no Data Mart, com o que sobra do prazo (até 4 s). Sem ela (pedido sem envio ou Data Mart fora), null; a falha
 * vai às `notas`, para a linha única do log.
 */
async function remessaDoPedido(
    p: PedidoParaCotar, consultar: NonNullable<DepsDaCotacao['consultar']>, agora: () => number, notas: string[],
): Promise<Remessa | null> {
    const numero = numeroDasLeituras(p.numeroPedido, p.marca);
    const timeoutMs = Math.min(COTACAO_DATAMART_TIMEOUT_MS, p.prazo - agora() - 1_000);
    if (!numero || timeoutMs < 500) return null;
    try {
        const linhas = await consultar(sqlDaRemessa(p.marca, numero), { timeoutMs });
        return remessaDaLinha(linhas[0]);
    } catch (erro) {
        notas.push(`remessa sem resposta do Data Mart (${mensagemDe(erro).slice(0, 100)})`);
        return null;
    }
}

/**
 * A cotação do reenvio: o cadastro e a remessa juntos, os vereditos guardados, as perguntas que faltam (na fila do
 * GoAccess, a original primeiro) e a decisão. **Nunca lança**: o que der errado vira "sem resposta".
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
    const original: OriginalDaCotacao = { servico, id: idDoServico(p.original.serviceName), nome: p.original.nome || servico };
    const notas: string[] = [];
    const base = { original, vereditos: [] as Veredito[], cadastro: 'nenhum' as const, origemEstimada: true, pesoEstimado: true, notas };
    const semResposta = (motivo: string): CotacaoDoReenvio => ({ ...base, decisao: { tipo: 'sem_resposta', motivo }, ms: agora() - inicio });

    try {
        const acesso = acessoACotacao();
        if (!acesso.ok) return semResposta(acesso.motivo);
        const destino = cepDigitos(p.destino);
        if (destino.length !== 8) return semResposta('CEP de entrega sem 8 dígitos');
        const conta = CONTA_INTELIPOST_NO_GATEWAY[p.marca];
        if (!conta) return semResposta(`a marca ${p.marca} não tem conta na Intelipost`);
        const prazoTotalMs = Math.min(PRAZO_DA_COTACAO_MS, p.prazo - inicio);
        if (prazoTotalMs < MIN_PRAZO_MS) return semResposta('sem tempo para cotar');

        // A marca no caminho, como a Central (o contrato do GoAccess); o cadastro e o veredito são guardados pela conta.
        const raiz = `${acesso.base}/${p.marca}`;
        const busca = deps.busca ?? ((url: string, init: RequestInit) => fetch(url, init));
        const fila = filaDoGoAccess({ ...LIMITE_DO_GOACCESS, prazoTotalMs, agora: deps.agora, esperar: deps.esperar });
        const autorizacao = { Authorization: `Bearer ${acesso.chave}`, Accept: 'application/json' };

        const lerCadastro = async (): Promise<{ metodos: MetodoDoCadastro[] | null; fonte: CotacaoDoReenvio['cadastro'] }> => {
            const guardado = await lerCadastroGuardado(conta);
            if (guardado && agora() - guardado.lidoEm < VALIDADE_DO_CADASTRO_MS) return { metodos: guardado.metodos, fonte: 'memoria' };
            const r = await chamarNaFila(fila, () => chamar(busca, `${raiz}/info`, { method: 'GET', headers: autorizacao }, COTACAO_TIMEOUT_MS));
            const novo = r && !('falha' in r) && r.status === 200 ? cadastroDaInfo(r.corpo) : null;
            if (novo) {
                await guarda?.guardarCadastro(conta, { metodos: novo, lidoEm: agora() })
                    .catch(erro => console.error(`${LOG} não guardou o cadastro da conta ${conta}: ${mensagemDe(erro)}`));
                return { metodos: novo, fonte: 'intelipost' };
            }
            const porque = !r ? SEM_TEMPO_NA_FILA : 'falha' in r ? r.falha : r.status === 200 ? 'sem delivery_methods' : `HTTP ${r.status}`;
            notas.push(`cadastro da conta ${conta} sem resposta da Intelipost (${porque}${guardado ? '; vale o guardado' : ''})`);
            return guardado ? { metodos: guardado.metodos, fonte: 'memoria_velha' } : { metodos: null, fonte: 'nenhum' };
        };

        const [cadastro, remessa] = await Promise.all([
            lerCadastro(),
            remessaDoPedido(p, deps.consultar ?? consultarDataMart, agora, notas),
        ]);
        const origem = (remessa && remessa.origem) || CEP_DO_CD[String(p.cd || '').trim().toUpperCase()] || CEP_DO_CD.ES;
        const contexto = { ...base, cadastro: cadastro.fonte, origemEstimada: !(remessa && remessa.origem), pesoEstimado: !remessa };
        if (!cadastro.metodos) {
            return { ...contexto, decisao: decidirCotacao({ original, cadastro: null, vereditos: [], podeUsar }), ms: agora() - inicio };
        }

        const candidatas = candidatosDoCadastro(cadastro.metodos, original.id);
        const chaveDe = (c: Candidata) => chaveDoVeredito(conta, origem, destino, c.id);
        let guardados = new Map<string, VereditoGuardado>();
        if (guarda) {
            guardados = await guarda.lerVereditos(candidatas.map(chaveDe), agora() - VALIDADE_DO_VEREDITO_MS)
                .catch(erro => {
                    console.error(`${LOG} os vereditos guardados não responderam: ${mensagemDe(erro)}`);
                    return new Map<string, VereditoGuardado>();
                });
        }
        const daMemoria = (c: Candidata): Veredito | null => {
            const g = guardados.get(chaveDe(c));
            if (!g) return null;
            return g.resultado === 'atende'
                ? { ...c, daMemoria: true, resultado: 'atende', prazoDias: g.prazoDias, preco: g.preco }
                : { ...c, daMemoria: true, resultado: 'nao_atende' };
        };
        const faltam = candidatas.filter(c => !daMemoria(c));
        const sessao = `cxhub-bot-${inicio}`;
        const perguntar = (c: Candidata) => chamar(busca, `${raiz}/quote_by_product`, {
            method: 'POST',
            headers: { ...autorizacao, 'Content-Type': 'application/json' },
            body: JSON.stringify(corpoDaCotacao(origem, destino, p.itens, remessa, c.id, sessao)),
        }, COTACAO_TIMEOUT_MS);
        const respondidos = await cotarUmaPorUma(faltam, perguntar, { concorrencia: COTACAO_CONCORRENCIA, fila });
        const porId = new Map(respondidos.map(v => [v.id, v] as const));
        const vereditos = candidatas.map(c => daMemoria(c) ?? porId.get(c.id)!);

        const novos: Array<[string, VereditoGuardado]> = [];
        for (const v of respondidos) {
            if (v.resultado === 'erro') continue;
            novos.push([chaveDe(v), {
                resultado: v.resultado,
                prazoDias: v.resultado === 'atende' ? v.prazoDias : null,
                preco: v.resultado === 'atende' ? v.preco : null,
                em: agora(),
            }]);
        }
        if (guarda && novos.length) {
            await guarda.guardarVereditos(novos).catch(erro => console.error(`${LOG} não guardou os vereditos: ${mensagemDe(erro)}`));
        }

        return {
            ...contexto,
            vereditos,
            decisao: decidirCotacao({ original, cadastro: cadastro.metodos, vereditos, podeUsar }),
            ms: agora() - inicio,
        };
    } catch (erro) {
        console.error(`${LOG} ${p.marca} ${p.numeroPedido}: falha inesperada na cotação: ${mensagemDe(erro)}`);
        return semResposta(`falha inesperada na cotação (${mensagemDe(erro)})`);
    }
}
