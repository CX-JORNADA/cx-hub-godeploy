import {
    BRAND_TO_ORG_ID,
    ehMarcaSemCosmosComPlanilha,
    temOrganizacaoNoCosmos,
    temPlanilha,
    type MarcaCxHub,
    type SupportedBrand,
} from '../../../shared/lib/constants';
import { configuracaoQueFalta, prazoDaRequisicao } from '../../../shared/lib/backendDireto';
import { chargebackNaoConferido, notaDaTravaDesligada, NOTA_DO_CHARGEBACK_NAO_CONFERIDO, travaDoChargeback, type ModoDaTrava } from '../../../shared/lib/datamart/chargebackServer';
import { conferirPedidoNoDataMart, prazoDaConferencia } from '../../../shared/lib/datamart/conferenciaServer';
import { nfAusente, nfDoPedidoDoCosmos } from '../../../shared/lib/datamart/nfDaIntelipostServer';
import { guardarEnderecoDoReenvio } from '../../../shared/lib/enderecoDoReenvio';
import { execucaoPadrao, valoresDaExecucaoPadrao } from '../../../shared/lib/execucaoPadrao';
import {
    atualizacaoDoCaso,
    enfileirarAtualizacao,
    enfileirarCasos,
    execucaoDoSemExecucao,
    notaDoSemExecucao,
    prazoDaFila,
    solicitacaoRecenteNoRegistro,
    tentativaSemExecucao,
    type ResultadoFila,
    type SemExecucao,
    type TentativaAnterior,
} from '../../../shared/lib/fila/index';
import { formatarCarimboSP, formatarDataSP } from '../../../shared/lib/format';
import { linhaDoServicoDesativado, servicoDesativado, type ServicoDesativado } from '../../../shared/lib/servicosDesativados';
import { planilhaQueFalta, planilhasLigadas } from '../../../shared/lib/sheets/index';
import { colunaDoCabecalho } from '../../../shared/lib/sheets/cabecalhos';
import { gravarNasPlanilhas } from '../../../shared/lib/sheets/gravarLinha';
import { TEXTO_DA_LINHA_PENDENTE } from '../../../shared/lib/sheets/linhaPendente';
import { mensagemDoReenvioSemSaldo, mensagemDoReenvioTravado } from '../../../shared/lib/cosmos/erpDoReenvio';
import type { AtualizacaoCxhub, CasoCxhub } from '../../../shared/lib/airflow/types';
import type { ResendSubmissionData, SheetsAppendResponse } from '../types/index';
import { stripAutomation } from './buildBotResendData';
import { buildResendRow } from './buildResendRow';
import { casoDoReenvio } from './casoDoReenvio';
import { aplicarConferenciaAoReenvio, type ConferenciaDoReenvio } from './conferenciaDoReenvio';
import { buildCosmosResendBody, dadoDeEntregaQueFalta, interpretarErroCosmos, type CosmosResendBody, type FalhaCosmos } from './cosmosResend';
import {
    STATUS_ESPERANDO_SALDO,
    esperaDeSaldoLigada,
    execucaoDaEspera,
    guardaDaEspera,
    mensagemDaEspera,
    notaDaEspera,
    skuDaFalta,
} from './esperaDeSaldo';
import { aplicarTrocasDeSku, trocasDeSkuDoPedido, type TrocaDeSku } from './skuAtual';
import {
    JANELA_DO_REENVIO_RECENTE_MS,
    notaDoReenvioExistente,
    reenvioNoCosmosDesde,
    reenvioRecenteNoCosmos,
    type ReenvioNoCosmos,
} from './reenvioRecenteNoCosmos';
import {
    MENSAGEM_DO_EM_ANDAMENTO,
    criadoNoBling,
    desistirDaPendenciaNoBling,
    execucaoDoBling,
    mensagemDoRegistroNoBling,
    notaDoBling,
    reenviaNoBling,
    reenviarNoBling,
    textoDaExecucaoNoBling,
    valoresDaOperacaoNoBling,
    type ResultadoNoBling,
} from './reenvioNoBling';

const LOG = '[Resend Direct]';

export interface ProcessResendInput {
    /**
     * As marcas sem Cosmos (ADR-013) nunca chamam o Cosmos, nem com automação no corpo. A Denavita, a Gobeaute e a BN Cachos, com
     * `REENVIO_NO_BLING=on`, criam o reenvio no Bling (`reenvioNoBling.ts`); as outras só registram.
     */
    brand: MarcaCxHub;
    data: ResendSubmissionData;
    /** Token do Cosmos: o do agente (tela) ou o de serviço (bot) — o mesmo que ia no envelope do n8n */
    token?: string;
    testMode?: boolean;
    /** Teto do dedup e do Cosmos; ausente ⇒ env `TIMEOUT`. A fila tem prazo próprio (`prazoFila`). */
    timeoutMs?: number;
    /**
     * Só a tela (2026-12-07): o `POST /resend` que ficou sem resposta é confirmado no Cosmos por até tanto tempo além
     * do `timeoutMs` (`reenvioNoCosmosDesde`). Achou o reenvio, é sucesso; não achou, "a conferir", como antes.
     */
    confirmarNoCosmosMs?: number;
    /** Instante-limite da entrega à fila do Metabase; ausente ⇒ `prazoDaFila()`, contado de quando ela começa */
    prazoFila?: number;
    /** O id do caso: o `requestId` do bot, que casa com o card do Chat e o log; ausente ⇒ gerado */
    idSolicitacao?: string;
    agora?: Date;
    /**
     * Só a tela, com `REGISTRAR_FALHA_DA_TELA=on` (2026-11-27), e só nas marcas com Cosmos (2026-12-07): a solicitação
     * que não deu certo também é registrada, sem execução, com o status na linha (`registrarSemExecucao`), e a fila que
     * recusa não tira a linha da planilha. O bot não manda: ele já reposta sem automação. A falta de saldo nunca é
     * registrada (2026-12-15, `semRegistroPorFaltaDeSaldo`).
     */
    registrarFalha?: boolean;
    /** O `idSolicitacao` da tentativa sem execução que esta refaz: o mesmo caso e a mesma linha. Só com `registrarFalha`. */
    tentativaAnterior?: string;
    /** A trava do chargeback (2026-12-04, `travaDoChargeback`), pelo `pedeTravaChargeback`; ausente ⇒ ligada (2026-12-30). */
    travaChargeback?: ModoDaTrava;
    /**
     * A espera de saldo (2026-12-15, `esperaDeSaldo.ts`): só quem pede com `"esperaDeSaldo": true`. O `OUT_OF_STOCK` do
     * Cosmos vira um registro "Esperando Cosmos liberar saldo" que o cron tenta de novo, e a resposta é o `WAITING_STOCK`.
     */
    esperaDeSaldo?: boolean;
    /**
     * Reenvio no Bling (Denavita, Gobeaute e BN Cachos, 2026-12-08, `reenvioNoBling.ts`): o e-mail de quem pediu, que o
     * bling-resender exige no `X-On-Behalf-Of`. A tela manda o do `x-usuario-email` ou o do login; o bot, o do dono da chave.
     */
    emNomeDe?: string;
    /** O id do pedido na Shopify, quando quem chama já leu o pedido (o bot): poupa a leitura no gateway. */
    shopifyOrderId?: string;
    /** O instante-limite da etapa do Bling; ausente ⇒ o mesmo prazo do dedup (na tela, 40 s do início). */
    prazoDoBling?: number;
    /**
     * Por que esta solicitação da Denavita, da Gobeaute ou da BN Cachos não vai ao Bling: o bot que degradou para o registro (o pedido
     * não foi lido, ou a montagem falhou) só registra, pela régua do INV-05. A linha leva a nota para a operação fazer.
     */
    foraDoBling?: string;
}

