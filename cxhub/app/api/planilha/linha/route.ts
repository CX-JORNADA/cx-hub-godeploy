import { NextRequest, NextResponse } from '../../../../../api/next-server';
import { formatarCarimboSP } from '../../../../shared/lib/format';
import { guardaDasLinhas, type EstadoDaLinha, type SituacaoDaLinha } from '../../../../shared/lib/sheets/linhaPendente';

/** O mesmo formato do `id_solicitacao` da fila. */
const ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * `sem_registro` — nenhuma linha desta solicitação falhou nos últimos 30 dias (ela entrou na hora, ou é mais velha que a
 * guarda); os outros são os da linha (`EstadoDaLinha`), juntando as linhas do id na ordem pendente, desistiu, fora e gravada.
 */
export type EstadoDaPlanilha = EstadoDaLinha | 'sem_registro';

export type LinhaDaPlanilhaCode = 'SUCCESS' | 'INVALID_REQUEST' | 'UNAVAILABLE' | 'UNKNOWN_ERROR';

export interface LinhaDaPlanilhaResponse {
    code: LinhaDaPlanilhaCode;
    message: string;
    idSolicitacao?: string;
    estado?: EstadoDaPlanilha;
    linhas?: SituacaoDaLinha[];
}

const ORDEM: EstadoDaLinha[] = ['pendente', 'desistiu', 'fora', 'gravada'];

export function estadoDaPlanilha(linhas: ReadonlyArray<Pick<SituacaoDaLinha, 'estado'>>): EstadoDaPlanilha {
    if (linhas.length === 0) return 'sem_registro';
    return ORDEM.find((estado) => linhas.some((l) => l.estado === estado)) ?? 'pendente';
}

function mensagem(estado: EstadoDaPlanilha, linhas: SituacaoDaLinha[]): string {
    // "dd/MM/yyyy HH:mm", em Brasília.
    const quando = (iso: string | null) => (iso ? formatarCarimboSP(new Date(iso)).slice(0, 16) : '');
    switch (estado) {
        case 'sem_registro':
            return 'Nenhuma linha desta solicitação ficou pendente nos últimos 30 dias: ela entrou na planilha na hora.';
        case 'gravada': {
            const ultima = linhas.filter((l) => l.estado === 'gravada').sort((a, b) => String(b.gravadaEm).localeCompare(String(a.gravadaEm)))[0];
            const onde = linhas.filter((l) => l.numeroDaLinha !== null).map((l) => `${l.fluxo}, linha ${l.numeroDaLinha}`).join('; ');
            return `A linha entrou na planilha em ${quando(ultima?.gravadaEm ?? null)}, na nova tentativa do CX Hub${onde ? ` (${onde})` : ''}.`;
        }
        case 'pendente': {
            const proxima = linhas.filter((l) => l.proximaTentativaEm).map((l) => String(l.proximaTentativaEm)).sort()[0] ?? null;
            return `A linha ainda não entrou na planilha: o CX Hub tenta de novo${proxima ? ` a partir de ${quando(proxima)}` : ''}.`;
        }
        case 'desistiu':
            return 'A linha não entrou na planilha em 3 dias de tentativas: ela está no log do app ("linha não gravada") para repor à mão.';
        case 'fora':
            return 'O caso foi cancelado depois da falha, e a linha não foi gravada.';
    }
}

function resposta(status: number, code: LinhaDaPlanilhaCode, message: string): NextResponse<LinhaDaPlanilhaResponse> {
    return NextResponse.json({ code, message }, { status });
}

/**
 * A linha da planilha de uma solicitação cuja gravação falhou na hora entrou depois?
 * `GET /api/planilha/linha?idSolicitacao=<id>`, com o id que a resposta do envio devolveu. Rota deste app (2026-12-16),
 * sem header próprio: basta a `gdk_` do gateway, porque só lê e não devolve dado de cliente. Lê a guarda das linhas
 * pendentes no `env.DB` (`api/linhasPendentes.ts`), nunca a planilha: a cota de leitura do Google é o que falta.
 */
export async function GET(request: NextRequest): Promise<NextResponse<LinhaDaPlanilhaResponse>> {
    const idSolicitacao = (request.nextUrl.searchParams.get('idSolicitacao') ?? '').trim();
    if (!ID.test(idSolicitacao)) {
        return resposta(400, 'INVALID_REQUEST', 'Informe o idSolicitacao que a resposta do envio devolveu (letras, dígitos e -, até 64).');
    }
    const guarda = guardaDasLinhas();
    if (!guarda) return resposta(503, 'UNAVAILABLE', 'A guarda das linhas pendentes não existe neste ambiente.');
    try {
        const linhas = await guarda.situacao(idSolicitacao);
        const estado = estadoDaPlanilha(linhas);
        return NextResponse.json({ code: 'SUCCESS', message: mensagem(estado, linhas), idSolicitacao, estado, linhas });
    } catch (erro) {
        console.error(`[Linha pendente] ${idSolicitacao}: falha ao ler a guarda:`, erro);
        return resposta(502, 'UNKNOWN_ERROR', 'Não foi possível ler a guarda das linhas pendentes.');
    }
}
