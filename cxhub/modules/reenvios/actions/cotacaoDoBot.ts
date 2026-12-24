import type { NormalizedOrder, NormalizedProduct } from '../../../shared/types/index';
import type { MarcaCxHub, ResendSubmissionData, SupportedBrand } from '../types/index';
import {
    anotacaoDaTroca,
    cepMascarado,
    NOME_DO_SERVICO,
    precoEPrazo,
    type DecisaoDaCotacao,
    type ItemCotacao,
    type ModoDaCotacao,
} from '../../../shared/lib/cotacao/cotacao';
import type { CotacaoDoReenvio, PedidoParaCotar } from '../../../shared/lib/cotacao/cotacaoServer';
import { desativadoPeloNome, servicoDesativado, type ServicoDesativado } from '../../../shared/lib/servicosDesativados';
import { chaveDoServico } from './carrierMap';

/**
 * A cotação no reenvio do bot (2026-12-08; pela API de cotação do site desde 2026-12-10): o que liga a cotação
 * (`shared/lib/cotacao/cotacao*.ts`) ao reenvio montado pelo `buildBotResendData`. O pedido para cotar sai do `apiData`
 * (a transportadora, o CEP de entrega e os itens), e a troca volta para ele, para a coluna e para os comentários.
 */

/** O serviço da cotação tem chave no `CARRIER_MAP` da marca: sem ela o reenvio não teria o id do Cosmos. */
export function podeUsarNoMapa(marca: SupportedBrand): (servico: string) => boolean {
    return servico => chaveDoServico(marca, `EXPRESSO_${servico}`) !== null;
}

/** O SKU de um `product_id` do Cosmos no pedido, procurando também nos componentes dos kits. */
function skuDoProduto(produtos: NormalizedProduct[], productId: number): string {
    for (const p of produtos) {
        if (p.product_id === productId && p.sku) return p.sku;
        const doKit = p.kitComponents ? skuDoProduto(p.kitComponents, productId) : '';
        if (doKit) return doKit;
    }
    return '';
}

/** O pedido para a cotação, a partir do reenvio montado. null sem `apiData` (não há o que cotar). */
export function pedidoParaCotar(
    marca: SupportedBrand, orderData: NormalizedOrder, data: ResendSubmissionData, prazo: number,
): PedidoParaCotar | null {
    const api = data.apiData;
    if (!api) return null;
    const itens: ItemCotacao[] = api.resendProducts.map(p => ({
        sku: skuDoProduto(orderData.produtos, p.product_id) || String(p.product_id),
        quantidade: p.quantity,
        preco: Number(String(p.unit_price ?? '').replace(',', '.')) || 0,
    }));
    return {
        marca,
        numeroPedido: data.numeroPedido,
        original: { serviceName: api.carrierServiceName, nome: data.transportadoraReenvio },
        destino: api.shippingAddress.postal_code,
        itens,
        prazo,
    };
}

/**
 * A troca na linha: a transportadora nova no `apiData` (o id e o serviço do `CARRIER_MAP` da marca), na coluna da
 * transportadora do reenvio e, nos comentários, a anotação pedida pelo usuário. A original fica na anotação.
 */
export function aplicarTroca(
    marca: SupportedBrand, data: ResendSubmissionData, decisao: Extract<DecisaoDaCotacao, { tipo: 'troca' }>,
): ResendSubmissionData {
    const chave = chaveDoServico(marca, `EXPRESSO_${decisao.nova.servico}`);
    if (!chave || !data.apiData) return data;
    const anotacao = anotacaoDaTroca(
        decisao, data.transportadoraReenvio, chave.carrierName, data.apiData.shippingAddress.postal_code, data.apiData.carrierServiceName,
    );
    return {
        ...data,
        transportadoraReenvio: chave.carrierName,
        comentarios: [data.comentarios, `[CXHub] ${anotacao}`].filter(Boolean).join(' | '),
        apiData: { ...data.apiData, carrierId: chave.carrierId, carrierServiceName: chave.serviceName },
    };
}

