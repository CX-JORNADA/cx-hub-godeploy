import { servicoDesativado } from '../servicosDesativados';

/**
 * A cotação do frete no reenvio do bot (decisão deste app, 2026-12-08), puro: o corpo da pergunta, a leitura da resposta
 * e a decisão. A chamada HTTP, o Data Mart e a memória no env.DB são do `cotacaoServer.ts`.
 *
 * Por que existe: até a v37 o bot reenviava pela transportadora do pedido sem saber se ela atende o CEP. Quando não
 * atende, o reenvio voltava como "área não atendida" dias depois.
 *
 * De onde vem a resposta (2026-12-10, pedido do usuário: "a intelipost dá muita inconsistência, enquanto a api de cotação
 * funciona normal em todos os casos"): a API de cotação do site da Gobeaute, a mesma que o checkout usa e a reserva da
 * cotação da Central de Tickets (`src/cxhub/cotacao.ts` de lá, commit eb9e66d). De 08 a 10/12/2026 a cotação era a da
 * Intelipost pelo GoAccess, uma transportadora por chamada; desde 06/12 ela não cotava nenhuma transportadora do CD ES para
 * parte de SP, e o checkout seguia vendendo para lá pelo site.
 * - A pergunta: `POST {API_COTACAO_SITE}/{marca}` com o header `x-api-key` (o secret `COTACAO_GOBEAUTE_API_KEY`, uma chave
 *   para todas as marcas, a mesma da Central). O corpo leva o CEP de destino e os SKUs (peso em kg, preço, quantidade e a
 *   caixa de 15 cm). O CD de origem quem escolhe é o site, por isso ele não vai.
 * - A resposta: `{ quotes: [{ service_code: 'NORMAL_J&T', name: 'Normal', service: 'J&T', price: 6.9, days: 3, quote_id }] }`.
 *   `name` é a modalidade, `service` a transportadora, `price` o frete cobrado no checkout (arredondado em ,90, não o custo
 *   da transportadora) e `days` o prazo. O `quote_id` nulo é a contingência do site (sondas da Central, 08/12/2026).
 * - **O site só devolve o que o checkout venderia:** a melhor opção de cada modalidade, e não todas as que atendem o CEP.
 *
 * A decisão (pedidos do usuário em 07/12 e 10/12/2026):
 * - a original dos Correios (Sedex ou PAC) fica sempre, sem cotar: os Correios atendem todo CEP (a regra da Central de
 *   26/11/2026, "Sedex sempre na lista");
 * - a original que o site devolveu fica;
 * - a original fora da resposta (o checkout não a venderia para o CEP) ou desativada: troca pela opção de menor preço do
 *   site que o `CARRIER_MAP` da marca conhece; no empate, o menor prazo;
 * - nenhuma opção usável: registro sem automação;
 * - o site sem resposta: a rota recusa com 424, sem gravar nada.
 */

/** A API de cotação do site da Gobeaute (a do checkout). A marca vai no fim do caminho. */
export const API_COTACAO_SITE = 'https://cotacao.gobeaute.com.br/api/v1/quote';

/** Serviços que o Cosmos cadastra com outro nome para a mesma transportadora: um vale pelo outro na comparação. */
export const MESMO_METODO: Readonly<Record<string, string>> = { 'J&T_SP': 'J&T', MAGALOG_SP: 'MAGALOG' };

/** O nome de cada serviço do Cosmos no log e na anotação, quando o mapa da marca não dá outro. */
export const NOME_DO_SERVICO: Readonly<Record<string, string>> = {
    'J&T': 'J&T',
    DIASLOG_STANDARD: 'DiasLog Standard',
    LOGAN_EXPRESS: 'Logan Express',
    DIALOGO_STANDARD: 'Diálogo',
    ANJUN_EXPRESS: 'Anjun Express',
    LOG_SERVICOS: 'Log Serviços',
    LOGGI_STANDARD: 'Loggi',
    CORREIOS_SEDEX: 'Correios Sedex',
    DIASLOG_SP: 'DiasLog SP',
    CORREIOS_PAC: 'Correios PAC',
    DISSUDES_STANDARD: 'Dissudes',
    MAGALOG: 'Magalog',
};

/**
 * O serviço de um `service_name` do Cosmos ou de um nome do site: maiúsculas, sem acento, "_" no lugar dos espaços, sem a
 * modalidade na frente e com o `MESMO_METODO`. 'NORMAL_J&T_SP' → 'J&T'; 'Log Serviços' → 'LOG_SERVICOS'.
 */