type Resultado = { body: SheetsAppendResponse; status: number };

export const ENVIE_DE_NOVO = 'nenhum reenvio foi criado. Envie de novo pela Central.';

/**
 * O "a conferir": o `POST /resend` ficou sem resposta, e o reenvio pode existir. O cron o resolve depois no Cosmos
 * (`api/conferenciaDoCosmos.ts`), e é por este texto que ele reconhece a célula de status e a nota que o CX Hub escreveu.
 */
export const A_CONFERIR_NO_COSMOS: SemExecucao = {
    desfecho: 'a_conferir',
    status: 'Reenvio a conferir no Cosmos (sem resposta depois do envio)',
    proximoPasso: 'o reenvio PODE ter sido criado. Confira no Cosmos; enviar de novo pela Central confere antes de criar outro.',
};

/**
 * O que o workflow `[PROD] - Webhook CXHub` (`/cxhub/resend`) fazia, dentro do CXHub, com o registro na fila do
 * Metabase e **junto dele** na planilha da marca (ADR-007, ADR-010, ADR-012):
 *
 * -. **serviço desativado** (2026-12-08, `shared/lib/servicosDesativados.ts`) — o reenvio com a transportadora num serviço
 *    desativado (a DiasLog SP) perde a automação aqui, antes de tudo: segue como registro sem automação, com o motivo na
 *    linha e `reason: CARRIER_DISABLED` na resposta, e o Cosmos nunca o recebe;
 * 0. **configuração** — fila e planilha, antes de tudo: sem uma das duas nada é registrado nem reenviado;
 * 1. **dedup de 24h** — na fila e na raw de eventos (era a aba da marca, pelo `[AUX] Consulta Pedidos`). Na Ápice, na
 *    Yenzah e na Denavita, junto dele, a **conferência do pedido no Data Mart** (ADR-018): a NF, o CD e o valor da NF
 *    de reenvio do Data Mart entram no lugar dos que vieram, e o pedido sem NF de venda segue com a nota (até
 *    2026-12-17 era recusado aqui);
 * 2. **reenvio no Cosmos**, só com automação e fora do modo de teste (era o IF "Order should be sent to API2" —
 *    é aqui que mora o INV-02). Antes do `POST /resend`, o Cosmos é perguntado se o pedido já tem reenvio das últimas
 *    24 h (`reenvioRecenteNoCosmos`, 2026-11-22, decisão deste app): com um, a solicitação é registrada com ele, sem
 *    criar outro; sem dar para saber, nada é criado nem registrado (`API_ERROR`, e repetir é seguro);
 * 2b. **reenvio no Bling** (Denavita, Gobeaute e BN Cachos, `REENVIO_NO_BLING=on`, 2026-12-08, `reenvioNoBling.ts`), fora do modo
 *    de teste: a NFD de devolução e o reenvio pelo bling-resender. O que saiu vai como executado (`SUCCESS`); o que ficou
 *    pendente (a NFD sem autorização) é registrado e o cron do lote termina; o resto é registrado como antes, com a nota
 *    para a operação fazer à mão. Outra solicitação do mesmo pedido no Bling agora ⇒ `DUPLICATE_RESEND`, sem registro;
 * 3. **fila do Metabase** — o caso vai à fila do app `cx-hub`, e o lote o leva à gold em até 20 min (ADR-012);
 * 4. **linha na planilha** (era o append do n8n) — só depois da fila, e só se a fila não recusou: o dedup lê a fila,
 *    e uma linha na planilha sem ela deixaria o agente repetir e duplicá-la. Com a fila `incerto` a linha vai também
 *    (`ROW_UNCERTAIN`: o agente NÃO repete). Planilha que falha depois da fila não desfaz nada: responde
 *    `SHEET_WRITE_FAILED` (o agente NÃO repete), deixa a linha no log e avisa no Chat.
 *
 * O registro **sem planilha** não tem os passos da planilha: a configuração confere só a fila, e o registro termina na
 * fila, com as mesmas respostas (`ROW_UNCERTAIN` quando a fila fica incerta). É o da Gobeaute (ADR-014) e, desde
 * 2026-12-11, o de toda marca enquanto as planilhas estiverem desligadas (`planilhasLigadas`): nunca há
 * `SHEET_WRITE_FAILED`.
 *
 * Devolve os mesmos códigos do n8n, para a tela, o bot e o Portal não perceberem a troca. Quem chama é o
 * `postResendWebhook`, que continua aplicando a guarda do INV-02 por cima. Como no n8n, a recusa do ERP volta
 * sem registro (OQ-08): quem garante o registro nesse caso é a rota do bot, repostando sem automação. Na tela, com
 * `registrarFalha` (`REGISTRAR_FALHA_DA_TELA`, 2026-11-27), toda saída sem sucesso depois da configuração é registrada
 * sem execução (`registrarSemExecucao`), e a fila que recusa não tira a linha da planilha. A exceção é a falta de saldo
 * (2026-12-15): o `OUT_OF_STOCK` volta sem nada gravado (`semRegistroPorFaltaDeSaldo`).
 *
 * O `POST /resend` **não é retentado** (o node tinha `retryOnFail`: uma 1ª tentativa que estourou depois de o
 * Cosmos criar o pedido virava um 2º reenvio).
 *
 * ⚠️ Server-only — fora do barrel de `modules/reenvios/actions`. Importe pelo caminho completo.
 */
