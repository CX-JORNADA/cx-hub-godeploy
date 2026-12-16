import type { MarcaCxHub } from '../constants';
import type { ContextoDoRegistro, LinhaDaSolicitacao } from './gravarLinha';
import type { FluxoPlanilha } from './types';

/**
 * A linha que não entrou na planilha na hora, guardada para o cron do lote tentar de novo (2026-12-16, decisão deste
 * app; não existe no CX Hub da Vercel).
 *
 * Por quê: desde 11/12/2026 a leitura que o `gravarLinhaNaPlanilha` faz antes de anexar esbarra na cota do Google (429
 * "Read requests per minute per user"), e a linha se perdia: o caso estava na fila, a planilha não, e alguém a repunha à
 * mão a partir do log. A cota é por minuto; a escada de ~7 s da conferência quase nunca basta, e a mesma gravação minutos
 * depois quase sempre passa.
 *
 * Como: o `gravarNasPlanilhas` entrega à guarda (o `env.DB`, registrado pelo `worker.ts`) as linhas que falharam, inteiras
 * e cifradas, e a resposta continua a de antes (`SHEETS_ERROR` com `SHEET_WRITE_FAILED`: o código é contrato), com o
 * texto dizendo que a linha vai sozinha. A rodada (`api/linhasPendentes.ts`) chama o mesmo `gravarLinhaNaPlanilha`, que
 * confere antes de anexar: repetir nunca duplica. Quem quer saber se a linha entrou pergunta em `GET /api/planilha/linha`.
 *
 * Sem a guarda (os testes, a Vercel, o `env.DB` fora) ou com `LINHAS_PENDENTES=off`, vale a regra de antes: a linha vai
 * inteira ao log e o aviso sai na hora.
 */

/** Uma linha que falhou, com o que a rodada precisa para gravá-la igual. */
export interface LinhaPendente {
    item: LinhaDaSolicitacao;
    /**
     * O id da solicitação que a resposta devolveu (o da primeira linha da chamada). O reembolso do bot leva também a
     * linha do cancelamento, com outro id: quem pergunta pelo id da resposta vê as duas.
     */
    grupo: string;
    contexto: ContextoDoRegistro;
    /** Por que falhou na hora (sem dado pessoal). */
    motivo: string;
}

/**
 * `pendente` — a rodada ainda vai tentar; `gravada` — a linha está na planilha (a rodada a gravou ou a achou lá);
 * `desistiu` — passou o prazo sem entrar, e a linha foi ao log, para repor à mão; `fora` — o caso foi cancelado depois
 * da falha, e a linha não foi gravada.
 */
export type EstadoDaLinha = 'pendente' | 'gravada' | 'desistiu' | 'fora';

/** O que a rota responde de cada linha: nada da cliente. */
export interface SituacaoDaLinha {
    idSolicitacao: string;
    fluxo: FluxoPlanilha;
    marca: MarcaCxHub;
    numeroPedido: string;
    estado: EstadoDaLinha;
    /** As tentativas da rodada (a da hora não conta). */
    tentativas: number;
    /** ISO UTC. */
    guardadaEm: string;
    proximaTentativaEm: string | null;
    gravadaEm: string | null;
    /** O número da linha na aba, quando a gravação o soube. */
    numeroDaLinha: number | null;
    motivo: string | null;
    /**
     * O que a fila respondeu na hora da falha: `enfileirado` (o caso entrou) ou `incerto` (não deu para confirmar). A linha
     * gravada com a fila incerta não completa o registro: quem pergunta não deve dá-lo por resolvido só pela planilha.
     */
    fila: 'enfileirado' | 'incerto';
}

export interface GuardaDasLinhas {
    /** Guarda as linhas que falharam. Lança se não gravou: aí a linha vai inteira ao log, como antes. */
    guardar(linhas: LinhaPendente[], agora: number): Promise<void>;
    /** As linhas guardadas do id (o da linha ou o da resposta que a levou), da mais nova para a mais velha. */
    situacao(idSolicitacao: string): Promise<SituacaoDaLinha[]>;
}

let guarda: GuardaDasLinhas | null = null;

/** O `worker.ts` registra a do `env.DB` (`api/linhasPendentes.ts`). */
export function usarGuardaDasLinhas(nova: GuardaDasLinhas | null): void {
    guarda = nova;
}

export function guardaDasLinhas(): GuardaDasLinhas | null {
    return guarda;
}

/** `LINHAS_PENDENTES=off` desliga a guarda e a rodada sem deploy (volta a linha inteira no log e o aviso na hora). */
export function linhasPendentesLigadas(): boolean {
    return (process.env.LINHAS_PENDENTES ?? '').trim().toLowerCase() !== 'off';
}

/** O que a resposta diz da planilha quando a linha ficou guardada (no lugar de "a planilha não foi atualizada"). */
export const TEXTO_DA_LINHA_PENDENTE = 'a linha da planilha ficou para daqui a pouco: o CX Hub a grava sozinho nos próximos minutos';
