import { NextRequest, NextResponse } from '../../../../../api/next-server';
import { checarOutroTipo, pedeChecagemCruzada, pedeTravaChargeback } from '../../../../../api/checagemCruzada';
import type { RefundSubmissionData, RefundSubmitResponse } from '../../../../modules/reembolsos/types/index';
import { ehMarcaCxHub, type MarcaCxHub } from '../../../../shared/lib/constants';
import { processRefund } from '../../../../modules/reembolsos/actions/processRefund';
import { registrarFalhaDaTela } from '../../../../shared/lib/fila/semExecucao';

/**
 * O dedup, a fila do Metabase (até 16 s, ADR-012) e a linha na planilha (até 15 s, ADR-010), com folga. Literal
 * porque o Next só lê configuração de rota estática.
 */
export const maxDuration = 120;

interface RefundRequestBody {
    brand: MarcaCxHub;
    data: RefundSubmissionData;
    /**
     * A nova tentativa de um reembolso registrado sem execução (`reason: REGISTRADO_SEM_EXECUCAO`): o `idSolicitacao` que
     * a resposta dele trouxe. Reescreve o mesmo caso e a mesma linha. Só com `REGISTRAR_FALHA_DA_TELA=on`; um id que não é
     * de uma tentativa sem execução deste pedido é ignorado (vale o dedup de sempre).
     */
    idSolicitacao?: string;
    /**
     * A checagem cruzada (2026-11-30, `api/checagemCruzada.ts`): com `true`, o pedido que já tem reenvio nas últimas 24 h
     * não é registrado (`RESEND_EXISTS`). Só quem pede: a tela não manda.
     */
    crossDedup?: boolean;
    /**
     * A trava do chargeback (2026-12-04): o pedido com chargeback não é registrado (`CHARGEBACK_EXISTS`), depois do dedup.
     * Ligada sem o campo desde 2026-12-30; só o `false` a desliga, com quem pediu nas observações.
     */
    travaChargeback?: boolean;
    /** Com `true`, o chargeback que não deu para conferir também não é registrado (`CHARGEBACK_NOT_CHECKED`, 2026-12-30). */
    travaChargebackEstrita?: boolean;
}

export async function POST(request: NextRequest): Promise<NextResponse<RefundSubmitResponse>> {
    try {
        const body: RefundRequestBody = await request.json();
        const { brand, data, idSolicitacao } = body;

        if (!brand || !data) {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: 'Missing brand or data' },
                { status: 400 },
            );
        }

        // As 6 marcas do Cosmos e as 3 sem Cosmos (ADR-013), que só registram.
        if (typeof brand !== 'string' || !ehMarcaCxHub(brand)) {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: `Invalid brand: ${brand}` },
                { status: 400 },
            );
        }

        // ADR-010 e ADR-012 — o CXHub entrega o caso à fila do Metabase e, logo depois, grava a linha na planilha.
        if (idSolicitacao !== undefined && typeof idSolicitacao !== 'string') {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: 'Invalid idSolicitacao: expected string' },
                { status: 400 },
            );
        }

        // A checagem cruzada, antes de qualquer gravação: só quem pede (o extravios-gobeaute), nunca a tela.
        const pedido = typeof data.ecommerceOrderId === 'string' ? data.ecommerceOrderId.trim() : String(data.ecommerceOrderId ?? '').trim();
        if (pedeChecagemCruzada(body) && pedido) {
            const cruzada = await checarOutroTipo('REEMBOLSO', brand, pedido);
            if (cruzada.tipo === 'existe') return NextResponse.json({ code: cruzada.code, message: cruzada.message }, { status: 200 });
            if (cruzada.tipo === 'falha') {
                return NextResponse.json(
                    { code: 'UNKNOWN_ERROR', message: 'Não foi possível consultar as solicitações recentes — nada foi registrado. Tente novamente.' },
                    { status: 503 },
                );
            }
        }

        // A trava é lida a cada chamada (liga e desliga sem deploy). Desligada, o id da tentativa anterior nem é lido.
        const registrarFalha = registrarFalhaDaTela();
        const { body: resultado, status } = await processRefund(brand, data, {
            registrarFalha,
            tentativaAnterior: registrarFalha ? idSolicitacao : undefined,
            travaChargeback: pedeTravaChargeback(body),
        });
        return NextResponse.json(resultado, { status });
    } catch (error) {
        console.error('[Refund Submit API] Error:', error);
        return NextResponse.json(
            { code: 'UNKNOWN_ERROR', message: 'Não foi possível se conectar ao sistema.' },
            { status: 500 },
        );
    }
}