export async function processResend(input: ProcessResendInput): Promise<{ body: SheetsAppendResponse; status: number }> {
    const { brand, token } = input;
    const testMode = input.testMode === true;
    // ─── A transportadora desativada (2026-12-08): a porta única do reenvio para o Cosmos ─────────
    // A tela, o bot e quem mais chegar passam por aqui. O reenvio com um serviço desativado (`servicosDesativados.ts`) é
    // registrado sem automação, com o motivo na linha e na resposta; o Cosmos nunca o recebe. No bot com a cotação ligada
    // ele nem chega aqui: a cotação já trocou a transportadora.
    const desativado = Boolean(input.data.automacao) && temOrganizacaoNoCosmos(brand)
        ? servicoDesativado(input.data.apiData?.carrierServiceName)
        : null;
    const data = desativado ? semAutomacaoPeloServico(input.data, desativado) : input.data;
    if (desativado) {
        console.warn(linhaDoServicoDesativado({
            marca: brand,
            pedido: input.data.numeroPedido,
            serviceName: input.data.apiData?.carrierServiceName || desativado.servico,
            destino: 'registro sem automação',
            testMode,
        }));
    }
    const prazo = prazoDaRequisicao(input.timeoutMs);
    const agora = input.agora ?? new Date();
    const idSolicitacao = input.idSolicitacao ?? crypto.randomUUID();
    // Marca sem organização no Cosmos nunca executa (ADR-013): a tela nem manda automação para pedido da Shopify, e um
    // corpo que mandasse não pode virar `POST /organizations/undefined/...`.
    const executar = Boolean(data.automacao) && !testMode && temOrganizacaoNoCosmos(brand);
    // Só nas marcas com Cosmos (2026-12-07): nas outras, quem executa o reenvio é a operação, e o "não realizado" na linha
    // a tirava do fluxo e fazia a agente mandar de novo (o SH1840791AP ficou com 3 linhas). Lá a falha volta sem registro.
    const registrarFalha = input.registrarFalha === true && !testMode && temOrganizacaoNoCosmos(brand);
    // A espera de saldo (2026-12-15) só com quem pede, com o interruptor ligado e a guarda do env.DB registrada: sem ela,
    // o cron não teria o que tentar de novo, e o caso ficaria esperando para sempre.
    const esperar = executar && input.esperaDeSaldo === true && esperaDeSaldoLigada() && guardaDaEspera() !== null;
    let anterior: TentativaAnterior | null = null;
    // Toda saída sem sucesso depois da configuração passa por aqui: sem a trava, responde como sempre.
    const semExecucao = (resposta: Resultado, sem: SemExecucao, dadosDaLinha: ResendSubmissionData): Promise<Resultado> =>
        registrarFalha
            ? registrarSemExecucao({ brand, dados: dadosDaLinha, sem, resposta, anterior, idSolicitacao, agora, prazoFila: input.prazoFila })
            : Promise.resolve(resposta);

    console.log(`${LOG} ${idSolicitacao}: ${brand}, testMode=${testMode}, automação=${data.automacao ? 'sim' : 'não'}`);

    // ─── 0. Configuração: fila e planilha andam juntas ───────────────────────────────────────────
    // O ensaio não grava em nenhum dos dois, então não precisa de nenhum. A planilha da marca também tem de existir no
    // ambiente (as marcas sem Cosmos ainda não têm cópia de staging). Sem planilha (a Gobeaute, ADR-014, ou as planilhas
    // desligadas, 2026-12-11), só a fila.
    const comPlanilha = planilhasLigadas() && temPlanilha(brand);
    const faltaConfiguracao = testMode
        ? null
        : comPlanilha
            ? (configuracaoQueFalta() ?? planilhaQueFalta('reenvio', brand))
            : configuracaoQueFalta({ comPlanilha: false });
    if (faltaConfiguracao) {
        console.error(`${LOG} ${idSolicitacao}: ${faltaConfiguracao} — recusando antes do dedup e do Cosmos`);
        return {
            body: {
                code: 'UNKNOWN_ERROR',
                message: `Não foi possível registrar a solicitação (${faltaConfiguracao}) — nada foi registrado nem reenviado.`,
                sentToAPI: false,
                reason: 'RECORD_UNAVAILABLE',
            },
            status: 503,
        };
    }

    // ─── 1. Dedup de 24h, com a conferência no Data Mart junto ───────────────────────────────────
    // A conferência (ADR-018) começa antes do dedup e corre junto dele: as duas só leem. Ela fica no prazo do Cosmos, que
    // essas marcas nunca chamam, então não alonga o pior caso da rota; e nunca lança (o que não leu volta "não conferido").
    const conferencia = ehMarcaSemCosmosComPlanilha(brand)
        ? conferirPedidoNoDataMart(brand, data.numeroPedido, prazoDaConferencia(prazo))
        : null;
    // Nas marcas do Cosmos, a NF que não veio (o pedido do Cosmos V3 chega sem ela) sai da Intelipost do Data Mart (2026-11-17)
    // e, sem ela, do metacampo da Shopify ou da Intelipost ao vivo (2026-11-19), também junto do dedup e no mesmo teto da
    // conferência. Nunca lança; sem resposta, fica a que veio.
    const nfIntelipost = temOrganizacaoNoCosmos(brand) && nfAusente(data.numeroNF)
        ? nfDoPedidoDoCosmos(brand, data.numeroPedido, prazoDaConferencia(prazo))
        : null;
    // O reenvio que o pedido já tem no Cosmos (2026-11-22), também junto do dedup: as duas só leem, e o tempo dela sai do
    // mesmo prazo do `POST /resend`. Nunca lança.
    const reenvioAnterior = executar && temOrganizacaoNoCosmos(brand)
        ? reenvioRecenteNoCosmos(brand, data.numeroPedido, token, prazo, agora)
        : null;
    // A trava do chargeback (2026-12-04), também junto do dedup (as duas só leem). Nunca lança. Sem o número, só a estrita
    // roda: ela não registra o que não conferiu.
    const modoDaTrava = input.travaChargeback ?? 'ligada';
    const chargeback = modoDaTrava === 'estrita' || (modoDaTrava === 'ligada' && data.numeroPedido)
        ? travaDoChargeback(brand, (data.numeroPedido || '').trim())
        : null;
    // O SKU renomeado na Shopify (2026-12-15, `skuAtual.ts`), também junto do dedup, com teto próprio de 4 s contado
    // daqui (v53), dentro do da conferência: só lê, e nunca lança. Sem conferir, o reenvio segue como veio.
    const trocasDeSku = executar && temOrganizacaoNoCosmos(brand)
        ? trocasDeSkuDoPedido(brand, data.numeroPedido, token, prazoDaConferencia(prazo))
        : null;
    try {
        const [existente, tentativa] = await Promise.all([
            solicitacaoRecenteNoRegistro('REENVIO', brand, data.numeroPedido),
            registrarFalha ? tentativaSemExecucao(input.tentativaAnterior, 'REENVIO', brand, data.numeroPedido) : null,
        ]);
        anterior = tentativa;
        // A tentativa anterior "a conferir" está aberta e o dedup a acha: é ela que esta solicitação refaz.
        if (existente && existente.idSolicitacao !== anterior?.idSolicitacao) {
            console.log(`${LOG} ${idSolicitacao}: reenvio duplicado barrado (pedido ${existente.pedido})`);
            return {
                body: {
                    code: 'DUPLICATE_RESEND',
                    message: `Já existe um reenvio para o pedido ${existente.pedido} feito por ${existente.responsavel} em ${formatarCarimboSP(new Date(existente.solicitadoEm))}`,
                    sentToAPI: false,
                },
                status: 200,
            };
        }
    } catch (erro) {
        console.error(`${LOG} ${idSolicitacao}: falha ao consultar as solicitações recentes:`, erro);
        return semExecucao({
            body: {
                code: 'UNKNOWN_ERROR',
                message: 'Não foi possível consultar as solicitações recentes — nada foi registrado nem reenviado. Tente novamente.',
                sentToAPI: false,
                reason: 'RECORD_UNAVAILABLE',
            },
            status: 503,
        }, {
            desfecho: 'nao_realizado',
            status: 'Reenvio não realizado (erro de comunicação com o registro)',
            proximoPasso: ENVIE_DE_NOVO,
        }, data);
    }

    // ─── 1a. Pedido com chargeback: depois do dedup e antes de qualquer gravação, nem sem execução ──
    // Também no modo de teste. Sem conferir (Data Mart fora ou lento), só a estrita barra: nas outras a nota vai nas observações.
    const trava = chargeback ? await chargeback : null;
    if (trava?.tipo === 'existe') {
        return { body: { code: 'CHARGEBACK_EXISTS', message: trava.message, sentToAPI: false }, status: 200 };
    }
    if (trava?.tipo === 'nao_conferido' && modoDaTrava === 'estrita') {
        return { body: { ...chargebackNaoConferido(data.numeroPedido), sentToAPI: false }, status: 200 };
    }
    const notaDaTrava = modoDaTrava === 'desligada'
        ? notaDaTravaDesligada(brand, data.responsavel)
        : trava?.tipo === 'nao_conferido' ? NOTA_DO_CHARGEBACK_NAO_CONFERIDO : null;
    let dados = notaDaTrava ? { ...data, comentarios: [notaDaTrava, data.comentarios].filter(Boolean).join(' | ') } : data;

    // ─── 1b. O que a conferência muda: NF, CD e o valor da NF de reenvio (ADR-018) ───────────────
    // Nunca recusa: o pedido sem NF de venda é registrado com a nota (2026-12-17, a Shopify é a fonte do pedido).
    let valorNaOperacao: number | null = null;
    if (conferencia && ehMarcaSemCosmosComPlanilha(brand)) {
        const conferido = aplicarConferenciaAoReenvio(brand, dados, await conferencia);
        logarConferencia(idSolicitacao, data.numeroPedido, conferido);
        dados = conferido.data;
        valorNaOperacao = conferido.valorNaOperacao;
    }
    if (nfIntelipost) {
        const achada = await nfIntelipost;
        if (achada) {
            console.log(`${LOG} ${idSolicitacao}: NF ${achada.nf} (${achada.origem}) no pedido ${data.numeroPedido} (veio "${data.numeroNF ?? ''}")`);
            dados = { ...dados, numeroNF: achada.nf };
        }
    }

    // ─── 2. Reenvio no Cosmos ─────────────────────────────────────────────────────────────────────
    // O reenvio que já estava no Cosmos: a solicitação é registrada como automação (o reenvio existe e sai), sem um 2º.
    let jaNoCosmos: ReenvioNoCosmos | null = null;
    if (executar && temOrganizacaoNoCosmos(brand)) {
        const noCosmosAntes = reenvioAnterior ? await reenvioAnterior : ({ tipo: 'nenhum' } as const);
        if (noCosmosAntes.tipo === 'indefinido') {
            // Sem saber se o pedido já tem reenvio, criar outro arriscaria a 2ª caixa de 19/11. Nada sai, então repetir é seguro.
            console.error(`${LOG} ${idSolicitacao}: sem conferir se o pedido ${data.numeroPedido} já tem reenvio (${noCosmosAntes.motivo}) — nada criado`);
            // O texto continua o mesmo com a trava: é por ele que a Central oferece "Enviar de novo com os mesmos dados".
            return semExecucao({
                body: {
                    code: 'API_ERROR',
                    message: `Não deu para conferir no Cosmos se o pedido já tem reenvio (${noCosmosAntes.motivo}). `
                        + 'Nenhum reenvio foi criado e nada foi registrado: tente de novo em alguns instantes.',
                    sentToAPI: false,
                },
                status: 200,
            }, {
                desfecho: 'nao_realizado',
                status: 'Reenvio não realizado (erro de comunicação com o Cosmos)',
                proximoPasso: `não deu para conferir no Cosmos se o pedido já tinha reenvio (${noCosmosAntes.motivo}), e ${ENVIE_DE_NOVO}`,
            }, dados);
        }
        // O reenvio do pedido que o ERP recusou e segue vivo (2026-12-15, `ERP_DO_COSMOS=on`): um 2º sairia junto quando o
        // 1º fosse destravado. O `API_ERROR` sem envio é o que a tela e o bot já tratam (no bot, `ERP_REFUSED`).
        if (noCosmosAntes.tipo === 'travado') {
            // Travado sem saldo (2026-12-15, pedido do usuário): nem planilha nem fila, também com a falha da tela
            // registrada. O `OUT_OF_STOCK` é o que a tela e o bot já recebem quando o Cosmos recusa por saldo na hora; no
            // bot, ele não é repostado como `ERP_REFUSED`. O retry de 3 h do Cosmos leva o reenvio quando o saldo volta.
            if (noCosmosAntes.motivo?.semSaldo) {
                console.warn(`${LOG} ${idSolicitacao}: o pedido ${data.numeroPedido} tem o reenvio ${noCosmosAntes.externalId} travado `
                    + `sem saldo — nada criado nem registrado`);
                const mensagem = mensagemDoReenvioSemSaldo(noCosmosAntes.externalId, noCosmosAntes.motivo);
                // Com a espera de saldo (2026-12-15), o código novo: o reenvio vai sair sozinho, não repita. Nada novo é
                // registrado, porque o reenvio já existe e o Cosmos o tenta de novo a cada 3 h.
                if (esperar) return { body: { code: 'WAITING_STOCK', message: mensagem, sentToAPI: false }, status: 200 };
                return semRegistroPorFaltaDeSaldo(mensagem, idSolicitacao, anterior);
            }
            const mensagem = mensagemDoReenvioTravado(noCosmosAntes.externalId, noCosmosAntes.motivo);
            console.warn(`${LOG} ${idSolicitacao}: o pedido ${data.numeroPedido} tem o reenvio ${noCosmosAntes.externalId} travado no ERP — nada criado`);
            return semExecucao({ body: { code: 'API_ERROR', message: mensagem, sentToAPI: false }, status: 200 }, {
                desfecho: 'nao_realizado',
                status: `Reenvio não realizado (o ${noCosmosAntes.externalId} está travado no Cosmos)`,
                proximoPasso: mensagem,
            }, dados);
        }
        if (noCosmosAntes.tipo === 'existe') {
            const reenvio: ReenvioNoCosmos = { externalId: noCosmosAntes.externalId, criadoEm: noCosmosAntes.criadoEm, fonte: noCosmosAntes.fonte };
            jaNoCosmos = reenvio;
            console.log(`${LOG} ${idSolicitacao}: o pedido ${data.numeroPedido} já tem o reenvio ${reenvio.externalId} `
                + `(criado ${reenvio.criadoEm}, visto no ${reenvio.fonte === 'cosmos' ? 'Cosmos' : 'Data Mart'}) — registrando sem criar outro`);
            dados = { ...dados, comentarios: [notaDoReenvioExistente(reenvio.externalId), dados.comentarios].filter(Boolean).join(' | ') };
        } else {
            // A confirmação procura desde a mesma janela da consulta de antes, que acabou de achar nenhum: o que
            // aparecer agora é o reenvio deste POST.
            const confirmacao = input.confirmarNoCosmosMs
                ? { ate: prazo + input.confirmarNoCosmosMs, desde: agora.getTime() - JANELA_DO_REENVIO_RECENTE_MS }
                : null;
            // O SKU antigo pelo atual (2026-12-15): o ERP do Cosmos recusa o produto que a Shopify já não tem.
            const comSkuAtual = aplicarTrocasDeSku(dados, trocasDeSku ? await trocasDeSku : []);
            if (comSkuAtual.trocadas.length) {
                console.log(`${LOG} ${idSolicitacao}: SKU antigo trocado pelo atual no pedido ${data.numeroPedido}: ${resumoDasTrocas(comSkuAtual.trocadas)}`);
                dados = comSkuAtual.data;
            }
            const falha = await executarNoCosmos(brand, dados, token, prazo, idSolicitacao, confirmacao);
            // O Cosmos recusou por saldo. Com a espera de saldo (2026-12-15), o reenvio é registrado esperando e o cron
            // tenta de novo; sem ela, nada vai à planilha nem à fila (a v51).
            if (falha?.resposta.code === 'OUT_OF_STOCK') {
                return esperar
                    ? registrarEsperaDeSaldo({
                        brand, dados, sku: skuDaFalta(falha.resposta.sku), mensagemDoCosmos: falha.resposta.message,
                        anterior, idSolicitacao, agora, prazoFila: input.prazoFila,
                    })
                    : semRegistroPorFaltaDeSaldo(falha.resposta.message, idSolicitacao, anterior);
            }
            if (falha) return semExecucao({ body: { ...falha.resposta, sentToAPI: false }, status: 200 }, falha.sem, dados);
        }
    }
    const noCosmos = jaNoCosmos
        ? `O reenvio ${jaNoCosmos.externalId} já estava no Cosmos (nenhum outro foi criado)`
        : 'O reenvio foi processado com sucesso no Cosmos';

    // Ensaio: o Cosmos não foi chamado, e nada é registrado — a DAG não tem modo de teste e a fila leva à gold real.
    if (testMode) {
        return {
            body: {
                code: 'SUCCESS_TEST_MODE',
                message: (desativado ? `${desativado.motivo} — seria registrado sem automação. ` : '')
                    + 'Solicitação de TESTE: nada foi registrado e nenhum reenvio foi executado.',
                sentToAPI: false,
                ...(desativado ? { reason: 'CARRIER_DISABLED' as const } : {}),
            },
            status: 200,
        };
    }

    // A nova tentativa de uma solicitação sem execução reescreve o caso dela: o mesmo id e o mesmo `criado_em` (o carimbo
    // da linha).
    const id = anterior?.idSolicitacao ?? idSolicitacao;
    const criadoEm = anterior?.criadoEm ?? agora;

    // ─── 2b. Reenvio no Bling (Denavita, Gobeaute e BN Cachos, `REENVIO_NO_BLING=on`, 2026-12-08) ───────────
    // Depois do dedup e do ensaio, antes do registro: o caso e a linha dizem o que o Bling fez. O que não saiu vai como
    // antes (a operação faz à mão), com a nota; o que ficou pendente (a NFD sem autorização) o cron do lote termina.
    const bling: ResultadoNoBling | null = !reenviaNoBling(brand)
        ? null
        : input.foraDoBling
            ? { tipo: 'manual', motivo: input.foraDoBling }
            : await reenviarNoBling({
                marca: brand, dados, idSolicitacao: id, criadoEm,
                emNomeDe: input.emNomeDe, shopifyOrderId: input.shopifyOrderId, prazo: input.prazoDoBling ?? prazo,
            });
    if (bling?.tipo === 'em_andamento') {
        return { body: { code: 'DUPLICATE_RESEND', message: MENSAGEM_DO_EM_ANDAMENTO, sentToAPI: false }, status: 200 };
    }
    const notaDoReenvioNoBling = bling ? notaDoBling(bling) : null;
    if (notaDoReenvioNoBling) dados = { ...dados, comentarios: [notaDoReenvioNoBling, dados.comentarios].filter(Boolean).join(' | ') };
    // O reenvio saiu (no Cosmos ou no Bling): é o `sentToAPI` e a automação do caso.
    const executado = executar || criadoNoBling(bling);
    const textoDaExecucao = criadoNoBling(bling) ? textoDaExecucaoNoBling(bling) : noCosmos;
    const hoje = formatarDataSP(agora);
    // O responsável padrão (2026-12-22, `execucaoPadrao.ts`): na Ápice, o caso novo nasce Pendente com o "Grok Bot", para a
    // automação da Ivna o tratar logo depois. Só onde nenhuma outra execução vale (nem o reenvio feito, nem a nova tentativa,
    // nem o Bling).
    const padrao = (executado || anterior || bling) ? null : execucaoPadrao(brand);

    // ─── 3. Fila do Metabase ──────────────────────────────────────────────────────────────────────
    // O caso sai da marca de sem execução: Pendente, com "Automação" de responsável quando o Cosmos tem o reenvio, como o
    // dbt faz com o caso que nasce com automação (o `automacao` do caso não muda numa atualização). O reenvio do Bling vai
    // com a execução dele: Realizado com a data de hoje, ou Pendente com "Automação" enquanto o cron o cria. Na Ápice, o
    // responsável padrão.
    const caso = casoDoReenvio({ brand, data: dados, automacao: executado, idSolicitacao: id, criadoEm });
    const fila = await entregarAFila(
        caso,
        anterior ? { status_execucao: 'Pendente', responsavel_execucao: executar ? 'Automação' : '' } : (execucaoDoBling(bling, hoje) ?? padrao),
        anterior,
        input.prazoFila ?? prazoDaFila(),
    );
    // Sem o caso, o cron não pode criar o reenvio pendente: a nova tentativa da agente começa de novo.
    if (fila.status === 'recusado' && bling?.tipo === 'pendente') await desistirDaPendenciaNoBling(id, `a fila recusou o caso (${fila.motivo})`);

    // Fila recusou: com certeza nada foi guardado, e a planilha também fica de fora (o agente pode repetir). Com a trava,
    // a linha vai assim mesmo e é o único registro (a resposta diz para não repetir, como na fila incerta).
    if (fila.status === 'recusado' && (!registrarFalha || !comPlanilha)) return respostaDaFilaRecusada(executado, textoDaExecucao, fila.motivo);

    // Na Ápice, o endereço da entrega para os robôs que executam o reenvio (2026-12-24): fora da fila e do Metabase.
    await guardarEnderecoDoReenvio(brand, dados, id, agora);

    // O registro que deu certo, com ou sem planilha: o serviço desativado e o reenvio que o Cosmos já tinha vão nos dois.
    const sucesso: Resultado = {
        body: {
            code: executado ? 'SUCCESS' : 'SUCCESS_SHEETS_ONLY',
            message: (desativado ? `${desativado.motivo} — registrado sem automação. ` : '')
                + (jaNoCosmos ? `${noCosmos}. ` : '') + mensagemDoRegistroNoBling(bling, SUCESSO_DO_REGISTRO),
            sentToAPI: executado,
            idSolicitacao: id,
            ...(desativado ? { reason: 'CARRIER_DISABLED' as const } : {}),
        },
        status: 200,
    };

    // Sem planilha (a Gobeaute, ADR-014, ou as planilhas desligadas): o registro termina na fila.
    if (!comPlanilha) {
        return respostaSemPlanilha(fila as Exclude<ResultadoFila, { status: 'recusado' }>, id, { executado, textoDaExecucao }, sucesso);
    }

    // ─── 4. Linha na planilha ─────────────────────────────────────────────────────────────────────
    // Na Ápice e na Yenzah o valor da NF de reenvio é coluna da operação: vai na linha nova junto com as fórmulas (ADR-018).
    // Na Denavita com o Bling, também o reenvio feito (o checkbox, a data, o executor) ou o comentário da operação. Na
    // Ápice, o "Pendente" e o "Grok Bot" do responsável padrão, no Status do Reenvio e no Responsável Reenvio.
    const colunaDoValor = valorNaOperacao === null ? null : colunaDoCabecalho('reenvio', brand, 'Valor da NF de reenvio (R$)');
    const valoresDaOperacao = {
        ...(colunaDoValor ? { [colunaDoValor]: valorNaOperacao } : {}),
        ...(bling ? valoresDaOperacaoNoBling(brand, bling, hoje) : {}),
        ...(padrao ? valoresDaExecucaoPadrao('reenvio', brand) : {}),
    };
    const planilha = await gravarNasPlanilhas(
        [{
            fluxo: 'reenvio',
            marca: brand,
            // O carimbo da linha é o `criado_em` do caso, o mesmo instante que foi para a fila (ADR-010). A "Data de Execução"
            // é hoje, o dia em que o reenvio saiu, e só vai se a linha entra Realizada (2026-12-14). Na nova tentativa de um
            // caso sem execução, o carimbo é o da primeira e a data é a do reenvio que saiu agora.
            linha: buildResendRow(brand, dados, formatarCarimboSP(criadoEm), hoje),
            idSolicitacao: id,
            pedido: dados.numeroPedido,
            criadoEm,
            ...(Object.keys(valoresDaOperacao).length ? { valoresDaOperacao } : {}),
            // A nova tentativa reescreve a linha da anterior, e com ela a célula do status de sem execução.
            ...(anterior ? { sobrescrever: true } : {}),
        }],
        { numeroPedido: dados.numeroPedido, idAtendimento: dados.idAtendimento, statusDaFila: fila.status },
    );

    const feito = executado ? `${textoDaExecucao} e a` : 'A';

    if (!planilha.ok) {
        if (fila.status === 'recusado' && !planilha.linhasGravadas) return respostaDaFilaRecusada(executado, textoDaExecucao, fila.motivo);
        console.error(`${LOG} ${id}: fila ${fila.status}, planilha não (sentToAPI=${executado}) — ${planilha.motivo}`);
        const naFila = fila.status === 'enfileirado'
            ? 'entrou na fila do Metabase'
            : fila.status === 'recusado'
                ? `não entrou na fila do Metabase (${fila.motivo})`
                : `pode ter entrado na fila do Metabase (${fila.motivo})`;
        // A linha entrou e só as fórmulas da operação faltaram (ADR-013): o suporte completa, e repetir duplicaria a linha.
        // A linha guardada para o cron do lote (deste app, 2026-12-16): ela vai sozinha, e a resposta diz isso.
        const naPlanilha = planilha.linhasGravadas
            ? 'a linha entrou na planilha sem as fórmulas de prazo e SLA (o suporte foi avisado para completar)'
            : planilha.linhasPendentes ? TEXTO_DA_LINHA_PENDENTE : 'a planilha não foi atualizada';
        return {
            body: {
                code: 'SHEETS_ERROR',
                message: `${feito} solicitação ${naFila}, mas ${naPlanilha}. NÃO repita a solicitação.`,
                sentToAPI: executado,
                reason: 'SHEET_WRITE_FAILED',
                idSolicitacao: id,
            },
            status: 200,
        };
    }

    // Fila incerta (ou recusada, com a trava): a linha está na planilha, então repetir a duplicaria; quem confere a fila é
    // o suporte (o caso inteiro está no log).
    if (fila.status !== 'enfileirado') {
        console.error(`${LOG} ${id}: planilha gravada, fila ${fila.status} (sentToAPI=${executado}) — ${fila.motivo}`);
        const naFila = fila.status === 'recusado'
            ? `a fila do Metabase a recusou (${fila.motivo})`
            : `não deu para confirmar a entrada na fila do Metabase (${fila.motivo})`;
        return {
            body: {
                code: 'SHEETS_ERROR',
                message: `${feito} solicitação foi registrada na planilha, mas ${naFila}. NÃO repita a solicitação: avise o suporte.`,
                sentToAPI: executado,
                reason: 'ROW_UNCERTAIN',
                idSolicitacao: id,
            },
            status: 200,
        };
    }

    return sucesso;
}

