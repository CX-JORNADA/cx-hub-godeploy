import { NextRequest, NextResponse } from '../../../../../api/next-server';
import {
    mensagemDoPedido,
    solicitacoesDoPedido,
    type ReenvioExistenteCode,
    type ReenvioExistenteResponse,
} from '../../../../modules/reenvios/actions/reenviosDoPedido';
import { ehMarcaCxHub } from '../../../../shared/lib/constants';
import { FilaError } from '../../../../shared/lib/fila/index';
import { MetabaseError, metabaseConfigurado } from '../../../../shared/lib/metabase/index';
import { lerNumeroDaLoja, textoDoPedido } from '../../../../shared/lib/pedido/numeroDaLoja';
import type { TipoSolicitacaoListada } from '../../../../shared/lib/solicitacoes/types';

/** O mesmo formato de pedido do `GET /api/solicitacoes`: letras, dígitos, `#` e `-`, com ao menos um dígito. */
const PEDIDO = /^(?=.*\d)[A-Za-z0-9#-]{1,40}$/;

function resposta(status: number, code: ReenvioExistenteCode, message: string): NextResponse<ReenvioExistenteResponse> {
    return NextResponse.json({ code, message }, { status });
}

/**
 * O `tipo` da consulta: sem o parâmetro, o REENVIO, para quem chamava antes dele (a trava da Central de Tickets) não
 * mudar. Maiúsculas e espaços nas pontas não importam, como na marca. Presente e fora dos dois (vazio inclusive), `null`:
 * um `tipo=` mal montado não pode virar REENVIO calado para quem queria o reembolso.
 */
function lerTipo(valor: string | null): TipoSolicitacaoListada | null {
    if (valor === null) return 'REENVIO';
    const tipo = valor.trim().toUpperCase();
    return tipo === 'REENVIO' || tipo === 'REEMBOLSO' ? tipo : null;
}

/**
 * Os reenvios ou os reembolsos que o pedido já tem e se um novo seria barrado:
 * `GET /api/reenvio/existente?marca=apice&pedido=SH1607929AP` (o reenvio) ou `...&tipo=REEMBOLSO`. Vale para as 10
 * marcas (`reenviosDoPedido.ts`). Rota deste app (2026-11-24; o `tipo` em 2026-12-18), sem header próprio: basta a
 * `gdk_` do gateway, porque só lê e não devolve dado de cliente.
 */
export async function GET(request: NextRequest): Promise<NextResponse<ReenvioExistenteResponse>> {
    const params = request.nextUrl.searchParams;
    const marca = (params.get('marca') ?? '').trim().toLowerCase();
    if (!marca) return resposta(400, 'INVALID_REQUEST', 'Informe a marca.');
    if (!ehMarcaCxHub(marca)) return resposta(400, 'INVALID_REQUEST', `Marca inválida: ${marca}.`);
    const pedido = (params.get('pedido') ?? '').trim();
    // O GC só vale no formato `GC{n}{sigla}` (ou sem a sigla): o `GC107465BB-R-1` é um reenvio, não um pedido, e cair
    // nos dígitos acharia o `#n` de mesmo número (decisão deste app em 2026-11-27).
    const numero = PEDIDO.test(pedido) ? lerNumeroDaLoja(pedido, marca) : null;
    if (!numero) {
        return resposta(400, 'INVALID_REQUEST', 'Informe o número do pedido: letras, dígitos, # e -, com ao menos um dígito '
            + '(o da Gocreators, como GC107465BB).');
    }
    const tipo = lerTipo(params.get('tipo'));
    if (!tipo) {
        const veio = (params.get('tipo') ?? '').trim().slice(0, 40);
        return resposta(400, 'INVALID_REQUEST', `Tipo inválido: ${veio || '(vazio)'}. Use REENVIO ou REEMBOLSO.`);
    }

    if (!metabaseConfigurado()) {
        return resposta(503, 'UNAVAILABLE', 'A consulta lê a base do Metabase, que não está configurada neste ambiente (METABASE_*).');
    }

    try {
        const resultado = await solicitacoesDoPedido(tipo, marca, pedido);
        return NextResponse.json({
            code: 'SUCCESS',
            message: mensagemDoPedido(resultado),
            marca,
            // Os dígitos no SH, como até a v24; o GC inteiro, com a sigla (`GC107465BB`).
            pedido: textoDoPedido(numero),
            tipo,
            bloqueiaNovo: resultado.bloqueiaNovo,
            bloqueadoPor: resultado.bloqueadoPor,
            solicitacoes: resultado.solicitacoes,
            // O nome de antes do `tipo`, que a trava da Central lê: só no REENVIO (veja `ReenvioExistenteResponse`).
            ...(tipo === 'REENVIO' ? { reenvios: resultado.solicitacoes } : {}),
            historicoLido: resultado.historicoLido,
        });
    } catch (erro) {
        console.error(`[Reenvio existente] ${tipo} ${marca} ${pedido}: falha ao ler o registro:`, erro);
        if (erro instanceof MetabaseError && /does not exist|n[aã]o existe/i.test(erro.message)) {
            return resposta(503, 'UNAVAILABLE', 'A base do Metabase ainda não tem a tabela de reenvio e reembolso neste ambiente.');
        }
        if (erro instanceof MetabaseError && erro.status === 0) return resposta(504, 'API_TIMEOUT', 'O Metabase não respondeu.');
        if (erro instanceof FilaError) return resposta(502, 'UNKNOWN_ERROR', 'Não foi possível ler a fila do registro.');
        return resposta(502, 'UNKNOWN_ERROR', tipo === 'REEMBOLSO'
            ? 'Não foi possível ler o registro de reembolsos.'
            : 'Não foi possível ler o registro de reenvios.');
    }
}
