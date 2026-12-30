/**
 * O cliente do bling-resender (decisão deste app em 2026-12-08): o app do GoDeploy que, nas marcas com Bling, emite a
 * NF-e de devolução (NFD) do pedido e cria o reenvio como um pedido novo na Shopify (`#1021-R-1`), que a integração leva
 * ao Bling. O contrato é o do `frontend-integration.md` dele:
 * - toda rota de `/orders/*` pede `Authorization: Bearer <chave>` (a chave própria dele: o app é público, sem a `gdk_`) e
 *   `X-On-Behalf-Of` com o e-mail de quem pediu, que ele grava em todo log e repassa ao Bling;
 * - `GET /orders/search/:marca?numeroLoja=<id na Shopify>` diz a NFD que o pedido já tem e quantos reenvios;
 * - `POST /orders/return-invoice/:marca` emite a NFD; `POST /orders/resend/:marca` cria o reenvio, ou responde 202 e
 *   não cria nada enquanto a NFD não foi autorizada.
 *
 * Cada função devolve o desfecho em três formas, porque quem chama decide de jeitos diferentes:
 * - `recusado`: o bling-resender respondeu 4xx. Repetir dá o mesmo (401 e 403 são a chave), e nada foi feito, a não ser no
 *   422 da natureza de operação (`emitirNfdNoBling`), em que a NFD fica criada no Bling, sem transmitir;
 * - `sem_resposta`: tempo esgotado, rede, 5xx ou corpo ilegível. Num POST, **pode** ter sido feito: quem chama confere
 *   pela busca antes de repetir;
 * - o sucesso, com o que veio.
 *
 * ⚠️ Server-only. A busca devolve o nome e o documento da cliente: o corpo nunca vai ao log.
 */

const LOG = '[bling-resender]';

export type AcessoAoBlingResender = { ok: true; base: string; chave: string } | { ok: false; motivo: string };

/**
 * A URL e a chave, lidas a cada chamada (um segredo trocado vale sem deploy). A URL não tem padrão no código, como a dos
 * gateways: sem ela, o serviço fica desligado. Só https, porque a chave vai no cabeçalho.
 */
