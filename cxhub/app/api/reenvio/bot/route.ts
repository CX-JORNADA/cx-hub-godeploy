import { after, NextRequest, NextResponse } from '../../../../../api/next-server';
import { checarOutroTipo, pedeChecagemCruzada, pedeEsperaDeSaldo, pedeRetentarSemCobertura, pedeTravaChargeback } from '../../../../../api/checagemCruzada';
import { emailDeQuemChama } from '../../../../../api/quemChama';
import { anotarSaude } from '../../../../../api/saude/registro';
import type { NormalizedOrder } from '../../../../shared/types/index';
import { modoDaCotacao, ondeCotou, precoEPrazo, type DecisaoDaCotacao, type ModoDaCotacao } from '../../../../shared/lib/cotacao/cotacao';
import { linhaDoServicoDesativado, servicoDesativado } from '../../../../shared/lib/servicosDesativados';
import { cotarReenvio, PRAZO_DA_COTACAO_MS, type CotacaoDoReenvio, type PedidoParaCotar } from '../../../../shared/lib/cotacao/cotacaoServer';
import {
    aplicarTroca,
    desativadaNaApice,
    lerEscolha,
    linhaDaCotacao,
    pedidoDaApiceParaCotar,
    pedidoParaCotar,
    podeUsarNaApice,
    podeUsarNoMapa,
    previaDaCotacao,
    semCobertura,
    trocarNaApice,
    type EscolhaDaTransportadora,
} from '../../../../modules/reenvios/actions/cotacaoDoBot';
import { idDaShopify } from '../../../../modules/reenvios/actions/reenvioNoBling';
import type { MarcaCxHub, ResendSubmissionData, SheetsAppendResponse, SupportedBrand } from '../../../../modules/reenvios/types/index';
import type { MarcaSemCosmos } from '../../../../shared/lib/constants';
import type { ModoDaTrava } from '../../../../shared/lib/datamart/chargebackServer';
import { ehMarcaSemCosmos } from '../../../../shared/lib/constants';
import { adaptBotPayload, type BotResendPayload } from '../../../../modules/reenvios/actions/adaptBotPayload';
import { isCepValido } from '../../../../shared/lib/format';
import { postResendWebhook } from '../../../../modules/reenvios/actions/postResendWebhook';
import { JANELA_ROTA_DADOS_MS, marcasDoBot } from '../../../../modules/reenvios/actions/marcasDoBot';
import { buildBotResendData, stripAutomation } from '../../../../modules/reenvios/actions/buildBotResendData';
import { resolvePartialReshipment } from '../../../../modules/reenvios/actions/resolvePartialReshipment';
import { JANELA_FILA_MS } from '../../../../shared/lib/fila/index';
import { FOLGA_HANDLER_MS } from '../../../../shared/lib/backendDireto';
import { JANELA_PLANILHA_MS } from '../../../../shared/lib/sheets/gravarLinha';
import { getCosmosServiceToken, fetchNormalizedCosmosOrder } from '../../../../shared/lib/cosmos/server';
import { adaptShopifyOrder } from '../../../../shared/lib/shopify/index';
import { buscarPedidoNoGatewayOuNoDataMart } from '../../../../shared/lib/shopify/buscarPedidoNoGatewayOuNoDataMart';
import { sendAlert, deveAvisar, ALERT_TIMEOUT_MS, type AlertContext, type AlertReason } from '../../../../shared/lib/alerts/index';

/**
 * Endpoint de reenvio para o bot de atendimento (Typebot).
 *
 * Aceita o payload aninhado em inglês que o bot já monta, **busca o pedido real no Cosmos pelo
 * servidor**, monta o reenvio completo (`buildBotResendData`) e delega ao MESMO transporte do submit da
 * UI (`postResendWebhook`). Quando tudo confere, a linha sai com os campos de automação preenchidos e o
 * `processResend` executa o reenvio no ERP — o INV-03 (que proibia isso por construção) foi **revogado**
 * explicitamente nesta fatia, e no lugar dele ficaram as guardas abaixo.
 *
 * As marcas aceitas são as que a rota dados lista para o reenvio (ADR-015, `marcasDoBot`). As marcas sem Cosmos
 * (Ápice, Yenzah, Denavita, Gobeaute) seguem outro caminho, sem nenhuma chamada ao Cosmos (INV-07): o pedido vem da
 * Shopify pelo gateway e a solicitação só é registrada (`registrarMarcaSemCosmos`).
 *
 * **Régua única das guardas (INV-05): toda dúvida degrada para REGISTRO** — a linha é gravada sem
 * automação, com o motivo na resposta. Nunca "executa mesmo assim", e nunca perde a solicitação num
 * 500: quem chama é um bot, e para ele a solicitação sumir é indistinguível de nunca ter existido.
 *
 * Modo de teste (`"testMode": true`) percorre o caminho INTEIRO (RF-29) — um ensaio mais curto que a
 * produção não testaria o que importa. Quem impede o Cosmos ali é o `processResend` (`testMode` não chama o
 * ERP), com a guarda do INV-02 por cima. Ver docs/qa-reenvio-bot.md.
 */
const BOT_SECRET_HEADER = 'x-bot-secret';

/**
 * Uma reprovação de guarda, agora com classificação legível por máquina (ADR-005).
 *
 * O `motivo` continua sendo a frase em português que a resposta sempre teve; o `reason` é o que o bot
 * ramifica e o que decide se o caso chega ao canal do Slack. Os dois juntos porque servem
 * públicos diferentes — pessoa e máquina — e separá-los em dois caminhos os faria divergir.
 */
interface Reprovacao {
    reason: AlertReason;
    motivo: string;
    /** Detalhe técnico que torna o aviso acionável (erro do ERP, nome da transportadora, SKU). */
    detalhe?: string;
    /** O que o código tentou antes de desistir — só existe onde houve contorno (ADR-005 §1). */
    tentativas?: string;
}

/**
 * Envia o aviso **sem jamais** deixar o desfecho da solicitação depender dele (ADR-005 §4).
 *
 * O `sendAlert` já promete não lançar; este `catch` é redundante de propósito e tem teste próprio. A
 * redundância é barata e o que ela protege não é: um `throw` vazando daqui cairia no catch geral da
 * rota e transformaria "avisamos que degradou" em "perdemos a solicitação num 500".
 */
async function avisar(ctx: AlertContext): Promise<void> {
    try {
        // Consulta o predicado CANÔNICO (não uma segunda régua): falha de dado da cliente volta ao bot
        // pelo `reason` e não chega ao grupo. Sair aqui, e não só dentro do transporte, é o que garante
        // que nenhum trabalho — nem uma chamada de rede — é gasto com o que não deve ser avisado.
        //
        // DENTRO do `try` de propósito: era o único ponto do caminho do aviso que podia lançar para fora
        // do guarda-chuva do INV-06 (um `reason` fora do mapa faria o acesso à política explodir).
        if (!deveAvisar(ctx.reason)) {
            return;
        }

        await sendAlert(ctx);
    } catch (error) {
        console.error('[Reenvio Bot API] Falha ao avisar (ignorada de propósito):', error);
    }
}

/**
 * Teto de execução do handler. Existe junto do orçamento agregado do `cosmos/server.ts`: aquele garante
 * que a busca no ERP termina com tempo de sobra para GRAVAR a linha; este limita o pior caso total. A
 * ordem importa — se a plataforma matar o processo, nenhum `catch` roda e a solicitação se perde em
 * silêncio, que é o único desfecho que esta rota não pode ter.
 *
 * A postagem entrega o caso à fila do Metabase (até `JANELA_FILA_MS`, ADR-012) e depois grava a linha na planilha
 * (ADR-010); o orçamento abaixo desconta as duas janelas, e a consulta à rota dados que vem antes de tudo
 * (`JANELA_ROTA_DADOS_MS`, ADR-015).
 *
 * O prazo da fila começa quando a entrega começa (o padrão do `processResend`), nunca aqui (2026-12-22): fixado antes da
 * postagem, os 16 s venciam enquanto o Bling criava o reenvio, e o caso ficava sem registro.
 */
