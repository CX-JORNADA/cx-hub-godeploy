import {
    acessoAoBlingResender,
    buscarNoBling,
    criarReenvioNoBling,
    emailValido,
    emitirNfdNoBling,
    nfdQueNaoSai,
    situacaoDaNfd,
    type ChamadaAoBling,
    type CorpoDoReenvio,
    type NfdNoBling,
    type Recusado,
} from '../../../shared/lib/bling/blingResender';
import { sendAlert } from '../../../shared/lib/alerts/gchatAlert';
import type { MarcaCxHub } from '../../../shared/lib/constants';
import { lerNumeroDaLoja } from '../../../shared/lib/pedido/numeroDaLoja';
import { colunaDoCabecalho } from '../../../shared/lib/sheets/cabecalhos';
import type { SheetCell } from '../../../shared/lib/sheets/types';
import { buscarPedidoNoGatewayOuNoDataMart } from '../../../shared/lib/shopify/buscarPedidoNoGatewayOuNoDataMart';
import type { ResendSubmissionData } from '../types/index';

/**
 * O reenvio da Denavita, da Gobeaute e da BN Cachos (esta desde 2026-12-30) criado no Bling pelo bling-resender (decisão
 * deste app em 2026-12-08), em vez de só registrado para a operação fazer à mão. Liga com `REENVIO_NO_BLING=on`, lido a
 * cada chamada (desliga sem deploy).
 *
 * O caminho, dentro do `processResend`, depois do dedup e antes da fila:
 * 1. o plano: os SKUs do "produto a reenviar" como vieram (com troca e mimo: decisão do usuário; o bling-resender não
 *    recebe quantidade) e a transportadora do reenvio só quando a agente trocou a do pedido;
 * 2. a reserva do pedido no `env.DB` (`GuardaDoBling`): duas solicitações do mesmo pedido não vão ao Bling juntas;
 * 3. o id do pedido na Shopify (o bot já o tem; a tela, não: sai do gateway ou do Data Mart);
 * 4. `levarAoBling`: a busca (a NFD que já existe e a contagem de reenvios), a NFD, se faltar, e o reenvio. A NFD é
 *    pedida **uma vez só** por solicitação, e o reenvio sai em seguida, com a resposta dela ou sem (decisão do usuário em
 *    2026-12-09; veja `levarAoBling`). O 202 do reenvio é tentado de novo por até `ESPERA_DA_NFD_NA_CHAMADA_MS`; depois
 *    disso, fica pendente, e o cron do lote termina (`api/reenviosNoBling.ts`), por até 24 h, sem pedir outra NFD.
 *
 * Na dúvida, não cria: o pedido que já tem reenvio no Bling antes da primeira tentativa vai para a operação, e o POST sem
 * resposta só é repetido depois de a busca mostrar que a contagem não subiu.
 */

const LOG = '[Reenvio no Bling]';

export const MARCAS_NO_BLING = ['denavita', 'gobeaute', 'bncachos'] as const;
export type MarcaNoBling = (typeof MARCAS_NO_BLING)[number];

export function ehMarcaNoBling(marca: string): marca is MarcaNoBling {
    return (MARCAS_NO_BLING as readonly string[]).includes(marca);
}

/** O interruptor: só `on` liga. Qualquer outro valor, ou nenhum, é o caminho de antes (só registro). */
export function reenvioNoBlingLigado(): boolean {
    return (process.env.REENVIO_NO_BLING || '').trim().toLowerCase() === 'on';
}

/** A solicitação desta marca vai ao Bling agora. */
export function reenviaNoBling(marca: MarcaCxHub): marca is MarcaNoBling {
    return ehMarcaNoBling(marca) && reenvioNoBlingLigado();
}

/** Quanto a chamada (tela ou bot) espera a NFD ser autorizada, tentando o reenvio de novo a cada `INTERVALO_DO_202_MS`. */
export const ESPERA_DA_NFD_NA_CHAMADA_MS = 25_000;
export const INTERVALO_DO_202_MS = 5_000;
/** O mínimo que precisa sobrar do prazo para uma nova tentativa do reenvio valer a pena. */
const MINIMO_PARA_TENTAR_MS = 3_000;
/** O limite do bling-resender para `skus`. */
const MAXIMO_DE_SKUS = 50;

// ─── O plano ─────────────────────────────────────────────────────────────────────────────────────

export type PlanoNoBling = { tipo: 'ok'; corpo: CorpoDoReenvio } | { tipo: 'sem_itens'; motivo: string };

