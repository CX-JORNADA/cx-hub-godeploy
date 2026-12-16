import type { SupportedBrand } from '../constants';
import { configuracaoQueFalta } from '../backendDireto';
import { enfileirarCasos, prazoDaFila, solicitacaoRecenteNoRegistro } from '../fila/index';
import { formatarCarimboSP } from '../format';
import { gravarNasPlanilhas } from '../sheets/gravarLinha';
import { TEXTO_DA_LINHA_PENDENTE } from '../sheets/linhaPendente';
import { planilhasLigadas } from '../sheets/targets';
import { buildCancellationRow, prepararCancelamento } from './buildCancellationRow';
import { casoDoCancelamento } from './casoDoCancelamento';
import type { CancellationPayload, CancellationResponse } from './types';

const LOG = '[Cancellation Direct]';

export interface ProcessCancellationOptions {
    /** Instante-limite da entrega à fila do Metabase; ausente ⇒ `prazoDaFila()`, contado de quando ela começa */
    prazoFila?: number;
    agora?: Date;
    /**
     * Com `REGISTRAR_FALHA_DA_TELA=on` (2026-11-27): barra o cancelamento do mesmo pedido nas últimas 24 h, como o
     * reembolso. A Central manda o cancelamento junto com o reenvio, e quem refaz o formulário depois de um reenvio que
     * falhou gravava o cancelamento de novo (o SH698919LC ficou com dois na gold).
     */
    barrarDuplicado?: boolean;
}

/**
 * O que o workflow `[PROD] [AUX] - Cancelamento CXHub` fazia, dentro do CXHub, com o registro na fila do Metabase e
 * **junto dele** na planilha da marca (ADR-007, ADR-010, ADR-012): configuração (fila e planilha) → entrega o caso
 * CANCELAMENTO à fila → registra a linha na planilha. Sem dedup — o workflow também não tinha —, a não ser com
 * `barrarDuplicado` (`REGISTRAR_FALHA_DA_TELA`), que barra o mesmo pedido em 24 h.
 *
 * A planilha só é gravada depois da fila, e só se a fila não recusou. Com a fila `incerto` a linha vai também, e a
 * resposta diz para NÃO repetir. Planilha que falha depois da fila não desfaz nada: responde dizendo para NÃO
 * repetir, deixa a linha no log e avisa no Chat.
 *
 * Com as planilhas desligadas (`planilhasLigadas`, o padrão desde 2026-12-11) o registro termina na fila: a configuração
 * confere só a fila, a fila incerta responde `API_TIMEOUT` com o id (como hoje), e nunca há `SHEET_WRITE_FAILED`.
 *
 * ⚠️ Server-only (fala com a fila e com o Google) — fora do barrel de `shared/lib/cancellation`, que é importado pelas
 * páginas. Importe por `@shared/lib/cancellation/processCancellation`.
 *
 * Nunca lança: toda falha vira um corpo com `code` que o `submitCancellation` já sabe ler.
 */
