import { NextRequest, NextResponse } from '../../../../../api/next-server';
import { MarcaCxHub, ResendSubmissionData, SheetsAppendResponse } from '../../../../modules/reenvios/types/index';
import { VALID_RESEND_BRANDS, postResendWebhook } from '../../../../modules/reenvios/actions/postResendWebhook';
import { registrarFalhaDaTela } from '../../../../shared/lib/fila/semExecucao';
import { pedeEsperaDeSaldo, pedeTravaChargeback } from '../../../../../api/checagemCruzada';
import { emailDeQuemChama } from '../../../../../api/quemChama';

/**
 * O dedup, o Cosmos, a fila do Metabase (até 16 s, ADR-012) e a linha na planilha (até 25 s, `JANELA_PLANILHA_MS`).
 * Literal porque o Next só lê configuração de rota estática.
 */
export const maxDuration = 120;

/**
 * Quanto a tela espera o Cosmos (decisão deste app em 2026-12-07). Com o `TIMEOUT` de 12 s, a consulta de antes do
 * `POST /resend` e o próprio POST dividiam 12 s: entre 27/11 e 07/12, 28 reenvios da tela não saíram e 8 ficaram "a
 * conferir". Agora são 40 s para o dedup, a consulta e o POST e, se o POST ficar sem resposta, mais 20 s perguntando ao
 * Cosmos se o reenvio apareceu. O pior caso da rota: 40 + 20 + 16 da fila + 25 da planilha = 101 s, abaixo dos 120 s e
 * dos 125 s da Central de Tickets. O bot continua com o teto dele.
 *
 * O reenvio no Bling (Denavita, Gobeaute e BN Cachos, 2026-12-08) usa os mesmos 40 s: as marcas dele não chamam o Cosmos, então o
 * pior caso continua o mesmo.
 */
const PRAZO_DO_COSMOS_NA_TELA_MS = 40_000;
const CONFIRMACAO_NO_COSMOS_NA_TELA_MS = 20_000;

interface AppendRequestBody {
    brand: MarcaCxHub;
    data: ResendSubmissionData;
    token?: string;
    /**
     * Modo de teste (QA/homologação). Opcional e opt-in: ausente ⇒ false ⇒ fluxo de produção.
     * Quando true, o Cosmos NÃO é chamado e nada é gravado, nem na fila nem na planilha (INV-02). O app nunca envia
     * este campo — só chamadas diretas à rota (curl da QA). Ver docs/qa-modo-teste.md.
     */
    testMode?: boolean;
    /**
     * A nova tentativa de uma solicitação registrada sem execução (`reason: REGISTRADO_SEM_EXECUCAO`): o `idSolicitacao`
     * que a resposta dela trouxe. Reescreve o mesmo caso e a mesma linha. Só com `REGISTRAR_FALHA_DA_TELA=on`; um id
     * que não é de uma tentativa sem execução deste pedido é ignorado (vale o dedup de sempre).
     */
    idSolicitacao?: string;
    /**
     * A trava do chargeback (2026-12-04): o pedido com chargeback não é registrado (`CHARGEBACK_EXISTS`), depois do dedup.
     * Ligada sem o campo desde 2026-12-30; só o `false` a desliga, com quem pediu nas observações.
     */
    travaChargeback?: boolean;
    /** Com `true`, o chargeback que não deu para conferir também não é registrado (`CHARGEBACK_NOT_CHECKED`, 2026-12-30). */
    travaChargebackEstrita?: boolean;
}

export async function POST(request: NextRequest): Promise<NextResponse<SheetsAppendResponse>> {
    try {
        const body: AppendRequestBody = await request.json();
        const { brand, data, token, testMode, idSolicitacao } = body;

        if (!brand || !data) {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: 'Missing brand or data', sentToAPI: false },
                { status: 400 }
            );
        }

        // Valida a marca: a tela registra também as marcas sem Cosmos (ADR-013, ADR-014).
        if (!VALID_RESEND_BRANDS.includes(brand)) {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: `Invalid brand: ${brand}`, sentToAPI: false },
                { status: 400 }
            );
        }

        // testMode é opcional, mas se vier tem que ser boolean — string "true" não vira true por acidente
        if (testMode !== undefined && typeof testMode !== 'boolean') {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: 'Invalid testMode: expected boolean', sentToAPI: false },
                { status: 400 }
            );
        }

        if (idSolicitacao !== undefined && typeof idSolicitacao !== 'string') {
            return NextResponse.json(
                { code: 'UNKNOWN_ERROR', message: 'Invalid idSolicitacao: expected string', sentToAPI: false },
                { status: 400 }
            );
        }

        // A trava é lida a cada chamada (liga e desliga sem deploy). Desligada, o id da tentativa anterior nem é lido.
        const registrarFalha = registrarFalhaDaTela();
        const { body: result, status } = await postResendWebhook({
            brand, data, token, testMode,
            timeoutMs: PRAZO_DO_COSMOS_NA_TELA_MS,
            confirmarNoCosmosMs: CONFIRMACAO_NO_COSMOS_NA_TELA_MS,
            registrarFalha,
            tentativaAnterior: registrarFalha ? idSolicitacao : undefined,
            travaChargeback: pedeTravaChargeback(body),
            // A espera de saldo (2026-12-15): só quem pede, porque o `WAITING_STOCK` é código novo.
            esperaDeSaldo: pedeEsperaDeSaldo(body),
            emNomeDe: emailDeQuemChama(request.headers),
        });
        return NextResponse.json(result, { status });
    } catch (error) {
        console.error('[Sheets Append API] Error:', error);
        return NextResponse.json(
            { code: 'UNKNOWN_ERROR', message: 'Não foi possível se conectar ao sistema.', sentToAPI: false },
            { status: 500 }
        );
    }
}