export const maxDuration = 150;

/** Piso do orçamento da fase Cosmos: abaixo disso a busca não tem chance e degradar já é o certo. */
const MIN_ORCAMENTO_COSMOS_MS = 8_000;

/** Quanto o handler pode gastar: o `maxDuration` inteiro. */
const ORCAMENTO_DO_HANDLER_MS = maxDuration * 1_000;

/**
 * Orçamento da fase Cosmos (signin + busca do pedido), **derivado do que precisa sobrar depois dela**.
 *
 * Número solto aqui não serve: o custo do que vem depois é governado pela env `TIMEOUT`, então um teto fixo
 * seria invalidado em silêncio pelo primeiro ambiente que a mudasse. O que tem que caber depois do Cosmos é
 * **duas** postagens — a segunda é a repostagem que garante a linha quando o ERP recusa (T6, ADR-005
 * §2) — mais as janelas da fila e da planilha (ADR-012 e ADR-010), o aviso e a folga. Essa segunda postagem
 * é justamente o que era cortado quando a plataforma matava o handler, e ela é a garantia inteira desta rota.
 */
function orcamentoFaseCosmos(): number {
    const timeoutWebhook = parseInt(process.env.TIMEOUT || '', 10) || 10_000;
    const reserva = 2 * timeoutWebhook + JANELA_ROTA_DADOS_MS + JANELA_FILA_MS + JANELA_PLANILHA_MS + ALERT_TIMEOUT_MS + FOLGA_HANDLER_MS;
    const disponivel = ORCAMENTO_DO_HANDLER_MS - reserva;
    if (disponivel < MIN_ORCAMENTO_COSMOS_MS) {
        // O `Math.max` abaixo é **piso, não teto**: sozinho ele absorveria este estouro em silêncio, e o
        // pior caso voltaria a passar do `maxDuration` — que é como a plataforma mata o handler antes da
        // repostagem que garante a linha. Encurtar de verdade exigiria mexer no `TIMEOUT`, que é
        // compartilhado com o fluxo da tela; o que cabe aqui é **não deixar passar calado**.
        const tetoTimeout = Math.floor(
            (ORCAMENTO_DO_HANDLER_MS - JANELA_ROTA_DADOS_MS - JANELA_FILA_MS - JANELA_PLANILHA_MS - ALERT_TIMEOUT_MS - FOLGA_HANDLER_MS - MIN_ORCAMENTO_COSMOS_MS) / 2
        );
        console.warn(
            `[Reenvio Bot API] Orçamento insuficiente: a reserva de ${reserva}ms (2× TIMEOUT=${timeoutWebhook}ms `
            + `+ rota dados + fila + planilha + aviso + folga) não cabe no maxDuration de ${ORCAMENTO_DO_HANDLER_MS / 1_000}s. A fase Cosmos cai no piso de `
            + `${MIN_ORCAMENTO_COSMOS_MS}ms e o pior caso pode estourar a execução, perdendo a solicitação. `
            + `Reduza TIMEOUT para ${tetoTimeout}ms ou menos.`
        );
    }
    return Math.max(MIN_ORCAMENTO_COSMOS_MS, disponivel);
}

/**
 * Janela que ESTA rota concede a cada postagem — o outro lado da mesma conta do
 * `orcamentoFaseCosmos`.
 *
 * O `postResendWebhook` lê a env `TIMEOUT` por conta própria, e essa env é **compartilhada com o fluxo da
 * tela**: subi-la para o agente esperar mais empurrava o pior caso do bot para além do `maxDuration`, e o
 * que a plataforma cortava era justamente a repostagem que garante a linha. Enquanto o teto era só um
 * `console.warn`, a proteção dependia de alguém ler o log (OQ-12).
 *
 * Aqui o bot passa a declarar o **seu** teto: o menor entre a env e o que cabe em duas postagens dentro do
 * `maxDuration`. A tela não passa nada e segue com a env — cada porta com a restrição que é a dela.
 */
function tetoWebhookBot(): number {
    const timeoutEnv = parseInt(process.env.TIMEOUT || '', 10) || 10_000;
    const cabeNoHandler = Math.floor(
        (ORCAMENTO_DO_HANDLER_MS - JANELA_ROTA_DADOS_MS - JANELA_FILA_MS - JANELA_PLANILHA_MS - ALERT_TIMEOUT_MS - FOLGA_HANDLER_MS - MIN_ORCAMENTO_COSMOS_MS) / 2
    );
    return Math.min(timeoutEnv, cabeNoHandler);
}

/**
 * Interruptores de emergência (G8) — avaliados ANTES de qualquer I/O no ERP, de propósito: quando se
 * desliga a automação porque o Cosmos está em sofrimento, um interruptor que ainda martela o Cosmos não
 * alivia nada. `null` = pode seguir.
 */
function interruptorDesligado(body: unknown): Reprovacao | null {
    if ((process.env.BOT_RESEND_EXECUTE || '').trim().toLowerCase() === 'off') {
        return {
            reason: 'AUTOMATION_OFF',
            motivo: 'Automação de reenvio desligada no ambiente (BOT_RESEND_EXECUTE=off)',
        };
    }
    if ((body as { executeResend?: unknown } | null)?.executeResend === false) {
        return {
            reason: 'AUTOMATION_OFF',
            motivo: 'Automação desligada nesta requisição ("executeResend": false)',
        };
    }
    return null;
}

/**
 * Compara o segredo em tempo constante *para segredos do mesmo tamanho* — é o que impede descobrir
 * o valor byte a byte. Tamanhos diferentes saem antes, e o custo do ramo depende do tamanho RECEBIDO,
 * não do esperado: não vira oráculo do tamanho do segredo. Só com APIs da web (o Worker não tem o
 * `timingSafeEqual` do `node:crypto` nem `Buffer`).
 */
function secretMatches(received: string, expected: string): boolean {
    const a = new TextEncoder().encode(received);
    const b = new TextEncoder().encode(expected);
    if (a.length !== b.length) {
        bytesIguais(a, a);
        return false;
    }
    return bytesIguais(a, b);
}

/** Percorre todos os bytes, sem sair no primeiro diferente. */
function bytesIguais(a: Uint8Array, b: Uint8Array): boolean {
    let diferenca = 0;
    for (let i = 0; i < a.length; i++) diferenca |= a[i] ^ b[i];
    return diferenca === 0;
}

/**
 * Os campos que a tela exige do agente ao trocar endereço (`validateSteps.ts:66-85`) — complemento é o
 * único opcional. A porta do bot usa a MESMA régua de propósito: validar só o CEP a deixaria mais
 * permissiva que a do humano, e o endereço novo é a única parte do reenvio que ninguém confere depois.
 */
const CAMPOS_ENDERECO_NOVO = [
    { key: 'street', rotulo: 'logradouro' },
    { key: 'number', rotulo: 'número' },
    { key: 'district', rotulo: 'bairro' },
    { key: 'city', rotulo: 'cidade' },
    { key: 'state', rotulo: 'estado' },
    { key: 'postalCode', rotulo: 'CEP' },
] as const;

/**
 * G5b — endereço novo (RF-32). `null` = pode seguir.
 *
 * Campo ausente e CEP ilegível têm motivos **distintos** de propósito: a operação precisa separar "o bot
 * não coletou o dado" de "coletou e está ilegível" — são conversas diferentes com a cliente. Só age
 * quando o bot pediu troca de endereço; sem troca, o endereço é o do pedido e já foi validado pelo ERP.
 */