/** Os SKUs distintos do `produtoReenviar` (`SKU - qtd;SKU - qtd`), na ordem em que aparecem. */
export function skusDoProdutoReenviar(produtoReenviar: string | null | undefined): string[] {
    const vistos = new Set<string>();
    for (const parte of String(produtoReenviar ?? '').split(';')) {
        // O SKU é o que vem antes do último " - " (o SKU pode ter hífen; a quantidade, não).
        const texto = parte.trim();
        if (!texto) continue;
        const corte = texto.lastIndexOf(' - ');
        const sku = (corte === -1 ? texto : texto.slice(0, corte)).trim();
        if (sku) vistos.add(sku);
    }
    return [...vistos];
}

const normalizado = (texto: string | null | undefined): string =>
    String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A agente escolheu outra transportadora para o reenvio ("Dias Log" e "Diaslog" são a mesma). */
export function trocouATransportadora(original: string | null | undefined, doReenvio: string | null | undefined): boolean {
    const reenvio = normalizado(doReenvio);
    return reenvio !== '' && reenvio !== normalizado(original);
}

/**
 * O corpo do `POST /orders/resend`: os SKUs como vieram, inclusive o substituto e o mimo (decisão do usuário em
 * 2026-12-08: o bling-resender decide, e o 422 dele leva o caso à operação). Sem SKU nenhum, só o reenvio completo vai
 * (o pedido inteiro). O desconto e o frete ficam os do pedido original.
 */
export function planoDoReenvioNoBling(dados: ResendSubmissionData): PlanoNoBling {
    const skus = skusDoProdutoReenviar(dados.produtoReenviar);
    if (skus.length > MAXIMO_DE_SKUS) return { tipo: 'sem_itens', motivo: `${skus.length} SKUs, mais que os ${MAXIMO_DE_SKUS} que o bling-resender aceita` };
    if (!skus.length && dados.ReenvioCompleto !== 'Sim') return { tipo: 'sem_itens', motivo: 'nenhum SKU no produto a reenviar' };
    const corpo: CorpoDoReenvio = {
        ...(skus.length ? { skus } : {}),
        ...(trocouATransportadora(dados.transportadoraOriginal, dados.transportadoraReenvio)
            ? { freteTransportadora: dados.transportadoraReenvio.trim() }
            : {}),
    };
    return { tipo: 'ok', corpo };
}

// ─── A etapa comum à chamada e ao cron ───────────────────────────────────────────────────────────

export interface EstadoNoBling {
    shopifyOrderId: string;
    corpo: CorpoDoReenvio;
    /** Os reenvios que o pedido tinha antes do primeiro `POST /resend`; `null` enquanto a busca não respondeu. */
    reenviosAntes: number | null;
    /** Esta solicitação já pediu a NFD ao Bling: não pede outra, nem quando a busca não a mostra. */
    nfdPedida: boolean;
}

export type DesfechoNoBling =
    | { tipo: 'criado'; pedidoNovo: string | null; nfd: NfdNoBling | null; reenviosAntes: number }
    | { tipo: 'pendente'; motivo: string; reenviosAntes: number | null }
    /** `avisar`: a causa é do sistema (a chave recusada, a natureza de operação da conta), não do pedido: vai ao Slack (ADR-005). */
    | { tipo: 'manual'; motivo: string; reenviosAntes: number | null; avisar: boolean };

export interface OpcoesDaEtapa {
    /** Por quanto tempo o 202 é tentado de novo; 0 no cron (a rodada seguinte tenta de novo). */
    esperarNfdMs: number;
    intervaloMs?: number;
    /** Chamada logo que a contagem de antes é conhecida, para a pendência a guardar mesmo se a chamada cair depois. */
    aoLerReenvios?: (reenvios: number) => Promise<void>;
    /** Chamada antes do pedido da NFD, para guardar que ele saiu: se ela falhar, a NFD não é pedida. */
    aoPedirNfd?: () => Promise<void>;
    dormir?: (ms: number) => Promise<void>;
}

const dormirDeVerdade = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * `naEmissaoDaNfd`: o 409 da emissão tem dois sentidos desde a v43 do bling-resender (2026-12-10), o pedido com mais de um
 * pedido no Bling ou a NFD que já existe, e vai com o texto dele (`emitirNfdNoBling`). Na busca e no reenvio, o 409 só
 * quer dizer mais de um pedido.
 */
