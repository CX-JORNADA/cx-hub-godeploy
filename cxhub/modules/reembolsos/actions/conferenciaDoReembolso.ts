import type { MarcaSemCosmosComPlanilha } from '../../../shared/lib/constants';
import { motivosDoNaoConferido, nfDiverge, notaDeNaoConferido } from '../../../shared/lib/datamart/pedido';
import type { CampoConferido, Conferencia, MotivoPorCampo } from '../../../shared/lib/datamart/pedidoTipos';
import { ehGc, lerNumeroDaLoja, textoDoPedido } from '../../../shared/lib/pedido/numeroDaLoja';
import { normalizarChavePix } from '../../../shared/lib/pix';
import type { RefundSubmissionData } from '../types/index';

/**
 * O que a conferência do pedido no Data Mart muda no reembolso de Ápice, Yenzah e Denavita (ADR-018), antes da fila e da
 * planilha, em qualquer entrada:
 * - **NF:** o Data Mart prova que o pedido não tem NF de venda, e o metacampo da Shopify e a Intelipost ao vivo
 *   confirmam (`ausente`) ⇒ recusa, nada é gravado; tem (no Data Mart ou fora dele) ⇒ vale a achada (a que veio, se
 *   difere, só vai para o log); não dá para afirmar (`desconhecida`: sem resposta, a NF ainda fora do Data Mart, o
 *   pedido cancelado no Tiny) ⇒ vale a que veio;
 * - **Pedido pago e cancelado na Shopify antes de faturar** (`canceladoAntesDeFaturar`, 2026-12-04) ⇒ não há nem haverá
 *   NF: o reembolso é registrado com a NF "0", como o forms fazia (decisão da Maria), e a nota diz por quê. Cancelado por
 *   fraude, ou com chargeback aberto pela operadora do cartão (o dinheiro já volta pela contestação) ⇒ recusa, nada é
 *   gravado (decisão do usuário);
 * - **CD:** o do Data Mart, no lugar do que veio;
 * - o que não pôde ser conferido fica com o que veio, e a nota, com o motivo, vai na frente das observações. Só a
 *   planilha da Ápice tem a coluna "Observações" no reembolso: na Yenzah e na Denavita a nota fica só no log.
 */
export type ConferenciaDoReembolso =
    | { tipo: 'recusado'; motivo: 'sem_nf' | 'cancelado_por_fraude' | 'com_chargeback'; mensagem: string }
    | {
        tipo: 'aplicado';
        data: RefundSubmissionData;
        /** Para o log: a NF que veio de quem chamou e a do Data Mart, quando diferem */
        nfDivergente: { digitada: string; doDataMart: string } | null;
        naoConferidos: CampoConferido[];
    };

/** Onde a NF de venda foi procurada, para a mensagem da recusa (a Intelipost é a do gold e a ao vivo). */
const ONDE_A_NF_FOI_PROCURADA: Record<MarcaSemCosmosComPlanilha, string> = {
    apice: 'no Tiny nem na Intelipost',
    yenzah: 'na Intelipost nem na Shopify',
    denavita: 'na Intelipost',
};

function comNota(notas: string | null, naoConferidos: CampoConferido[], motivos: MotivoPorCampo = {}): string {
    return [notaDeNaoConferido(naoConferidos, motivos), notas ?? ''].filter(Boolean).join(' | ');
}

/** A NF do reembolso do pedido cancelado antes de faturar: o "0" que o forms gravava (`canceladoAntesDeFaturar`). */
export const NF_DO_CANCELADO_ANTES_DE_FATURAR = '0';
const NOTA_DO_CANCELADO_ANTES_DE_FATURAR = 'Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda (NF 0)';

