import type { AtualizacaoCxhub } from './airflow/types';
import type { MarcaCxHub } from './constants';
import { colunaDoCabecalho } from './sheets/cabecalhos';
import type { SheetCell } from './sheets/types';

/**
 * Quem executa, por padrão, o reenvio e o reembolso que o CX Hub registra numa marca em que ele não executa nada
 * (decisão do usuário de 2026-12-22, deste app).
 *
 * Na Ápice, o CX Hub só registra (sem Cosmos, sem Bling): quem faz o reenvio e o reembolso é a operação, e o reenvio já é
 * quase todo do Grok Bot, a automação da Ivna. Ele pega a linha marcando "Pendente" e o nome dele (o "Grok Bot", o "Grok
 * Bot 2", o "Grok Bot RJ") e a fecha como "Realizado". Para ele tratar o caso logo depois do registro, o caso nasce assim:
 * Pendente, com o "Grok Bot", na fila (uma atualização logo depois da criação, que o lote leva à DAG depois do caso) e,
 * com `PLANILHAS=on`, nas duas colunas da operação da linha nova. O "Grok Bot" está na lista de responsáveis da rota dados.
 *
 * O "Responsável :" do formulário (quem pediu, o `responsavel` do caso) não muda. O cancelamento que acompanha o reembolso
 * do Bot também não: o pedido foi do reenvio e do reembolso.
 *
 * `RESPONSAVEL_PADRAO=off` volta ao de antes sem deploy: o caso nasce sem status e sem responsável da execução.
 *
 * Puro, a não ser pelo `process.env`, lido a cada chamada.
 */

export type FluxoDaExecucao = 'reenvio' | 'reembolso';

interface ExecucaoPadrao {
    /** O `responsavel_execucao` do caso e o texto da coluna do responsável na planilha. */
    responsavel: string;
    /** As colunas da operação na planilha da marca, pelo nome do cabeçalho conferido (`sheets/cabecalhos.ts`). */
    colunas: Readonly<Record<FluxoDaExecucao, { status: string; responsavel: string }>>;
}

const EXECUCAO_PADRAO: Readonly<Partial<Record<MarcaCxHub, ExecucaoPadrao>>> = {
    apice: {
        responsavel: 'Grok Bot',
        colunas: {
            reenvio: { status: 'Status do Reenvio', responsavel: 'Responsável Reenvio' },
            // O status do reembolso da Ápice é o "Reembolso Feito" (Realizado, Cancelado); o "Reembolso" é um checkbox.
            reembolso: { status: 'Reembolso Feito', responsavel: 'Responsável Reembolso' },
        },
    },
};

/** O "ainda por fazer", na grafia da DAG e da operação. */
export const STATUS_DA_EXECUCAO_PADRAO = 'Pendente';

export function responsavelPadraoLigado(): boolean {
    return (process.env.RESPONSAVEL_PADRAO ?? '').trim().toLowerCase() !== 'off';
}

/**
 * A execução que vai à fila logo depois do caso novo da marca: Pendente, com o responsável padrão. `null` na marca sem
 * responsável padrão, ou com `RESPONSAVEL_PADRAO=off`.
 */
export function execucaoPadrao(marca: MarcaCxHub): AtualizacaoCxhub | null {
    const padrao = EXECUCAO_PADRAO[marca];
    if (!padrao || !responsavelPadraoLigado()) return null;
    return { status_execucao: STATUS_DA_EXECUCAO_PADRAO, responsavel_execucao: padrao.responsavel };
}

/**
 * As mesmas duas células na linha nova da planilha (letra da coluna ⇒ valor), para os `valoresDaOperacao` do
 * `gravarNasPlanilhas`: vão no mesmo `batchUpdate` das fórmulas, sem ler a planilha de novo. A letra sai do cabeçalho
 * que o CX Hub confere inteiro antes de gravar; a coluna que o layout não tem fica de fora. Vazio quando
 * `execucaoPadrao` é `null`.
 */
export function valoresDaExecucaoPadrao(fluxo: FluxoDaExecucao, marca: MarcaCxHub): Record<string, SheetCell> {
    const padrao = EXECUCAO_PADRAO[marca];
    if (!padrao || !responsavelPadraoLigado()) return {};
    const valores: Record<string, SheetCell> = {};
    const status = colunaDoCabecalho(fluxo, marca, padrao.colunas[fluxo].status);
    const responsavel = colunaDoCabecalho(fluxo, marca, padrao.colunas[fluxo].responsavel);
    if (status) valores[status] = STATUS_DA_EXECUCAO_PADRAO;
    if (responsavel) valores[responsavel] = padrao.responsavel;
    return valores;
}