function manualPelaRecusa(r: Recusado, reenviosAntes: number | null, naEmissaoDaNfd = false): DesfechoNoBling {
    if (r.status === 401 || r.status === 403) {
        return { tipo: 'manual', motivo: `o bling-resender recusou a chave do CX Hub (HTTP ${r.status})`, reenviosAntes, avisar: true };
    }
    if (r.status === 404) return { tipo: 'manual', motivo: 'o pedido não foi achado no Bling', reenviosAntes, avisar: false };
    if (r.status === 409 && !naEmissaoDaNfd) return { tipo: 'manual', motivo: 'o pedido da Shopify tem mais de um pedido no Bling', reenviosAntes, avisar: false };
    return { tipo: 'manual', motivo: r.motivo, reenviosAntes, avisar: r.avisar ?? false };
}

/**
 * Leva o pedido ao Bling a partir de onde ele está: sempre começa pela busca, que diz se a NFD já existe e se um POST
 * anterior sem resposta criou o reenvio (a contagem passou da de antes). Nunca lança.
 */
export async function levarAoBling(c: ChamadaAoBling, estado: EstadoNoBling, opcoes: OpcoesDaEtapa): Promise<DesfechoNoBling> {
    const dormir = opcoes.dormir ?? dormirDeVerdade;
    const intervalo = opcoes.intervaloMs ?? INTERVALO_DO_202_MS;
    try {
        const busca = await buscarNoBling(c, estado.shopifyOrderId);
        if (busca.tipo === 'sem_resposta') return { tipo: 'pendente', motivo: `a busca no Bling ficou sem resposta (${busca.motivo})`, reenviosAntes: estado.reenviosAntes };
        if (busca.tipo === 'recusado') return manualPelaRecusa(busca, estado.reenviosAntes);

        const primeiraVez = estado.reenviosAntes === null;
        const antes = estado.reenviosAntes ?? busca.reenvios;
        if (primeiraVez && opcoes.aoLerReenvios) await opcoes.aoLerReenvios(antes).catch((erro) => console.warn(`${LOG} a contagem de antes não foi guardada:`, erro));
        if (busca.reenvios > antes) {
            // O POST anterior ficou sem resposta e criou o reenvio: a busca não diz o nome dele.
            return { tipo: 'criado', pedidoNovo: null, nfd: busca.nfd, reenviosAntes: antes };
        }
        if (primeiraVez && busca.reenvios > 0) {
            return {
                tipo: 'manual',
                motivo: `o pedido já tem ${busca.reenvios} reenvio(s) no Bling; confira antes de criar outro`,
                reenviosAntes: antes,
                avisar: false,
            };
        }

        let nfd = busca.nfd;
        if (nfdQueNaoSai(nfd)) return { tipo: 'manual', motivo: `a NFD de devolução está ${situacaoDaNfd(nfd)} no Bling`, reenviosAntes: antes, avisar: false };
        // A NFD é pedida uma vez só, e o reenvio sai em seguida (decisão do usuário em 2026-12-09). Antes, a emissão sem
        // resposta deixava o caso pendente, e o cron pedia de novo sempre que a busca não mostrava a NFD. Em 08 e 09/12, o
        // bling-resender respondia 502 (o 429 do Bling) depois de criar a nota, e a busca dele não a enxergava: até 19
        // pedidos de NFD por pedido, nenhum reenvio. Por isso o "pedi" é guardado antes do POST, e nunca se pede de novo.
        if (!nfd && !estado.nfdPedida) {
            if (opcoes.aoPedirNfd) {
                try {
                    await opcoes.aoPedirNfd();
                } catch (erro) {
                    console.warn(`${LOG} o pedido da NFD não foi guardado:`, erro);
                    return { tipo: 'pendente', motivo: 'o env.DB não guardou o pedido da NFD, que não foi feito', reenviosAntes: antes };
                }
            }
            const emissao = await emitirNfdNoBling(c, estado.shopifyOrderId);
            // A recusa (o pedido que ele não acha, mais de um, a chave) seria a mesma no reenvio: vai à operação.
            if (emissao.tipo === 'recusado') return manualPelaRecusa(emissao, antes, true);
            if (emissao.tipo === 'emitida') {
                nfd = emissao.nfd;
                if (nfdQueNaoSai(nfd)) return { tipo: 'manual', motivo: `a NFD de devolução saiu ${situacaoDaNfd(nfd)} no Bling`, reenviosAntes: antes, avisar: false };
            } else {
                console.warn(`${LOG} a NFD foi pedida e ficou sem resposta (${emissao.motivo}); segue para o reenvio, sem pedir outra`);
            }
        }

        const fimDaEspera = Math.min(Date.now() + opcoes.esperarNfdMs, c.prazo - MINIMO_PARA_TENTAR_MS);
        for (;;) {
            const reenvio = await criarReenvioNoBling(c, estado.shopifyOrderId, estado.corpo);
            if (reenvio.tipo === 'criado') return { tipo: 'criado', pedidoNovo: reenvio.pedidoNovo, nfd, reenviosAntes: antes };
            if (reenvio.tipo === 'sem_resposta') {
                return { tipo: 'pendente', motivo: `o reenvio ficou sem resposta (${reenvio.motivo}); a próxima tentativa confere no Bling antes de repetir`, reenviosAntes: antes };
            }
            if (reenvio.tipo === 'recusado') return manualPelaRecusa(reenvio, antes);
            if (Date.now() + intervalo > fimDaEspera) {
                return { tipo: 'pendente', motivo: `a NFD de devolução ainda não foi autorizada (${situacaoDaNfd(nfd)}${reenvio.mensagem ? `; ${reenvio.mensagem}` : ''})`, reenviosAntes: antes };
            }
            await dormir(intervalo);
        }
    } catch (erro) {
        // Exceção nossa no meio: o POST pode ter saído, então vale como "sem resposta" (a próxima vez confere).
        console.error(`${LOG} falha inesperada:`, erro);
        return { tipo: 'pendente', motivo: 'falha inesperada no CX Hub', reenviosAntes: estado.reenviosAntes };
    }
}