export function aplicarConferenciaAoReembolso(
    marca: MarcaSemCosmosComPlanilha,
    data: RefundSubmissionData,
    conferencia: Conferencia,
): ConferenciaDoReembolso {
    if (conferencia.tipo === 'nao_se_aplica') return { tipo: 'aplicado', data, nfDivergente: null, naoConferidos: [] };
    if (conferencia.tipo === 'nao_conferido') {
        const naoConferidos: CampoConferido[] = ['cd', 'nf'];
        return { tipo: 'aplicado', data: { ...data, notes: comNota(data.notes, naoConferidos) }, nfDivergente: null, naoConferidos };
    }

    const { contexto } = conferencia;
    const cancelado = contexto.canceladoAntesDeFaturar;
    if (cancelado?.porFraude) {
        return {
            tipo: 'recusado',
            motivo: 'cancelado_por_fraude',
            mensagem: `O pedido ${contexto.pedido} foi cancelado por fraude na Shopify antes de ser faturado: o reembolso não é `
                + 'registrado por aqui. Nada foi registrado.',
        };
    }
    if (cancelado?.chargeback) {
        return {
            tipo: 'recusado',
            motivo: 'com_chargeback',
            mensagem: `O pedido ${contexto.pedido} foi cancelado antes de ser faturado e tem chargeback na operadora do cartão `
                + `(${cancelado.chargeback}): o dinheiro volta à cliente pela contestação, e o reembolso não é registrado por aqui. `
                + 'Nada foi registrado.',
        };
    }
    if (contexto.nf.estado === 'ausente' && !cancelado) {
        return {
            tipo: 'recusado',
            motivo: 'sem_nf',
            mensagem: `O pedido ${contexto.pedido} não tem NF de venda ${ONDE_A_NF_FOI_PROCURADA[marca]}: não dá para solicitar `
                + 'reembolso ainda. Nada foi registrado. Se a NF acabou de sair, ela pode levar algumas horas para chegar ao Data Mart.',
        };
    }

    const naoConferidos: CampoConferido[] = [];
    const novo: RefundSubmissionData = { ...data };
    let nfDivergente: { digitada: string; doDataMart: string } | null = null;

    if (cancelado) {
        novo.invoiceNumber = NF_DO_CANCELADO_ANTES_DE_FATURAR;
    } else if (contexto.nf.estado === 'achada' && contexto.nf.numero) {
        if (nfDiverge(data.invoiceNumber, contexto.nf.numero)) nfDivergente = { digitada: data.invoiceNumber, doDataMart: contexto.nf.numero };
        novo.invoiceNumber = contexto.nf.numero;
    } else {
        naoConferidos.push('nf');
    }

    if (contexto.cd.valor) novo.originWarehouse = contexto.cd.valor;
    else if (!contexto.cd.conferido) naoConferidos.push('cd');

    if (naoConferidos.length > 0) novo.notes = comNota(data.notes, naoConferidos, motivosDoNaoConferido(contexto));
    if (cancelado) novo.notes = [NOTA_DO_CANCELADO_ANTES_DE_FATURAR, novo.notes ?? ''].filter(Boolean).join(' | ');
    return { tipo: 'aplicado', data: novo, nfDivergente, naoConferidos };
}

/**
 * O reembolso de um pedido da Gocreators (`GC{n}{sigla}`) só é registrado com a NF de venda, em toda marca (decisão do
 * usuário em 2026-11-27: "pra reembolso precisa da NF"). Vale a NF que sobrou depois das leituras: a que veio de quem
 * chamou, a do Data Mart, a do metacampo da Shopify ou a da Intelipost ao vivo. Sem nenhuma, a mensagem da recusa
 * (422, nada é gravado); com NF, ou fora do GC, `null`. Os GC não têm envio na Intelipost, mas têm a NF no metacampo da
 * Shopify (conferido ao vivo em 27/11): o normal é achá-la. O reenvio do GC não passa por aqui: é registrado sem a NF.
 */
export function recusaDoReembolsoGcSemNf(pedido: string, marca: string, temNf: boolean): string | null {
    const numero = lerNumeroDaLoja(pedido, marca);
    if (!ehGc(numero) || temNf) return null;
    return `O pedido ${textoDoPedido(numero!)} é da Gocreators e está sem NF de venda: ela não veio na solicitação nem foi `
        + 'achada na Intelipost ou na Shopify. O reembolso precisa da NF. Nada foi registrado. Se o pedido já foi faturado, '
        + 'mande o número da NF, ou tente de novo em alguns minutos.';
}

/**
 * A chave Pix do reembolso, em toda marca com planilha. **Nunca recusa por formato** (pedido da Maria, 16/11/2026:
 * "coletar chave Pix aceitando qualquer valor"): a Central de Tickets manda o texto como a agente digitou, sem tipo.
 * - vazia: `{ ok: true, chave: null }`, ou erro se a marca a exige (`obrigatoria`, que vem de fora: Ápice, Yenzah e
 *   Denavita com `CHAVE_PIX_OBRIGATORIA=on`);
 * - com `pixKeyType` e válida pelo tipo (ADR-018, `normalizarChavePix`): grava a normalizada, como outros clientes ainda
 *   mandam;
 * - em qualquer outro caso (sem tipo, tipo desconhecido, fora do formato): grava o texto com `trim()`, como veio.
 *
 * ⚠️ A chave é dado pessoal sensível: nem ela nem o erro (que não a repete) vão ao log aqui.
 */
export function chavePixDoReembolso(
    data: Pick<RefundSubmissionData, 'pixKey' | 'pixKeyType'>,
    obrigatoria: boolean,
): { ok: true; chave: string | null } | { ok: false; erro: string } {
    if (!String(data.pixKey ?? '').trim()) {
        return obrigatoria
            ? { ok: false, erro: 'Informe a chave Pix da cliente: o reembolso desta marca é pago por Pix.' }
            : { ok: true, chave: null };
    }
    const comoVeio = String(data.pixKey).trim();
    if (!String(data.pixKeyType ?? '').trim()) return { ok: true, chave: comoVeio };
    const chave = normalizarChavePix(data.pixKey, data.pixKeyType);
    return { ok: true, chave: chave.ok ? chave.chave : comoVeio };
}