export async function processCancellation(
    brand: SupportedBrand,
    payload: CancellationPayload,
    opcoes: ProcessCancellationOptions = {}
): Promise<{ body: CancellationResponse; status: number }> {
    const agora = opcoes.agora ?? new Date();

    // ─── Configuração: fila e planilha andam juntas ───────────────────────────────────────────────
    const faltaConfiguracao = configuracaoQueFalta();
    if (faltaConfiguracao) {
        console.error(`${LOG} ${faltaConfiguracao} (${brand}) — recusando o registro`);
        return {
            body: { code: 'UNKNOWN_ERROR', message: `Erro ao registrar o cancelamento (${faltaConfiguracao}).` },
            status: 500,
        };
    }

    if (opcoes.barrarDuplicado) {
        const pedido = String(payload['Número do pedido (Shopify)'] ?? '');
        try {
            const existente = await solicitacaoRecenteNoRegistro('CANCELAMENTO', brand, pedido);
            if (existente) {
                console.log(`${LOG} Cancelamento duplicado barrado (${brand}, pedido ${existente.pedido})`);
                return {
                    body: {
                        code: 'DUPLICATE_CANCELLATION',
                        message: `Já existe um cancelamento para o pedido ${existente.pedido} feito por ${existente.responsavel} em ${formatarCarimboSP(new Date(existente.solicitadoEm))}`,
                    },
                    status: 200,
                };
            }
        } catch (erro) {
            console.error(`${LOG} Falha ao consultar as solicitações recentes (${brand}):`, erro);
            return {
                body: { code: 'UNKNOWN_ERROR', message: 'Não foi possível consultar as solicitações recentes — nada foi registrado. Tente novamente.' },
                status: 503,
            };
        }
    }

    const idSolicitacao = crypto.randomUUID();
    const caso = casoDoCancelamento({ brand, data: payload, idSolicitacao, criadoEm: agora });
    const fila = await enfileirarCasos([caso], opcoes.prazoFila ?? prazoDaFila());

    // Fila recusou: com certeza nada foi guardado, e a planilha também fica de fora (o agente pode repetir).
    if (fila.status === 'recusado') {
        console.error(`${LOG} Fila recusou (${brand}): ${fila.motivo}`);
        return { body: { code: 'UNKNOWN_ERROR', message: `Erro ao registrar o cancelamento (${fila.motivo}).` }, status: 500 };
    }

    // Planilhas desligadas: o registro termina na fila.
    if (!planilhasLigadas()) {
        if (fila.status === 'incerto') {
            console.error(`${LOG} Fila incerta, sem planilha (${brand}): ${fila.motivo}`);
            return {
                body: {
                    code: 'API_TIMEOUT',
                    message: `Não deu para confirmar a entrada do cancelamento na fila do Metabase (${fila.motivo}). NÃO repita a solicitação: confira na lista em alguns minutos ou avise o suporte.`,
                    idSolicitacao,
                },
                status: 504,
            };
        }
        console.log(`${LOG} Cancelamento registrado (${brand}, sem planilha)`);
        return {
            body: { code: 'SUCCESS', message: 'Cancelamento registrado com sucesso', idSolicitacao },
            status: 200,
        };
    }

    const planilha = await gravarNasPlanilhas(
        [{
            fluxo: 'cancelamento',
            marca: brand,
            linha: buildCancellationRow(brand, prepararCancelamento(payload, formatarCarimboSP(agora))),
            idSolicitacao,
            pedido: payload['Número do pedido (Shopify)'],
            criadoEm: agora,
        }],
        { numeroPedido: payload['Número do pedido (Shopify)'], statusDaFila: fila.status },
    );

    if (!planilha.ok) {
        console.error(`${LOG} Fila ${fila.status}, planilha não (${brand}): ${planilha.motivo}`);
        const naFila = fila.status === 'enfileirado' ? 'entrou na fila do Metabase' : `pode ter entrado na fila do Metabase (${fila.motivo})`;
        // A linha guardada para o cron do lote (deste app, 2026-12-16): ela vai sozinha, e a resposta diz isso.
        const naPlanilha = planilha.linhasPendentes ? TEXTO_DA_LINHA_PENDENTE : 'a planilha não foi atualizada';
        return {
            body: {
                code: 'UNKNOWN_ERROR',
                message: `O cancelamento ${naFila}, mas ${naPlanilha}. NÃO repita a solicitação.`,
                reason: 'SHEET_WRITE_FAILED',
                idSolicitacao,
            },
            status: 200,
        };
    }

    // Fila incerta: a linha está na planilha, então repetir a duplicaria; quem confere a fila é o suporte (o caso
    // inteiro está no log).
    if (fila.status === 'incerto') {
        console.error(`${LOG} Planilha gravada, fila incerta (${brand}): ${fila.motivo}`);
        return {
            body: {
                code: 'API_TIMEOUT',
                message: `O cancelamento foi registrado na planilha, mas não deu para confirmar a entrada na fila do Metabase (${fila.motivo}). NÃO repita a solicitação: avise o suporte.`,
                idSolicitacao,
            },
            status: 504,
        };
    }

    console.log(`${LOG} Cancelamento registrado (${brand})`);
    return {
        body: { code: 'SUCCESS', message: 'Cancelamento registrado com sucesso', idSolicitacao },
        status: 200,
    };
}