function avaliarEnderecoNovo(botPayload: unknown): Reprovacao | null {
    const addressChange = (botPayload as BotResendPayload | null)?.addressChange;
    if (addressChange?.enabled !== true) return null;

    const address = addressChange.address ?? {};
    const ausentes = CAMPOS_ENDERECO_NOVO
        .filter(({ key }) => !String(address[key] ?? '').trim())
        .map(({ rotulo }) => rotulo);

    if (ausentes.length > 0) {
        return {
            reason: 'NEW_ADDRESS_INCOMPLETE',
            motivo: `Endereço novo incompleto — campo(s) ausente(s): ${ausentes.join(', ')} — registrado sem automação`,
        };
    }

    // Bem-formado ≠ correto: 8 dígitos que não casam com faixa de roteamento fazem o Cosmos salvar o
    // reenvio sem CD e sem ERP, em silêncio (Confluence §13.7). Descartar isso exigiria consulta externa,
    // recusada por decisão de escopo — o que dá para barrar aqui é o ilegível.
    if (!isCepValido(address.postalCode)) {
        return {
            reason: 'NEW_ADDRESS_CEP_INVALID',
            motivo: `CEP do endereço novo malformado ("${String(address.postalCode ?? '')}") — registrado sem automação`,
        };
    }

    return null;
}

/**
 * As guardas que substituem o olho humano — o que antes era a revisão de um agente de CX antes de
 * clicar. Devolve o **motivo da reprovação** (string) ou `null` quando o reenvio pode executar.
 *
 * A ordem é do mais barato e mais explícito para o mais derivado: interruptor → elegibilidade →
 * integridade do que iria ao ERP. Nenhuma delas prova que o pedido *merece* reenvio — isso quem apura é
 * o fluxo do bot, antes de chamar.
 *
 * **Não há guarda de VALOR** (o antigo G6 / RF-25 e RF-26, revogadas): quem decide o mérito é o Typebot,
 * e esta rota é executora — a mesma régua do fluxo manual, que nunca teve teto. Ver OQ-05.
 */
function avaliarGuardas(input: {
    submissionData: ResendSubmissionData;
    shouldSend: boolean;
    motivo?: string;
    reason?: AlertReason;
    botPayload: unknown;
}): Reprovacao | null {
    const { submissionData, shouldSend, motivo, reason, botPayload } = input;

    // G3/G4 — elegibilidade (`shouldSendToAPI`) e transportadora resolvida (mapa da marca ou o id que o
    // pedido trouxe do Cosmos). O `reason` vem do builder quando ele sabe classificar (transportadora);
    // as demais reprovações do `shouldSendToAPI` são todas de elegibilidade.
    if (!shouldSend) {
        return {
            reason: reason || 'NOT_ELIGIBLE',
            motivo: motivo || 'Pedido não elegível à automação de reenvio',
        };
    }

    // G5b antes da integridade genérica: um CEP ausente também tropeçaria no `!postal_code` abaixo, e o
    // motivo genérico ("Endereço de entrega sem CEP") esconderia QUAL campo o bot deixou de coletar.
    const problemaEndereco = avaliarEnderecoNovo(botPayload);
    if (problemaEndereco) {
        return problemaEndereco;
    }

    // G5 — integridade do corpo que iria ao Cosmos. `carrierId` ausente ou `product_id: 0` fariam o ERP
    // receber uma remessa inválida; CEP vazio faria despachar sem endereço de entrega (é o caso da troca
    // de endereço pelo bot, cujo payload não carrega CEP).
    const apiData = submissionData.apiData;
    if (!apiData) {
        return {
            reason: 'AUTOMATION_DATA_MISSING',
            motivo: 'Dados de automação não foram montados a partir do pedido — registrado sem automação',
        };
    }
    if (!apiData.carrierId) {
        return {
            reason: 'CARRIER_ID_MISSING',
            motivo: 'Transportadora sem ID no Cosmos (carrierId ausente) — registrado sem automação',
            detalhe: apiData.carrierServiceName || undefined,
        };
    }
    if (!apiData.resendProducts || apiData.resendProducts.length === 0) {
        return {
            reason: 'NO_RESEND_ITEMS',
            motivo: 'Nenhum item para reenviar foi resolvido no pedido — registrado sem automação',
        };
    }
    if (apiData.resendProducts.some((item) => !item.product_id)) {
        return {
            reason: 'PRODUCT_ID_MISSING',
            motivo: 'Item do reenvio sem ID de produto no Cosmos (product_id 0) — registrado sem automação',
            detalhe: submissionData.produtoReenviar || undefined,
        };
    }
    if (!apiData.shippingAddress?.postal_code) {
        return {
            reason: 'ORDER_ADDRESS_NO_CEP',
            motivo: 'Endereço de entrega sem CEP — registrado sem automação',
        };
    }

    return null;
}

/**
 * Carimba na linha o PORQUÊ da degradação (ADR-005 §2 · RF-38).
 *
 * Sem isto a linha chega à planilha **muda**: sem automação e sem pista nenhuma da causa. E a outra metade
 * — o aviso no Slack — é falha **aberta** por desenho (INV-06: sem `SLACK_ALERT_WEBHOOK_URL` nenhum aviso
 * sai). Quem trata a fila à mão precisa da causa **na linha**, que é o artefato que sempre existe.
 *
 * O comentário que o bot mandou é **preservado**: a causa é anexada, nunca sobrescreve — ele é o relato da
 * cliente, e trocá-lo por texto de máquina perderia o que a atendente escreveu.
 */
function anotarCausa(data: ResendSubmissionData, reprovacao: Reprovacao): ResendSubmissionData {
    const causa = [reprovacao.motivo, reprovacao.detalhe].filter(Boolean).join(' — ');
    return {
        ...data,
        comentarios: [data.comentarios, `[CXHub] ${causa}`].filter(Boolean).join(' | '),
    };
}

/** A trava do chargeback barrou (ou, no modo estrito, não deu para conferir): nada foi gravado. */
const recusadoPelaTrava = (code: SheetsAppendResponse['code']): boolean => code === 'CHARGEBACK_EXISTS' || code === 'CHARGEBACK_NOT_CHECKED';

/**
 * O desfecho de toda guarda reprovada: a linha É gravada, sem automação e sem `apiData`, com o motivo
 * na resposta E na própria linha. Nenhum token de ERP acompanha o envelope — no caminho de registro não há
 * o que autenticar.
 */
async function postarSemAutomacao(input: {
    brand: MarcaCxHub;
    data: ResendSubmissionData;
    testMode?: boolean;
    travaChargeback?: ModoDaTrava;
    reprovacao: Reprovacao;
    requestId: string;
    /** A decisão da cotação que levou ao registro sem automação. */
    cotacao?: Record<string, unknown>;
}): Promise<NextResponse<SheetsAppendResponse>> {
    const { brand, data, testMode, travaChargeback, reprovacao, requestId, cotacao } = input;
    console.warn('[Reenvio Bot API] Degradando para registro sem automação:', reprovacao.motivo);

    const enviado = stripAutomation(anotarCausa(data, reprovacao));
    const { body: result, status } = await postResendWebhook({
        brand,
        data: enviado,
        testMode,
        travaChargeback,
        timeoutMs: tetoWebhookBot(),
        // O `requestId` é o id do caso: casa o caso da fila com o card do Chat e o log da Vercel.
        idSolicitacao: requestId,
        // Na Denavita, na Gobeaute e na BN Cachos, o registro sem automação também não vai ao Bling (INV-05): a operação faz.
        foraDoBling: 'o bot não confirmou o pedido na Shopify',
    });
    // Pedido com chargeback (a trava, 2026-12-04): nada foi gravado, e a recusa responde sozinha — prefixar a causa da
    // degradação ("registrado com o que o bot informou") a contradiria. É dado do pedido, não sistema quebrado: sem aviso.
    // O pedido sem NF de venda (`ORDER_NOT_INVOICED`) também respondia aqui até 2026-12-17; agora é registrado.
    if (recusadoPelaTrava(result.code)) return NextResponse.json(result, { status });
    // Precedência do transporte: se a linha ficou INCERTA, isso importa mais do que a guarda que
    // degradou — "não sabemos se registrou" pede outra ação que "registrou sem automação".
    const reason = result.reason ?? reprovacao.reason;

    // O aviso vem DEPOIS da gravação, sempre. Ordem, não estilo: a linha é a garantia; o aviso é
    // observabilidade. Invertê-los faria um Chat lento atrasar o que protege a solicitação.
    await avisar({
        // A planilha que falhou já foi avisada por quem a gravou (com o id do caso): aqui avisa-se a guarda.
        reason: result.reason === 'SHEET_WRITE_FAILED' ? reprovacao.reason : reason,
        motivo: reprovacao.motivo,
        requestId,
        brand,
        numeroPedido: data.numeroPedido || undefined,
        cosmosId: data.cosmosId || undefined,
        idAtendimento: data.idAtendimento || undefined,
        testMode: testMode === true,
        detalhe: reprovacao.detalhe,
        tentativas: reprovacao.tentativas,
    });

    return NextResponse.json(
        { ...result, message: [reprovacao.motivo, result.message].filter(Boolean).join(' — '), reason, ...(cotacao ? { cotacao } : {}) },
        { status }
    );
}