// ─── A Ápice (2026-12-23) ────────────────────────────────────────────────────
// A Ápice não tem Cosmos: o reenvio dela só é registrado, e quem o cria é o Grok Bot ou a operação, pela transportadora da
// linha. Por isso a cotação só entra quando essa transportadora está desativada, e a troca é só na linha.

/** Sem opção do site para o CEP, ou sem resposta: os Correios atendem todo CEP. */
const RESERVA_DA_APICE = 'Correios Sedex';

/** O serviço desativado que a linha da Ápice pede, pelo nome ("Loggi") ou pelo serviço ("NORMAL_LOGGI_STANDARD"), ou null. */
export function desativadaNaApice(data: ResendSubmissionData): ServicoDesativado | null {
    return servicoDesativado(data.transportadoraReenvio, 'apice') ?? desativadoPeloNome(data.transportadoraReenvio, 'apice');
}

/** Sem o `CARRIER_MAP`, vale o serviço que o CX Hub sabe nomear. */
export const podeUsarNaApice = (servico: string): boolean => servico in NOME_DO_SERVICO;

export function pedidoDaApiceParaCotar(
    orderData: NormalizedOrder, data: ResendSubmissionData, desativada: ServicoDesativado, prazo: number,
): PedidoParaCotar {
    return {
        marca: 'apice',
        numeroPedido: data.numeroPedido,
        original: { serviceName: desativada.servico, nome: data.transportadoraReenvio },
        destino: data.cep,
        itens: orderData.produtos.map(p => ({
            sku: p.sku || p.id, quantidade: p.quantidade, preco: Number(String(p.preco ?? '').replace(',', '.')) || 0,
        })),
        prazo,
    };
}

/** A linha da Ápice com a transportadora trocada: a da cotação ou, sem ela, a reserva. O porquê vai nos comentários. */
export function trocarNaApice(
    data: ResendSubmissionData, desativada: ServicoDesativado, decisao: DecisaoDaCotacao | null,
): ResendSubmissionData {
    const daCotacao = decisao?.tipo === 'troca' ? decisao : null;
    const nova = daCotacao ? nomeNoMapa('apice', daCotacao.nova.servico, daCotacao.nova.nome) : RESERVA_DA_APICE;
    const anotacao = daCotacao
        ? anotacaoDaTroca(daCotacao, data.transportadoraReenvio, nova, data.cep, desativada.servico)
        : `Original ${data.transportadoraReenvio}: ${desativada.resumo}; reenvio por ${nova} `
            + `(${decisao?.tipo === 'nenhuma_atende' ? 'o site não trouxe opção para o CEP' : 'sem cotação'})`;
    return {
        ...data,
        transportadoraReenvio: nova,
        comentarios: [data.comentarios, `[CXHub] ${anotacao}`].filter(Boolean).join(' | '),
    };
}

/** O nome de uma transportadora da cotação: a chave do mapa da marca, o nome do serviço ou o do site. */
function nomeNoMapa(marca: MarcaCxHub, servico: string, nome: string): string {
    return chaveDoServico(marca, `EXPRESSO_${servico}`)?.carrierName || NOME_DO_SERVICO[servico] || nome;
}

/** O motivo e o detalhe do registro sem automação quando nenhuma transportadora atende. */
export function semCobertura(c: CotacaoDoReenvio, cep: string): { motivo: string; detalhe: string } {
    const porque = c.decisao.tipo === 'nenhuma_atende' ? c.decisao.porque : null;
    const foraDoMapa = c.decisao.tipo === 'nenhuma_atende' ? c.decisao.atendemForaDoMapa : [];
    const daOriginal = porque === 'desativada'
        ? `: ${servicoDesativado(c.original.servico)?.resumo || 'serviço desativado no CX Hub'}`
        : ' fora da cotação';
    return {
        motivo: 'Nenhuma transportadora atende o CEP na cotação do site — registrado sem automação',
        detalhe: [
            `CEP ${cepMascarado(cep)}`,
            `original ${c.original.nome}${daOriginal}`,
            foraDoMapa.length ? `o site trouxe só transportadoras sem cadastro no mapa do CX Hub: ${foraDoMapa.join(', ')}` : 'o site não trouxe nenhuma opção',
        ].join('; '),
    };
}

