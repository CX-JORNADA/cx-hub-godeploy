import type { AtualizacaoCxhub } from '../../../shared/lib/airflow/types';
import { RESPONSAVEL_SEM_EXECUCAO } from '../../../shared/lib/fila/semExecucao';
import type { CosmosResendBody } from './cosmosResend';

/**
 * O reenvio que esbarra na falta de saldo espera e é tentado de novo (decisão do usuário em 2026-12-15, que substitui a
 * da v51, "sem saldo não vai à planilha nem ao Metabase").
 *
 * Quem pede com `"esperaDeSaldo": true` (o Typebot, a Central e o extravios-gobeaute, quando aprenderem o código novo) e
 * esbarra no `OUT_OF_STOCK` do Cosmos tem o reenvio registrado: na fila, Pendente com o responsável "CX Hub" e o
 * `motivo_atraso` "Esperando Cosmos liberar saldo: <SKU>" (a DAG só aceita Realizado, Cancelado e Pendente no status);
 * na planilha, o status "Esperando Cosmos liberar saldo". A resposta é o `WAITING_STOCK`. O corpo do `POST /resend` fica
 * guardado no `env.DB` (`GuardaDaEspera`), e o cron do lote (`api/esperaDeSaldo.ts`) tenta de novo 3 vezes, de 6 em 6 h:
 * estoque novo leva até 12 h para chegar ao Cosmos. Antes de cada tentativa ele pergunta ao Cosmos se o pedido já tem o
 * reenvio (a agente pode tê-lo feito à mão): achou, ou o Cosmos aceitou, o caso vira Realizado; na 3ª sem saldo, fica
 * Pendente com "Sem saldo no Cosmos depois de 3 tentativas", para as agentes verificarem.
 *
 * O pedido que já tem um reenvio criado e travado sem saldo no ERP do Cosmos não ganha caso novo: o Cosmos tenta de novo
 * a cada 3 h sozinho. Com o campo, a resposta é o `WAITING_STOCK` (sem `idSolicitacao`); sem ele, o `OUT_OF_STOCK`.
 *
 * Sem o campo, nada muda (o `OUT_OF_STOCK` sem registro da v51): é opcional de propósito, como o `crossDedup`, porque
 * quem chama não conhece o código novo.
 *
 * ⚠️ Server-only (a guarda fala com o `env.DB`): fora do barrel.
 */

/** O status da linha na planilha enquanto espera. É por ele que o cron reconhece a célula que o CX Hub escreveu. */
export const STATUS_ESPERANDO_SALDO = 'Esperando Cosmos liberar saldo';
/** O status da linha quando as 3 tentativas acabaram sem saldo. */
export const STATUS_SEM_SALDO = 'Sem saldo no Cosmos depois de 3 tentativas';
/**
 * Os começos do `motivo_atraso` dos casos da espera que ficam Pendente com "CX Hub". A conferência do "a conferir"
 * (`api/conferenciaDoCosmos.ts`) também procura Pendente com "CX Hub", e os deixa de fora por eles.
 */
export const MOTIVOS_DA_ESPERA = [STATUS_ESPERANDO_SALDO, STATUS_SEM_SALDO] as const;

export const TENTATIVAS_DA_ESPERA = 3;
/** Entre as tentativas: 6, 12 e 18 h depois do registro cobrem as 12 h que o estoque novo leva até o Cosmos. */
export const INTERVALO_DA_ESPERA_MS = 6 * 60 * 60_000;

/**
 * `ESPERA_DE_SALDO`: `on` (o padrão) atende quem pede com o campo; `off` ignora o campo (o `OUT_OF_STOCK` sem registro
 * da v51) e para o cron, e os casos que já esperam continuam onde estavam quando voltar a `on`. Lida a cada chamada, para
 * ligar e desligar sem deploy.
 */
export function esperaDeSaldoLigada(): boolean {
    return (process.env.ESPERA_DE_SALDO ?? '').trim().toLowerCase() !== 'off';
}

/** O texto do Cosmos sobre o que faltou, com teto: ele vai à gold e à planilha. */
export function skuDaFalta(sku: string | undefined): string {
    return (sku ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'produto selecionado';
}

/** A atualização do caso que começa a esperar. */
export function execucaoDaEspera(sku: string): AtualizacaoCxhub {
    return {
        status_execucao: 'Pendente',
        responsavel_execucao: RESPONSAVEL_SEM_EXECUCAO,
        motivo_atraso: `${STATUS_ESPERANDO_SALDO}: ${sku}`,
    };
}

/** A nota da linha e do caso enquanto espera. */
export function notaDaEspera(sku: string): string {
    return `[CXHub] ${STATUS_ESPERANDO_SALDO}: o SKU ${sku} está sem saldo no Cosmos. O CX Hub tenta de novo sozinho `
        + `${TENTATIVAS_DA_ESPERA} vezes em até 18 h (estoque novo leva até 12 h para chegar ao Cosmos) e, antes de cada `
        + 'tentativa, confere se o reenvio já foi feito à mão.';
}

/** O texto da resposta `WAITING_STOCK` do caso registrado. */
export function mensagemDaEspera(sku: string): string {
    return `O SKU ${sku} está sem saldo no Cosmos agora. O reenvio foi registrado como "${STATUS_ESPERANDO_SALDO}", e o CX `
        + `Hub tenta de novo sozinho ${TENTATIVAS_DA_ESPERA} vezes em até 18 h (estoque novo leva até 12 h para chegar ao `
        + 'Cosmos). Não repita a solicitação.';
}

/** O que a guarda guarda: o bastante para o cron tentar de novo e reescrever a linha. */
export interface ReenvioEmEspera {
    idSolicitacao: string;
    marca: string;
    numeroPedido: string;
    cosmosId: string;
    /** O `criado_em` do caso: o carimbo da linha na planilha e o início da busca no Cosmos */
    criadoEm: Date;
    /** O corpo do `POST /resend`, com o SKU já trocado pelo atual. Tem dado da cliente: sai da tabela no fim. */
    corpo: CosmosResendBody;
    sku: string;
    /** A nota escrita na linha, que o cron troca pela do desfecho */
    nota: string;
}

export interface GuardaDaEspera {
    /** Guarda (ou recomeça, na nova tentativa do mesmo caso) a espera. Lança se não gravou: aí nada é registrado. */
    guardar(reenvio: ReenvioEmEspera, agora: number): Promise<void>;
    /** A fila recusou o caso: sem ele, não há o que tentar de novo. */
    desistir(idSolicitacao: string): Promise<void>;
}

let guarda: GuardaDaEspera | null = null;

/** O `worker.ts` registra a do `env.DB` (`api/esperaDeSaldo.ts`). Sem guarda (os testes, a Vercel), não há espera. */
export function usarGuardaDaEspera(nova: GuardaDaEspera | null): void {
    guarda = nova;
}

export function guardaDaEspera(): GuardaDaEspera | null {
    return guarda;
}