const SUCESSO_DO_REGISTRO = 'Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).';

/**
 * O reenvio com um serviço desativado, sem automação (`stripAutomation`) e com o motivo nos comentários da linha, no
 * formato das outras causas que o CX Hub anota (`[CXHub] …`): quem trata a linha à mão escolhe outra transportadora.
 */
function semAutomacaoPeloServico(data: ResendSubmissionData, desativado: ServicoDesativado): ResendSubmissionData {
    const barrado = data.apiData?.carrierServiceName || desativado.servico;
    const nota = `[CXHub] ${desativado.motivo} (${barrado} barrado)`;
    return stripAutomation({ ...data, comentarios: [data.comentarios, nota].filter(Boolean).join(' | ') });
}

/**
 * Entrega à fila o caso da solicitação. Com a tentativa anterior, é uma atualização do caso dela (`atualizacaoDoCaso`).
 * Sem ela, a criação e, logo depois, a `execucao`, quando houver: o lote leva a criação antes da atualização. Nunca lança.
 */
async function entregarAFila(
    caso: CasoCxhub,
    execucao: AtualizacaoCxhub | null,
    anterior: TentativaAnterior | null,
    prazo: number,
): Promise<ResultadoFila> {
    if (anterior) return enfileirarAtualizacao(anterior.idSolicitacao, atualizacaoDoCaso(caso, execucao), prazo);
    const fila = await enfileirarCasos([caso], prazo);
    if (fila.status === 'enfileirado' && execucao) {
        const marcado = await enfileirarAtualizacao(caso.id_solicitacao, execucao, prazo);
        // O caso entrou sem a execução (a marca de sem execução, ou o reenvio do Bling) e parece um caso comum sem automação:
        // a linha leva o status, e o log da fila, a atualização.
        if (marcado.status !== 'enfileirado') console.error(`${LOG} ${caso.id_solicitacao}: o caso entrou na fila sem a atualização da execução`);
    }
    return fila;
}

