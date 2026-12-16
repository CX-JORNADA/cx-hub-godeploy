import type { SupportedBrand } from '../../../shared/lib/constants';
import type { AtualizacaoCxhub, ReembolsoNaRaw } from '../../../shared/lib/airflow/index';
import { formatarDataSP } from '../../../shared/lib/format';
import type { CasoDaLinha } from '../../../shared/lib/sheets/gravarLinha';
import type { RefundCancelRequest, RefundUpdateRequest, StatusDoReembolso } from '../types/management';
import type { RefundManagementResult } from './refundAcesso';
import {
    LOG,
    alteracoesDaExecucao,
    atualizarLinhaDoCaso,
    comAvisoDaPlanilha,
    descreverErro,
    falha,
    falhaDaGravacao,
    lerExecucaoDoCaso,
    recusarSeFaltaConfiguracao,
    situacaoLida,
    sucessoComPlanilha,
    travaComAPlanilhaAcertada,
    trancadaPelaPlanilha,
    type AlteracoesDaLinha,
    type ContextoDaAcao,
} from './refundGestaoComum';
import type { RefundGestaoDeps } from './refundGestaoDeps';
import { colunasDaEdicao, colunasQueFaltam } from './refundSheetColumns';
import type { CelulaDaPlanilha } from './refundSheetPort';

/** As observações editadas sem a chave da cifra (`CIFRA_CASO_KEY`): nunca vão em claro à fila. */
const SEM_A_CIFRA = 'As observações não foram guardadas: o app está sem a chave da cifra.';

/**
 * Cancelar e editar reembolso: a alteração vai à fila do Metabase (ADR-012), que o lote leva à gold, e depois à
 * planilha da marca (fila e planilha andam juntas). Os códigos e status são os que os antigos webhooks do n8n
 * devolviam (`NOT_FOUND`, `ALREADY_EXECUTED`, ...).
 *
 * A solicitação alterada é a mais recente do pedido (a régua da lista, `mais_recente`), lida da raw e da fila —
 * um caso de agora pode ainda estar na fila, esperando o lote.
 *
 * **Cancelar** trava no `Realizado` e no `Cancelado` (com as atualizações que ainda estão na fila por cima). **A
 * planilha vence na execução** (ADR-010): quem paga o reembolso marca na planilha. Antes da fila, o cancelar lê o
 * Status da linha do caso (a mesma leitura do sincronizar); se a planilha diz `Realizado`, a resposta é `422
 * ALREADY_EXECUTED` sem enfileirar nada, mesmo que o Metabase ainda não saiba. Planilha ilegível ou linha não achada
 * **não** bloqueia: segue como se ela não dissesse nada.
 *
 * **Editar** não trava (decisão deste app, 2026-12-15): é por ela que o agente corrige o caso fechado, o status
 * inclusive. Ver `editarReembolsoNaGold`.
 *
 * A planilha só é escrita depois que a fila aceitou. Se ela falhar (fora do ar, linha ou coluna que não
 * existem), a resposta continua `SUCCESS` — a alteração já vai ao Metabase — e avisa no `message` e no `reason`, e o
 * Chat também.
 *
 * ⚠️ Server-only — fora do barrel de `modules/reembolsos/actions`. Importe pelo caminho completo.
 */

const MENSAGENS_DA_TRAVA = {
    realizado: 'O reembolso já foi executado: não dá mais para alterar.',
    cancelado: 'A solicitação mais recente deste pedido já está cancelada: não dá mais para alterar.',
};

