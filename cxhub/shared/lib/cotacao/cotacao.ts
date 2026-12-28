import { servicoDesativado } from '../servicosDesativados';
import type { OpcaoDaIntelipost, RespostaDaIntelipost } from './cotacaoDaIntelipost';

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
 *
 * Desde 2026-12-28, a Intelipost é perguntada junto (`cotacaoDaIntelipost.ts`, com o incidente que
 * a trouxe de volta): a original atende se uma das duas a trouxe, e a troca é pelo menor custo da Intelipost.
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
export const CAIXA = { width: 15, height: 15, length: 15 };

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

/** A remessa mais recente do pedido no Data Mart: o peso e o valor da NF; a origem e o canal só vão à Intelipost. */
export interface Remessa {
    peso: number;
    valor: number | null;
    /** O CEP de origem com 8 dígitos, ou ''. */
    origem?: string;
    /** O `sales_channel` da Intelipost (RITUARIA-ES), ou ''. */
    canal?: string;
}

function positivoOuNulo(v: unknown): number | null {
    const n = Number(v);
    return v != null && v !== '' && Number.isFinite(n) && n > 0 ? n : null;
}

/** A remessa de uma linha do Data Mart (`[dispatched_weight, invoice_products_value, origin_zip_code, sales_channel]`); null sem peso. */
export function remessaDaLinha(linha: unknown[] | undefined): Remessa | null {
    if (!Array.isArray(linha)) return null;
    const peso = positivoOuNulo(linha[0]);
    if (peso == null) return null;
    const origem = cepDigitos(linha[2]).padStart(8, '0');
    return {
        peso, valor: positivoOuNulo(linha[1]),
        origem: origem.length === 8 && Number(origem) > 0 ? origem : '', canal: String(linha[3] ?? '').trim().slice(0, 60),
    };
}

/** Um item do reenvio: o SKU, a quantidade e o preço unitário. */
export interface ItemCotacao {
    sku: string;
    quantidade: number;
    preco: number;
}

const arredondar = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas;

/** O peso da remessa (`PESO_RESERVA_KG` sem ela) e o de cada unidade; `unitario` null sem itens. */
export function pesoPorUnidade(itens: ItemCotacao[], remessa: Remessa | null): { total: number; unitario: number | null } {
    const total = remessa ? remessa.peso : PESO_RESERVA_KG;
    const unidades = itens.reduce((s, i) => s + i.quantidade, 0);
    return { total, unitario: unidades > 0 ? arredondar(total / unidades, 3) : null };
}

/**
 * O corpo do `POST /quote/{marca}` do site (o da Central, `corpoDaCotacaoDoSite`): o CEP de destino com hífen e os SKUs,
 * com o peso da remessa dividido pelas unidades (`PESO_RESERVA_KG` sem remessa) e a caixa de 15 cm. Sem itens, um SKU só
 * com o valor da NF.
 */