/**
 * A fila recusou e nada foi gravado: o agente pode repetir. Com o reenvio já feito (no Cosmos ou no Bling), a repetição
 * não cria outro: o Cosmos é perguntado antes, e o Bling acha o reenvio que a reserva guardou (`ja_criado`).
 */
function respostaDaFilaRecusada(executado: boolean, textoDaExecucao: string, motivo: string): Resultado {
    console.error(`${LOG} fila recusou (sentToAPI=${executado}) — ${motivo}`);
    return {
        body: {
            code: 'SHEETS_ERROR',
            message: executado
                ? `${textoDaExecucao}, porém houve um erro ao registrar a solicitação (${motivo}).`
                : `Houve um erro ao registrar o reenvio (${motivo}). Tente novamente.`,
            sentToAPI: executado,
            reason: 'RECORD_UNAVAILABLE',
        },
        status: 200,
    };
}

/**
 * A solicitação da tela que não deu certo, registrada mesmo assim (`REGISTRAR_FALHA_DA_TELA`, 2026-11-27): o caso vai à
 * fila sem automação e com a marca de sem execução (`execucaoDoSemExecucao`: Cancelado ou, no "a conferir", Pendente), e
 * a linha vai à planilha sem os campos da automação, com o status na coluna de status e a nota nos comentários. A
 * tentativa anterior, quando a tela a mandou, é reescrita (o mesmo caso e a mesma linha).
 *
 * A resposta é a de antes (o `code`, o texto e o status HTTP, que a Central conhece), mais o `idSolicitacao` para a
 * nova tentativa, o `reason: REGISTRADO_SEM_EXECUCAO` e o `statusRegistrado`. Se a fila recusou, não há caso para a nova
 * tentativa refazer: a linha fica como rastro, e a resposta é a de antes, sem os campos novos.
 */