export async function cancelarReembolsoNaGold(
    pedido: RefundCancelRequest,
    deps: RefundGestaoDeps,
): Promise<RefundManagementResult> {
    const { brand, ecommerceOrderId } = pedido;
    const achado = await acharOReembolso(deps, brand, ecommerceOrderId, 'Cancelar reembolso', 'cancelar o reembolso');
    if (!achado.ok) return achado.resultado;
    const { alvo, caso, contexto } = achado;
    const naPlanilha = (cabecalho: CelulaDaPlanilha[]) => alteracoesDaExecucao(cabecalho, brand, { status: 'Cancelado' });

    // Realizado: o dinheiro já voltou, e não há o que acertar na planilha.
    if (alvo.status === 'realizado') return falha(422, 'ALREADY_EXECUTED', MENSAGENS_DA_TRAVA.realizado);

    // A planilha vence: um Realizado marcado lá trava, mesmo com o Metabase ainda aberto ou cancelado.
    const naLinha = situacaoLida(await lerExecucaoDoCaso(deps, brand, caso));
    if (naLinha === 'realizado') return trancadaPelaPlanilha();

    if (alvo.status === 'cancelado') {
        const trava = falha(422, 'ALREADY_EXECUTED', MENSAGENS_DA_TRAVA.cancelado);
        // Já cancelada (uma tentativa anterior ficou `incerto` na fila e não chegou a tocar a planilha): repetir
        // reescreve o Cancelado antes de responder a trava. A planilha que já consta como cancelada fica como está.
        if (naLinha === 'cancelado') return trava;
        const planilha = await atualizarLinhaDoCaso(deps, brand, caso, naPlanilha);
        return comAvisoDaPlanilha(deps, contexto, travaComAPlanilhaAcertada(trava, planilha, 'Cancelado'));
    }

    const resultado = await enfileirarELevarAPlanilha(deps, achado, {
        atualizacao: { status_execucao: 'Cancelado', responsavel_execucao: pedido.handledBy },
        naPlanilha,
        mensagem: 'Reembolso cancelado.',
        feito: 'Reembolso cancelado',
    });
    if (resultado.body.code === 'SUCCESS') {
        console.log(`${LOG} Reembolso do pedido ${ecommerceOrderId} (${brand}) cancelado por ${pedido.handledBy}`);
    }
    return resultado;
}

/**
 * Valor, motivo, observações e status. As observações vão à gold só cifradas (decisão deste app em 2026-12-11, PR
 * #3262 do Airflow): o cliente da fila as cifra, e só o backoffice as decifra. Sem a chave da cifra, ficam de fora, e
 * o agente é avisado em vez de achar que salvou. A planilha muda o valor, o motivo e o status (as observações nunca).
 *
 * **O caso finalizado se edita (decisão deste app, 2026-12-15).** O `Realizado` e o `Cancelado`, do registro ou da
 * planilha, não travam a edição, ao contrário do cancelar, do concluir e do backoffice para o editor: é por aqui que o
 * agente corrige o caso fechado e muda o status dele (reabrir um cancelado, desfazer um Realizado marcado por engano).
 *
 * O status só vai à fila quando muda o do caso, e leva o que a ação dele levaria (`execucaoDoStatus`); o mesmo status
 * de novo não reescreve a data nem o responsável. Só ele, igual ao do caso, responde `200 NO_CHANGE`.
 */