// ─── A guarda no env.DB (injetada pelo worker.ts: api/reenviosNoBling.ts) ─────────────────────────

export interface ReservaNoBling {
    idSolicitacao: string;
    marca: MarcaNoBling;
    numeroPedido: string;
    /** O pedido como a reserva compara: `SH` ou `GC` e os dígitos (`chaveDoPedido`) */
    chavePedido: string;
    /** O `criado_em` do caso: o carimbo da linha, por onde o cron a acha */
    criadoEm: number;
    emNomeDe: string;
    corpo: CorpoDoReenvio;
}

export type ResultadoDaReserva =
    | { tipo: 'reservado' }
    /** Outra solicitação do mesmo pedido está no Bling agora, pendente, ou criou o reenvio há menos de 24 h. */
    | { tipo: 'ocupado'; situacao: 'em_andamento' | 'pendente' | 'criado'; pedidoNovo: string | null };

export interface ConclusaoNoBling {
    situacao: 'criado' | 'pendente' | 'manual';
    shopifyOrderId: string | null;
    reenviosAntes: number | null;
    motivo: string | null;
    pedidoNovo: string | null;
}

export interface GuardaDoBling {
    reservar(reserva: ReservaNoBling, agora: number): Promise<ResultadoDaReserva>;
    /** A contagem de antes e o id na Shopify, guardados antes do primeiro POST: com eles, a solicitação se retoma. */
    anotarReenviosAntes(idSolicitacao: string, shopifyOrderId: string, reenvios: number, agora: number): Promise<void>;
    /** A NFD foi pedida nesta solicitação: guardado antes do POST, para nunca se pedir outra. */
    anotarNfdPedida(idSolicitacao: string, agora: number): Promise<void>;
    concluir(idSolicitacao: string, conclusao: ConclusaoNoBling, agora: number): Promise<void>;
}

let guarda: GuardaDoBling | null = null;

export function usarGuardaDoBling(nova: GuardaDoBling | null): void {
    guarda = nova;
}

/** O pedido como a reserva e o cron o comparam: o GC pelo número inteiro, o resto pelos dígitos (`lerNumeroDaLoja`). */
export function chaveDoPedido(numeroPedido: string, marca: string): string {
    const lido = lerNumeroDaLoja(numeroPedido, marca);
    return lido ? `${lido.prefixo}${lido.digitos}` : String(numeroPedido ?? '').trim().toUpperCase();
}

// ─── A chamada (tela e bot) ──────────────────────────────────────────────────────────────────────

export type ResultadoNoBling =
    | { tipo: 'criado'; pedidoNovo: string | null; nfd: NfdNoBling | null }
    /** Outra solicitação deste pedido criou o reenvio, e o registro dela não chegou à fila: esta registra com ele. */
    | { tipo: 'ja_criado'; pedidoNovo: string | null }
    | { tipo: 'pendente'; motivo: string }
    | { tipo: 'manual'; motivo: string }
    /** Outra solicitação do mesmo pedido está no Bling agora: nada é registrado. */
    | { tipo: 'em_andamento' };