async function registrarSemExecucao(p: {
    brand: MarcaCxHub;
    dados: ResendSubmissionData;
    sem: SemExecucao;
    resposta: Resultado;
    anterior: TentativaAnterior | null;
    idSolicitacao: string;
    agora: Date;
    prazoFila?: number;
}): Promise<Resultado> {
    const { brand, sem, resposta, anterior } = p;
    const id = anterior?.idSolicitacao ?? p.idSolicitacao;
    const criadoEm = anterior?.criadoEm ?? p.agora;
    const dados: ResendSubmissionData = {
        ...stripAutomation(p.dados),
        status: sem.status,
        comentarios: [p.dados.comentarios, notaDoSemExecucao(sem)].filter(Boolean).join(' | '),
    };
    const caso = casoDoReenvio({ brand, data: dados, automacao: false, idSolicitacao: id, criadoEm });
    const fila = await entregarAFila(caso, execucaoDoSemExecucao(sem.desfecho), anterior, p.prazoFila ?? prazoDaFila());
    console.warn(`${LOG} ${id}: registrado sem execução (${sem.status}), fila ${fila.status}${anterior ? ', por cima da tentativa anterior' : ''}`);

    if (planilhasLigadas() && temPlanilha(brand)) {
        await gravarNasPlanilhas(
            [{
                fluxo: 'reenvio',
                marca: brand,
                linha: buildResendRow(brand, dados, formatarCarimboSP(criadoEm)),
                idSolicitacao: id,
                pedido: dados.numeroPedido,
                criadoEm,
                sobrescrever: anterior !== null,
            }],
            { numeroPedido: dados.numeroPedido, idAtendimento: dados.idAtendimento, statusDaFila: fila.status },
        );
    }

    if (fila.status === 'recusado') return resposta;
    return {
        body: { ...resposta.body, idSolicitacao: id, reason: 'REGISTRADO_SEM_EXECUCAO', statusRegistrado: sem.status },
        status: resposta.status,
    };
}

/**
 * O reenvio que esbarrou na falta de saldo (2026-12-15, pedido do usuário: "no caso do sem saldo ele não deve nem ir para
 * a planilha e nem para o Metabase"): o Cosmos recusou por saldo na hora, ou o pedido já tem um reenvio travado sem saldo
 * no ERP. Nada é gravado, nem com `REGISTRAR_FALHA_DA_TELA`: a resposta é o `OUT_OF_STOCK` sem `reason`, e a agente
 * pede de novo quando houver saldo (o dedup não acha nada, porque nada foi registrado). A tentativa anterior que a tela
 * mandou fica como está: a do "a conferir" a conferência no Cosmos resolve.
 */