export function acessoAoBlingResender(): AcessoAoBlingResender {
    const url = (process.env.BLING_RESENDER_URL || '').trim().replace(/\/+$/, '');
    const chave = (process.env.BLING_RESENDER_API_KEY || '').trim();
    if (!url) return { ok: false, motivo: 'BLING_RESENDER_URL ausente' };
    if (!/^https:\/\/[^/\s]+/i.test(url)) return { ok: false, motivo: 'BLING_RESENDER_URL fora de https' };
    if (!chave) return { ok: false, motivo: 'BLING_RESENDER_API_KEY ausente' };
    return { ok: true, base: url, chave };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** O `X-On-Behalf-Of` precisa validar como e-mail: o bling-resender responde 400 sem ele. */
export function emailValido(valor: string | null | undefined): valor is string {
    return typeof valor === 'string' && EMAIL.test(valor.trim());
}

/** A NFD que o bling-resender guarda do pedido. A `situacao` é o código do Bling (1 Pendente … 5 Autorizada). */
export interface NfdNoBling {
    returnInvoiceId: number | null;
    blingNfeId: string | null;
    situacao: number | null;
}

/** `avisar`: a causa é da conta no Bling, não do pedido, e vai ao Slack (ADR-005). */
export type Recusado = { tipo: 'recusado'; status: number; motivo: string; avisar?: true };
export type SemResposta = { tipo: 'sem_resposta'; motivo: string };

export type BuscaNoBling = { tipo: 'achado'; nfd: NfdNoBling | null; reenvios: number } | Recusado | SemResposta;
export type EmissaoNoBling = { tipo: 'emitida'; nfd: NfdNoBling } | Recusado | SemResposta;
export type ReenvioNoBling =
    | { tipo: 'criado'; pedidoNovo: string | null; shopifyOrderIdNovo: string | null }
    /** `mensagem`: o motivo que o bling-resender deu; vazia sem texto */
    | { tipo: 'aguardando_nfd'; mensagem: string }
    | Recusado
    | SemResposta;

/** O que vai no corpo do reenvio além do pedido. Sem `skus`, o pedido inteiro; sem `freteTransportadora`, a original. */
export interface CorpoDoReenvio {
    skus?: string[];
    freteTransportadora?: string;
}

export interface ChamadaAoBling {
    acesso: Extract<AcessoAoBlingResender, { ok: true }>;
    marca: string;
    /** O e-mail de quem pediu (`X-On-Behalf-Of`) */
    emNomeDe: string;
    /** Instante-limite absoluto da etapa inteira; cada chamada usa o menor entre ele e o próprio teto. */
    prazo: number;
}

/** Tetos por chamada: a busca só lê; a NFD passa pela Sefaz; o reenvio cria o pedido na Shopify. */
export const TETO_DA_BUSCA_MS = 8_000;
export const TETO_DA_EMISSAO_MS = 20_000;
export const TETO_DO_REENVIO_MS = 15_000;

type Resposta = { tipo: 'resposta'; status: number; corpo: unknown } | SemResposta;

async function chamar(
    c: ChamadaAoBling,
    metodo: 'GET' | 'POST',
    caminho: string,
    tetoMs: number,
    corpo?: unknown,
): Promise<Resposta> {
    const janela = Math.min(c.prazo - Date.now(), tetoMs);
    if (janela <= 0) return { tipo: 'sem_resposta', motivo: 'o tempo acabou antes da chamada' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), janela);
    try {
        const res = await fetch(`${c.acesso.base}${caminho}`, {
            method: metodo,
            headers: {
                Authorization: `Bearer ${c.acesso.chave}`,
                'X-On-Behalf-Of': c.emNomeDe.trim(),
                accept: 'application/json',
                ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
            signal: controller.signal,
        });
        const lido = await res.json().catch(() => null);
        return { tipo: 'resposta', status: res.status, corpo: lido };
    } catch (erro) {
        const abortado = (erro as { name?: string } | null)?.name === 'AbortError';
        return { tipo: 'sem_resposta', motivo: abortado ? `sem resposta em ${Math.round(janela / 1000)} s` : 'falha de rede' };
    } finally {
        clearTimeout(timer);
    }
}

/** O texto de erro que o bling-resender manda (`error`, `message` ou `reason`), sem nada do pedido. */
export function mensagemDoBling(corpo: unknown): string {
    const c = (corpo ?? {}) as Record<string, unknown>;
    for (const campo of ['message', 'error', 'reason']) {
        const valor = c[campo];
        if (typeof valor === 'string' && valor.trim()) return valor.trim().slice(0, 200);
    }
    return '';
}

/**
 * 4xx é recusa; 5xx, como a falta de resposta (o POST pode ter feito o trabalho antes de quebrar). O `textoPadrao` entra
 * quando o bling-resender não manda texto nenhum.
 */
function falha(r: Extract<Resposta, { tipo: 'resposta' }>, oQue: string, textoPadrao = ''): Recusado | SemResposta {
    const texto = mensagemDoBling(r.corpo) || textoPadrao;
    const motivo = `${oQue}: HTTP ${r.status}${texto ? ` (${texto})` : ''}`;
    if (r.status >= 400 && r.status < 500) return { tipo: 'recusado', status: r.status, motivo };
    return { tipo: 'sem_resposta', motivo };
}

const numeroOuNulo = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const textoOuNulo = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

function nfdDoCorpo(v: unknown): NfdNoBling | null {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    return { returnInvoiceId: numeroOuNulo(o.returnInvoiceId), blingNfeId: textoOuNulo(o.blingNfeId), situacao: numeroOuNulo(o.situacao) };
}

const caminhoDaMarca = (marca: string) => encodeURIComponent(marca);

/** O pedido no Bling pelo id dele na Shopify: a NFD que já tem (ou `null`) e quantos reenvios. */
export async function buscarNoBling(c: ChamadaAoBling, shopifyOrderId: string): Promise<BuscaNoBling> {
    const r = await chamar(c, 'GET', `/orders/search/${caminhoDaMarca(c.marca)}?numeroLoja=${encodeURIComponent(shopifyOrderId)}`, TETO_DA_BUSCA_MS);
    if (r.tipo === 'sem_resposta') return r;
    if (r.status !== 200) return falha(r, 'a busca do pedido');
    const corpo = (r.corpo ?? {}) as Record<string, unknown>;
    const reenvios = numeroOuNulo(corpo.reshipmentsCount);
    // Sem a contagem, não dá para saber se um POST sem resposta criou o reenvio: vale como resposta ilegível.
    if (reenvios === null) return { tipo: 'sem_resposta', motivo: 'a busca do pedido veio sem a contagem de reenvios' };
    return { tipo: 'achado', nfd: nfdDoCorpo(corpo.returnInvoice), reenvios };
}

/** O motivo do 409 da emissão quando o bling-resender não diz qual dos dois é. */
export const NFD_EM_CONFLITO = 'mais de um pedido no Bling, ou a NFD de devolução já existe';

/** Emite a NFD de devolução do pedido. */
export async function emitirNfdNoBling(c: ChamadaAoBling, shopifyOrderId: string): Promise<EmissaoNoBling> {
    const r = await chamar(c, 'POST', `/orders/return-invoice/${caminhoDaMarca(c.marca)}`, TETO_DA_EMISSAO_MS, { shopifyOrderId });
    if (r.tipo === 'sem_resposta') return r;
    // O 422 com `stage: natureza` (2026-12-30): a nota já existe no Bling. O motivo diz qual é, para a operação não emitir outra.
    const recusa = (r.corpo ?? {}) as Record<string, unknown>;
    if (r.status === 422 && recusa.stage === 'natureza') {
        const id = textoOuNulo(recusa.blingNfeId);
        return {
            tipo: 'recusado',
            status: 422,
            motivo: `a NFD de devolução${id ? ` (id ${id} no Bling)` : ''} foi criada, mas não transmitida: a natureza de operação da conta `
                + 'está errada. Corrija e transmita essa nota, sem emitir outra',
            avisar: true,
        };
    }
    // Desde a v43 do bling-resender (2026-12-10), o 409 da emissão quer dizer também a NFD que já existe, e não só o
    // pedido da Shopify com mais de um pedido no Bling. O texto dele diz qual; sem texto, a nota diz os dois.
    if (r.status !== 200) return falha(r, 'a emissão da NFD', r.status === 409 ? NFD_EM_CONFLITO : '');
    const nfd = nfdDoCorpo(r.corpo);
    if (!nfd) return { tipo: 'sem_resposta', motivo: 'a emissão da NFD veio sem corpo' };
    return { tipo: 'emitida', nfd };
}

/** Cria o reenvio. O 202 (NFD ainda não autorizada) não criou nada: repetir depois é seguro. */
export async function criarReenvioNoBling(c: ChamadaAoBling, shopifyOrderId: string, corpo: CorpoDoReenvio): Promise<ReenvioNoBling> {
    const r = await chamar(c, 'POST', `/orders/resend/${caminhoDaMarca(c.marca)}`, TETO_DO_REENVIO_MS, { shopifyOrderId, ...corpo });
    if (r.tipo === 'sem_resposta') return r;
    if (r.status === 202) {
        return { tipo: 'aguardando_nfd', mensagem: mensagemDoBling(r.corpo) };
    }
    if (r.status !== 200) return falha(r, 'o reenvio');
    const o = (r.corpo ?? {}) as Record<string, unknown>;
    // O 200 com `pending: true` seria o 202 com outro status: trata igual, sem afirmar um reenvio que não existe.
    if (o.pending === true) return { tipo: 'aguardando_nfd', mensagem: mensagemDoBling(o) };
    console.log(`${LOG} ${c.marca}: reenvio criado (${textoOuNulo(o.name) ?? 'sem nome'})`);
    return { tipo: 'criado', pedidoNovo: textoOuNulo(o.name), shopifyOrderIdNovo: textoOuNulo(o.shopifyOrderId) };
}

/**
 * NFD que não sai mais: 2 Cancelada, 4 Rejeitada, 9 Denegada (códigos do Bling). Com ela, o reenvio responde 202 para
 * sempre, então esperar só atrasaria a cliente.
 */
export function nfdQueNaoSai(nfd: NfdNoBling | null): boolean {
    return nfd !== null && nfd.situacao !== null && [2, 4, 9].includes(nfd.situacao);
}

const NOME_DA_SITUACAO: Record<number, string> = {
    1: 'Pendente', 2: 'Cancelada', 3: 'Aguardando recibo', 4: 'Rejeitada', 5: 'Autorizada', 6: 'Emitida DANFE',
    7: 'Registrada', 8: 'Aguardando protocolo', 9: 'Denegada', 10: 'Consulta situação', 11: 'Bloqueada',
};

export function situacaoDaNfd(nfd: NfdNoBling | null): string {
    if (!nfd || nfd.situacao === null) return 'sem situação';
    return NOME_DA_SITUACAO[nfd.situacao] ?? `situação ${nfd.situacao}`;
}
