import { BRAND_TO_ORG_ID, type SupportedBrand } from '../constants';

/**
 * O reenvio que o Cosmos criou e o ERP recusou (decisão deste app em 2026-12-15).
 *
 * O `POST /resend` só cria o `-R-n`, com `erp_status = waiting`. A integração com o ERP (a loja Shopify do CD-ES, ou o
 * Protheus) roda depois, no job `invoice_paid_orders` do Cosmos, de 10 em 10 min. É lá que aparecem o "SKU sem saldo"
 * (a criação confere o saldo no CD do pedido original, antes do roteamento; o job confere no CD roteado), o produto sem
 * variante na Shopify, o desconto negativo e o telefone em branco. O reenvio fica com `erp_status = integration_error`
 * e o texto no `invoice_error`, sem NF, romaneio nem rastreio. A gold o mostrava "Realizado (automação)", porque o dbt
 * casa o `-R-n` sem olhar o ERP. Em 15/12 eram 58 reenvios assim, 12 deles criados pelo CX Hub.
 *
 * Duas coisas usam estas regras:
 * - a trava antes do `POST` (`reenvioRecenteNoCosmos`): o pedido com um reenvio travado e vivo não ganha outro, porque
 *   destravar o primeiro mandaria duas caixas (o SH1909662KS ficou com o R-1 e o R-2 travados);
 * - a conferência no cron do lote (`api/erpDoCosmos.ts`): o caso do CX Hub cujo reenvio travou vira não realizado, com
 *   o motivo, e volta a Realizado se o Cosmos o destravar.
 *
 * ⚠️ Server-only (a leitura usa o token do Cosmos): fora do barrel.
 */

/**
 * `ERP_DO_COSMOS`: `on` faz as duas; `simular` (o padrão) só escreve no log o que faria; `off` desliga as duas (nem
 * pergunta ao Cosmos). Lida a cada chamada, para ligar e desligar sem deploy.
 */
export type ModoDoErpDoCosmos = 'on' | 'simular' | 'off';

export function modoDoErpDoCosmos(): ModoDoErpDoCosmos {
    const valor = (process.env.ERP_DO_COSMOS ?? '').trim().toLowerCase();
    return valor === 'on' || valor === 'off' ? valor : 'simular';
}

/** O ERP recusou: o reenvio não sai sem alguém mexer (o retry de 3 h do Cosmos só pega o sem saldo e o sem variante). */
const ERP_TRAVADO: ReadonlySet<string> = new Set(['integration_error', 'no_balance']);
/** O ERP aceitou: a NF e a remessa seguem. */
const ERP_SEGUIU: ReadonlySet<string> = new Set(['integrated', 'invoicing', 'invoiced']);

export function erpTravado(erpStatus: unknown): boolean {
    return typeof erpStatus === 'string' && ERP_TRAVADO.has(erpStatus);
}

export function erpSeguiu(erpStatus: unknown): boolean {
    return typeof erpStatus === 'string' && ERP_SEGUIU.has(erpStatus);
}

/**
 * O texto do Cosmos sem dado de cliente. O `invoice_error` é a mensagem do ERP, e a da Shopify pode citar o telefone ou o
 * e-mail. Saem o e-mail e toda sequência com 8 dígitos ou mais (telefone, CPF, CEP). O SKU (KS03020) e o pedido
 * (SH1909662KS-R-1) têm menos e ficam.
 */
export function semDadoPessoal(texto: string): string {
    return texto
        .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[e-mail]')
        .replace(/\+?\d[\d\s().-]{6,}\d/g, (trecho) => (trecho.replace(/\D/g, '').length >= 8 ? '[número]' : trecho))
        .replace(/\s+/g, ' ')
        .trim();
}

export interface MotivoDoErp {
    /** O motivo em poucas palavras, para o status e a mensagem: "sem saldo no CD: KS03020 (CD-ES)" */
    curto: string;
    /** O texto do Cosmos, sem dado de cliente e com teto (vazio quando o Cosmos não o deu) */
    texto: string;
    /**
     * Faltou saldo no CD. Decide o registro (2026-12-15, pedido do usuário): o pedido que esbarra no reenvio travado sem
     * saldo não vai à planilha nem à fila (o Metabase), e a resposta é o `OUT_OF_STOCK` de sempre.
     */
    semSaldo: boolean;
}

const TETO_DO_TEXTO = 240;
const TETO_DOS_SKUS = 80;
const SEM_SALDO = 'sem saldo no CD';

/** Os erros vistos em 15/12, nos 58 reenvios travados (a planilha do levantamento tem um de cada). */
export function motivoDoErp(invoiceError: unknown, erpStatus: unknown): MotivoDoErp {
    const texto = typeof invoiceError === 'string' ? semDadoPessoal(invoiceError).slice(0, TETO_DO_TEXTO) : '';
    const curto = classificar(texto, erpStatus);
    return { curto, texto, semSaldo: curto.startsWith(SEM_SALDO) };
}

