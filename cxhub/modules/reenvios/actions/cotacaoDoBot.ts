import type { NormalizedOrder, NormalizedProduct } from '../../../shared/types/index';
import type { ResendSubmissionData, SupportedBrand } from '../types/index';
import {
    anotacaoDaTroca,
    cepMascarado,
    custoEPrazo,
    NOME_DO_SERVICO,
    type DecisaoDaCotacao,
    type ItemCotacao,
    type ModoDaCotacao,
    type Veredito,
} from '../../../shared/lib/intelipost/cotacao';
import type { CotacaoDoReenvio, PedidoParaCotar } from '../../../shared/lib/intelipost/cotacaoServer';
import { servicoDesativado } from '../../../shared/lib/servicosDesativados';
import { chaveDoServico } from './carrierMap';

/**
 * A cotação no reenvio do bot (2026-12-08): o que liga a cotação da Intelipost (`shared/lib/intelipost/cotacao*.ts`) ao
 * reenvio montado pelo `buildBotResendData`. O pedido para cotar sai do `apiData` (a transportadora, o CEP de entrega e
 * os itens), e a troca volta para ele, para a coluna e para os comentários.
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
        cd: orderData.cdOrigem,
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

/** O nome de uma transportadora da cotação: a chave do mapa da marca, o nome do serviço ou o do cadastro. */
function nomeNoMapa(marca: SupportedBrand, servico: string, nome: string): string {
    return chaveDoServico(marca, `EXPRESSO_${servico}`)?.carrierName || NOME_DO_SERVICO[servico] || nome;
}

const doTipo = <T extends Veredito['resultado']>(vs: Veredito[], r: T) =>
    vs.filter((v): v is Extract<Veredito, { resultado: T }> => v.resultado === r);

/** O motivo e o detalhe do registro sem automação quando nenhuma transportadora atende. */
export function semCobertura(c: CotacaoDoReenvio, cep: string): { motivo: string; detalhe: string } {
    const naoAtendem = doTipo(c.vereditos, 'nao_atende').map(v => v.nome);
    const porque = c.decisao.tipo === 'nenhuma_atende' ? c.decisao.porque : null;
    const foraDoMapa = c.decisao.tipo === 'nenhuma_atende' ? c.decisao.atendemForaDoMapa : [];
    const daOriginal = porque === 'desativada'
        ? `: ${servicoDesativado(c.original.servico)?.resumo || 'serviço desativado no CX Hub'}`
        : porque === 'fora_do_cadastro' ? ' fora do cadastro da conta' : ' não atende';
    return {
        motivo: 'Nenhuma transportadora atende o CEP na Intelipost — registrado sem automação',
        detalhe: [
            `CEP ${cepMascarado(cep)}`,
            `original ${c.original.nome}${daOriginal}`,
            naoAtendem.length ? `não atendem: ${naoAtendem.join(', ')}` : '',
            foraDoMapa.length ? `atendem, mas sem cadastro no mapa do CX Hub: ${foraDoMapa.join(', ')}` : '',
        ].filter(Boolean).join('; '),
    };
}

/**
 * A decisão da cotação na resposta do bot (o `cotacao`, e o `apiPreview.cotacao` do `testMode`), sempre que ela roda antes
 * da resposta: quem chama vê a transportadora que saiu e o porquê. Sem o CEP e sem a chave.
 */
export function previaDaCotacao(marca: SupportedBrand, c: CotacaoDoReenvio, modo: ModoDaCotacao): Record<string, unknown> {
    const d = c.decisao;
    return {
        modo,
        decisao: d.tipo,
        original: c.original.nome,
        ...(d.tipo === 'troca' ? { transportadora: nomeNoMapa(marca, d.nova.servico, d.nova.nome), porque: d.porque } : {}),
        ...(d.tipo === 'nenhuma_atende' ? { porque: d.porque } : {}),
        ...(d.tipo === 'sem_resposta' ? { motivo: d.motivo } : {}),
        atendem: doTipo(c.vereditos, 'atende').map(v => ({ nome: v.nome, preco: v.preco, prazoDias: v.prazoDias })),
        naoAtendem: doTipo(c.vereditos, 'nao_atende').map(v => v.nome),
        semResposta: doTipo(c.vereditos, 'erro').map(v => v.nome),
        cadastro: c.cadastro,
        origemEstimada: c.origemEstimada,
        pesoEstimado: c.pesoEstimado,
    };
}

/** Como a original ficou na cotação, para o log. */
function estadoDaOriginal(c: CotacaoDoReenvio): string {
    if (servicoDesativado(c.original.servico)) return 'desativada (não perguntada)';
    const v = c.vereditos.find(x => x.id === c.original.id);
    if (!v) return c.cadastro === 'nenhum' ? 'sem cadastro' : 'fora do cadastro';
    return v.resultado === 'atende' ? 'atende' : v.resultado === 'nao_atende' ? 'não atende' : 'sem resposta';
}

/**
 * A linha do log de uma cotação (pedido do usuário: "uma linha por cotação, sem o CEP completo"): a original, as
 * contagens, a decisão e o trecho do CEP. As mensagens de erro são as da Intelipost ou do GoAccess, sem dado da cliente.
 */
export function linhaDaCotacao(marca: SupportedBrand, pedido: string, cep: string, c: CotacaoDoReenvio, modo: ModoDaCotacao): string {
    const d = c.decisao;
    const contar = (r: Veredito['resultado']) => c.vereditos.filter(v => v.resultado === r).length;
    const daMemoria = c.vereditos.filter(v => v.daMemoria).length;
    const decisao = d.tipo === 'original_atende' ? `segue com a original${custoEPrazo(d) ? ` (${custoEPrazo(d)})` : ''}`
        : d.tipo === 'troca' ? `troca por ${nomeNoMapa(marca, d.nova.servico, d.nova.nome)}${custoEPrazo(d.nova) ? ` (${custoEPrazo(d.nova)})` : ''}`
            : d.tipo === 'nenhuma_atende' ? 'nenhuma atende: registro sem automação'
                : `sem resposta: ${d.motivo}`;
    const erros = doTipo(c.vereditos, 'erro').map(v => `${v.nome}: ${v.mensagem}`).join('; ');
    return `${marca} ${pedido || '(sem número)'} (${modo}): original ${c.original.nome} ${estadoDaOriginal(c)}; `
        + `cadastro ${c.cadastro}; ${contar('atende')} atendem, ${contar('nao_atende')} não atendem, ${contar('erro')} sem resposta`
        + `${daMemoria ? ` (${daMemoria} da memória)` : ''}; ${modo === 'simular' ? 'faria: ' : ''}${decisao}; CEP ${cepMascarado(cep)}`
        + `${c.origemEstimada ? '; origem do CD' : ''}${c.pesoEstimado ? '; peso de 1 kg' : ''}; ${c.ms} ms`
        + `${erros ? ` (${erros.slice(0, 300)})` : ''}${c.notas.length ? ` [${c.notas.join('; ')}]` : ''}`;
}