// ─── A cotação do frete (2026-12-08, decisão deste app; pela API de cotação do site desde 2026-12-10) ──────
// Antes de o reenvio ir ao Cosmos, a transportadora é cotada para o CEP de entrega na API de cotação do site da Gobeaute,
// a do checkout (regras em `shared/lib/cotacao/cotacao.ts`; até 10/12 era a Intelipost). O secret `COTACAO_NO_BOT`
// decide o que acontece com a decisão:
// - `desligado` (ou ausente): nada muda, nenhuma chamada;
// - `simular`: cota depois da resposta (o bot não espera) e só registra no log o que faria; no modo de teste, cota antes e
//   devolve a decisão, sem aplicar;
// - `ligado`: cota antes do Cosmos e aplica: a original dos Correios fica sem cotar; a original que o site trouxe ⇒
//   segue; fora da resposta ⇒ troca pela de menor preço do site, com a anotação; nenhuma ⇒ registro sem automação
//   (`CARRIER_NO_COVERAGE`) ou, com `retryNoCoverage: true` no corpo, `CARRIER_NO_COVERAGE` sem gravar nada; o site sem
//   resposta ⇒ 424 `CARRIER_QUOTE_UNAVAILABLE`, sem gravar nada.
// A original de um serviço desativado (`shared/lib/servicosDesativados.ts`, 2026-12-08: a DiasLog SP) vai à troca e nunca
// é escolhida. Sem a cotação ligada, o `processResend` a barra na porta do Cosmos.
// Quando a cotação roda antes da resposta (`ligado`, ou o modo de teste), a decisão volta no `cotacao` da resposta (e, no
// modo de teste, também no `apiPreview.cotacao`), sem o CEP e sem a chave (pedido do extravios-gobeaute, 08/12).
//
// Desde 2026-12-28, a Intelipost e o site são perguntados juntos: a original fica se uma das duas a trouxe, e a troca é
// pelo menor custo da Intelipost. `reshipment.carrier.fixa` nunca troca (sem cobertura, `CARRIER_NO_COVERAGE` sem gravar
// nada) e `carrier.vetadas` nunca são a troca.

/** O teto da cotação em segundo plano: o Worker segura o `waitUntil` até ~30 s depois da resposta. */
const PRAZO_EM_SEGUNDO_PLANO_MS = 25_000;

/** Para onde o reenvio da original desativada foi, na linha `[Serviço desativado]` do log. */
function destinoDaCotacao(d: DecisaoDaCotacao): string {
    if (d.tipo === 'troca') return `troca por ${d.nova.nome}${precoEPrazo(d.nova) ? ` (${precoEPrazo(d.nova)})` : ''} (cotação)`;
    if (d.tipo === 'nenhuma_atende' && d.fixa) return 'a pedida é fixa: nada gravado (cotação)';
    if (d.tipo === 'nenhuma_atende') return 'nenhuma atende o CEP: registro sem automação (cotação)';
    if (d.tipo === 'sem_resposta') return 'cotação sem resposta: 424, nada gravado';
    return 'segue com a original (cotação)';
}

interface CotacaoNoBot {
    cotacao: CotacaoDoReenvio;
    modo: ModoDaCotacao;
    /** A decisão na resposta (`cotacao`, e no `apiPreview.cotacao` do modo de teste): sem o CEP e sem a chave. */
    previa: Record<string, unknown>;
}

/**
 * Roda a cotação conforme o `COTACAO_NO_BOT`, com o log de uma linha e a saúde (`cotacao_bot`, fora do modo de teste).
 * null: desligada, sem `apiData` para cotar, ou rodando em segundo plano (simular fora do teste). Nunca lança: a cotação
 * devolve "sem resposta" no lugar do erro.
 */
async function cotarNoBot(input: {
    marca: SupportedBrand | 'apice';
    montarPedido: (prazo: number) => PedidoParaCotar | null;
    podeUsar: (servico: string) => boolean;
    escolha: EscolhaDaTransportadora;
    testMode: boolean;
    /** O fim da fase Cosmos: a cotação usa o que sobrou dela, e não mexe na reserva das postagens. */
    deadline: number;
}): Promise<CotacaoNoBot | null> {
    const { marca, testMode, deadline } = input;
    const { modo, invalido } = modoDaCotacao(process.env.COTACAO_NO_BOT);
    if (invalido) console.warn(`[Reenvio Bot API] COTACAO_NO_BOT="${invalido}" não é desligado, simular nem ligado: a cotação fica desligada`);
    if (modo === 'desligado') return null;

    const emSegundoPlano = modo === 'simular' && !testMode;
    const agora = Date.now();
    const prazo = emSegundoPlano ? agora + PRAZO_EM_SEGUNDO_PLANO_MS : Math.min(agora + PRAZO_DA_COTACAO_MS, deadline);
    const montado = input.montarPedido(prazo);
    if (!montado) return null;
    const pedido: PedidoParaCotar = { ...montado, ...input.escolha };

    const rodar = async (): Promise<CotacaoDoReenvio> => {
        const cotacao = await cotarReenvio(pedido, input.podeUsar);
        console.log(`[Cotação no bot] ${linhaDaCotacao(marca, pedido.numeroPedido, pedido.destino, cotacao, modo)}`);
        if (!testMode) {
            const d = cotacao.decisao;
            const erro = d.tipo === 'sem_resposta' ? d.motivo
                : cotacao.falhaDaIntelipost !== undefined ? `a Intelipost não respondeu, valeu o site (${cotacao.falhaDaIntelipost})` : undefined;
            anotarSaude('cotacao_bot', erro === undefined ? 'ok' : 'erro', { erro, duracaoMs: cotacao.ms });
        }
        return cotacao;
    };
    if (emSegundoPlano) {
        after(rodar);
        return null;
    }
    const cotacao = await rodar();
    return { cotacao, modo, previa: previaDaCotacao(marca, cotacao, modo) };
}

/**
 * A cotação ficou sem resposta com `COTACAO_NO_BOT=ligado`: recusa **sem gravar nada** (pedido do usuário em 07/12/2026).
 * Exceção deliberada ao INV-05, como a dos itens: reenviar pela original sem saber se ela atende o CEP é o que a cotação
 * existe para evitar, e registrar sem automação jogaria na fila humana um caso que a próxima tentativa resolve. Avisa,
 * porque é sistema quebrado (o site fora, a chave recusada ou sem a chave).
 */