function classificar(texto: string, erpStatus: unknown): string {
    const depois = (re: RegExp) => texto.match(re)?.[1]?.trim().slice(0, TETO_DOS_SKUS);
    if (/sem saldo/i.test(texto)) {
        const skus = depois(/sem saldo:\s*(.+)/i);
        return skus ? `${SEM_SALDO}: ${skus}` : SEM_SALDO;
    }
    if (/sem variante/i.test(texto)) {
        const skus = depois(/Shopify:\s*(.+)/i);
        return skus ? `produto sem cadastro na Shopify do Cosmos: ${skus}` : 'produto sem cadastro na Shopify do Cosmos';
    }
    if (/discount/i.test(texto)) return 'desconto negativo';
    if (/phone/i.test(texto)) return 'telefone da cliente em branco ou inválido';
    if (/empty order_create response/i.test(texto)) return 'a Shopify do Cosmos não respondeu';
    if (/protheus/i.test(texto)) return 'recusado pelo Protheus';
    if (erpStatus === 'no_balance') return SEM_SALDO;
    return 'erro no ERP do Cosmos';
}

/** O texto da agente quando a trava barra um novo reenvio: o que travou e o que fazer, sem pedir outro. */
export function mensagemDoReenvioTravado(externalId: string, motivo: MotivoDoErp | null): string {
    return `O pedido já tem o reenvio ${externalId}, criado no Cosmos e travado no ERP`
        + `${motivo ? ` (${motivo.curto})` : ''}. Nenhum outro foi criado: um segundo sairia junto quando o primeiro fosse `
        + `destravado. Peça ao Cosmos para destravar o ${externalId} ou cancelá-lo; cancelado, peça de novo.`;
}

/**
 * O texto da agente quando o reenvio travado está sem saldo: nada foi registrado (nem planilha nem Metabase), e o retry
 * de 3 h do Cosmos o leva sozinho quando o saldo volta.
 */
export function mensagemDoReenvioSemSaldo(externalId: string, motivo: MotivoDoErp): string {
    return `O pedido já tem o reenvio ${externalId}, criado no Cosmos e travado no ERP (${motivo.curto}). Nenhum outro foi `
        + 'criado e nada foi registrado: o Cosmos tenta de novo a cada 3 h e o envia quando o saldo voltar. Se não der para '
        + `esperar, peça ao Cosmos para cancelar o ${externalId} e, cancelado, peça de novo com outro item.`;
}

const TETO_DO_MOTIVO_ATRASO = 300;

/**
 * O `motivo_atraso` do caso não realizado: a coluna de texto da gold que diz por que a execução não andou. O sem saldo
 * começa como o da espera de saldo (2026-12-15, `STATUS_ESPERANDO_SALDO` em `modules/reenvios/actions/esperaDeSaldo.ts`):
 * o Cosmos tenta de novo a cada 3 h, e o Metabase mostra que o reenvio espera, mesmo com o caso Cancelado (só o Cancelado
 * impede o dbt de mostrar Realizado).
 */
export function motivoAtrasoDoTravado(externalId: string, motivo: MotivoDoErp): string {
    if (motivo.semSaldo) {
        const texto = `Esperando Cosmos liberar saldo: o reenvio ${externalId} travou no ERP do Cosmos (${motivo.curto}), e o `
            + 'Cosmos tenta de novo a cada 3 h';
        return texto.slice(0, TETO_DO_MOTIVO_ATRASO);
    }
    const texto = motivo.texto && motivo.texto !== motivo.curto ? `: ${motivo.texto}` : '';
    return `Reenvio ${externalId} travado no ERP do Cosmos (${motivo.curto})${texto}`.slice(0, TETO_DO_MOTIVO_ATRASO);
}

export type ErroDoReenvio =
    | { ok: true; erpStatus: string | null; invoiceError: string | null }
    | { ok: false; motivo: string };

/**
 * O `erp_status` e o `invoice_error` do pedido, pelo `GET /organizations/{org}/orders/{id}` (a listagem só traz o
 * `erp_status`). **Nunca lança.**
 */
export async function lerErroDoReenvio(
    brand: SupportedBrand,
    cosmosId: number,
    token: string,
    tetoMs: number,
    f: typeof fetch = fetch,
): Promise<ErroDoReenvio> {
    const baseUrl = process.env.COSMOS_API_URL;
    if (!baseUrl) return { ok: false, motivo: 'sem a COSMOS_API_URL' };
    if (tetoMs <= 0) return { ok: false, motivo: 'sem prazo para a consulta' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tetoMs);
    try {
        const res = await f(`${baseUrl}/organizations/${BRAND_TO_ORG_ID[brand]}/orders/${cosmosId}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}`, accept: 'application/json' },
            signal: controller.signal,
        });
        if (res.status !== 200) {
            await res.body?.cancel().catch(() => { });
            return { ok: false, motivo: `o Cosmos respondeu HTTP ${res.status}` };
        }
        const corpo = await res.json().catch(() => null) as Record<string, unknown> | null;
        if (!corpo || typeof corpo !== 'object') return { ok: false, motivo: 'o Cosmos respondeu num formato inesperado' };
        const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
        return { ok: true, erpStatus: texto(corpo.erp_status), invoiceError: texto(corpo.invoice_error) };
    } catch (erro) {
        const abortado = erro instanceof Error && erro.name === 'AbortError';
        return { ok: false, motivo: abortado ? `o Cosmos não respondeu em ${tetoMs} ms` : 'o Cosmos ficou inalcançável' };
    } finally {
        clearTimeout(timer);
    }
}
