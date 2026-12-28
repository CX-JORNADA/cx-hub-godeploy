import type { NormalizedOrder, NormalizedProduct } from '../../../shared/types/index';
import type { MarcaCxHub, ResendSubmissionData, SupportedBrand } from '../types/index';
import {
    anotacaoDaTroca,
    cepMascarado,
    NOME_DO_SERVICO,
    ondeCotou,
    precoEPrazo,
    servicoDoNome,
    type DecisaoDaCotacao,
    type FonteDaOpcao,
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

/** O que quem chama aceita na troca (`reshipment.carrier`, 2026-12-28): o lote que não pode ser trocado à revelia. */
export interface EscolhaDaTransportadora {
    /** Nunca trocar: sem cobertura, nada é criado nem gravado. */
    fixa: boolean;
    /** Os serviços que nunca podem ser a troca. */
    vetadas: string[];
}

/**
 * O `fixa` e o `vetadas` do corpo, ou o erro para o 400. O valor torto é recusado, e não ignorado como no `crossDedup`:
 * ignorado, o lote sairia pela transportadora que quem chamou proibiu.
 */
export function lerEscolha(corpo: unknown, marca: MarcaCxHub): EscolhaDaTransportadora | { erro: string } {
    const carrier = (corpo as { reshipment?: { carrier?: { fixa?: unknown; vetadas?: unknown } | null } | null } | null)?.reshipment?.carrier;
    const fixa = carrier?.fixa ?? false;
    const lista = carrier?.vetadas ?? [];
    if (typeof fixa !== 'boolean') return { erro: 'Invalid reshipment.carrier.fixa: expected boolean' };
    if (!Array.isArray(lista)) return { erro: 'Invalid reshipment.carrier.vetadas: expected array' };
    const vetadas = lista.map(v => (typeof v === 'string' ? servicoDoNome(v) : ''));
    const i = vetadas.findIndex(s => !(s in NOME_DO_SERVICO) && !chaveDoServico(marca, `EXPRESSO_${s}`));
    return i === -1 ? { fixa, vetadas } : { erro: `Invalid reshipment.carrier.vetadas: serviço desconhecido (${String(lista[i]).slice(0, 40)})` };
}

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
    marca: SupportedBrand, data: ResendSubmissionData, decisao: Extract<DecisaoDaCotacao, { tipo: 'troca' }>, onde?: string,
): ResendSubmissionData {
    const chave = chaveDoServico(marca, `EXPRESSO_${decisao.nova.servico}`);
    if (!chave || !data.apiData) return data;
    const anotacao = anotacaoDaTroca(
        decisao, data.transportadoraReenvio, chave.carrierName, data.apiData.shippingAddress.postal_code, data.apiData.carrierServiceName, onde,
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
        cd: orderData.cdOrigem,
        itens: orderData.produtos.map(p => ({
            sku: p.sku || p.id, quantidade: p.quantidade, preco: Number(String(p.preco ?? '').replace(',', '.')) || 0,
        })),
        prazo,
    };
}

/**
 * A linha da Ápice com a transportadora trocada: a da cotação ou, sem ela, a reserva. O porquê vai nos comentários. null
 * quando quem chamou não aceita a troca (`fixa`, ou a reserva entre as `vetadas`).
 */
