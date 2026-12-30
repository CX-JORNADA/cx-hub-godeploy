// A checagem cruzada entre reenvio e reembolso (2026-11-30, decisão deste app, pedida pelo extravios-gobeaute): um
// pedido que já tem reembolso não ganha reenvio, e um que já tem reenvio não ganha reembolso.
//
// Só vale quando quem chama pede, com `"crossDedup": true` no corpo do `POST /api/reenvio/bot` ou do
// `POST /api/refund/submit`. Decisão do usuário: o formulário, o Typebot e o Portal de Cancelamento seguem como antes,
// porque a tela do CX Hub (rpaiagogroup/cx-hub) não conhece código novo (no reenvio mostraria o resultado em branco, e no
// reembolso "erro de conexão").
//
// A regra é a do dedup de 24 h (`solicitacaoRecenteNoRegistro`: a fila e a raw, sem o cancelado e o recusado pela
// DAG, a mesma marca e o mesmo pedido, o GC só com o GC), só que procurando o outro tipo. As rotas a chamam antes de
// qualquer ERP, gateway ou gravação, e também no modo de teste, como o dedup.

import { solicitacaoRecenteNoRegistro } from "../cxhub/shared/lib/fila/index";
import { formatarCarimboSP } from "../cxhub/shared/lib/format";
import type { MarcaCxHub } from "../cxhub/shared/lib/constants";
import type { ModoDaTrava } from "../cxhub/shared/lib/datamart/chargebackServer";

/** O corpo pede a checagem cruzada: só o `true` de verdade (a string "true" não vale, como no `testMode`). */
export const pedeChecagemCruzada = (corpo: unknown): boolean =>
  (corpo as { crossDedup?: unknown } | null)?.crossDedup === true;

/**
 * O que o corpo pede da trava do chargeback (2026-12-04, `travaDoChargeback` em
 * `cxhub/shared/lib/datamart/chargebackServer.ts`). Ligada por padrão desde 2026-12-30: só o `travaChargeback: false` de
 * verdade a desliga (o time de chargeback liberou o pedido), e ele vence o `travaChargebackEstrita: true`, com que o que
 * não deu para conferir não é registrado. Ela roda dentro do registro (`processResend`, `processRefund`), depois do
 * dedup do mesmo tipo, porque o `DUPLICATE_*` responde antes dela.
 */
export const pedeTravaChargeback = (corpo: unknown): ModoDaTrava => {
  const pedido = corpo as { travaChargeback?: unknown; travaChargebackEstrita?: unknown } | null;
  if (pedido?.travaChargeback === false) return "desligada";
  return pedido?.travaChargebackEstrita === true ? "estrita" : "ligada";
};

/**
 * O corpo pede para não registrar o reenvio sem cobertura (2026-12-08, pedido do extravios-gobeaute): com a cotação
 * ligada e nenhuma transportadora atendendo o CEP, a rota do bot responde `CARRIER_NO_COVERAGE` sem gravar nada, e quem
 * pediu tenta de novo quando a memória da cotação (3 dias) vencer. Só o `true` de verdade, como o `crossDedup`.
 */
export const pedeRetentarSemCobertura = (corpo: unknown): boolean =>
  (corpo as { retryNoCoverage?: unknown } | null)?.retryNoCoverage === true;

/**
 * O corpo pede a espera de saldo (2026-12-15, `cxhub/modules/reenvios/actions/esperaDeSaldo.ts`): o reenvio que esbarra
 * na falta de saldo no Cosmos é registrado "Esperando Cosmos liberar saldo" e tentado de novo pelo cron, e a resposta é o
 * `WAITING_STOCK`. Só o `true` de verdade, como o `crossDedup`: sem ele, o `OUT_OF_STOCK` sem registro de antes.
 */
export const pedeEsperaDeSaldo = (corpo: unknown): boolean =>
  (corpo as { esperaDeSaldo?: unknown } | null)?.esperaDeSaldo === true;

/** A operação que está sendo pedida; a checagem procura a outra. */
export type OperacaoCruzada = "REENVIO" | "REEMBOLSO";

export type ResultadoDaChecagem =
  | { tipo: "livre" }
  /** O outro tipo existe: a rota responde 200 com este `code` e esta `message`, sem gravar nada */
  | { tipo: "existe"; code: "REFUND_EXISTS" | "RESEND_EXISTS"; message: string }
  /** Não deu para ler o registro: a rota responde 503, sem gravar nada (repetir é seguro) */
  | { tipo: "falha" };

const LOG = "[Checagem cruzada]";

export async function checarOutroTipo(
  operacao: OperacaoCruzada,
  marca: MarcaCxHub,
  pedido: string,
  consultar: typeof solicitacaoRecenteNoRegistro = solicitacaoRecenteNoRegistro,
): Promise<ResultadoDaChecagem> {
  const outro = operacao === "REENVIO" ? "REEMBOLSO" : "REENVIO";
  try {
    const existente = await consultar(outro, marca, pedido);
    if (!existente) return { tipo: "livre" };
    const nome = outro === "REEMBOLSO" ? "reembolso" : "reenvio";
    console.log(`${LOG} ${operacao.toLowerCase()} barrado: ${marca}, pedido ${existente.pedido} já tem ${nome}`);
    return {
      tipo: "existe",
      code: outro === "REEMBOLSO" ? "REFUND_EXISTS" : "RESEND_EXISTS",
      message: `Já existe um ${nome} para o pedido ${existente.pedido} feito por ${existente.responsavel} em ${formatarCarimboSP(new Date(existente.solicitadoEm))}`,
    };
  } catch (erro) {
    console.error(`${LOG} falha ao consultar o registro (${marca}, ${outro.toLowerCase()}):`, erro);
    return { tipo: "falha" };
  }
}
