import type { MarcaComPlanilha } from '../../../shared/lib/constants';
import { estadoComSigla } from '../../../shared/lib/format';
import type { SheetCell } from '../../../shared/lib/sheets/index';
import type { ResendSubmissionData } from '../types/index';

/**
 * Linha da planilha de reenvio — transcrição dos code nodes `Create <Marca> Row` do workflow
 * `[PROD] - Webhook CXHub`. O node "Data", que só renomeava os campos, foi absorvido aqui. `null` é coluna
 * que o n8n pulava (o "buraco" `[a, , b]` do array).
 *
 * Cada marca tem cabeçalho próprio, herdado do Google Forms que a planilha teve um dia — por isso nenhum
 * layout é igual ao outro, e há colunas repetidas de propósito (o "Tipo de solicitação" sai duas vezes na
 * Lescent, os comentários saem duas vezes na BySamia, Auá e Barbours).
 *
 * A Lescent e a Auá deixaram de ser a cópia do n8n em 2026-12-14: as planilhas mudaram de colunas, e o "Automação" e
 * os comentários caíam em colunas da operação. Os dois layouts seguem o cabeçalho de produção lido nesse dia.
 *
 * **O carimbo não vem mais do `timestamp` do corpo** (que o n8n copiava, hora do formulário): é o `criado_em` do caso,
 * o mesmo instante que vai para a gold, formatado por quem monta a linha (ADR-010). É por ele e pelo pedido que o CX
 * Hub acha esta linha depois (`casoNaPlanilha.ts`).
 */

/** O node "Data" tirava o `#SHOPIFY` do número do pedido — é esse valor que vai para a planilha. */
export function pedidoDoReenvio(data: ResendSubmissionData): string {
    return (data.numeroPedido ?? '').replace('#SHOPIFY', '');
}

const v = (valor: string | null | undefined): SheetCell => valor ?? null;

/** `"1234,56"` (o `valorReenvio`) → 1234.56. Vazio ou fora do formato ⇒ célula vazia: dinheiro vai como número. */
function valorEmNumero(valor: string | null | undefined): number | null {
    const texto = (valor ?? '').trim();
    if (!/^\d+(,\d{1,2})?$/.test(texto)) return null;
    return Number(texto.replace(',', '.'));
}

function campos(data: ResendSubmissionData, carimbo: string, dataDeExecucao: string | undefined) {
    return {
        carimbo: v(carimbo),
        // A "Data de Execução" (2026-12-14): só na linha que já entra Realizada, com o dia em que o reenvio saiu. Até 08/12
        // um Apps Script da operação a preenchia de 5 em 5 minutos, e parou. Nas outras linhas a célula é da operação:
        // `null` a deixa como está (o append não a toca, e a reescrita da nova tentativa também não).
        dataExecucao: data.status === 'Realizado' && dataDeExecucao ? dataDeExecucao : null,
        // A data do carimbo (`dd/MM/yyyy`, São Paulo): a "Data solicitação" do reenvio da Ápice, gravada como valor.
        dataDoCarimbo: v(carimbo.slice(0, 10)),
        dataSolicitacao: v(data.dataSolicitacao),
        tipo: v(data.tipoSolicitacao),
        responsavel: v(data.responsavel),
        origem: v(data.origemReclamacao),
        idAtendimento: v(data.idAtendimento),
        cd: v(data.cdOrigem),
        nome: v(data.nomeCliente),
        telefone: v(data.telefoneCliente),
        endereco: v(data.enderecoCliente),
        cep: v(data.cep),
        estado: v(data.estado),
        pedido: v(pedidoDoReenvio(data)),
        nf: v(data.numeroNF),
        chaveNF: v(data.chaveNF),
        produtoProblema: v(data.produtoComProblema),
        produtoReenviar: v(data.produtoReenviar),
        lote: v(data.loteProduto),
        problema: v(data.problemaProduto),
        transpOriginal: v(data.transportadoraOriginal),
        transpReenvio: v(data.transportadoraReenvio),
        devolucao: v(data.devolucao),
        ticket: v(data.ticketTransportadora),
        statusPedido: v(data.statusPedido),
        reenvioCompleto: v(data.ReenvioCompleto),
        valor: v(data.valorReenvio),
        comentarios: v(data.comentarios),
        status: v(data.status),
        codNfd: v(data.codNfd),
        automacao: v(data.automacao),
        erp: v(data.erp),
        // O vocabulário das planilhas das marcas sem Cosmos (ADR-013), conferido nas linhas que o app grava.
        reenvioCompletoComDetalhe: v(data.ReenvioCompleto === 'Sim' ? 'Sim (Pedido completo)' : data.ReenvioCompleto),
        estadoComSigla: v(estadoComSigla(data.estado)),
        valorEmNumero: valorEmNumero(data.valorReenvio),
    };
}