async function recusarSemCotacao(input: {
    motivo: string;
    requestId: string;
    brand: SupportedBrand;
    data: ResendSubmissionData;
    testMode: boolean;
    cotacao?: Record<string, unknown>;
}): Promise<NextResponse<SheetsAppendResponse>> {
    const { motivo, requestId, brand, data, testMode, cotacao } = input;
    console.warn('[Reenvio Bot API] Cotação sem resposta — reenvio recusado sem gravar:', motivo);
    await avisar({
        reason: 'CARRIER_QUOTE_UNAVAILABLE',
        motivo: `A cotação de frete da Intelipost e do site da Gobeaute ficou sem resposta — o reenvio foi recusado (424) e nada foi gravado`,
        requestId,
        brand,
        numeroPedido: data.numeroPedido || undefined,
        cosmosId: data.cosmosId || undefined,
        idAtendimento: data.idAtendimento || undefined,
        testMode,
        detalhe: motivo,
    });
    return NextResponse.json(
        {
            code: 'CARRIER_QUOTE_UNAVAILABLE',
            message: `Não foi possível cotar o frete na Intelipost nem no site da Gobeaute — nada foi registrado nem reenviado. Repetir é seguro.`,
            sentToAPI: false,
            reason: 'CARRIER_QUOTE_UNAVAILABLE',
            ...(cotacao ? { cotacao } : {}),
        },
        { status: 424 }
    );
}

/**
 * Recusa por payload inválido — o único desfecho da rota que **descarta** a solicitação de propósito
 * (RF-08/RF-17: coagir `"true"` em `true` gravaria na aba errada, então recusar é mais seguro que
 * adivinhar). Justamente por descartar, avisa: um bot mal configurado perdendo solicitação em silêncio
 * é indistinguível de um bot que nunca chamou.
 */
async function recusarPayload(mensagem: string, requestId: string): Promise<NextResponse<SheetsAppendResponse>> {
    console.warn('[Reenvio Bot API] Payload recusado:', mensagem);
    await avisar({
        reason: 'INVALID_PAYLOAD',
        motivo: `${mensagem} — a solicitação foi DESCARTADA (nenhuma linha gravada)`,
        requestId,
    });
    return NextResponse.json(
        { code: 'UNKNOWN_ERROR', message: mensagem, sentToAPI: false, reason: 'INVALID_PAYLOAD' },
        { status: 400 }
    );
}

/**
 * Recusa do reenvio PARCIAL (Portal de Cancelamento) quando os itens não conferem com o pedido.
 *
 * Exceção deliberada ao INV-05 ("toda dúvida degrada para registro"): degradar gravaria uma linha com uma
 * caixa diferente da que o portal combinou com a cliente, e quem chama tem uma pessoa na frente para
 * corrigir e reenviar. Pedido do portal: "recusar com erro claro em vez de mandar o pedido inteiro".
 */
async function recusarItens(motivo: string, requestId: string): Promise<NextResponse<SheetsAppendResponse>> {
    console.warn('[Reenvio Bot API] Reenvio parcial recusado:', motivo);
    await avisar({ reason: 'INVALID_ITEMS', motivo, requestId });
    return NextResponse.json(
        { code: 'INVALID_ITEMS', message: motivo, sentToAPI: false, reason: 'INVALID_ITEMS' },
        { status: 422 }
    );
}

/** A Ápice com a transportadora pedida desativada e quem chamou sem aceitar a troca (`carrier.fixa`, `vetadas`): nada é gravado. */
function semTrocaNaApice(resumo: string, cotacao?: Record<string, unknown>): NextResponse<SheetsAppendResponse> {
    return NextResponse.json({
        code: 'CARRIER_NO_COVERAGE',
        message: `${resumo}, e a troca não foi aceita por quem chamou — nada foi registrado`,
        sentToAPI: false,
        reason: 'CARRIER_NO_COVERAGE',
        ...(cotacao ? { cotacao } : {}),
    }, { status: 200 });
}

/**
 * Marca sem Cosmos no bot (ADR-015): o desfecho é o mesmo da tela para essas marcas — o pedido vem da Shopify pelo
 * gateway da Shopify (ou, fora dos 60 dias dele, do Data Mart: decisão deste app) e a solicitação é **só
 * registrada** (fila e planilha; a Gobeaute, só na fila). Nenhuma chamada
 * ao Cosmos (INV-07), nenhuma guarda de automação (não há o que executar) e nenhum aviso quando tudo dá certo:
 * registrar é o caminho normal dessas marcas, não uma degradação.
 *
 * A régua do bot vale igual: pedido não achado ou gateway fora ⇒ a linha é gravada com o que o bot mandou (INV-05), e
 * o reenvio parcial com item que não confere é recusado, como nas marcas do Cosmos.
 */
