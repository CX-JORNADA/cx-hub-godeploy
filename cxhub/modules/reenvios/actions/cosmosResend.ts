import type { ResendSubmissionData, WebhookResponseCode } from '../types/index';

/**
 * As duas metades puras da chamada `POST /organizations/{org}/orders/{id}/resend` que o node
 * "Resend Kokeshi Cosmos order" fazia (o nome é histórico — o node servia às seis marcas).
 */

export interface CosmosResendBody {
    order: {
        reason: string;
        carrier_id: number;
        products: Array<{ id: number; quantity: number; unit_price: string }>;
        shipping_address: {
            name: string;
            phone: string;
            street: string;
            number: string;
            complement: string;
            neighborhood: string;
            city: string;
            state: string;
            postal_code: string;
            service_name: string;
        };
        shipping_cost: string;
        discount_amount: string;
    };
}

/** Corpo do reenvio no Cosmos, campo a campo como o `jsonBody` do node. `null` sem `apiData`. */
export function buildCosmosResendBody(data: ResendSubmissionData): CosmosResendBody | null {
    const api = data.apiData;
    if (!api) return null;

    return {
        order: {
            reason: data.problemaProduto,
            carrier_id: api.carrierId,
            products: api.resendProducts.map((item) => ({
                id: item.product_id,
                quantity: item.quantity,
                unit_price: item.unit_price,
            })),
            shipping_address: {
                name: data.nomeCliente,
                phone: (data.telefoneCliente ?? '').replace(/[^0-9+]/g, ''),
                street: api.shippingAddress.street,
                number: api.shippingAddress.number,
                complement: api.shippingAddress.complement,
                neighborhood: api.shippingAddress.neighborhood,
                city: api.shippingAddress.city,
                state: api.shippingAddress.state,
                postal_code: api.shippingAddress.postal_code,
                service_name: api.carrierServiceName,
            },
            shipping_cost: api.shippingCost,
            discount_amount: descontoDoReenvio(api.discountAmount),
        },
    };
}

/**
 * O desconto nunca vai negativo (decisão deste app em 2026-12-15). O Cosmos aceita o `discount_amount` < 0 na criação,
 * mas a loja Shopify que é o ERP do CD recusa o pedido ("Discount code Percentage must be greater than or equal to 0"),
 * e o reenvio fica travado sem NF. Em 15/12 eram 4 reenvios do CX Hub com −0,01, o arredondamento do rateio dos preços.
 * Zerar muda o total em centavos; o resto passa como veio.
 */
export function descontoDoReenvio(valor: string): string {
    const numero = Number(valor);
    if (!Number.isFinite(numero) || numero >= 0) return valor;
    console.warn(`[Reenvio Cosmos] desconto negativo (${valor}) trocado por 0.00: o ERP do Cosmos recusaria o pedido`);
    return '0.00';
}

/**
 * O dado da entrega que falta para o ERP do Cosmos aceitar o reenvio, ou `null` (decisão deste app em 2026-12-15). O
 * Cosmos cria o `-R-n` sem conferir, e o ERP dele (a loja Shopify do CD) o recusa depois, sem NF: em 15/12 eram 5
 * reenvios travados por "Customer phone number can't be blank", de pedidos de bonificação sem telefone nenhum. O
 * telefone vazio que ia no corpo ainda impedia o Cosmos de usar o do endereço original. O número e o bairro ficam de
 * fora: há endereço sem eles, e o ERP não os exige.
 */
export function dadoDeEntregaQueFalta(corpo: CosmosResendBody): string | null {
    const endereco = corpo.order.shipping_address;
    const vazio = (valor: unknown) => typeof valor !== 'string' || !valor.trim();
    if (vazio(endereco.name)) return 'o nome da cliente';
    if (endereco.phone.replace(/\D/g, '').length < 10) return 'o telefone da cliente (com DDD)';
    if (vazio(endereco.street) || vazio(endereco.city) || vazio(endereco.state)) return 'o endereço de entrega (rua, cidade e UF)';
    if (String(endereco.postal_code ?? '').replace(/\D/g, '').length !== 8) return 'o CEP de entrega';
    return null;
}

export interface FalhaCosmos {
    code: Extract<WebhookResponseCode, 'API_ERROR' | 'OUT_OF_STOCK'>;
    message: string;
    /** No `OUT_OF_STOCK`: o que o Cosmos disse que faltou ("KS03020 (CD-ES)"), para a espera de saldo */
    sku?: string;
}

/**
 * Tradução da recusa do Cosmos para o código que a tela e o bot já conhecem — a regra do code node
 * "Code in JavaScript1". No n8n o corpo chegava embrulhado na mensagem de erro (`422 - "{...}"`) e precisava
 * ser desescapado; aqui ele chega cru.
 */
export function interpretarErroCosmos(status: number, corpo: unknown): FalhaCosmos {
    const bruto = (corpo as { error?: unknown } | null)?.error;
    const erro = typeof bruto === 'string' ? bruto : (bruto ? JSON.stringify(bruto) : null);

    if (status === 422 && erro && /sem saldo/i.test(erro)) {
        const sku = erro.match(/SKU sem saldo:\s*(.+)/i)?.[1]?.trim() || 'produto selecionado';
        return {
            code: 'OUT_OF_STOCK',
            message: `Não foi possível reenviar: o SKU ${sku} está sem saldo no Cosmos. Verifique o estoque ou solicite reenvio manual.`,
            sku,
        };
    }
    if (erro) {
        return { code: 'API_ERROR', message: `O Cosmos recusou o reenvio: ${erro}` };
    }
    return { code: 'API_ERROR', message: 'Ocorreu um erro ao se conectar ao servidor do Cosmos.' };
}