type Campos = ReturnType<typeof campos>;

const BUILDERS: Record<MarcaComPlanilha, (c: Campos) => SheetCell[]> = {
    lescent: (c) => [
        c.carimbo, c.tipo, c.responsavel, c.nome, c.pedido, c.origem, c.idAtendimento, c.cd, c.nf, c.chaveNF,
        c.endereco, c.cep, c.estado, c.produtoProblema, c.produtoReenviar, c.lote, null, null, c.problema,
        c.transpOriginal, c.transpReenvio, c.telefone, c.devolucao, c.tipo, c.statusPedido, c.ticket, null,
        // 2026-12-14: o "Automação" vai ao "Responsável Reenvio" (AJ), que o tem na lista. Ele caía no "Status do
        // Reenvio" (AP), cuja lista é "No Prazo / Em atraso / -", e o AJ das linhas da Automação ficava vazio.
        c.reenvioCompleto, c.dataSolicitacao, null, null, null, c.status, c.valor, c.dataExecucao, c.automacao, c.codNfd,
        null, null, null, c.comentarios,
    ],
    kokeshi: (c) => [
        c.carimbo, null, c.responsavel, c.nome, c.nf, c.chaveNF, c.pedido, c.origem, c.idAtendimento, c.cd,
        c.endereco, c.cep, c.estado, c.produtoProblema, c.produtoReenviar, c.lote, null, null, c.problema,
        c.transpOriginal, c.transpReenvio, c.telefone, c.devolucao, c.tipo, c.ticket, null, c.statusPedido,
        c.reenvioCompleto, null, c.dataSolicitacao, null, null, c.status, c.valor, c.dataExecucao, c.codNfd, null, null,
        c.comentarios, null, null, null, null, c.automacao,
    ],
    bysamia: (c) => [
        c.carimbo, c.responsavel, c.origem, c.idAtendimento, c.cd, c.nome, c.nf, c.chaveNF, c.pedido, c.endereco,
        c.estado, c.produtoProblema, c.produtoReenviar, c.problema, c.lote, c.transpOriginal, c.comentarios,
        c.telefone, c.devolucao, c.tipo, c.ticket, c.statusPedido, c.reenvioCompleto, null, null, null,
        c.comentarios, c.dataSolicitacao, null, c.status, c.valor, c.dataExecucao, c.codNfd, null, null, null, null,
        c.automacao,
    ],
    aua: (c) => [
        c.carimbo, c.responsavel, c.origem, c.idAtendimento, c.cd, c.nome, c.nf, c.chaveNF, c.pedido, c.endereco,
        c.estado, c.produtoProblema, c.produtoReenviar, c.problema, c.lote, c.devolucao, c.transpOriginal,
        c.comentarios, c.telefone, c.ticket, c.statusPedido, c.reenvioCompleto, null, c.status, c.valor, c.dataExecucao,
        // 2026-12-14: a planilha tem a "Data NFD" (AD) entre o Executor e os COMENTÁRIOS GERAIS, e o layout do n8n não.
        // Os comentários caíam na "Data NFD" e o "Automação" no "Ano"; agora vão ao AE e ao "Responsável Reenvio" (AI).
        null, c.codNfd, null, null, c.comentarios, null, null, null, c.automacao,
    ],
    barbours: (c) => [
        c.carimbo, c.responsavel, c.origem, c.idAtendimento, c.cd, c.nome, c.nf, c.chaveNF, c.pedido, c.endereco,
        c.estado, c.produtoProblema, c.produtoReenviar, c.problema, c.transpOriginal, c.telefone, c.comentarios,
        c.lote, c.devolucao, c.ticket, c.statusPedido, c.reenvioCompleto, c.tipo, c.dataSolicitacao, null,
        c.status, c.valor, c.erp, c.codNfd, c.dataExecucao, c.automacao, c.comentarios,
    ],
    rituaria: (c) => [
        c.carimbo, c.responsavel, c.origem, c.idAtendimento, c.cd, c.nome, c.nf, c.valor, c.chaveNF, c.pedido,
        c.endereco, c.problema, c.produtoReenviar, c.produtoProblema, c.comentarios, c.transpOriginal,
        c.reenvioCompleto, c.lote, c.telefone, null, null, null, c.estado, c.ticket, c.devolucao, c.statusPedido,
        c.tipo, c.dataExecucao, c.erp, c.codNfd, null, null, null, c.status, c.automacao,
    ],
    // ─── Marcas sem Cosmos (ADR-013): o layout das planilhas que o app "Reenvio e Reembolso" grava, cabeçalho em
    // `shared/lib/sheets/cabecalhos.ts`. O "Endereço de e-mail" (B) fica vazio: o login do CX Hub não identifica a
    // pessoa. As colunas da operação não são escritas aqui; as de fórmula vêm depois (`formulas.ts`).
    apice: (c) => [
        c.carimbo, null, c.responsavel, c.origem, c.idAtendimento, c.nome, c.nf, c.chaveNF, c.pedido, c.cd,
        c.endereco, c.cep, c.estadoComSigla, c.produtoProblema, c.produtoReenviar, c.problema, c.transpOriginal,
        c.telefone, c.comentarios, c.devolucao, c.ticket, c.statusPedido, c.reenvioCompletoComDetalhe, c.lote,
        // Rastreio: vazio, como nas linhas que o app grava hoje. Z, a "Data solicitação", é valor (o AA a usa).
        null, c.dataDoCarimbo,
    ],
    yenzah: (c) => [
        c.carimbo, null, c.responsavel, c.origem, c.idAtendimento, c.nome, c.nf, c.chaveNF, c.pedido, c.cd,
        c.endereco, c.cep, c.estadoComSigla, c.produtoProblema, c.produtoReenviar, c.problema, c.transpOriginal,
        c.telefone, c.comentarios, c.devolucao, c.ticket, c.statusPedido, c.reenvioCompletoComDetalhe, c.lote,
    ],
    denavita: (c) => [
        c.carimbo, null, c.responsavel, c.origem, c.idAtendimento, c.cd, c.nome, c.nf, c.chaveNF, c.pedido,
        c.endereco, c.cep, c.estadoComSigla, c.produtoProblema, c.produtoReenviar, c.comentarios, c.problema,
        c.lote, c.devolucao, c.statusPedido, c.reenvioCompletoComDetalhe,
        // "Valor da NF de reenvio (R$)": na Denavita é do formulário, e o app grava número.
        c.valorEmNumero, c.ticket, c.transpOriginal, c.telefone,
    ],
};