export async function editarReembolsoNaGold(
    pedido: RefundUpdateRequest,
    deps: RefundGestaoDeps,
): Promise<RefundManagementResult> {
    const { brand, ecommerceOrderId, handledBy } = pedido;
    const { refundAmount, refundReason, notes, status } = pedido.changes;
    const semCifra = notes !== undefined && !deps.cifraConfigurada();
    // Só as observações, sem a chave da cifra: nada iria à fila. Recusa antes de consultar.
    if (semCifra && refundAmount === undefined && refundReason === undefined && status === undefined) {
        return falha(422, 'INVALID_REQUEST', `${SEM_A_CIFRA} Nada foi alterado.`);
    }

    const achado = await acharOReembolso(deps, brand, ecommerceOrderId, 'Editar reembolso', 'editar o reembolso');
    if (!achado.ok) return achado.resultado;

    const atualizacao: AtualizacaoCxhub = {};
    if (refundAmount !== undefined) atualizacao.valor = refundAmount;
    if (refundReason !== undefined) atualizacao.motivo = refundReason;
    // Vazio apaga as observações do caso (vai como `observacoes_cifradas: ""`).
    if (notes !== undefined && !semCifra) atualizacao.observacoes = notes;
    const novoStatus = status !== undefined && achado.alvo.status !== status.toLowerCase() ? status : null;
    const hoje = formatarDataSP(deps.agora());
    if (novoStatus) Object.assign(atualizacao, execucaoDoStatus(novoStatus, hoje, handledBy));

    if (Object.keys(atualizacao).length === 0) {
        // Sobrou só o status, igual ao do caso (com as observações sem a chave, se vieram).
        if (semCifra) return falha(422, 'INVALID_REQUEST', `${SEM_A_CIFRA} Nada foi alterado.`);
        return { status: 200, body: { code: 'NO_CHANGE', message: `O reembolso já está ${status}: nada foi alterado.` } };
    }

    const aviso = semCifra ? ` ${SEM_A_CIFRA}` : '';
    const resultado = await enfileirarELevarAPlanilha(deps, achado, {
        atualizacao,
        naPlanilha: (cabecalho) => {
            const edicao = alteracoesDaEdicao(cabecalho, pedido);
            if (!novoStatus) return edicao;
            const execucao = alteracoesDaExecucao(cabecalho, brand, execucaoNaPlanilha(novoStatus, hoje, handledBy));
            return { alteracoes: [...edicao.alteracoes, ...execucao.alteracoes], faltando: [...edicao.faltando, ...execucao.faltando] };
        },
        mensagem: `Reembolso atualizado.${aviso}`,
        feito: 'Reembolso atualizado',
    });
    if (resultado.body.code === 'SUCCESS') {
        const campos = Object.keys(pedido.changes).join(', ');
        const mudanca = novoStatus ? ` (status ${achado.alvo.status} → ${novoStatus})` : '';
        console.log(`${LOG} Reembolso do pedido ${ecommerceOrderId} (${brand}) editado por ${handledBy}: ${campos}${mudanca}`);
    }
    return resultado;
}

/**
 * O que o status leva à fila, como a ação de cada um: o Realizado é o do concluir (a data de hoje, no fuso de São
 * Paulo, e o agente como responsável), o Cancelado é o do cancelar (o agente como responsável, e a gold deixa a data
 * vazia). O Pendente apaga a data (o texto vazio vira nulo na DAG, como a data apagada no backoffice), para o caso
 * reaberto não seguir com a execução de antes, e deixa o responsável como está.
 */
function execucaoDoStatus(status: StatusDoReembolso, hoje: string, agente: string): AtualizacaoCxhub {
    if (status === 'Realizado') return { status_execucao: 'Realizado', data_execucao: hoje, responsavel_execucao: agente };
    if (status === 'Cancelado') return { status_execucao: 'Cancelado', responsavel_execucao: agente };
    return { status_execucao: 'Pendente', data_execucao: '' };
}

/** O mesmo na planilha: o concluir escreve o status, a data e o responsável; o cancelar, só o status. */
function execucaoNaPlanilha(status: StatusDoReembolso, hoje: string, agente: string) {
    if (status === 'Realizado') return { status, data: hoje, responsavel: agente };
    if (status === 'Cancelado') return { status };
    return { status, data: '' };
}

/**
 * Valor e motivo nas colunas deles. O valor vai como **número** (`59.9`), que o Sheets mostra no formato da coluna;
 * o texto `'59,90'` ficaria como texto. Coluna que não existe vai em `faltando`.
 */