export interface ReenviarNoBlingInput {
    marca: MarcaNoBling;
    dados: ResendSubmissionData;
    idSolicitacao: string;
    criadoEm: Date;
    /** O e-mail de quem pediu (`x-usuario-email` ou o do login no gateway) */
    emNomeDe?: string;
    /** O id do pedido na Shopify, quando quem chama já leu o pedido (o bot) */
    shopifyOrderId?: string;
    /** Instante-limite da etapa inteira */
    prazo: number;
}

export interface DepsDoReenvioNoBling {
    agora: () => number;
    idNaShopify: (marca: MarcaNoBling, numeroPedido: string, prazo: number) => Promise<IdNaShopify>;
    levar: typeof levarAoBling;
    avisar: (motivo: string, input: ReenviarNoBlingInput) => Promise<void>;
}

export type IdNaShopify = { tipo: 'achado'; id: string } | { tipo: 'nao_encontrado' } | { tipo: 'falha'; motivo: string };

/** O id do pedido na Shopify pelo número, no gateway e, fora dos 60 dias dele, no Data Mart (a Gobeaute não está lá). */
export async function idDoPedidoNaShopify(marca: MarcaNoBling, numeroPedido: string, prazo: number): Promise<IdNaShopify> {
    const janela = prazo - Date.now();
    if (janela <= 0) return { tipo: 'falha', motivo: 'o tempo acabou antes de ler o pedido na Shopify' };
    const busca = await buscarPedidoNoGatewayOuNoDataMart(marca, numeroPedido, Math.min(janela, 10_000), prazo);
    if (busca.tipo === 'nao_encontrado') return { tipo: 'nao_encontrado' };
    if (busca.tipo === 'falha') return { tipo: 'falha', motivo: `o pedido não foi lido na Shopify (HTTP ${busca.status})` };
    const id = idDaShopify(busca.pedido.id);
    return id ? { tipo: 'achado', id } : { tipo: 'nao_encontrado' };
}

/** O id numérico do pedido na Shopify (o do gateway ou o do Data Mart), em texto; `undefined` quando não é um id. */
export function idDaShopify(id: unknown): string | undefined {
    const numero = Number(id);
    return Number.isSafeInteger(numero) && numero > 0 ? String(numero) : undefined;
}

async function avisarNoSlack(motivo: string, input: ReenviarNoBlingInput): Promise<void> {
    await sendAlert({
        reason: 'BLING_UNAVAILABLE',
        motivo,
        requestId: input.idSolicitacao,
        brand: input.marca,
        numeroPedido: input.dados.numeroPedido || undefined,
        idAtendimento: input.dados.idAtendimento || undefined,
        agruparPor: input.marca,
    }).catch((erro) => console.warn(`${LOG} o aviso não saiu:`, erro));
}

export function dependenciasDoReenvioNoBling(): DepsDoReenvioNoBling {
    return { agora: Date.now, idNaShopify: idDoPedidoNaShopify, levar: levarAoBling, avisar: avisarNoSlack };
}

/**
 * A etapa do Bling de uma solicitação. Nunca lança: o que não deu certo vira `manual` (registra como antes, com a nota
 * para a operação) ou `pendente` (registra, e o cron termina).
 */
