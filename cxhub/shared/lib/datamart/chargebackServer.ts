import type { MarcaCxHub } from '../constants';
import { consultarDataMart } from '../metabase/index';
import { numeroDasLeituras, pedidoDaPlanilha } from './pedido';
import { MARCA_NO_DATA_MART } from './pedidoDaShopifyServer';
import { sqlDoChargebackDoPedido } from './pedidoServer';

/**
 * A trava do chargeback (2026-12-04, decisão do usuário: "se o pedido tem chargeback ele não deve ter reenvio ou
 * reembolso"; a Central de Tickets v509 já barra na tela dela). A operadora do cartão devolve o dinheiro à cliente pela
 * contestação: reenviar ou reembolsar pagaria duas vezes. Vale para qualquer motivo e qualquer situação do chargeback.
 *
 * Ligada por padrão desde 2026-12-30 (até ali, só para quem mandava `"travaChargeback": true`): só o `false` explícito a
 * desliga (`pedeTravaChargeback`, em `api/checagemCruzada.ts`), e a linha leva quem pediu. Só roda nas
 * marcas do Data Mart (`MARCA_NO_DATA_MART`: as 9 Gobeaute e, desde 2026-12-22, a BN Cachos): a `gobeaute` (o site
 * multimarca) não está lá.
 *
 * ⚠️ Server-only (lê a `METABASE_API_KEY`). **Nunca lança, e nunca segura o envio:** o Data Mart fora, lento
 * (`TETO_DA_TRAVA_MS`) ou o número que não dá para ler não barram. Voltam `nao_conferido`, e a linha segue com a nota
 * `NOTA_DO_CHARGEBACK_NAO_CONFERIDO`, como na Central. No modo estrito (`"travaChargebackEstrita": true`, as chamadas
 * automáticas), quem registra responde `CHARGEBACK_NOT_CHECKED` e não grava nada.
 */

const LOG = '[Trava do chargeback]';

/** A consulta leva ~15 ms no banco (04/12/2026); o resto é o Metabase. Ela corre junto do dedup, que leva mais. */
export const TETO_DA_TRAVA_MS = 3_000;

/** A nota nas observações quando não deu para conferir, no formato das notas da conferência no Data Mart. */
export const NOTA_DO_CHARGEBACK_NAO_CONFERIDO = '[CHARGEBACK NÃO CONFERIDO: DATA MART SEM RESPOSTA]';

/** O que o corpo pede da trava (`pedeTravaChargeback`). */
export type ModoDaTrava = 'ligada' | 'estrita' | 'desligada';

/** A nota de quem mandou `"travaChargeback": false`; `null` na marca em que a trava não rodaria. */
export const notaDaTravaDesligada = (marca: MarcaCxHub, quemPediu: string | null | undefined): string | null =>
    MARCA_NO_DATA_MART.has(marca) ? `[TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE ${quemPediu?.trim() || 'NÃO INFORMADO'}]` : null;

/** A resposta do modo estrito quando não deu para conferir: nada foi gravado, e repetir é seguro. */
export const chargebackNaoConferido = (pedido: string) => ({
    code: 'CHARGEBACK_NOT_CHECKED' as const,
    message: `Não deu para conferir se o pedido ${pedido || '(sem número)'} tem chargeback. Nada foi registrado: tente de novo em alguns minutos.`,
    retryable: true as const,
});

/** O `gateway` das tabelas dos chargebacks, como a mensagem diz. */
const OPERADORA: Record<string, string> = {
    rede: 'na Rede',
    cielo: 'na Cielo',
    mp: 'no Mercado Pago',
    pagarme: 'no Pagar.me',
    hexagon: 'na Hexagon',
};

export type ResultadoDaTrava =
    /** Sem chargeback, ou marca fora do Data Mart (a trava não roda) */
    | { tipo: 'livre' }
    /** A rota responde 200 com `CHARGEBACK_EXISTS` e esta `message`, sem gravar nada */
    | { tipo: 'existe'; message: string }
    /** Não deu para conferir: o envio segue, com a nota nas observações; no modo estrito, `chargebackNaoConferido` */
    | { tipo: 'nao_conferido'; motivo: string };

const texto = (valor: unknown): string | null => (valor === null || valor === undefined ? null : String(valor).trim() || null);

/** `aaaa-mm-dd` → `dd/mm/aaaa`; o que não for data fica como veio. */
const dataBr = (data: string): string => data.slice(0, 10).split('-').reverse().join('/');

export async function travaDoChargeback(
    marca: MarcaCxHub,
    pedido: string,
    consultar: typeof consultarDataMart = consultarDataMart,
): Promise<ResultadoDaTrava> {
    const marcaNoDataMart = MARCA_NO_DATA_MART.get(marca);
    if (!marcaNoDataMart) return { tipo: 'livre' };
    const numero = numeroDasLeituras(pedido, marca);
    if (!numero) return naoConferido(marca, pedido, 'número do pedido ilegível');
    let linha: unknown[] | undefined;
    try {
        [linha] = await consultar(sqlDoChargebackDoPedido(marcaNoDataMart, numero, pedidoDaPlanilha(marca, numero)), { timeoutMs: TETO_DA_TRAVA_MS });
    } catch (erro) {
        return naoConferido(marca, pedido, (erro instanceof Error ? erro.message : String(erro)).slice(0, 200));
    }
    if (!linha) return { tipo: 'livre' };

    const [fonte, gateway, motivo, entrada] = linha.map(texto);
    const onde = OPERADORA[gateway ?? ''] ?? `na operadora ${gateway ?? 'do cartão'}`;
    const detalhe = fonte === 'dossie'
        ? (entrada ? `dossiê de ${dataBr(entrada)}` : '')
        : [motivo, entrada && `aberto em ${dataBr(entrada)}`].filter(Boolean).join(', ');
    console.log(`${LOG} ${marca}, pedido ${pedido}: chargeback ${onde} (${fonte}) — barrado`);
    return {
        tipo: 'existe',
        message: `O pedido ${pedido} tem chargeback ${onde}${detalhe ? ` (${detalhe})` : ''}: o dinheiro volta à cliente pela contestação. Nada foi registrado.`,
    };
}

function naoConferido(marca: MarcaCxHub, pedido: string, motivo: string): ResultadoDaTrava {
    console.warn(`${LOG} chargeback não conferido (${marca}, pedido ${pedido}): ${motivo}`);
    return { tipo: 'nao_conferido', motivo };
}