function semRegistroPorFaltaDeSaldo(mensagem: string, idSolicitacao: string, anterior: TentativaAnterior | null): Resultado {
    if (anterior) {
        console.warn(`${LOG} ${idSolicitacao}: sem saldo, a tentativa anterior ${anterior.idSolicitacao} fica como está (nada regravado)`);
    }
    return { body: { code: 'OUT_OF_STOCK', message: mensagem, sentToAPI: false }, status: 200 };
}

/**
 * O reenvio sem saldo que espera (2026-12-15, `esperaDeSaldo.ts`): o corpo do `POST /resend` vai à guarda do `env.DB`
 * antes de tudo (sem ele, o cron não teria o que tentar de novo), o caso vai à fila Pendente com "CX Hub" e o motivo, e
 * a linha vai à planilha com o status "Esperando Cosmos liberar saldo", sem os campos da automação. A tentativa anterior
 * que a tela mandou é reescrita, como no registro sem execução.
 *
 * O que não dá para guardar, ou a fila que recusa o caso, volta ao `OUT_OF_STOCK` sem registro de antes: um caso
 * esperando sem a guarda nunca sairia do lugar.
 */
async function registrarEsperaDeSaldo(p: {
    brand: SupportedBrand;
    dados: ResendSubmissionData;
    sku: string;
    mensagemDoCosmos: string;
    anterior: TentativaAnterior | null;
    idSolicitacao: string;
    agora: Date;
    prazoFila?: number;
}): Promise<Resultado> {
    const { brand, sku, anterior } = p;
    const guarda = guardaDaEspera();
    const corpo = buildCosmosResendBody(p.dados);
    const id = anterior?.idSolicitacao ?? p.idSolicitacao;
    const criadoEm = anterior?.criadoEm ?? p.agora;
    const nota = notaDaEspera(sku);
    if (!guarda || !corpo || !p.dados.cosmosId) return semRegistroPorFaltaDeSaldo(p.mensagemDoCosmos, p.idSolicitacao, anterior);
    try {
        await guarda.guardar(
            { idSolicitacao: id, marca: brand, numeroPedido: p.dados.numeroPedido, cosmosId: p.dados.cosmosId, criadoEm, corpo, sku, nota },
            p.agora.getTime(),
        );
    } catch (erro) {
        console.error(`${LOG} ${id}: a espera de saldo não foi guardada — nada registrado:`, erro);
        return semRegistroPorFaltaDeSaldo(p.mensagemDoCosmos, p.idSolicitacao, anterior);
    }

    const dados: ResendSubmissionData = {
        ...stripAutomation(p.dados),
        status: STATUS_ESPERANDO_SALDO,
        comentarios: [p.dados.comentarios, nota].filter(Boolean).join(' | '),
    };
    const caso = casoDoReenvio({ brand, data: dados, automacao: false, idSolicitacao: id, criadoEm });
    const fila = await entregarAFila(caso, execucaoDaEspera(sku), anterior, p.prazoFila ?? prazoDaFila());
    if (fila.status === 'recusado') {
        await guarda.desistir(id).catch((erro) => console.error(`${LOG} ${id}: a espera de saldo não foi desfeita:`, erro));
        console.warn(`${LOG} ${id}: a fila recusou o caso da espera de saldo (${fila.motivo}) — nada registrado`);
        return semRegistroPorFaltaDeSaldo(p.mensagemDoCosmos, p.idSolicitacao, anterior);
    }
    console.warn(`${LOG} ${id}: sem saldo (${sku}) — registrado esperando, fila ${fila.status}${anterior ? ', por cima da tentativa anterior' : ''}`);

    if (planilhasLigadas() && temPlanilha(brand)) {
        await gravarNasPlanilhas(
            [{
                fluxo: 'reenvio',
                marca: brand,
                linha: buildResendRow(brand, dados, formatarCarimboSP(criadoEm)),
                idSolicitacao: id,
                pedido: dados.numeroPedido,
                criadoEm,
                sobrescrever: anterior !== null,
            }],
            { numeroPedido: dados.numeroPedido, idAtendimento: dados.idAtendimento, statusDaFila: fila.status },
        );
    }

    return {
        body: { code: 'WAITING_STOCK', message: mensagemDaEspera(sku), sentToAPI: false, idSolicitacao: id, statusRegistrado: STATUS_ESPERANDO_SALDO },
        status: 200,
    };
}

function resumoDasTrocas(trocas: ReadonlyArray<TrocaDeSku>): string {
    return trocas.map((t) => `${t.de} → ${t.para} (produto ${t.paraId})`).join(', ');
}

/**
 * O fim do registro sem planilha: o da Gobeaute (ADR-014) e, com as planilhas desligadas (2026-12-11), o de toda marca,
 * com o reenvio já feito ou não (no Cosmos, ou no Bling desde 2026-12-08). A fila aceitou ⇒ registrado; ficou incerta ⇒
 * `ROW_UNCERTAIN` com o `idSolicitacao`, que a Central trata como enviado (acompanha pela tag do Metabase), e o caso
 * inteiro está no log da fila para o suporte repor.
 */
function respostaSemPlanilha(
    fila: Exclude<ResultadoFila, { status: 'recusado' }>,
    idSolicitacao: string,
    execucao: { executado: boolean; textoDaExecucao: string },
    sucesso: Resultado,
): Resultado {
    const { executado, textoDaExecucao } = execucao;
    if (fila.status === 'incerto') {
        console.error(`${LOG} ${idSolicitacao}: fila incerta, sem planilha (sentToAPI=${executado}) — ${fila.motivo}`);
        return {
            body: {
                code: 'SHEETS_ERROR',
                message: `${executado ? `${textoDaExecucao}, mas não` : 'Não'} deu para confirmar a entrada da solicitação na fila do Metabase (${fila.motivo}). `
                    + 'NÃO repita a solicitação: confira na lista de reenvios em alguns minutos ou avise o suporte.',
                sentToAPI: executado,
                reason: 'ROW_UNCERTAIN',
                idSolicitacao,
            },
            status: 200,
        };
    }
    return sucesso;
}

/**
 * O que a conferência fez, para o log (ADR-018): o pedido sem NF de venda, a NF que veio e difere da do Data Mart
 * (números de NF não são dado pessoal), o motivo do valor em branco e o que ficou sem conferir.
 */
function logarConferencia(idSolicitacao: string, pedido: string, conferido: ConferenciaDoReenvio): void {
    if (conferido.semNf) {
        console.log(`${LOG} ${idSolicitacao}: o pedido ${pedido} não tem NF de venda — registrado assim mesmo, com a nota nas observações`);
    }
    if (conferido.nfDivergente) {
        console.warn(`${LOG} ${idSolicitacao}: a NF que veio (${conferido.nfDivergente.digitada}) difere da do Data Mart `
            + `(${conferido.nfDivergente.doDataMart}) no pedido ${pedido} — vale a do Data Mart`);
    }
    if (conferido.valorEmBranco) {
        console.log(`${LOG} ${idSolicitacao}: valor da NF de reenvio em branco (${pedido}) — ${conferido.valorEmBranco}`);
    }
    if (conferido.naoConferidos.length > 0) {
        console.warn(`${LOG} ${idSolicitacao}: sem conferência no Data Mart (${conferido.naoConferidos.join(', ')}) no pedido `
            + `${pedido} — vale o que veio, com a nota nas observações`);
    }
}

/**
 * Teste local: com `COSMOS_RESEND_SIMULADO=true` o `POST /resend` nunca sai. Ignorado na produção da Vercel,
 * onde simular seria afirmar uma remessa que não existe.
 */
function cosmosSimulado(): boolean {
    if (process.env.COSMOS_RESEND_SIMULADO !== 'true') return false;
    if (process.env.VERCEL_ENV === 'production') {
        console.warn(`${LOG} COSMOS_RESEND_SIMULADO ignorado na produção`);
        return false;
    }
    return true;
}