export async function reenviarNoBling(
    input: ReenviarNoBlingInput,
    deps: DepsDoReenvioNoBling = dependenciasDoReenvioNoBling(),
): Promise<ResultadoNoBling> {
    const { marca, dados, idSolicitacao } = input;
    const acesso = acessoAoBlingResender();
    if (!acesso.ok) {
        const motivo = `o bling-resender não está configurado (${acesso.motivo})`;
        console.error(`${LOG} ${idSolicitacao}: ${motivo}`);
        await deps.avisar(motivo, input);
        return { tipo: 'manual', motivo };
    }
    if (!emailValido(input.emNomeDe)) return { tipo: 'manual', motivo: 'sem o e-mail de quem pediu, que o bling-resender exige' };
    const plano = planoDoReenvioNoBling(dados);
    if (plano.tipo === 'sem_itens') return { tipo: 'manual', motivo: plano.motivo };
    if (!guarda) return { tipo: 'manual', motivo: 'sem o env.DB para acompanhar o reenvio' };
    const g = guarda;

    let reserva: ResultadoDaReserva;
    try {
        reserva = await g.reservar({
            idSolicitacao,
            marca,
            numeroPedido: dados.numeroPedido,
            chavePedido: chaveDoPedido(dados.numeroPedido, marca),
            criadoEm: input.criadoEm.getTime(),
            emNomeDe: input.emNomeDe.trim(),
            corpo: plano.corpo,
        }, deps.agora());
    } catch (erro) {
        console.error(`${LOG} ${idSolicitacao}: a reserva no env.DB falhou:`, erro);
        return { tipo: 'manual', motivo: 'o env.DB não respondeu' };
    }
    if (reserva.tipo === 'ocupado') {
        console.warn(`${LOG} ${idSolicitacao}: o pedido ${dados.numeroPedido} já está no Bling (${reserva.situacao})`);
        return reserva.situacao === 'criado' ? { tipo: 'ja_criado', pedidoNovo: reserva.pedidoNovo } : { tipo: 'em_andamento' };
    }

    const concluir = async (conclusao: ConclusaoNoBling): Promise<boolean> => {
        try {
            await g.concluir(idSolicitacao, conclusao, deps.agora());
            return true;
        } catch (erro) {
            console.error(`${LOG} ${idSolicitacao}: o desfecho (${conclusao.situacao}) não foi guardado:`, erro);
            return false;
        }
    };

    const id = input.shopifyOrderId ? { tipo: 'achado' as const, id: input.shopifyOrderId } : await deps.idNaShopify(marca, dados.numeroPedido, input.prazo);
    if (id.tipo !== 'achado') {
        const motivo = id.tipo === 'nao_encontrado' ? 'o pedido não foi achado na Shopify' : id.motivo;
        // A falha da leitura passa: o cron lê de novo. O pedido que não existe, não.
        if (id.tipo === 'falha' && await concluir({ situacao: 'pendente', shopifyOrderId: null, reenviosAntes: null, motivo, pedidoNovo: null })) {
            return { tipo: 'pendente', motivo };
        }
        await concluir({ situacao: 'manual', shopifyOrderId: null, reenviosAntes: null, motivo, pedidoNovo: null });
        return { tipo: 'manual', motivo };
    }

    const desfecho = await deps.levar(
        { acesso, marca, emNomeDe: input.emNomeDe.trim(), prazo: input.prazo },
        { shopifyOrderId: id.id, corpo: plano.corpo, reenviosAntes: null, nfdPedida: false },
        {
            esperarNfdMs: ESPERA_DA_NFD_NA_CHAMADA_MS,
            aoLerReenvios: (n) => g.anotarReenviosAntes(idSolicitacao, id.id, n, deps.agora()),
            aoPedirNfd: () => g.anotarNfdPedida(idSolicitacao, deps.agora()),
        },
    );
    console.log(`${LOG} ${idSolicitacao}: ${marca} ${dados.numeroPedido} → ${desfecho.tipo}${desfecho.tipo === 'criado' ? ` (${desfecho.pedidoNovo ?? 'sem nome'})` : ` (${desfecho.motivo})`}`);

    const base = { shopifyOrderId: id.id, reenviosAntes: desfecho.reenviosAntes };
    if (desfecho.tipo === 'criado') {
        await concluir({ ...base, situacao: 'criado', motivo: null, pedidoNovo: desfecho.pedidoNovo });
        return { tipo: 'criado', pedidoNovo: desfecho.pedidoNovo, nfd: desfecho.nfd };
    }
    if (desfecho.tipo === 'pendente') {
        // Sem a pendência guardada, ninguém volta a ela: vai para a operação.
        if (await concluir({ ...base, situacao: 'pendente', motivo: desfecho.motivo, pedidoNovo: null })) return { tipo: 'pendente', motivo: desfecho.motivo };
        return { tipo: 'manual', motivo: `${desfecho.motivo}, e o env.DB não guardou a pendência` };
    }
    if (desfecho.avisar) await deps.avisar(desfecho.motivo, input);
    await concluir({ ...base, situacao: 'manual', motivo: desfecho.motivo, pedidoNovo: null });
    return { tipo: 'manual', motivo: desfecho.motivo };
}

/**
 * A fila recusou o caso de uma solicitação pendente no Bling: sem o caso, o cron não pode criar o reenvio (seria um
 * reenvio sem registro). A pendência vira "manual", e a nova tentativa da agente começa do zero (a NFD que já saiu é
 * reaproveitada pela busca). Nunca lança.
 */
export async function desistirDaPendenciaNoBling(idSolicitacao: string, motivo: string): Promise<void> {
    if (!guarda) return;
    await guarda
        .concluir(idSolicitacao, { situacao: 'manual', shopifyOrderId: null, reenviosAntes: null, motivo, pedidoNovo: null }, Date.now())
        .catch((erro) => console.error(`${LOG} ${idSolicitacao}: a pendência não foi encerrada:`, erro));
}

// ─── O que a solicitação registra com cada desfecho ──────────────────────────────────────────────

