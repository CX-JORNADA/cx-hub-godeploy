import type { MarcaSemCosmosComPlanilha } from '../../../shared/lib/constants';
import {
    itensOriginaisDoReenvio,
    motivosDoNaoConferido,
    nfDiverge,
    NOTA_DO_PEDIDO_SEM_NF,
    notaDeNaoConferido,
    valorDaNfDeReenvio,
} from '../../../shared/lib/datamart/pedido';
import type { CampoConferido, Conferencia, MotivoPorCampo } from '../../../shared/lib/datamart/pedidoTipos';
import type { ResendSubmissionData } from '../types/index';

/**
 * O que a conferência do pedido no Data Mart muda no reenvio de Ápice, Yenzah e Denavita (ADR-018), antes da fila e da
 * planilha — em qualquer entrada (a tela, a Central de Tickets e o bot passam todos pelo `processResend`). A conferência
 * **nunca recusa**:
 * - **NF:** tem (no Data Mart ou fora dele) ⇒ vale a achada (a que veio de quem chamou, se difere, só vai para o log);
 *   o Data Mart prova que o pedido não tem NF de venda, e o metacampo da Shopify e a Intelipost ao vivo confirmam
 *   (`ausente`) ⇒ vale a que veio, com `NOTA_DO_PEDIDO_SEM_NF` (até 2026-12-17 era recusa: o pedido existe na Shopify, e
 *   a NF não impede o reenvio, decisão do usuário); não dá para afirmar (`desconhecida`: sem resposta, a NF ainda fora
 *   do Data Mart, o pedido cancelado no Tiny) ⇒ vale a que veio, com a nota do motivo;
 * - **CD:** o do Data Mart, no lugar do que veio (a tela fixa ES na Ápice e na Yenzah, e ~9% da Ápice sai do RJ);
 * - **"Valor da NF de reenvio (R$)":** o calculado pelos itens originais (o substituto herda o preço, o mimo não entra);
 *   o Data Mart respondeu mas não dá para calcular ⇒ em branco, e o backoffice preenche. Na Ápice e na Yenzah a coluna é
 *   da operação, e o valor vai para ela junto com as fórmulas (`valorNaOperacao`); na Denavita é do formulário;
 * - o que não pôde ser conferido fica com o valor de quem chamou, e uma nota com o motivo vai na frente das observações:
 *   `[CD/NF NÃO CONFERIDOS: DATA MART SEM RESPOSTA]`, `[NF NÃO CONFERIDA: AINDA FORA DO DATA MART]`…
 */
export interface ConferenciaDoReenvio {
    data: ResendSubmissionData;
    /** O valor da coluna da operação "Valor da NF de reenvio (R$)" (Ápice e Yenzah), quando o servidor o calculou */
    valorNaOperacao: number | null;
    /** Para o log: a NF que veio de quem chamou e a do Data Mart, quando diferem */
    nfDivergente: { digitada: string; doDataMart: string } | null;
    /** Para o log: por que o valor ficou em branco */
    valorEmBranco: string | null;
    naoConferidos: CampoConferido[];
    /** Para o log: o pedido não tem NF de venda (`ausente`), e o reenvio foi registrado com `NOTA_DO_PEDIDO_SEM_NF` */
    semNf: boolean;
}

/** Onde a planilha guarda o valor da NF de reenvio: no bloco da operação (Ápice, Yenzah) ou no formulário (Denavita). */
const VALOR_NA_OPERACAO: Record<MarcaSemCosmosComPlanilha, boolean> = { apice: true, yenzah: true, denavita: false };

/** `39.24` → `'39,24'`: o formato do `valorReenvio` (o mesmo do `calculateResendValue`). */
function valorEmTexto(valor: number): string {
    return valor.toFixed(2).replace('.', ',');
}

/**
 * As notas vão na frente das observações, como as do app antigo (`[CEP NÃO CONFERIDO…]`): a do pedido sem NF primeiro,
 * depois a do que não foi conferido.
 */
function comNota(comentarios: string, naoConferidos: CampoConferido[], motivos: MotivoPorCampo = {}, semNf = false): string {
    return [semNf ? NOTA_DO_PEDIDO_SEM_NF : '', notaDeNaoConferido(naoConferidos, motivos), comentarios].filter(Boolean).join(' | ');
}

export function aplicarConferenciaAoReenvio(
    marca: MarcaSemCosmosComPlanilha,
    data: ResendSubmissionData,
    conferencia: Conferencia,
): ConferenciaDoReenvio {
    if (conferencia.tipo === 'nao_se_aplica') {
        return { data, valorNaOperacao: null, nfDivergente: null, valorEmBranco: null, naoConferidos: [], semNf: false };
    }
    if (conferencia.tipo === 'nao_conferido') {
        const naoConferidos: CampoConferido[] = ['cd', 'nf', 'valor'];
        return {
            data: { ...data, comentarios: comNota(data.comentarios, naoConferidos) },
            valorNaOperacao: null,
            nfDivergente: null,
            valorEmBranco: null,
            naoConferidos,
            semNf: false,
        };
    }

    const { contexto } = conferencia;
    const naoConferidos: CampoConferido[] = [];
    const novo: ResendSubmissionData = { ...data };
    let nfDivergente: { digitada: string; doDataMart: string } | null = null;
    // Sem NF de venda: a NF foi conferida (não há), então não entra em `naoConferidos`; vale a que veio, com a nota.
    const semNf = contexto.nf.estado === 'ausente';

    if (contexto.nf.estado === 'achada' && contexto.nf.numero) {
        if (nfDiverge(data.numeroNF, contexto.nf.numero)) nfDivergente = { digitada: data.numeroNF, doDataMart: contexto.nf.numero };
        novo.numeroNF = contexto.nf.numero;
    } else if (!semNf) {
        naoConferidos.push('nf');
    }

    if (contexto.cd.valor) novo.cdOrigem = contexto.cd.valor;
    else if (!contexto.cd.conferido) naoConferidos.push('cd');

    let valorNaOperacao: number | null = null;
    let valorEmBranco: string | null = null;
    const valor = valorDaNfDeReenvio(contexto, itensOriginaisDoReenvio(data));
    if (valor.tipo === 'calculado') {
        novo.valorReenvio = valorEmTexto(valor.valor);
        if (VALOR_NA_OPERACAO[marca]) valorNaOperacao = valor.valor;
    } else if (valor.tipo === 'em_branco') {
        novo.valorReenvio = '';
        valorEmBranco = valor.motivo;
    } else {
        naoConferidos.push('valor');
    }

    if (naoConferidos.length > 0 || semNf) {
        novo.comentarios = comNota(data.comentarios, naoConferidos, motivosDoNaoConferido(contexto), semNf);
    }
    return { data: novo, valorNaOperacao, nfDivergente, valorEmBranco, naoConferidos, semNf };
}