/**
 * @param carimbo `dd/MM/yyyy HH:mm:ss` em São Paulo, do `criado_em` do caso (`formatarCarimboSP`)
 * @param dataDeExecucao `dd/MM/yyyy` em São Paulo (`formatarDataSP`), o dia em que o reenvio saiu. Vai à "Data de
 *   Execução" das 6 marcas do Cosmos só quando a linha entra Realizada; sem ele, ou em outro status, a célula fica vazia.
 *   Só o sucesso do `processResend` o passa: a linha sem execução nunca leva data.
 */
export function buildResendRow(
    brand: MarcaComPlanilha,
    data: ResendSubmissionData,
    carimbo: string,
    dataDeExecucao?: string,
): SheetCell[] {
    return BUILDERS[brand](campos(data, carimbo, dataDeExecucao));
}

/**
 * Em que colunas (0-based) a linha da marca tem o status, o código da NFD, a automação e os comentários (que saem duas
 * vezes em algumas marcas). Tirado do próprio layout, com uma linha de marcadores: é o que o cron reescreve quando
 * resolve o "a conferir" (`api/conferenciaDoCosmos.ts`). Sem a coluna no layout, `null` (ou lista vazia).
 */
export function colunasDaAutomacao(brand: MarcaComPlanilha): {
    status: number | null;
    codNfd: number | null;
    automacao: number | null;
    comentarios: number[];
} {
    const marcador = (campo: string) => `\u0000${campo}`;
    const linha = buildResendRow(brand, {
        status: marcador('status'), codNfd: marcador('codNfd'), automacao: marcador('automacao'), comentarios: marcador('comentarios'),
    } as ResendSubmissionData, '');
    const onde = (campo: string) => linha.flatMap((valor, i) => (valor === marcador(campo) ? [i] : []));
    const uma = (campo: string) => onde(campo)[0] ?? null;
    return { status: uma('status'), codNfd: uma('codNfd'), automacao: uma('automacao'), comentarios: onde('comentarios') };
}