/**
 * A decisão da cotação na resposta do bot (o `cotacao`, e o `apiPreview.cotacao` do `testMode`), sempre que ela roda antes
 * da resposta: quem chama vê a transportadora que saiu e o porquê. Sem o CEP e sem a chave.
 */
export function previaDaCotacao(marca: MarcaCxHub, c: CotacaoDoReenvio, modo: ModoDaCotacao): Record<string, unknown> {
    const d = c.decisao;
    return {
        modo,
        decisao: d.tipo,
        original: c.original.nome,
        ...(d.tipo === 'troca' ? { transportadora: nomeNoMapa(marca, d.nova.servico, d.nova.nome), porque: d.porque } : {}),
        ...(d.tipo === 'nenhuma_atende' ? { porque: d.porque } : {}),
        ...(d.tipo === 'sem_resposta' ? { motivo: d.motivo } : {}),
        fonte: c.fonte,
        atendem: c.opcoes.map(o => ({ nome: o.nome, modalidade: o.modalidade, preco: o.preco, prazoDias: o.prazoDias })),
        pesoEstimado: c.pesoEstimado,
    };
}

/** Como a original ficou na cotação, para o log. */
function estadoDaOriginal(c: CotacaoDoReenvio): string {
    if (servicoDesativado(c.original.servico)) return 'desativada (nunca usada)';
    if (c.fonte === 'correios') return 'dos Correios (fica sem cotar)';
    if (c.decisao.tipo === 'sem_resposta') return 'sem resposta';
    return c.decisao.tipo === 'original_atende' ? 'atende' : 'fora da cotação';
}

/**
 * A linha do log de uma cotação (pedido do usuário: "uma linha por cotação, sem o CEP completo"): a original, de onde veio
 * a resposta, as opções do site, a decisão e o trecho do CEP. As mensagens de erro são as do site, sem dado da cliente.
 */
export function linhaDaCotacao(marca: MarcaCxHub, pedido: string, cep: string, c: CotacaoDoReenvio, modo: ModoDaCotacao): string {
    const d = c.decisao;
    const decisao = d.tipo === 'original_atende' ? `segue com a original${precoEPrazo(d) ? ` (${precoEPrazo(d)})` : ''}`
        : d.tipo === 'troca' ? `troca por ${nomeNoMapa(marca, d.nova.servico, d.nova.nome)}${precoEPrazo(d.nova) ? ` (${precoEPrazo(d.nova)})` : ''}`
            : d.tipo === 'nenhuma_atende' ? 'nenhuma atende: registro sem automação'
                : `sem resposta: ${d.motivo}`;
    const opcoes = c.opcoes.map(o => `${o.nome}${o.modalidade ? ` ${o.modalidade}` : ''}${precoEPrazo(o) ? ` ${precoEPrazo(o)}` : ''}${o.semQuoteId ? ' sem quote_id' : ''}`);
    const doSite = c.fonte === 'site' || c.fonte === 'memoria'
        ? `; ${c.opcoes.length} opções do site${opcoes.length ? ` (${opcoes.join('; ')})` : ''}`
        : '';
    return `${marca} ${pedido || '(sem número)'} (${modo}): original ${c.original.nome} ${estadoDaOriginal(c)}; fonte ${c.fonte}${doSite}; `
        + `${modo === 'simular' ? 'faria: ' : ''}${decisao}; CEP ${cepMascarado(cep)}${c.pesoEstimado ? '; peso de 1 kg' : ''}; ${c.ms} ms`
        + `${c.notas.length ? ` [${c.notas.join('; ')}]` : ''}`;
}