/** O reenvio saiu no Bling (nesta solicitação ou numa anterior do mesmo pedido). */
export function criadoNoBling(r: ResultadoNoBling | null): r is Extract<ResultadoNoBling, { tipo: 'criado' | 'ja_criado' }> {
    return r?.tipo === 'criado' || r?.tipo === 'ja_criado';
}

/** O que a resposta diz que foi feito, no lugar do "O reenvio foi processado com sucesso no Cosmos". */
export function textoDaExecucaoNoBling(r: Extract<ResultadoNoBling, { tipo: 'criado' | 'ja_criado' }>): string {
    const pedido = r.pedidoNovo ? ` ${r.pedidoNovo}` : '';
    if (r.tipo === 'ja_criado') return `O reenvio${pedido} deste pedido já tinha sido criado no Bling (nenhum outro foi criado)`;
    return r.nfd
        ? `O reenvio${pedido} foi criado no Bling, com a NFD de devolução`
        : `O reenvio${pedido} foi criado no Bling (${NFD_SEM_CONFIRMACAO})`;
}

/** O fim da mensagem de sucesso do registro, conforme o Bling. */
export function mensagemDoRegistroNoBling(r: ResultadoNoBling | null, sucesso: string): string {
    if (!r) return sucesso;
    if (criadoNoBling(r)) return `${textoDaExecucaoNoBling(r)}. ${sucesso}`;
    if (r.tipo === 'pendente') {
        return `Reenvio registrado. O reenvio no Bling ainda não saiu (${r.motivo}): o CX Hub tenta de novo sozinho por até 24 h. `
            + 'Não crie à mão.';
    }
    if (r.tipo === 'manual') return `Reenvio registrado, mas não foi criado no Bling (${r.motivo}): a operação faz à mão.`;
    return sucesso;
}

/**
 * A execução que vai à fila junto do caso: o reenvio feito, o que o CX Hub ainda cria ou o que a operação faz à mão.
 * O manual vai Pendente, sem responsável (decisão do usuário em 2026-12-21): até a v59 ia sem status, e o caso sumia do
 * filtro de pendentes da operação (o SH433192DN, recusado pelo SKU KLAR03 em 11/12, ficou 10 dias parado). É o mesmo
 * que o cron grava quando o pendente vira manual depois de 24 h (`api/reenviosNoBling.ts`). O motivo vai na nota das
 * observações (`notaDoManualNoBling`) e no "Comentários Gerais" da planilha.
 */
export function execucaoDoBling(r: ResultadoNoBling | null, hoje: string): { status_execucao: 'Realizado' | 'Pendente'; data_execucao?: string; responsavel_execucao: string } | null {
    if (criadoNoBling(r)) return { status_execucao: 'Realizado', data_execucao: hoje, responsavel_execucao: 'Automação' };
    if (r?.tipo === 'pendente') return { status_execucao: 'Pendente', responsavel_execucao: 'Automação' };
    if (r?.tipo === 'manual') return { status_execucao: 'Pendente', responsavel_execucao: '' };
    return null;
}

export const MENSAGEM_DO_EM_ANDAMENTO =
    'Este pedido já tem um reenvio sendo criado no Bling por outra solicitação. Nada foi registrado: confira em alguns minutos.';

/** A nota da pendência nas observações: é por ela que o cron a troca pelo desfecho. */
export const NOTA_DO_PENDENTE_NO_BLING =
    '[CXHub] Reenvio em criação no Bling: a NFD de devolução aguarda autorização, e o CX Hub cria o reenvio quando ela sair (até 24 h). NÃO crie à mão.';

/**
 * O reenvio saiu e a NFD não veio na resposta (a emissão sem resposta, ou pedida numa tentativa anterior): a nota não
 * afirma uma NFD que talvez não exista, e a operação confere.
 */
export const NFD_SEM_CONFIRMACAO = 'a NFD de devolução foi pedida ao Bling uma vez, sem confirmação: confira no Bling';

export function notaDoCriadoNoBling(pedidoNovo: string | null, nfd: NfdNoBling | null = null): string {
    const reenvio = `[CXHub] Reenvio ${pedidoNovo ? `${pedidoNovo} ` : ''}criado no Bling pelo CX Hub`;
    return nfd ? `${reenvio}, com a NFD de devolução.` : `${reenvio} (${NFD_SEM_CONFIRMACAO}).`;
}

export function notaDoManualNoBling(motivo: string): string {
    return `[CXHub] Reenvio não criado no Bling (${motivo}): faça à mão.`;
}