async function registrarMarcaSemCosmos(input: {
    marca: MarcaSemCosmos;
    data: ResendSubmissionData;
    body: unknown;
    testMode?: boolean;
    travaChargeback?: ModoDaTrava;
    parcial: boolean;
    escolha: EscolhaDaTransportadora;
    requestId: string;
    /** O e-mail de quem chama (o dono da `gdk_`), para o reenvio no Bling da Denavita, da Gobeaute e da BN Cachos */
    emNomeDe?: string;
}): Promise<NextResponse<SheetsAppendResponse>> {
    const { marca, body, testMode, travaChargeback, parcial, escolha, requestId } = input;
    // O que os registros sem o pedido gravam. Sem ele não há CEP para cotar: a desativada da Ápice vai à reserva.
    const desativadaNoBot = marca === 'apice' ? desativadaNaApice(input.data) : null;
    const data = desativadaNoBot ? trocarNaApice(input.data, desativadaNoBot, null, escolha) : input.data;
    if (!data) return semTrocaNaApice(desativadaNoBot?.resumo ?? '');

    // A busca (no gateway e, sem o pedido, no Data Mart) ocupa o lugar da fase Cosmos no orçamento do handler: o mesmo
    // prazo, o mesmo teto.
    const prazo = Date.now() + orcamentoFaseCosmos();
    const timeoutPorConsulta = parseInt(process.env.TIMEOUT || '', 10) || 10_000;
    const busca = data.numeroPedido
        ? await buscarPedidoNoGatewayOuNoDataMart(marca, data.numeroPedido, timeoutPorConsulta, prazo)
        : { tipo: 'nao_encontrado' as const };

    if (busca.tipo === 'falha') {
        return await postarSemAutomacao({
            brand: marca,
            data,
            testMode,
            travaChargeback,
            requestId,
            reprovacao: {
                reason: 'SHOPIFY_UNAVAILABLE',
                motivo: 'Não foi possível consultar o pedido na Shopify (gateway da Shopify indisponível ou mal configurado) — registrado com o que o bot informou',
                detalhe: busca.erro,
            },
        });
    }
    if (busca.tipo === 'nao_encontrado') {
        return await postarSemAutomacao({
            brand: marca,
            data,
            testMode,
            travaChargeback,
            requestId,
            reprovacao: {
                reason: 'ORDER_NOT_FOUND',
                motivo: `Pedido ${data.numeroPedido || '(sem número)'} não foi encontrado na Shopify nem no Data Mart — registrado para tratativa manual`,
            },
        });
    }

    const orderData = adaptShopifyOrder(busca.pedido, marca);

    const reshipment = (body as BotResendPayload | null)?.reshipment;
    const resolucaoParcial = parcial ? resolvePartialReshipment(orderData.produtos, reshipment?.items) : null;
    if (resolucaoParcial && !resolucaoParcial.ok) {
        return await recusarItens(resolucaoParcial.motivo, requestId);
    }
    const selecaoParcial = resolucaoParcial?.ok ? resolucaoParcial : undefined;

    // O pedido da Shopify não foi validado por ninguém: uma exceção na montagem degrada para o que o bot mandou, como
    // no caminho do Cosmos (OQ-06), em vez de descartar a solicitação num 500.
    let submissionData: ResendSubmissionData;
    try {
        submissionData = buildBotResendData({ brand: marca, orderData, botPayload: body, selecaoParcial }).submissionData;
    } catch (erroDeMontagem) {
        console.error('[Reenvio Bot API] Falha ao montar o reenvio (marca sem Cosmos) — registrando com o que o bot informou:', erroDeMontagem);
        return await postarSemAutomacao({
            brand: marca,
            data,
            testMode,
            travaChargeback,
            requestId,
            reprovacao: {
                reason: 'INTERNAL_ERROR',
                motivo: 'Falha inesperada ao montar o reenvio — registrado com o que o bot informou',
                detalhe: erroDeMontagem instanceof Error ? erroDeMontagem.message : 'erro desconhecido',
            },
        });
    }

    // A transportadora desativada na Ápice (2026-12-23, a Loggi): cota no site e troca na linha, antes do registro.
    let cotacao: Record<string, unknown> | undefined;
    const desativada = marca === 'apice' ? desativadaNaApice(submissionData) : null;
    if (desativada) {
        const original = submissionData;
        const cotada = await cotarNoBot({
            marca: 'apice',
            montarPedido: p => pedidoDaApiceParaCotar(orderData, original, desativada, p),
            podeUsar: podeUsarNaApice,
            escolha,
            testMode: testMode === true,
            deadline: prazo,
        });
        const trocada = trocarNaApice(
            original, desativada, cotada?.cotacao.decisao ?? null, escolha, cotada ? ondeCotou(cotada.cotacao.fontes) : undefined,
        );
        if (!trocada) return semTrocaNaApice(desativada.resumo, cotada?.previa);
        submissionData = trocada;
        cotacao = {
            ...cotada?.previa,
            decisao: 'troca',
            original: original.transportadoraReenvio,
            transportadora: submissionData.transportadoraReenvio,
            porque: 'desativada',
        };
        console.warn(linhaDoServicoDesativado({
            marca, pedido: submissionData.numeroPedido, serviceName: desativada.servico,
            destino: `troca por ${submissionData.transportadoraReenvio}`, testMode: testMode === true,
        }));
    }

    // `stripAutomation` por garantia: o `processResend` não chama o Cosmos em marca sem Cosmos (INV-07). Na Denavita e na
    // Gobeaute, com `REENVIO_NO_BLING=on`, ele cria o reenvio no Bling (2026-12-08). Essa etapa usa a parte do orçamento
    // que o handler reserva para a segunda postagem, que uma marca sem Cosmos nunca faz: por isso o prazo é de duas.
    const { body: result, status } = await postResendWebhook({
        brand: marca,
        data: stripAutomation(submissionData),
        testMode,
        travaChargeback,
        timeoutMs: tetoWebhookBot(),
        idSolicitacao: requestId,
        emNomeDe: input.emNomeDe,
        shopifyOrderId: idDaShopify(busca.pedido.id),
        prazoDoBling: Date.now() + 2 * tetoWebhookBot(),
    });
    // O pedido com chargeback (a trava, 2026-12-04): nada foi gravado, e a resposta é só ela.
    if (recusadoPelaTrava(result.code)) return NextResponse.json(result, { status });

    // Fila incerta ou modo de teste violado: o transporte mandou o `reason`. A planilha que falhou já foi avisada por
    // quem a gravou.
    if (result.reason && result.reason !== 'SHEET_WRITE_FAILED') {
        await avisar({
            reason: result.reason,
            motivo: result.message || 'Resposta do fluxo não confirmou o registro',
            requestId,
            brand: marca,
            numeroPedido: submissionData.numeroPedido || undefined,
            idAtendimento: submissionData.idAtendimento || undefined,
            testMode: testMode === true,
        });
    }

    return NextResponse.json(
        { ...result, ...(selecaoParcial ? { items: selecaoParcial.itens } : {}), ...(cotacao ? { cotacao } : {}) }, { status },
    );
}