export function corpoDaCotacao(destino: string, itens: ItemCotacao[], remessa: Remessa | null): Record<string, unknown> {
    const { total, unitario } = pesoPorUnidade(itens, remessa);
    const skus = unitario != null
        ? itens.map(i => ({ sku: i.sku, weight: unitario, price: arredondar(i.preco, 2), quantity: i.quantidade, ...CAIXA }))
        : [{ sku: 'PEDIDO', weight: total, price: (remessa && remessa.valor) || 0, quantity: 1, ...CAIXA }];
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
export type CotacaoDoSite = { ok: true; opcoes: OpcaoDoSite[] } | {
    ok: false;
    mensagem: string;
    /** Nem chegou a ser perguntado (sem a chave, sem tempo). */
    semPergunta?: true;
};

export type FonteDaOpcao = 'intelipost' | 'site' | 'intelipost_e_site';

/**
 * Uma opção da cotação. Só com o site, é a dele. Com as duas fontes, `fonte` diz quem a trouxe, `preco` segue sendo o do
 * site (null sem ele) e o `prazoDias` é o da Intelipost quando ela a cotou.
 */
export interface OpcaoDaCotacao extends OpcaoDoSite {
    fonte?: FonteDaOpcao;
    /** O custo da transportadora na Intelipost; null sem ele. */
    custo?: number | null;
    /** O custo veio da segunda rodada: só o site trouxe a opção, e a Intelipost a cotou pelo id. */
    custoPeloId?: true;
}

/**
 * O texto de erro que a resposta traz (`message`, `error` ou `detail`, em texto ou com `message`; na Intelipost, os
 * `messages[].text`), ou ''. O CEP que o
 * texto repetir sai mascarado: a mensagem vai ao log, à saúde, ao aviso e à resposta, e o CEP é da cliente.
 */
export function mensagemDaCotacao(resposta: unknown): string {
    if (!resposta || typeof resposta !== 'object') return '';
    const r = resposta as { messages?: unknown; message?: unknown; error?: unknown; detail?: unknown };
    const lista = Array.isArray(r.messages) ? r.messages.map(m => (m as { text?: unknown } | null)?.text).filter(t => typeof t === 'string') : [];
    const v = lista.join('; ') || r.message || r.error || r.detail;
    const texto = typeof v === 'string' ? v : v && typeof (v as { message?: unknown }).message === 'string' ? (v as { message: string }).message : '';
    return texto.replace(/(?<!\d)(\d{5})-?\d{3}(?!\d)/g, '$1-xxx').trim().slice(0, 200);
}

export const numeroOuNulo = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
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

/** Por que a original não fica: a cotação não a trouxe para o CEP, ou ela é de um serviço desativado. */
export type PorqueDaOriginal = 'nao_atende' | 'desativada';

export type DecisaoDaCotacao =
    | {
        tipo: 'original_atende';
        prazoDias: number | null;
        preco: number | null;
        /** A original é dos Correios e ficou sem cotar. */
        correios?: true;
        fonte?: FonteDaOpcao;
        custo?: number | null;
        custoPeloId?: true;
    }
    | { tipo: 'troca'; porque: PorqueDaOriginal; nova: OpcaoDaCotacao }
    | {
        tipo: 'nenhuma_atende';
        porque: PorqueDaOriginal;
        atendemForaDoMapa: string[];
        /** As que atendem e quem chamou vetou (`carrier.vetadas`). */
        atendemVetadas?: string[];
        /** Quem chamou não aceita troca (`carrier.fixa`): as outras nem foram olhadas. */
        fixa?: true;
    }
    | { tipo: 'sem_resposta'; motivo: string };

/** A Intelipost respondeu a alguma das duas perguntas. Sem isso, vale só o site. */
export function intelipostRespondeu(i: RespostaDaIntelipost | null | undefined): i is RespostaDaIntelipost {
    return !!i && (i.original?.ok === true || i.conta.ok);
}

/** As que a Intelipost cotou sem ajuda do site, pelo serviço. A pergunta com o id da original vale mais que a da conta. */
export function cotadasPelaIntelipost(i: RespostaDaIntelipost): Map<string, OpcaoDaIntelipost> {
    const cotadas = new Map<string, OpcaoDaIntelipost>();
    for (const r of [i.original, i.conta]) {
        for (const o of r?.ok ? r.opcoes : []) if (!cotadas.has(o.servico)) cotadas.set(o.servico, o);
    }
    return cotadas;
}

/**
 * As opções da cotação. Sem a Intelipost, as do site, na ordem dele. Com ela, a união das duas por serviço, do menor custo
 * da Intelipost para o maior (no empate, o prazo); as sem custo ficam no fim, pelo prazo. O preço do site nunca entra na
 * ordem: ele é o frete da cliente (pode ser R$ 0), não o custo.
 */
export function opcoesDaCotacao(site: CotacaoDoSite, intelipost?: RespostaDaIntelipost | null): OpcaoDaCotacao[] {
    const doSite = site.ok ? site.opcoes : [];
    if (!intelipostRespondeu(intelipost)) return doSite;
    const cotadas = cotadasPelaIntelipost(intelipost);
    const opcoes = doSite.map((o): OpcaoDaCotacao => {
        const cotada = cotadas.get(o.servico);
        const peloId = cotada ? undefined : intelipost.peloId.get(o.servico);
        const custo = (cotada ?? peloId)?.custo ?? null;
        return {
            ...o,
            prazoDias: (cotada ?? peloId)?.prazoDias ?? o.prazoDias,
            fonte: cotada ? 'intelipost_e_site' : 'site',
            custo,
            ...(peloId && custo != null ? { custoPeloId: true as const } : {}),
        };
    });
    for (const o of cotadas.values()) {
        if (!doSite.some(s => s.servico === o.servico)) opcoes.push({ ...o, modalidade: '', preco: null, fonte: 'intelipost' });
    }
    return opcoes.sort((a, b) => chave(a.custo ?? null) - chave(b.custo ?? null) || chave(a.prazoDias) - chave(b.prazoDias));
}

/**
 * A decisão da cotação (pedidos do usuário em 07/12, 10/12 e 28/12/2026). `site` null: a original é dos Correios, e
 * ninguém foi perguntado. `podeUsar`: o serviço tem chave no `CARRIER_MAP` da marca (sem ela, o reenvio não teria o id do
 * Cosmos).
 * - a original dos Correios fica (`originalSemCotar`);
 * - sem a Intelipost (não perguntada, ou sem resposta), vale o site: a original na resposta fica; fora dela, a troca é
 *   pelo menor preço (no empate, o prazo; depois, a ordem da resposta);
 * - com a Intelipost: a original fica se uma das duas a trouxe; senão, a troca é a primeira de `opcoesDaCotacao`. A
 *   original só "não atende" se alguém disse isso: a Intelipost, pelo id dela, ou o site;
 * - `fixa`: nunca troca. `vetadas`: nunca são a troca;
 * - sem nenhuma usável, "nenhuma atende"; sem quem responda, "sem resposta".
 */
export function decidirCotacao(e: {
    original: OriginalDaCotacao;
    site: CotacaoDoSite | null;
    podeUsar: (servico: string) => boolean;
    intelipost?: RespostaDaIntelipost | null;
    fixa?: boolean;
    vetadas?: readonly string[];
}): DecisaoDaCotacao {
    const { original, site, podeUsar, intelipost, vetadas = [] } = e;
    if (originalSemCotar(original.servico)) return { tipo: 'original_atende', prazoDias: null, preco: null, correios: true };
    if (!site) return { tipo: 'sem_resposta', motivo: 'o site não foi perguntado' };

    const desativada = servicoDesativado(original.servico) !== null;
    const comIntelipost = intelipostRespondeu(intelipost);
    const opcoes = opcoesDaCotacao(site, intelipost);
    const daOriginal = desativada || !original.servico ? undefined : opcoes.find(o => o.servico === original.servico);
    if (daOriginal) {
        const { prazoDias, preco, fonte, custo, custoPeloId } = daOriginal;
        return { tipo: 'original_atende', prazoDias, preco, ...(fonte ? { fonte, custo, custoPeloId } : {}) };
    }

    // Sem o site, a Intelipost precisa ter negado a original pelo id (a lista da conta não nega ninguém) e dado as outras.
    if (!site.ok && !(comIntelipost && intelipost.conta.ok && (desativada || intelipost.original?.ok))) {
        const doSite = site.semPergunta ? site.mensagem : `a cotação do site não respondeu (${site.mensagem})`;
        const falha = [intelipost?.original, intelipost?.conta].find(r => r && !r.ok);
        return { tipo: 'sem_resposta', motivo: falha && !falha.ok ? `${doSite}, e a Intelipost também não (${falha.mensagem})` : doSite };
    }
    const porque: PorqueDaOriginal = desativada ? 'desativada' : 'nao_atende';
    if (e.fixa) return { tipo: 'nenhuma_atende', porque, atendemForaDoMapa: [], fixa: true };

    const livres = opcoes.filter(o => !vetadas.includes(o.servico));
    const usaveis = livres.filter(o => podeUsar(o.servico));
    if (usaveis.length) return { tipo: 'troca', porque, nova: comIntelipost ? usaveis[0] : [...usaveis].sort(maisBarata)[0] };
    const atendemVetadas = opcoes.filter(o => vetadas.includes(o.servico)).map(o => o.nome);
    return { tipo: 'nenhuma_atende', porque, atendemForaDoMapa: livres.map(o => o.nome), ...(atendemVetadas.length ? { atendemVetadas } : {}) };
}

const reais = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/**
 * O valor e o prazo de uma opção, para o log e a anotação, ou ''. Só com o site, "frete R$ 6,90, 3 dias"; com as duas
 * fontes, diz de onde veio o custo: "custo R$ 11,32 da Intelipost, 6 dias" ou "sem custo da Intelipost, frete do site…".
 */
export function precoEPrazo(o: Pick<OpcaoDaCotacao, 'preco' | 'prazoDias' | 'fonte' | 'custo' | 'custoPeloId'>): string {
    const prazo = o.prazoDias != null ? `${o.prazoDias} ${o.prazoDias === 1 ? 'dia' : 'dias'}` : '';
    const frete = o.preco != null ? `frete ${o.fonte ? 'do site ' : ''}${reais(o.preco)}` : '';
    const custo = !o.fonte ? '' : o.custo != null ? `custo ${reais(o.custo)} da Intelipost${o.custoPeloId ? ' pelo id' : ''}` : 'sem custo da Intelipost';
    return [custo, o.custo != null ? '' : frete, prazo].filter(Boolean).join(', ');
}

/**
 * A anotação da troca nos comentários da linha (o formato pedido pelo usuário em 07/12/2026): "Original DiasLog Standard
 * não atende o CEP 01310-xxx na cotação do site; reenvio por J&T Express (cotação: frete R$ 6,90, 3 dias)". `nomeDaNova`
 * é a chave do `CARRIER_MAP`, a mesma da coluna da transportadora do reenvio. A original desativada diz o porquê dela, sem
 * o CEP: "Original Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação…)".
 * `onde`: a cotação de quem respondeu (`ondeCotou`).
 */
export function anotacaoDaTroca(
    decisao: Extract<DecisaoDaCotacao, { tipo: 'troca' }>, nomeDaOriginal: string, nomeDaNova: string, cep: string,
    serviceNameDaOriginal?: string, onde = 'do site',
): string {
    const detalhe = precoEPrazo(decisao.nova);
    const nova = `reenvio por ${nomeDaNova} (cotação${detalhe ? `: ${detalhe}` : ''})`;
    if (decisao.porque === 'desativada') {
        const resumo = servicoDesativado(serviceNameDaOriginal)?.resumo || 'serviço desativado no CX Hub';
        return `Original ${nomeDaOriginal || '(sem nome)'}: ${resumo}; ${nova}`;
    }
    return `Original ${nomeDaOriginal || '(sem nome)'} não atende o CEP ${cepMascarado(cep)} na cotação ${onde}; ${nova}`;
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

/** Como cada fonte respondeu numa cotação. */
export interface FontesDaCotacao {
    /** `falhou`: não disse se a original atende o CEP. */
    intelipost: 'ok' | 'falhou' | 'nao_perguntada';
    site: 'ok' | 'memoria' | 'falhou' | 'nao_perguntado';
}

/** De quem é a cotação, para as frases: "na cotação do site", "na cotação da Intelipost e do site". */
export function ondeCotou(f: FontesDaCotacao): string {
    if (f.intelipost !== 'ok') return 'do site';
    return f.site === 'ok' || f.site === 'memoria' ? 'da Intelipost e do site' : 'da Intelipost';
}