/** Entre as perguntas da confirmação: a busca leva até 8 s com o Cosmos lento, e o reenvio sai de 10 a 50 s depois. */
const INTERVALO_DA_CONFIRMACAO_MS = 4_000;

/**
 * `null` = o Cosmos criou o reenvio. Qualquer outra coisa = não criou, ou não dá para saber: a `resposta` de sempre e o
 * `sem`, o que a linha diz quando a solicitação é registrada sem execução. Com a `confirmacao`, o POST sem resposta
 * pergunta ao Cosmos até `ate` se o reenvio apareceu.
 */
async function executarNoCosmos(
    brand: SupportedBrand,
    data: ResendSubmissionData,
    token: string | undefined,
    prazo: number,
    idSolicitacao: string,
    confirmacao: { ate: number; desde: number } | null = null,
): Promise<{ resposta: FalhaCosmos; sem: SemExecucao } | null> {
    const corpo = buildCosmosResendBody(data);
    const baseUrl = process.env.COSMOS_API_URL;
    if (!corpo || !data.cosmosId || !token || !baseUrl) {
        // O n8n chamava assim mesmo (`Bearer undefined`, `/orders//resend`) e recebia um 4xx. Aqui nem sai.
        console.error(`${LOG} ${idSolicitacao}: automação pedida sem o necessário`, {
            apiData: Boolean(corpo), cosmosId: Boolean(data.cosmosId), token: Boolean(token), COSMOS_API_URL: Boolean(baseUrl),
        });
        return {
            resposta: { code: 'API_ERROR', message: 'Os dados da automação estão incompletos — o reenvio não foi enviado ao Cosmos.' },
            sem: { desfecho: 'nao_realizado', status: 'Reenvio não realizado (dados da automação incompletos)', proximoPasso: ENVIE_DE_NOVO },
        };
    }

    // O telefone e o endereço que o ERP do Cosmos exige (2026-12-15): sem eles, o reenvio nasceria travado, sem NF.
    const falta = dadoDeEntregaQueFalta(corpo);
    if (falta) {
        console.warn(`${LOG} ${idSolicitacao}: falta ${falta} — o reenvio não foi enviado ao Cosmos`);
        const oQueFazer = `Falta ${falta}: o Cosmos criaria o reenvio, mas o ERP dele o recusaria sem isso (ficaria travado, sem NF). `
            + 'Preencha e envie de novo.';
        return {
            resposta: { code: 'API_ERROR', message: `${oQueFazer} Nenhum reenvio foi criado.` },
            sem: { desfecho: 'nao_realizado', status: `Reenvio não realizado (falta ${falta})`, proximoPasso: oQueFazer },
        };
    }

    const janela = prazo - Date.now();
    if (janela <= 0) {
        return {
            resposta: { code: 'API_ERROR', message: 'O tempo acabou antes de chamar o Cosmos — o reenvio não foi enviado.' },
            sem: { desfecho: 'nao_realizado', status: 'Reenvio não realizado (erro de comunicação com o Cosmos)', proximoPasso: ENVIE_DE_NOVO },
        };
    }

    const envio = await enviarAoCosmos(brand, data.cosmosId, corpo, token, janela, idSolicitacao);
    if (envio.tipo === 'criado') return null;
    if (envio.tipo === 'recusado') {
        // O código HTTP vai no status; o texto do Cosmos, nos comentários. O `OUT_OF_STOCK` nunca chega aqui como
        // registro sem execução: ou espera o saldo, ou volta sem registro.
        return {
            resposta: envio.falha,
            sem: {
                desfecho: 'nao_realizado',
                status: `Reenvio não realizado (Cosmos recusou: HTTP ${envio.httpStatus})`,
                proximoPasso: `${envio.falha.message} Nenhum reenvio foi criado.`,
            },
        };
    }
    // Sem resposta: a requisição pode ter chegado. Não retenta (duplicaria a remessa): pergunta se o reenvio apareceu
    // (2026-12-07: o Cosmos lento criava o reenvio depois, e a linha ficava "a conferir") e, sem ele, avisa no texto.
    if (confirmacao) {
        const visto = await reenvioNoCosmosDesde(brand, data.numeroPedido, token, confirmacao.desde, confirmacao.ate, {
            intervaloMs: INTERVALO_DA_CONFIRMACAO_MS,
        });
        if (visto.tipo === 'existe') {
            console.log(`${LOG} ${idSolicitacao}: o Cosmos criou o reenvio ${visto.externalId} depois do POST sem resposta`);
            return null;
        }
        console.warn(`${LOG} ${idSolicitacao}: a confirmação não achou o reenvio (${visto.tipo === 'indefinido' ? visto.motivo : 'nenhum'})`);
    }
    return {
        resposta: {
            code: 'API_ERROR',
            message: 'O Cosmos não respondeu — o reenvio PODE ter sido criado. Confira no Cosmos antes de repetir.',
        },
        sem: A_CONFERIR_NO_COSMOS,
    };
}

export type EnvioAoCosmos =
    | { tipo: 'criado' }
    | { tipo: 'recusado'; httpStatus: number; falha: FalhaCosmos }
    /** A requisição pode ter chegado: quem chama confere no Cosmos antes de repetir */
    | { tipo: 'sem_resposta' };

/**
 * O `POST /resend`, uma vez só (nunca retentado: um timeout depois de o Cosmos criar o pedido virava um 2º reenvio). A
 * tela, o bot e o cron da espera de saldo (`api/esperaDeSaldo.ts`) passam por aqui. Nunca lança.
 */
export async function enviarAoCosmos(
    brand: SupportedBrand,
    cosmosId: string,
    corpo: CosmosResendBody,
    token: string,
    janelaMs: number,
    idSolicitacao: string,
): Promise<EnvioAoCosmos> {
    const baseUrl = process.env.COSMOS_API_URL;
    if (!baseUrl) return { tipo: 'recusado', httpStatus: 0, falha: { code: 'API_ERROR', message: 'Sem a COSMOS_API_URL: o reenvio não foi enviado ao Cosmos.' } };
    const url = `${baseUrl}/organizations/${BRAND_TO_ORG_ID[brand]}/orders/${encodeURIComponent(cosmosId)}/resend`;
    if (cosmosSimulado()) {
        // Só o que confere a remessa (transportadora, itens, valores). Nome, telefone e endereço ficam fora do log.
        console.warn(`${LOG} ${idSolicitacao}: SIMULADO — POST ${url} NÃO enviado (tratado como aceito)`, {
            carrier_id: corpo.order.carrier_id,
            service_name: corpo.order.shipping_address.service_name,
            products: corpo.order.products,
            shipping_cost: corpo.order.shipping_cost,
            discount_amount: corpo.order.discount_amount,
        });
        return { tipo: 'criado' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), janelaMs);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                accept: 'application/json',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(corpo),
            signal: controller.signal,
        });

        if (res.ok) {
            // 2xx basta: o corpo não é usado, e lê-lo só abriria espaço para um timeout DEPOIS do sucesso.
            await res.body?.cancel().catch(() => { });
            console.log(`${LOG} ${idSolicitacao}: reenvio criado no Cosmos (pedido ${cosmosId})`);
            return { tipo: 'criado' };
        }

        const falha = interpretarErroCosmos(res.status, await res.json().catch(() => null));
        console.warn(`${LOG} ${idSolicitacao}: Cosmos recusou (HTTP ${res.status}) — ${falha.message}`);
        return { tipo: 'recusado', httpStatus: res.status, falha };
    } catch (erro) {
        console.error(`${LOG} ${idSolicitacao}: Cosmos sem resposta:`, erro);
        return { tipo: 'sem_resposta' };
    } finally {
        clearTimeout(timer);
    }
}