/** A nota que vai na frente das observações da linha (o "Observações" do formulário). */
export function notaDoBling(r: ResultadoNoBling): string | null {
    if (r.tipo === 'criado') return notaDoCriadoNoBling(r.pedidoNovo, r.nfd);
    if (r.tipo === 'ja_criado') return `[REENVIO JÁ EXISTIA NO BLING${r.pedidoNovo ? `: ${r.pedidoNovo}` : ''}]`;
    if (r.tipo === 'pendente') return NOTA_DO_PENDENTE_NO_BLING;
    if (r.tipo === 'manual') return notaDoManualNoBling(r.motivo);
    return null;
}

/** O "Comentários Gerais" da operação, no formato que ela usa (`dd/mm/aaaa Nome: texto`). */
export function comentarioGeralDoBling(r: ResultadoNoBling, hoje: string): string | null {
    if (r.tipo === 'criado' || r.tipo === 'ja_criado') return `${hoje} CX Hub: reenvio ${r.pedidoNovo ? `${r.pedidoNovo} ` : ''}criado no Bling`;
    if (r.tipo === 'pendente') return comentarioGeralDoPendente(hoje);
    if (r.tipo === 'manual') return `${hoje} CX Hub: reenvio não criado no Bling (${r.motivo}). Faça à mão.`;
    return null;
}

/** O comentário da pendência sem a data: é por ele que o cron acha, no "Comentários Gerais", o que trocar. */
export const COMENTARIO_DO_PENDENTE_NO_BLING = 'CX Hub: reenvio em criação no Bling (a NFD aguarda autorização). Não faça à mão.';

export function comentarioGeralDoPendente(hoje: string): string {
    return `${hoje} ${COMENTARIO_DO_PENDENTE_NO_BLING}`;
}

/** As colunas da operação que o CX Hub preenche quando o reenvio sai no Bling (na Denavita; a Gobeaute e a BN Cachos não têm planilha). */
export const COLUNAS_DA_OPERACAO_NO_BLING = {
    feito: 'Reenvio Feito',
    dataExecucao: 'Data de Execução',
    executor: 'Executor',
    dataNfd: 'Data NFD',
    comentariosGerais: 'Comentários Gerais',
    responsavel: 'Responsável Reenvio',
} as const;

export type CampoDaOperacaoNoBling = keyof typeof COLUNAS_DA_OPERACAO_NO_BLING;

/** A letra de cada coluna da operação no layout da marca; a que o layout não tem fica de fora. */
export function letrasDaOperacaoNoBling(marca: MarcaCxHub): Partial<Record<CampoDaOperacaoNoBling, string>> {
    const letras: Partial<Record<CampoDaOperacaoNoBling, string>> = {};
    for (const [campo, cabecalho] of Object.entries(COLUNAS_DA_OPERACAO_NO_BLING) as [CampoDaOperacaoNoBling, string][]) {
        const letra = colunaDoCabecalho('reenvio', marca, cabecalho);
        if (letra) letras[campo] = letra;
    }
    return letras;
}

/** Os valores por campo da operação: o reenvio feito (checkbox, data, executor) ou só o comentário. */
export function camposDaOperacaoNoBling(r: ResultadoNoBling, hoje: string): Partial<Record<CampoDaOperacaoNoBling, SheetCell>> {
    const comentario = comentarioGeralDoBling(r, hoje);
    if (r.tipo === 'criado' || r.tipo === 'ja_criado') {
        return {
            // USER_ENTERED: "TRUE" marca o checkbox, e a data entra como data, como a operação digita.
            feito: 'TRUE',
            dataExecucao: hoje,
            executor: 'Automação',
            // A data da NFD só com a NFD na resposta: a pedida sem confirmação a operação confere (`NFD_SEM_CONFIRMACAO`).
            ...(r.tipo === 'criado' && r.nfd ? { dataNfd: hoje } : {}),
            responsavel: 'Automação',
            ...(comentario ? { comentariosGerais: comentario } : {}),
        };
    }
    return comentario ? { comentariosGerais: comentario } : {};
}

/** Os `valoresDaOperacao` da linha nova (letra → valor), para o `gravarNasPlanilhas`. */
export function valoresDaOperacaoNoBling(marca: MarcaCxHub, r: ResultadoNoBling, hoje: string): Record<string, SheetCell> {
    const letras = letrasDaOperacaoNoBling(marca);
    const valores: Record<string, SheetCell> = {};
    for (const [campo, valor] of Object.entries(camposDaOperacaoNoBling(r, hoje)) as [CampoDaOperacaoNoBling, SheetCell][]) {
        const letra = letras[campo];
        if (letra) valores[letra] = valor;
    }
    return valores;
}