export function trocarNaApice(
    data: ResendSubmissionData, desativada: ServicoDesativado, decisao: DecisaoDaCotacao | null, escolha: EscolhaDaTransportadora,
    onde = 'do site',
): ResendSubmissionData | null {
    const daCotacao = decisao?.tipo === 'troca' ? decisao : null;
    if (escolha.fixa || (!daCotacao && escolha.vetadas.includes(servicoDoNome(RESERVA_DA_APICE)))) return null;
    const nova = daCotacao ? nomeNoMapa('apice', daCotacao.nova.servico, daCotacao.nova.nome) : RESERVA_DA_APICE;
    const anotacao = daCotacao
        ? anotacaoDaTroca(daCotacao, data.transportadoraReenvio, nova, data.cep, desativada.servico)
        : `Original ${data.transportadoraReenvio}: ${desativada.resumo}; reenvio por ${nova} `
            + `(${decisao?.tipo === 'nenhuma_atende' ? `${onde === 'do site' ? 'o site' : 'a cotação'} não trouxe opção para o CEP` : 'sem cotação'})`;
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

/** O resumo e o detalhe de quando nenhuma transportadora atende, ou de quando a pedida não atende e é fixa. */
export function semCobertura(
    c: CotacaoDoReenvio, d: Extract<DecisaoDaCotacao, { tipo: 'nenhuma_atende' }>, cep: string,
): { resumo: string; detalhe: string } {
    const onde = ondeCotou(c.fontes);
    const quem = onde === 'do site' ? 'o site' : 'a cotação';
    const sobraram = [
        d.atendemForaDoMapa.length ? `${quem} trouxe só transportadoras sem cadastro no mapa do CX Hub: ${d.atendemForaDoMapa.join(', ')}` : '',
        d.atendemVetadas?.length ? `atendem, mas foram vetadas por quem chamou: ${d.atendemVetadas.join(', ')}` : '',
    ].filter(Boolean);
    const daOriginal = d.porque === 'desativada'
        ? `: ${servicoDesativado(c.original.servico)?.resumo || 'serviço desativado no CX Hub'}`
        : ' fora da cotação';
    return {
        resumo: d.fixa ? `A transportadora pedida é fixa e não pode ser usada (cotação ${onde})`
            : `Nenhuma transportadora ${d.atendemVetadas?.length ? 'permitida ' : ''}atende o CEP na cotação ${onde}`,
        detalhe: [
            `CEP ${cepMascarado(cep)}`,
            `original ${c.original.nome}${daOriginal}`,
            ...(d.fixa ? [] : sobraram.length ? sobraram : [`${quem} não trouxe nenhuma opção`]),
        ].join('; '),
    };
}

/**
 * A decisão da cotação na resposta do bot (o `cotacao`, e o `apiPreview.cotacao` do `testMode`), sempre que ela roda antes
 * da resposta: quem chama vê a transportadora que saiu e o porquê. Sem o CEP e sem a chave.
 *
 * O `original` segue sendo o nome, em texto, porque o Typebot e os lotes o leem: quem disse que ela atende vai no
 * `originalAtendePor`. O `preco` segue sendo o do site; o custo da Intelipost vai no `custo`.
 */
export function previaDaCotacao(marca: MarcaCxHub, c: CotacaoDoReenvio, modo: ModoDaCotacao): Record<string, unknown> {
    const d = c.decisao;
    return {
        modo,
        decisao: d.tipo,
        original: c.original.nome,
        originalAtendePor: atendePor(c),
        ...(d.tipo === 'troca' ? { transportadora: nomeNoMapa(marca, d.nova.servico, d.nova.nome), porque: d.porque } : {}),
        ...(d.tipo === 'nenhuma_atende' ? { porque: d.porque } : {}),
        ...(d.tipo === 'sem_resposta' ? { motivo: d.motivo } : {}),
        fonte: c.fonte,
        fontes: c.fontes,
        atendem: c.opcoes.map(o => ({
            nome: o.nome,
            modalidade: o.modalidade,
            preco: o.preco,
            prazoDias: o.prazoDias,
            fonte: o.fonte ?? 'site',
            custo: o.custo ?? null,
            custoPeloId: o.custoPeloId === true,
            semCustoIntelipost: o.custo == null,
            precoSite: o.preco,
        })),
        pesoEstimado: c.pesoEstimado,
    };
}

/** Quem disse que a original atende o CEP. Vazio quando ela não ficou, ou quando é dos Correios (ninguém é perguntado). */
function atendePor(c: CotacaoDoReenvio): Array<'intelipost' | 'site'> {
    const d = c.decisao;
    if (d.tipo !== 'original_atende' || d.correios) return [];
    return d.fonte === 'intelipost_e_site' ? ['intelipost', 'site'] : [d.fonte ?? 'site'];
}

const NOME_DA_FONTE: Record<FonteDaOpcao, string> = { intelipost: 'só na Intelipost', site: 'só no site', intelipost_e_site: 'nas duas' };

/** Como a original ficou na cotação, para o log. */
function estadoDaOriginal(c: CotacaoDoReenvio): string {
    if (servicoDesativado(c.original.servico)) return 'desativada (nunca usada)';
    if (c.fonte === 'correios') return 'dos Correios (fica sem cotar)';
    if (c.decisao.tipo === 'sem_resposta') return 'sem resposta';
    return c.decisao.tipo === 'original_atende' ? 'atende' : 'fora da cotação';
}

/** A decisão no log; com as duas fontes, com quem trouxe a transportadora que saiu. */
function textoDaDecisao(marca: MarcaCxHub, d: DecisaoDaCotacao): string {
    if (d.tipo === 'nenhuma_atende') return d.fixa ? 'a pedida não atende e é fixa: nada gravado' : 'nenhuma atende: registro sem automação';
    if (d.tipo === 'sem_resposta') return `sem resposta: ${d.motivo}`;
    const saiu = d.tipo === 'troca' ? d.nova : d;
    const detalhe = [precoEPrazo(saiu), saiu.fonte ? NOME_DA_FONTE[saiu.fonte] : ''].filter(Boolean).join(', ');
    return `${d.tipo === 'troca' ? `troca por ${nomeNoMapa(marca, d.nova.servico, d.nova.nome)}` : 'segue com a original'}${detalhe ? ` (${detalhe})` : ''}`;
}

/**
 * A linha do log de uma cotação (pedido do usuário: "uma linha por cotação, sem o CEP completo"): a original, de onde veio
 * a resposta, as opções, a decisão e o trecho do CEP. As mensagens de erro são as das fontes, sem dado da cliente.
 */
export function linhaDaCotacao(marca: MarcaCxHub, pedido: string, cep: string, c: CotacaoDoReenvio, modo: ModoDaCotacao): string {
    const comIntelipost = c.fontes.intelipost !== 'nao_perguntada';
    const opcoes = c.opcoes.map(o => `${o.nome}${o.modalidade ? ` ${o.modalidade}` : ''}${precoEPrazo(o) ? ` ${precoEPrazo(o)}` : ''}`
        + `${o.fonte ? `, ${NOME_DA_FONTE[o.fonte]}` : ''}${o.semQuoteId ? ' sem quote_id' : ''}`);
    const doSite = c.fonte === 'correios' || c.fonte === 'nenhuma' ? ''
        : `; ${c.opcoes.length} opções ${ondeCotou(c.fontes)}${opcoes.length ? ` (${opcoes.join('; ')})` : ''}`;
    const fontes = comIntelipost ? ` (Intelipost: ${c.fontes.intelipost}; site: ${c.fontes.site})` : '';
    return `${marca} ${pedido || '(sem número)'} (${modo}): original ${c.original.nome} ${estadoDaOriginal(c)}; fonte ${c.fonte}${fontes}${doSite}; `
        + `${modo === 'simular' ? 'faria: ' : ''}${textoDaDecisao(marca, c.decisao)}; CEP ${cepMascarado(cep)}${c.pesoEstimado ? '; peso de 1 kg' : ''}; ${c.ms} ms`
        + `${c.notas.length ? ` [${c.notas.join('; ')}]` : ''}`;
}