export function servicoDoNome(nome: string | null | undefined): string {
    const servico = String(nome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim()
        .replace(/\s+/g, '_').replace(/^(NORMAL|EXPRESSO)_/, '');
    return MESMO_METODO[servico] || servico;
}

/** Os serviços dos Correios: a original deles nunca é trocada (pedido do usuário em 10/12/2026). */
const DOS_CORREIOS: ReadonlySet<string> = new Set(['CORREIOS_SEDEX', 'CORREIOS_PAC']);

/** A original fica sem cotar: é dos Correios e não está desativada. */
export function originalSemCotar(servico: string): boolean {
    return DOS_CORREIOS.has(servico) && servicoDesativado(servico) === null;
}

// ─── O corpo da pergunta ─────────────────────────────────────────────────────

/** O peso total quando o pedido não tem remessa com peso no Data Mart (a reserva do Cosmos e da Central). */
export const PESO_RESERVA_KG = 1;
const CAIXA = { width: 15, height: 15, length: 15 };

export function cepDigitos(cep: unknown): string {
    return String(cep ?? '').replace(/\D/g, '');
}

/** O CEP de 8 dígitos no formato da API ("01310-100"). */
export function cepComHifen(cep: string): string {
    return cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep;
}

/** O CEP sem os 3 últimos dígitos ("01310-xxx"), para o log e a anotação: o CEP inteiro é dado da cliente. */
export function cepMascarado(cep: string): string {
    const d = cepDigitos(cep);
    return d.length >= 5 ? `${d.slice(0, 5)}-xxx` : 'sem CEP';
}

/** A remessa mais recente do pedido no Data Mart: o peso e o valor da NF. */
export interface Remessa {
    peso: number;
    valor: number | null;
}

function positivoOuNulo(v: unknown): number | null {
    const n = Number(v);
    return v != null && v !== '' && Number.isFinite(n) && n > 0 ? n : null;
}

/** A remessa de uma linha do Data Mart (`[dispatched_weight, invoice_products_value]`); null sem peso. */
export function remessaDaLinha(linha: unknown[] | undefined): Remessa | null {
    if (!Array.isArray(linha)) return null;
    const peso = positivoOuNulo(linha[0]);
    return peso == null ? null : { peso, valor: positivoOuNulo(linha[1]) };
}

/** Um item do reenvio: o SKU, a quantidade e o preço unitário. */
export interface ItemCotacao {
    sku: string;
    quantidade: number;
    preco: number;
}

const arredondar = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas;

/**
 * O corpo do `POST /quote/{marca}` do site (o da Central, `corpoDaCotacaoDoSite`): o CEP de destino com hífen e os SKUs,
 * com o peso da remessa dividido pelas unidades (`PESO_RESERVA_KG` sem remessa) e a caixa de 15 cm. Sem itens, um SKU só
 * com o valor da NF.
 */
export function corpoDaCotacao(destino: string, itens: ItemCotacao[], remessa: Remessa | null): Record<string, unknown> {
    const pesoTotal = remessa ? remessa.peso : PESO_RESERVA_KG;
    const unidades = itens.reduce((s, i) => s + i.quantidade, 0);
    const skus = unidades > 0
        ? itens.map(i => ({ sku: i.sku, weight: arredondar(pesoTotal / unidades, 3), price: arredondar(i.preco, 2), quantity: i.quantidade, ...CAIXA }))
        : [{ sku: 'PEDIDO', weight: pesoTotal, price: (remessa && remessa.valor) || 0, quantity: 1, ...CAIXA }];
    return { zipcode: cepComHifen(destino), skus, cart: { promocode: null } };
}

// ─── A resposta ──────────────────────────────────────────────────────────────

/** Uma opção que o site devolveu para o CEP. */
export interface OpcaoDoSite {
    /**
     * O serviço do Cosmos sem a modalidade ('J&T', 'LOGAN_EXPRESS'): o do `service_code` ou, quando o CX Hub não conhece
     * o dele, o do nome. É por ele que a opção casa com a original e com o `CARRIER_MAP` da marca.
     */
    servico: string;
    /** A transportadora como o site a chama ("Logan Express"). */
    nome: string;
    /** A modalidade do site ("Normal", "Expresso"). */
    modalidade: string;
    prazoDias: number | null;
    /** O frete cobrado no checkout para o CEP (arredondado em ,90), não o custo da transportadora. */
    preco: number | null;
    /** Veio sem `quote_id`: a contingência do site. Vale igual; só aparece no log. */
    semQuoteId?: true;
}

/** O que o site respondeu: as opções (vazia = nenhuma atende o CEP), ou a falha. */
export type CotacaoDoSite = { ok: true; opcoes: OpcaoDoSite[] } | { ok: false; mensagem: string };

/**
 * O texto de erro que a resposta traz (`message`, `error` ou `detail`, em texto ou com `message`), ou ''. O CEP que o
 * texto repetir sai mascarado: a mensagem vai ao log, à saúde, ao aviso e à resposta, e o CEP é da cliente.
 */
export function mensagemDaCotacao(resposta: unknown): string {
    if (!resposta || typeof resposta !== 'object') return '';
    const r = resposta as { message?: unknown; error?: unknown; detail?: unknown };
    const v = r.message || r.error || r.detail;
    const texto = typeof v === 'string' ? v : v && typeof (v as { message?: unknown }).message === 'string' ? (v as { message: string }).message : '';
    return texto.replace(/(?<!\d)(\d{5})-?\d{3}(?!\d)/g, '$1-xxx').trim().slice(0, 200);
}

const numeroOuNulo = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const chave = (v: number | null) => (v == null ? Number.POSITIVE_INFINITY : v);

/** A opção que vale mais na troca: o menor preço; no empate, o menor prazo. Negativo quando `a` vem antes. */
function maisBarata(a: OpcaoDoSite, b: OpcaoDoSite): number {
    return chave(a.preco) - chave(b.preco) || chave(a.prazoDias) - chave(b.prazoDias);
}

/**
 * A resposta do site em opções. O serviço sai do `service_code` (NORMAL_J&T → J&T) ou, quando o CX Hub não o conhece, do
 * nome ("DiasLog Standard"). O mesmo serviço nas duas modalidades fica uma vez, com o menor preço (no empate, o menor
 * prazo). O serviço desativado (`servicosDesativados.ts`, a DiasLog SP) fica de fora: ele nunca é escolhido.
 */
export function leituraDaCotacao(status: number, corpo: unknown, marca?: string): CotacaoDoSite {
    if (status !== 200) return { ok: false, mensagem: mensagemDaCotacao(corpo) || `HTTP ${status}` };
    const quotes = (corpo as { quotes?: unknown } | null)?.quotes;
    if (!Array.isArray(quotes)) return { ok: false, mensagem: 'resposta sem quotes' };
    const opcoes: OpcaoDoSite[] = [];
    for (const q of quotes) {
        if (!q || typeof q !== 'object') continue;
        const c = q as { service_code?: unknown; service?: unknown; name?: unknown; price?: unknown; days?: unknown; quote_id?: unknown };
        const candidatos = [servicoDoNome(String(c.service_code ?? '')), servicoDoNome(String(c.service ?? ''))].filter(Boolean);
        if (!candidatos.length || candidatos.some(s => servicoDesativado(s, marca))) continue;
        const servico = candidatos.find(s => NOME_DO_SERVICO[s]) || candidatos[0];
        const opcao: OpcaoDoSite = {
            servico,
            nome: String(c.service ?? '').trim().slice(0, 80) || NOME_DO_SERVICO[servico] || servico,
            modalidade: String(c.name ?? '').trim().slice(0, 40),
            prazoDias: numeroOuNulo(c.days),
            preco: numeroOuNulo(c.price),
            ...(c.quote_id == null ? { semQuoteId: true as const } : {}),
        };
        const i = opcoes.findIndex(o => o.servico === servico);
        if (i === -1) opcoes.push(opcao);
        else if (maisBarata(opcao, opcoes[i]) < 0) opcoes[i] = opcao;
    }
    return { ok: true, opcoes };
}

// ─── A decisão ───────────────────────────────────────────────────────────────

/** A transportadora do reenvio antes da cotação: o serviço do Cosmos sem a modalidade e o nome da coluna. */
export interface OriginalDaCotacao {
    servico: string;
    nome: string;
}

/** Por que a original não fica: o site não a devolveu para o CEP, ou ela é de um serviço desativado. */
export type PorqueDaOriginal = 'nao_atende' | 'desativada';

export type DecisaoDaCotacao =
    | {
        tipo: 'original_atende';
        prazoDias: number | null;
        preco: number | null;
        /** A original é dos Correios e ficou sem cotar. */
        correios?: true;
    }
    | { tipo: 'troca'; porque: PorqueDaOriginal; nova: OpcaoDoSite }
    | { tipo: 'nenhuma_atende'; porque: PorqueDaOriginal; atendemForaDoMapa: string[] }
    | { tipo: 'sem_resposta'; motivo: string };

/**
 * A decisão da cotação (pedidos do usuário em 07/12 e 10/12/2026). `site` null: a original é dos Correios, e o site não
 * foi perguntado. `podeUsar`: o serviço tem chave no `CARRIER_MAP` da marca (sem ela, o reenvio não teria o id do Cosmos).
 * - a original dos Correios fica (`originalSemCotar`);
 * - o site sem resposta: sem resposta;
 * - a original na resposta: fica, com o preço e o prazo do site;
 * - fora dela, ou desativada: a de menor preço entre as que o mapa conhece; no empate, o menor prazo; depois, a ordem da
 *   resposta. Sem nenhuma, "nenhuma atende", com as que atendem e o mapa não conhece.
 */
export function decidirCotacao(e: {
    original: OriginalDaCotacao;
    site: CotacaoDoSite | null;
    podeUsar: (servico: string) => boolean;
}): DecisaoDaCotacao {
    const { original, site, podeUsar } = e;
    if (originalSemCotar(original.servico)) return { tipo: 'original_atende', prazoDias: null, preco: null, correios: true };
    if (!site) return { tipo: 'sem_resposta', motivo: 'o site não foi perguntado' };
    if (!site.ok) return { tipo: 'sem_resposta', motivo: `a cotação do site não respondeu (${site.mensagem})` };

    const desativada = servicoDesativado(original.servico) !== null;
    const daOriginal = desativada || !original.servico ? undefined : site.opcoes.find(o => o.servico === original.servico);
    if (daOriginal) return { tipo: 'original_atende', prazoDias: daOriginal.prazoDias, preco: daOriginal.preco };
    const porque: PorqueDaOriginal = desativada ? 'desativada' : 'nao_atende';

    const usaveis = site.opcoes.filter(o => podeUsar(o.servico));
    if (usaveis.length) {
        const ordem = new Map(site.opcoes.map((o, i) => [o.servico, i] as const));
        const nova = [...usaveis].sort((a, b) => maisBarata(a, b) || (ordem.get(a.servico) ?? 0) - (ordem.get(b.servico) ?? 0))[0];
        return { tipo: 'troca', porque, nova };
    }
    return { tipo: 'nenhuma_atende', porque, atendemForaDoMapa: site.opcoes.map(o => o.nome) };
}

const reais = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/** O frete e o prazo de uma opção, para o log e a anotação ("frete R$ 6,90, 3 dias"), ou ''. */
export function precoEPrazo(o: { preco: number | null; prazoDias: number | null }): string {
    const prazo = o.prazoDias != null ? `${o.prazoDias} ${o.prazoDias === 1 ? 'dia' : 'dias'}` : '';
    return [o.preco != null ? `frete ${reais(o.preco)}` : '', prazo].filter(Boolean).join(', ');
}

/**
 * A anotação da troca nos comentários da linha (o formato pedido pelo usuário em 07/12/2026): "Original DiasLog Standard
 * não atende o CEP 01310-xxx na cotação do site; reenvio por J&T Express (cotação: frete R$ 6,90, 3 dias)". `nomeDaNova`
 * é a chave do `CARRIER_MAP`, a mesma da coluna da transportadora do reenvio. A original desativada diz o porquê dela, sem
 * o CEP: "Original Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação…)".
 */
export function anotacaoDaTroca(
    decisao: Extract<DecisaoDaCotacao, { tipo: 'troca' }>, nomeDaOriginal: string, nomeDaNova: string, cep: string,
    serviceNameDaOriginal?: string,
): string {
    const detalhe = precoEPrazo(decisao.nova);
    const nova = `reenvio por ${nomeDaNova} (cotação${detalhe ? `: ${detalhe}` : ''})`;
    if (decisao.porque === 'desativada') {
        const resumo = servicoDesativado(serviceNameDaOriginal)?.resumo || 'serviço desativado no CX Hub';
        return `Original ${nomeDaOriginal || '(sem nome)'}: ${resumo}; ${nova}`;
    }
    return `Original ${nomeDaOriginal || '(sem nome)'} não atende o CEP ${cepMascarado(cep)} na cotação do site; ${nova}`;
}

// ─── O interruptor ───────────────────────────────────────────────────────────

/**
 * O secret `COTACAO_NO_BOT`: `desligado` (ou ausente) não cota; `simular` cota em segundo plano e só registra no log o que
 * faria; `ligado` cota antes do Cosmos e aplica a decisão. Outro valor vale como desligado, com `invalido` para o log.
 */
export type ModoDaCotacao = 'desligado' | 'simular' | 'ligado';

export function modoDaCotacao(valor: string | null | undefined): { modo: ModoDaCotacao; invalido?: string } {
    const v = String(valor ?? '').trim().toLowerCase();
    if (!v || v === 'desligado') return { modo: 'desligado' };
    if (v === 'simular' || v === 'ligado') return { modo: v };
    return { modo: 'desligado', invalido: v.slice(0, 30) };
}