export async function POST(request: NextRequest): Promise<NextResponse<SheetsAppendResponse>> {
    // Casa o aviso no grupo com o log da Vercel e o registro da solicitação. Gerado antes de tudo porque a
    // recusa mais precoce (503) também precisa de rastro.
    const requestId = crypto.randomUUID();

    // RF-18/RF-19 · INV-04 — a credencial é conferida ANTES de ler o corpo e antes de qualquer fetch:
    // a porta do bot grava numa planilha que a operação trata como fila de trabalho, então uma
    // requisição bem-formada é trabalho real. Falha fechada: sem env var configurada, ninguém entra
    // (em NENHUM ambiente) — um caminho que abre a porta quando a config falta transforma erro de
    // deploy em endpoint aberto.
    const expectedSecret = process.env.BOT_RESEND_SECRET;
    if (!expectedSecret) {
        console.error('[Reenvio Bot API] Missing BOT_RESEND_SECRET env variable — recusando requisição');
        // O pior modo de falha desta rota: sem a env var, TODA solicitação do bot é recusada e nada
        // registra em lugar nenhum. Um deploy incompleto ficaria assim indefinidamente, com o bot
        // dizendo à cliente que houve erro e ninguém sabendo por quê.
        await avisar({
            reason: 'GATE_CLOSED',
            motivo: 'BOT_RESEND_SECRET ausente do ambiente — o endpoint recusa toda solicitação com 503',
            requestId,
        });
        return NextResponse.json(
            { code: 'UNKNOWN_ERROR', message: 'Endpoint não configurado.', sentToAPI: false },
            { status: 503 }
        );
    }

    const receivedSecret = request.headers.get(BOT_SECRET_HEADER);
    // Mensagem única e opaca de propósito: ausente e errado respondem igual, para a resposta não
    // servir de oráculo de adivinhação (RF-18).
    if (!receivedSecret || !secretMatches(receivedSecret, expectedSecret)) {
        // **Não avisa no Chat de propósito** (ADR-005): quem dispara um 401 é quem está do lado de fora
        // — bot mal configurado ou varredura. Avisar daqui deixaria qualquer um encher o grupo da
        // operação batendo na porta, e o discriminante abaixo já serve à triagem pelo log.
        //
        // Discriminante não sensível de propósito: sem ele, um pico de 401 não distingue "bot mal
        // configurado" de varredura. NUNCA o valor do header.
        console.warn(
            '[Reenvio Bot API] Credencial inválida ou ausente — requisição recusada',
            { header: receivedSecret ? 'presente' : 'ausente', origem: request.headers.get('x-forwarded-for') || 'desconhecida' }
        );
        return NextResponse.json(
            { code: 'UNKNOWN_ERROR', message: 'Não autorizado.', sentToAPI: false },
            { status: 401 }
        );
    }

    // Payload torto é erro DO CLIENTE (400), não falha nossa (500). Separado do catch geral de
    // propósito: um 500 aqui mentiria na mensagem e poluiria a fila de erros de runtime que o time
    // usa para triagem.
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return await recusarPayload('Invalid JSON payload', requestId);
    }

    try {
        const { brand, data } = adaptBotPayload(body);
        const testMode = (body as { testMode?: unknown } | null)?.testMode;
        // A trava do chargeback (2026-12-04; ligada por padrão desde 2026-12-30). Roda no registro, depois do dedup (`processResend`).
        const travaChargeback = pedeTravaChargeback(body);

        // RF-12 — a marca é o que determina em qual planilha a linha é gravada; sem ela não há destino.
        if (!brand) {
            return await recusarPayload('Invalid brand: (ausente)', requestId);
        }
        // ADR-015 — as marcas do bot são as que a rota dados lista para o reenvio; fora do ar, as do código.
        const { marcas, fonte } = await marcasDoBot();
        if (!marcas.includes(brand as MarcaCxHub)) {
            const porque = fonte === 'rota-dados' ? 'não está entre as marcas de reenvio da rota dados' : 'marca desconhecida';
            return await recusarPayload(`Invalid brand: ${brand} (${porque})`, requestId);
        }

        // RF-08/RF-17 — se a marcação de teste vier, tem que ser boolean: a string "true" não vira true
        // por acidente (um falso positivo aqui gravaria na aba de produção pensando estar em teste).
        if (testMode !== undefined && typeof testMode !== 'boolean') {
            return await recusarPayload('Invalid testMode: expected boolean', requestId);
        }

        // O `fixa` e o `vetadas` tortos são recusados: ignorados, o reenvio sairia pela transportadora proibida.
        const escolha = lerEscolha(body, brand as MarcaCxHub);
        if ('erro' in escolha) return await recusarPayload(escolha.erro, requestId);

        // RF-13 — fora do modo de teste, o número do pedido é obrigatório: o dedup a jusante procura o
        // número na aba de produção e filtra por 24h, então duas solicitações sem número na mesma janela
        // fariam a 2ª voltar DUPLICATE_RESEND em vez de ser registrada. Em modo de teste não há colisão
        // (as linhas vão para a aba de teste, que o dedup não lê).
        if (testMode !== true && !data.numeroPedido) {
            return await recusarPayload(
                'Missing order.ecommerceOrderId: obrigatório fora do modo de teste',
                requestId
            );
        }

        // Reenvio parcial (Portal de Cancelamento): `isFullReshipment: false` exige a lista de itens. A lista
        // vazia é recusada aqui, antes de qualquer chamada ao ERP; o resto da validação precisa do pedido.
        const reshipment = (body as BotResendPayload | null)?.reshipment;
        const parcial = reshipment?.isFullReshipment === false;
        if (parcial && (!Array.isArray(reshipment?.items) || reshipment.items.length === 0)) {
            return await recusarItens(
                'Reenvio parcial sem itens: reshipment.items é obrigatório e não pode ser vazio quando isFullReshipment é false',
                requestId
            );
        }

        // A checagem cruzada (2026-11-30, decisão deste app: `api/checagemCruzada.ts`): só quem pede com
        // `"crossDedup": true`. Antes de qualquer ERP, gateway ou gravação, e também no modo de teste, como o dedup.
        if (pedeChecagemCruzada(body) && data.numeroPedido) {
            const cruzada = await checarOutroTipo('REENVIO', brand as MarcaCxHub, data.numeroPedido);
            if (cruzada.tipo === 'existe') {
                return NextResponse.json({ code: cruzada.code, message: cruzada.message, sentToAPI: false }, { status: 200 });
            }
            if (cruzada.tipo === 'falha') {
                return NextResponse.json({
                    code: 'UNKNOWN_ERROR',
                    message: 'Não foi possível consultar as solicitações recentes — nada foi registrado nem reenviado. Tente novamente.',
                    sentToAPI: false,
                    reason: 'RECORD_UNAVAILABLE',
                }, { status: 503 });
            }
        }

        // Marca sem Cosmos (ADR-015): só registro, com o pedido da Shopify. Antes do interruptor G8, que existe para
        // poupar o Cosmos — aqui não há Cosmos nem automação a desligar.
        if (ehMarcaSemCosmos(brand)) {
            return await registrarMarcaSemCosmos({
                marca: brand, data, body, testMode, travaChargeback, parcial, escolha, requestId, emNomeDe: emailDeQuemChama(request.headers),
            });
        }
        const marca = brand as SupportedBrand;

        // G8 primeiro — desligar a automação tem de custar zero chamada ao ERP.
        const desligado = interruptorDesligado(body);
        if (desligado) {
            return await postarSemAutomacao({ brand: marca, data, testMode, travaChargeback, reprovacao: desligado, requestId });
        }

        // ─── Cosmos: token de serviço + pedido real ──────────────────────────────────────────
        // RF-21 — nenhuma credencial de ERP vem do corpo: o `token` é mintado AQUI. Um token vindo do
        // bot seria um segredo do ERP trafegando por um canal que não controlamos.
        let serviceToken: string | undefined;
        let orderData = null;
        // Discrimina as duas causas de propósito: o token só falha por CONFIGURAÇÃO ou ERP fora do ar,
        // e chamar isso de "pedido não encontrado" esconderia o pior modo de falha desta rota — um
        // deploy sem `COSMOS_EMAIL` responderia "pedido não encontrado" para sempre, sem alarme.
        //
        // A distinção também governa o AVISO: pedido não achado é conversa com a cliente (não avisa);
        // ERP inacessível é problema nosso, e já passou pela retentativa automática (avisa).
        let reprovacaoCosmos: Reprovacao = {
            reason: 'ORDER_NOT_FOUND',
            motivo: `Pedido ${data.numeroPedido || '(sem número)'} não foi encontrado no Cosmos — registrado para tratativa manual`,
        };
        // UM prazo para a fase inteira, não um por chamada: o signin e a busca compartilham o mesmo
        // relógio, senão os orçamentos somam e estouram o `maxDuration` (ver `orcamentoFaseCosmos`).
        const deadlineCosmos = Date.now() + orcamentoFaseCosmos();
        try {
            serviceToken = await getCosmosServiceToken(deadlineCosmos);
            orderData = await fetchNormalizedCosmosOrder(marca, data.numeroPedido, serviceToken, deadlineCosmos);
        } catch (cosmosError) {
            console.error(
                '[Reenvio Bot API] Cosmos inacessível (configuração ausente ou ERP fora do ar) — degradando para registro:',
                cosmosError
            );
            serviceToken = undefined;
            orderData = null;
            const causa = cosmosError instanceof Error ? cosmosError.message : 'erro desconhecido';
            reprovacaoCosmos = {
                reason: 'COSMOS_UNAVAILABLE',
                motivo: 'Não foi possível consultar o Cosmos (indisponível ou mal configurado) — registrado para tratativa manual',
                // O que separa "o código desistiu" de "o código nem tentou" — o contorno do ADR-005 §1
                // já rodou aqui, e o card precisa dizer isso para ninguém pedir "tenta de novo".
                tentativas: `retentativa automática esgotada; última falha: ${causa}`,
            };
        }

        // G2 — sem o pedido não há como montar automação alguma: registra o que o bot informou.
        if (!orderData) {
            return await postarSemAutomacao({ brand: marca, data, testMode, travaChargeback, reprovacao: reprovacaoCosmos, requestId });
        }

        // Reenvio parcial: cada item tem de existir no pedido, com quantidade até a original. Não conferiu ⇒
        // recusa a lista inteira (ver `recusarItens`), nunca o pedido inteiro no lugar.
        const resolucaoParcial = parcial ? resolvePartialReshipment(orderData.produtos, reshipment?.items) : null;
        if (resolucaoParcial && !resolucaoParcial.ok) {
            return await recusarItens(resolucaoParcial.motivo, requestId);
        }
        const selecaoParcial = resolucaoParcial?.ok ? resolucaoParcial : undefined;
        const itensParciais = selecaoParcial ? { items: selecaoParcial.itens } : {};

        // OQ-06 — o build e as guardas operam sobre dados do **ERP**, que ninguém validou. Uma exceção
        // aqui respondia 500 e **descartava** a solicitação, exatamente o desfecho que o INV-05 proíbe.
        // Degradar é a mesma régua que o caminho do Cosmos já seguia, aplicada ao trecho vizinho.
        let submissionData: ResendSubmissionData;
        let reprovacao: Reprovacao | null;
        try {
            const construido = buildBotResendData({ brand: marca, orderData, botPayload: body, selecaoParcial });
            submissionData = construido.submissionData;
            reprovacao = avaliarGuardas({
                submissionData: construido.submissionData,
                shouldSend: construido.shouldSend,
                motivo: construido.motivo,
                reason: construido.reason,
                botPayload: body,
            });
        } catch (erroDeMontagem) {
            console.error('[Reenvio Bot API] Falha ao montar o reenvio — degradando para registro:', erroDeMontagem);
            const causa = erroDeMontagem instanceof Error ? erroDeMontagem.message : 'erro desconhecido';
            return await postarSemAutomacao({
                brand: marca,
                data,
                testMode,
                travaChargeback,
                reprovacao: {
                    reason: 'INTERNAL_ERROR',
                    motivo: 'Falha inesperada ao montar o reenvio — registrado sem automação',
                    detalhe: causa,
                },
                requestId,
            });
        }

        if (reprovacao) {
            return await postarSemAutomacao({ brand: marca, data: submissionData, testMode, travaChargeback, reprovacao, requestId });
        }

        // ─── Cotação do frete no site (`COTACAO_NO_BOT`, 2026-12-08; o site desde 2026-12-10) ──
        // Depois das guardas: só cota o que iria ao Cosmos. Aplica a decisão só com `ligado`.
        const pedidoReal = orderData;
        const montado = submissionData;
        const cotada = await cotarNoBot({
            marca,
            montarPedido: prazo => pedidoParaCotar(marca, pedidoReal, montado, prazo),
            podeUsar: podeUsarNoMapa(marca),
            escolha,
            testMode: testMode === true,
            deadline: deadlineCosmos,
        });
        const previaCotacao = cotada?.previa;
        if (cotada && cotada.modo === 'ligado') {
            const decisao = cotada.cotacao.decisao;
            // A original de um serviço desativado (a DiasLog SP, 2026-12-08): a cotação já a contou como "não atende", e
            // a linha do log diz para onde o reenvio foi. Sem a cotação ligada, quem barra é o `processResend`.
            const barrado = submissionData.apiData?.carrierServiceName;
            if (servicoDesativado(barrado)) {
                console.warn(linhaDoServicoDesativado({
                    marca, pedido: submissionData.numeroPedido, serviceName: barrado || '', destino: destinoDaCotacao(decisao), testMode: testMode === true,
                }));
            }
            if (decisao.tipo === 'troca') {
                submissionData = aplicarTroca(marca, submissionData, decisao, ondeCotou(cotada.cotacao.fontes));
            } else if (decisao.tipo === 'nenhuma_atende') {
                const { resumo, detalhe } = semCobertura(cotada.cotacao, decisao, submissionData.apiData?.shippingAddress.postal_code || '');
                // Quem pede `retryNoCoverage` (o extravios-gobeaute) tenta de novo depois: nada gravado, sem aviso (é dado
                // do endereço). Volta antes do registro, então o dedup de 24 h e a trava do chargeback não chegam a rodar.
                // A transportadora fixa (2026-12-28) responde igual: a linha sem automação sairia por outra à mão.
                if (pedeRetentarSemCobertura(body) || escolha.fixa) {
                    return NextResponse.json({
                        code: 'CARRIER_NO_COVERAGE',
                        message: `${resumo} — nada foi registrado nem reenviado (${detalhe})`,
                        sentToAPI: false,
                        reason: 'CARRIER_NO_COVERAGE',
                        cotacao: previaCotacao,
                    }, { status: 200 });
                }
                return await postarSemAutomacao({
                    brand: marca,
                    data: submissionData,
                    testMode,
                    travaChargeback,
                    reprovacao: { reason: 'CARRIER_NO_COVERAGE', motivo: `${resumo} — registrado sem automação`, detalhe },
                    requestId,
                    cotacao: previaCotacao,
                });
            } else if (decisao.tipo === 'sem_resposta') {
                return await recusarSemCotacao({
                    motivo: decisao.motivo, requestId, brand: marca, data: submissionData, testMode: testMode === true, cotacao: previaCotacao,
                });
            }
        }

        // ─── Caminho executando ──────────────────────────────────────────────────────────────
        const { body: result, status } = await postResendWebhook({
            brand: marca,
            data: submissionData,
            token: serviceToken,
            testMode,
            travaChargeback,
            // A espera de saldo (2026-12-15): só quem pede. O `WAITING_STOCK` não é `API_ERROR`, então não é repostado.
            esperaDeSaldo: pedeEsperaDeSaldo(body),
            timeoutMs: tetoWebhookBot(),
            idSolicitacao: requestId,
        });
        // O pedido com chargeback (a trava, 2026-12-04): nada foi gravado, e a resposta é só ela (sem itens nem prévia).
        if (recusadoPelaTrava(result.code)) return NextResponse.json(result, { status });
        // ADR-005 §2 — o ERP recusou (SKU sem saldo, transportadora inválida, payload que ele não
        // aceita). A recusa volta sem gravar (OQ-08: no antigo n8n a solicitação evaporava). Reposta sem
        // automação para GARANTIR a linha — a segunda chamada não reexecuta nada, porque é `stripAutomation`
        // que decide o desvio ao ERP.
        if (result.code === 'API_ERROR' && !result.sentToAPI) {
            console.warn('[Reenvio Bot API] ERP recusou o reenvio — garantindo a linha sem automação');
            return await postarSemAutomacao({
                brand: marca,
                data: submissionData,
                testMode,
                // A trava já deixou passar, e o Cosmos sem resposta pode ter criado o reenvio: a linha não pode se perder.
                travaChargeback: travaChargeback === 'estrita' ? 'ligada' : travaChargeback,
                reprovacao: {
                    reason: 'ERP_REFUSED',
                    // Sem "nenhuma remessa saiu": o mesmo `API_ERROR` vem quando o Cosmos não responde, e aí a
                    // remessa pode ter saído. O `detalhe` diz qual dos dois foi.
                    motivo: 'O ERP não confirmou o reenvio — registro garantido sem automação',
                    detalhe: result.message || undefined,
                },
                requestId,
                cotacao: previaCotacao,
            });
        }

        // Linha incerta ou modo de teste violado: o transporte é quem sabe distinguir isso, e mandou o
        // `reason`. Aqui só se avisa — não há o que contornar sem risco de duplicar solicitação (o T4,
        // que faria isso, depende de medir o dedup do n8n). A planilha que falhou já foi avisada por quem a
        // gravou (ADR-010): avisar de novo aqui seria um card repetido.
        if (result.reason && result.reason !== 'SHEET_WRITE_FAILED') {
            await avisar({
                reason: result.reason,
                motivo: result.message || 'Resposta do fluxo não confirmou o registro',
                requestId,
                brand: marca,
                numeroPedido: submissionData.numeroPedido || undefined,
                cosmosId: submissionData.cosmosId || undefined,
                idAtendimento: submissionData.idAtendimento || undefined,
                testMode: testMode === true,
            });
        }

        // T8/RF-30 — o eco do ensaio. O `apiData` nunca chega à planilha, então sem isto o ensaio prova
        // que o caminho roda, mas não que o CONTEÚDO está certo — que é o que se confere a olho antes da
        // primeira remessa real. Só em modo de teste, e só quando havia automação a prever.
        if (testMode === true && submissionData.apiData) {
            return NextResponse.json(
                {
                    ...result,
                    ...itensParciais,
                    ...(previaCotacao ? { cotacao: previaCotacao } : {}),
                    apiPreview: {
                        ...submissionData.apiData,
                        valorReenvio: submissionData.valorReenvio,
                        ...(previaCotacao ? { cotacao: previaCotacao } : {}),
                    },
                },
                { status }
            );
        }

        return NextResponse.json({ ...result, ...itensParciais, ...(previaCotacao ? { cotacao: previaCotacao } : {}) }, { status });
    } catch (error) {
        // Rede de segurança final. Depois da degradação da OQ-06 acima, chegar aqui significa falha
        // ANTES de haver marca/pedido para registrar (ex.: `adaptBotPayload` explodindo) — não há linha
        // a gravar, então o que resta é não deixar passar em silêncio.
        console.error('[Reenvio Bot API] Error:', error);
        await avisar({
            reason: 'INTERNAL_ERROR',
            motivo: 'Falha inesperada antes de conseguir registrar a solicitação — nenhuma linha gravada',
            requestId,
            detalhe: error instanceof Error ? error.message : undefined,
        });
        return NextResponse.json(
            { code: 'UNKNOWN_ERROR', message: 'Não foi possível se conectar ao sistema.', sentToAPI: false, reason: 'INTERNAL_ERROR' },
            { status: 500 }
        );
    }
}