function alteracoesDaEdicao(cabecalho: CelulaDaPlanilha[], pedido: RefundUpdateRequest): AlteracoesDaLinha {
    const { refundAmount, refundReason } = pedido.changes;
    const colunas = colunasDaEdicao(cabecalho, pedido.brand);
    const alteracoes: AlteracoesDaLinha['alteracoes'] = [];
    const quais: ('valor' | 'motivo')[] = [];

    if (refundAmount !== undefined) {
        if (colunas.valor === null) quais.push('valor');
        else alteracoes.push({ coluna: colunas.valor, valor: refundAmount });
    }
    if (refundReason !== undefined) {
        if (colunas.motivo === null) quais.push('motivo');
        else alteracoes.push({ coluna: colunas.motivo, valor: refundReason });
    }
    return { alteracoes, faltando: colunasQueFaltam(cabecalho, pedido.brand, quais) };
}

type Achado =
    | { ok: true; alvo: ReembolsoNaRaw; caso: CasoDaLinha; contexto: ContextoDaAcao }
    | { ok: false; resultado: RefundManagementResult };

/**
 * A configuração (fila e, ligadas, planilhas) e a solicitação de reembolso mais recente do pedido, no registro (raw +
 * fila). `operacao` é como o agente chama a ação, para o aviso do Chat; `acao`, a ação no infinitivo, para a recusa
 * por falta de configuração.
 */
async function acharOReembolso(
    deps: RefundGestaoDeps,
    brand: SupportedBrand,
    ecommerceOrderId: string,
    operacao: string,
    acao: string,
): Promise<Achado> {
    const recusada = recusarSeFaltaConfiguracao(deps, acao);
    if (recusada) return { ok: false, resultado: recusada };

    let alvo;
    try {
        alvo = await deps.buscarReembolsoMaisRecente(brand, ecommerceOrderId);
    } catch (erro) {
        console.error(`${LOG} Falha ao consultar a solicitação (${brand}, ${ecommerceOrderId}): ${descreverErro(erro)}`);
        return { ok: false, resultado: falha(502, 'UNKNOWN_ERROR', 'Não foi possível consultar a solicitação. Nada foi alterado.') };
    }
    if (!alvo) return { ok: false, resultado: falha(404, 'NOT_FOUND', 'Nenhuma solicitação de reembolso deste pedido.') };

    return {
        ok: true,
        alvo,
        // A linha dela na planilha se acha pelo pedido da solicitação e pelo `criado_em` do caso (ADR-010).
        caso: { idSolicitacao: alvo.idSolicitacao, pedido: alvo.numeroPedido, criadoEm: alvo.criadoEm },
        contexto: { brand, idSolicitacao: alvo.idSolicitacao, numeroPedido: ecommerceOrderId, operacao },
    };
}

interface AlteracaoDoReembolso {
    atualizacao: AtualizacaoCxhub;
    /** O que reescrever na planilha, dado o cabeçalho. */
    naPlanilha: (cabecalho: CelulaDaPlanilha[]) => AlteracoesDaLinha;
    /** A resposta quando a fila aceitou e a planilha mudou. */
    mensagem: string;
    /** O que já foi feito, no começo do aviso de que a planilha não acompanhou. */
    feito: string;
}

/** Entrega a alteração à fila do Metabase e, só depois de ela aceitar, à planilha. Nunca lança. */
async function enfileirarELevarAPlanilha(
    deps: RefundGestaoDeps,
    achado: Extract<Achado, { ok: true }>,
    alteracao: AlteracaoDoReembolso,
): Promise<RefundManagementResult> {
    const { alvo, caso, contexto } = achado;
    const fila = await deps.enfileirarAtualizacao(alvo.idSolicitacao, alteracao.atualizacao);
    if (fila.status !== 'enfileirado') {
        return falhaDaGravacao(fila, contexto.brand, contexto.numeroPedido ?? alvo.idSolicitacao, { planilhaAcompanha: deps.planilha !== null });
    }

    const planilha = await atualizarLinhaDoCaso(deps, contexto.brand, caso, alteracao.naPlanilha);
    return comAvisoDaPlanilha(deps, contexto, sucessoComPlanilha(alteracao.mensagem, alteracao.feito, planilha));
}
