import { servicoDesativado } from '../servicosDesativados';
import { pausaDepoisDoLimite } from '../shopify/gateway';

/**
 * A cotação da Intelipost no reenvio do bot (decisão deste app, 2026-12-08), puro: o corpo da pergunta, a leitura da
 * resposta, a fila no ritmo do GoAccess e a decisão. A chamada HTTP, o Data Mart e a memória no env.DB são do
 * `cotacaoServer.ts`.
 *
 * Por que existe: até a v37 o bot reenviava pela transportadora do pedido sem saber se ela atende o CEP. Quando não
 * atende, o reenvio voltava como "área não atendida" dias depois. A Central de Tickets cota o reenvio da tela desde
 * 01/12/2026, e esta é a mesma regra (`src/cxhub/cotacao.ts` e `transportadoras.ts` de lá, commit 3518184), trazida para
 * o bot, sem a reserva da cotação do site e sem a área não atendida pelo rastreio.
 *
 * A pergunta, uma transportadora por chamada: `POST {INTELIPOST_GATEWAY_URL}/{marca}/quote_by_product`, com
 * `additional_information.delivery_method_ids = [o id dela]`. Sem o id, a Intelipost só devolve a melhor de cada
 * modalidade (sondas da Central, 30/11 e 01/12/2026). A chave precisa da escrita liberada no GoAccess: sem ela, 403
 * `write_not_allowed`.
 * - 200 com a opção dela = atende; 200 sem ela, ou 400 `quote.no.delivery.options` = não atende;
 * - o resto (401, 403, 429 depois do prazo, 5xx, tempo esgotado) = sem resposta.
 *
 * Quem é perguntado: o cadastro de transportadoras da conta da marca na Intelipost (`GET {base}/{marca}/info`, o
 * `content.delivery_methods[]`), a do reenvio primeiro. A que está fora do cadastro (a Loggi, o PAC, a DiasLog SP e a
 * DiasLog RJ em 04/12/2026) vale como "não atende" e nem é perguntada.
 *
 * A decisão (pedido do usuário em 07/12/2026): a do reenvio atende ⇒ segue com ela; não atende ⇒ troca automática pela
 * de menor custo entre as que atendem (no empate, o menor prazo), com a anotação na linha; nenhuma atende ⇒ registro
 * sem automação; sem resposta ⇒ a rota recusa com 424, sem gravar nada, e a próxima tentativa reaproveita o que já foi
 * respondido (a memória de 3 dias).
 */

/**
 * O serviço do Cosmos (o `service_name` sem `NORMAL_` ou `EXPRESSO_`) → o `delivery_method_id` da Intelipost. Da coluna
 * `intelipost_id` da tabela `carriers` do Cosmos (banco 38), igual nas organizações. A DiasLog RJ (22482) e a Rede Sul
 * (885) ficam de fora como na Central: não estão em nenhum cadastro e não têm chave no `CARRIER_MAP`. O Clique e Retire
 * é retirada num ponto, não entrega no endereço.
 */
export const METODO_INTELIPOST: Readonly<Record<string, number>> = {
    'J&T': 17867,
    DIASLOG_STANDARD: 4682,
    LOGAN_EXPRESS: 19145,
    DIALOGO_STANDARD: 528,
    ANJUN_EXPRESS: 18105,
    LOG_SERVICOS: 20565,
    LOGGI_STANDARD: 264,
    CORREIOS_SEDEX: 2,
    DIASLOG_SP: 21196,
    CORREIOS_PAC: 1,
    DISSUDES_STANDARD: 14,
    MAGALOG: 20892,
};

/** Serviços que o Cosmos cadastra com o id de outro: perguntar por um responde pelo outro. */
export const MESMO_METODO: Readonly<Record<string, string>> = { 'J&T_SP': 'J&T', MAGALOG_SP: 'MAGALOG' };

/** O nome de cada serviço no log e na anotação, quando o mapa da marca não dá outro. */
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

/** O serviço de um `service_name` do Cosmos, sem a modalidade e com o `MESMO_METODO`: 'NORMAL_J&T_SP' → 'J&T'. */
export function servicoDoNome(serviceName: string | null | undefined): string {
    const servico = String(serviceName ?? '').trim().toUpperCase().replace(/^(NORMAL|EXPRESSO)_/, '');
    return MESMO_METODO[servico] || servico;
}

/** O `delivery_method_id` de um `service_name` do Cosmos, ou 0 quando a Intelipost não o conhece. */
export function idDoServico(serviceName: string | null | undefined): number {
    return METODO_INTELIPOST[servicoDoNome(serviceName)] || 0;
}

/** O serviço do Cosmos de um `delivery_method_id`, ou ''. */
export function servicoDoMetodo(id: number): string {
    return Object.keys(METODO_INTELIPOST).find(s => METODO_INTELIPOST[s] === id) || '';
}

// ─── O cadastro da conta ─────────────────────────────────────────────────────

/** Uma transportadora do cadastro da conta da marca na Intelipost: o `delivery_method_id` e o nome. */
export interface MetodoDoCadastro {
    id: number;
    nome: string;
}

/**
 * As transportadoras de uma lista do cadastro: a do `GET /info` (`name`) ou a guardada (`nome`). Uma por id, na ordem da
 * lista; sem id válido, fora. `null` sem lista ou com a lista vazia.
 */
export function metodosDoCadastro(lista: unknown): MetodoDoCadastro[] | null {
    if (!Array.isArray(lista)) return null;
    const saida: MetodoDoCadastro[] = [];
    for (const item of lista) {
        const m = (item ?? {}) as { id?: unknown; name?: unknown; nome?: unknown };
        const id = Math.floor(Number(m.id));
        if (!(id > 0) || saida.some(x => x.id === id)) continue;
        const nome = String(m.name || m.nome || '').trim().slice(0, 80);
        saida.push({ id, nome: nome || NOME_DO_SERVICO[servicoDoMetodo(id)] || String(id) });
    }
    return saida.length ? saida : null;
}

/** O cadastro na resposta do `GET {base}/{marca}/info`: `content.delivery_methods[]`. */
export function cadastroDaInfo(corpo: unknown): MetodoDoCadastro[] | null {
    const content = (corpo as { content?: { delivery_methods?: unknown } } | null)?.content;
    return metodosDoCadastro(content ? content.delivery_methods : null);
}

/** Uma transportadora a perguntar: o serviço do Cosmos ('' quando o id não tem um), o id e o nome no cadastro. */
export interface Candidata {
    servico: string;
    id: number;
    nome: string;
}

/** Quantas uma rodada pergunta no máximo (o da Central): segura a espera, a 10 consultas a cada 10 s. */
export const MAXIMO_DE_PERGUNTAS = 20;

/**
 * As perguntadas: todo o cadastro, a do reenvio primeiro quando está nele. Fora do cadastro, ela não entra. O serviço
 * desativado (`servicosDesativados.ts`, 2026-12-08) nunca é perguntado, nem quando é a original: ele não pode ser usado.
 */
export function candidatosDoCadastro(cadastro: MetodoDoCadastro[], originalId: number): Candidata[] {
    const ativos = cadastro.filter(m => !servicoDesativado(servicoDoMetodo(m.id)));
    const ordem = [...ativos.filter(m => m.id === originalId), ...ativos.filter(m => m.id !== originalId)];
    return ordem.slice(0, MAXIMO_DE_PERGUNTAS).map(m => ({ servico: servicoDoMetodo(m.id), id: m.id, nome: m.nome }));
}

// ─── O corpo da pergunta ─────────────────────────────────────────────────────

/** O CEP de cada CD do Cosmos (o `origin_zip_code` das remessas no Data Mart), para o pedido sem remessa. */
export const CEP_DO_CD: Readonly<Record<string, string>> = { ES: '29170740', RJ: '21535501' };

/** O peso total quando o pedido não tem remessa com peso no Data Mart (a reserva do Cosmos). */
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

/** A remessa mais recente do pedido no Data Mart: o peso, o valor, a origem e o canal. */
export interface Remessa {
    peso: number;
    valor: number | null;
    /** O CEP de origem com 8 dígitos, ou ''. */
    origem: string;
    /** O `sales_channel` da Intelipost (RITUARIA-ES), ou ''. */
    canal: string;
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
        peso,
        valor: positivoOuNulo(linha[1]),
        origem: /^0+$/.test(origem) ? '' : origem.slice(0, 8),
        canal: String(linha[3] ?? '').trim().slice(0, 60),
    };
}

/** Um item do reenvio: o SKU, a quantidade e o preço unitário. */
export interface ItemCotacao {
    sku: string;
    quantidade: number;
    preco: number;
}

const arredondar = (v: number, casas: number) => Math.round(v * 10 ** casas) / 10 ** casas;

/**
 * O corpo do `POST quote_by_product` para UMA transportadora (o formato do Cosmos, `quote_formatter.rb`, o mesmo da
 * Central): a origem e o destino com hífen, os SKUs com o peso da remessa dividido pelas unidades (`PESO_RESERVA_KG` sem
 * remessa) e a caixa de 15 cm, e o id em `delivery_method_ids`. Sem itens, um produto só com o valor da NF. O canal vai
 * quando a remessa traz.
 */
export function corpoDaCotacao(
    origem: string, destino: string, itens: ItemCotacao[], remessa: Remessa | null, id: number, sessao: string,
): Record<string, unknown> {
    const pesoTotal = remessa ? remessa.peso : PESO_RESERVA_KG;
    const unidades = itens.reduce((s, i) => s + i.quantidade, 0);
    const products = unidades > 0
        ? itens.map(i => ({
            sku_id: i.sku, quantity: i.quantidade, weight: arredondar(pesoTotal / unidades, 3), cost_of_goods: arredondar(i.preco, 2), ...CAIXA,
        }))
        : [{ sku_id: 'PEDIDO', quantity: 1, weight: pesoTotal, cost_of_goods: (remessa && remessa.valor) || 0, ...CAIXA }];
    return {
        origin_zip_code: cepComHifen(origem),
        destination_zip_code: cepComHifen(destino),
        products,
        additional_information: { delivery_method_ids: [id], ...(remessa && remessa.canal ? { sales_channel: remessa.canal } : {}) },
        identification: { session: sessao },
    };
}

// ─── A resposta ──────────────────────────────────────────────────────────────

export type Veredito = Candidata & { daMemoria?: true } & (
    | { resultado: 'atende'; prazoDias: number | null; preco: number | null }
    | { resultado: 'nao_atende' }
    | { resultado: 'erro'; status: number; mensagem: string });

/**
 * O texto de erro que a resposta traz (os `messages[].text` da Intelipost, ou o `error`/`message` do GoAccess), ou ''.
 * O CEP que o texto repetir sai mascarado: a mensagem vai ao log, à saúde, ao aviso e à resposta, e o CEP é da cliente.
 */
export function mensagemDaCotacao(resposta: unknown): string {
    if (!resposta || typeof resposta !== 'object') return '';
    const r = resposta as { messages?: unknown; message?: unknown; error?: unknown; detail?: unknown };
    const daIntelipost = Array.isArray(r.messages)
        ? r.messages.map(m => (m && typeof (m as { text?: unknown }).text === 'string' ? (m as { text: string }).text : '')).filter(Boolean).join('; ')
        : '';
    const v = daIntelipost || r.message || r.error || r.detail;
    const texto = typeof v === 'string' ? v : v && typeof (v as { message?: unknown }).message === 'string' ? (v as { message: string }).message : '';
    return texto.replace(/(?<!\d)(\d{5})-?\d{3}(?!\d)/g, '$1-xxx').trim().slice(0, 200);
}

const NAO_ATENDE = 'quote.no.delivery.options';

const numeroOuNulo = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * O que a resposta diz da transportadora perguntada: 200 com a opção dela = atende, com o prazo em dias úteis e o custo
 * da transportadora (`provider_shipping_cost`, não o frete cobrado da cliente); 200 sem ela, ou 400
 * `quote.no.delivery.options` = não atende; o resto = erro (o 403 `write_not_allowed` da chave sem escrita entra aqui).
 */
export function vereditoDaResposta(c: Candidata, status: number, corpo: unknown): Veredito {
    if (status === 200) {
        const content = (corpo as { content?: { delivery_options?: unknown } } | null)?.content;
        const opcoes = content && Array.isArray(content.delivery_options) ? content.delivery_options : null;
        if (!opcoes) return { ...c, resultado: 'erro', status, mensagem: 'resposta sem delivery_options' };
        const o = opcoes.find(x => Number((x as { delivery_method_id?: unknown } | null)?.delivery_method_id) === c.id) as
            | { delivery_estimate_business_days?: unknown; provider_shipping_cost?: unknown }
            | undefined;
        if (!o) return { ...c, resultado: 'nao_atende' };
        return { ...c, resultado: 'atende', prazoDias: numeroOuNulo(o.delivery_estimate_business_days), preco: numeroOuNulo(o.provider_shipping_cost) };
    }
    const mensagens = (corpo as { messages?: unknown } | null)?.messages;
    const chaves = Array.isArray(mensagens) ? mensagens.map(m => (m as { key?: unknown } | null)?.key) : [];
    if (status === 400 && chaves.includes(NAO_ATENDE)) return { ...c, resultado: 'nao_atende' };
    return { ...c, resultado: 'erro', status, mensagem: mensagemDaCotacao(corpo) || `HTTP ${status}` };
}

// ─── A fila do GoAccess ──────────────────────────────────────────────────────

/** Uma chamada: o status, o corpo e o Retry-After, ou a falha de rede ou de tempo. */
export type RespostaDaChamada = { status: number; corpo: unknown; retryAfter: string | null } | { falha: string };

/** O limite do GoAccess por chave: 10 consultas a cada 10 s. */
export const LIMITE_DO_GOACCESS = { consultas: 10, janelaMs: 10_000 } as const;

/** A mensagem da transportadora que o prazo da rodada não deixou perguntar. */
export const SEM_TEMPO_NA_FILA = 'sem tempo para perguntar (limite de consultas do GoAccess)';

/**
 * A fila das consultas de uma cotação (a da Central, 04/12/2026): no máximo `consultas` começam a cada `janelaMs`, e
 * depois de um 429 ninguém pergunta antes da pausa do Retry-After (até 3 s). Só o horário fica guardado, nunca a
 * Promise de uma consulta. A vez que só viria depois de `prazoTotalMs` não vem.
 */
export interface FilaDoGoAccess {
    /** Espera a vez de uma consulta. false: o prazo acaba antes dela. */
    vez(): Promise<boolean>;
    /** Um 429: a pausa vale para todas as consultas da fila. */
    limite(retryAfter: string | null): void;
}

export function filaDoGoAccess(o: {
    consultas: number;
    janelaMs: number;
    prazoTotalMs: number;
    agora?: () => number;
    esperar?: (ms: number) => Promise<void>;
}): FilaDoGoAccess {
    const agora = o.agora || (() => Date.now());
    const esperar = o.esperar || ((ms: number) => new Promise<void>(ok => setTimeout(ok, ms)));
    const fim = agora() + o.prazoTotalMs;
    const inicios: number[] = [];
    let pausaAte = 0;
    return {
        async vez() {
            for (;;) {
                const t = agora();
                if (t >= fim) return false;
                while (inicios.length && inicios[0] <= t - o.janelaMs) inicios.shift();
                const livreEm = Math.max(pausaAte, inicios.length >= o.consultas ? inicios[0] + o.janelaMs : 0);
                if (livreEm <= t) {
                    inicios.push(t);
                    return true;
                }
                if (livreEm >= fim) return false;
                await esperar(livreEm - t);
            }
        },
        limite(retryAfter) {
            pausaAte = Math.max(pausaAte, agora() + pausaDepoisDoLimite(retryAfter));
        },
    };
}

/** A resposta que vale perguntar de novo: a falha de rede ou de tempo e o 5xx. O 429 volta para a fila sozinho. */
function passageira(r: RespostaDaChamada): boolean {
    return 'falha' in r || r.status >= 500;
}

/**
 * Uma consulta na fila: espera a vez e, depois de cada 429, volta para a fila até responder. A falha passageira (rede,
 * tempo, 5xx) tem uma nova tentativa, também na fila: "a rotina tenta de novo sozinha" (pedido do usuário, 07/12/2026).
 * null: o prazo da fila acabou antes.
 */
export async function chamarNaFila(fila: FilaDoGoAccess, chamar: () => Promise<RespostaDaChamada>): Promise<RespostaDaChamada | null> {
    let passageiras = 0;
    for (;;) {
        if (!(await fila.vez())) return null;
        const r = await chamar();
        if (!('falha' in r) && r.status === 429) {
            fila.limite(r.retryAfter);
            continue;
        }
        if (passageira(r) && passageiras++ < 1) continue;
        return r;
    }
}

/**
 * Pergunta cada transportadora, `concorrencia` de cada vez, pela fila, e devolve um veredito por transportadora, na ordem
 * de entrada. Depois de a chave ser recusada (401/403), as que faltam voltam com o mesmo erro, sem perguntar.
 */
export async function cotarUmaPorUma(
    candidatas: Candidata[],
    chamar: (c: Candidata) => Promise<RespostaDaChamada>,
    o: { concorrencia: number; fila: FilaDoGoAccess },
): Promise<Veredito[]> {
    const vereditos: Veredito[] = new Array(candidatas.length);
    let proximo = 0;
    let recusa: { status: number; mensagem: string } | null = null;
    const trabalhador = async () => {
        while (proximo < candidatas.length) {
            const i = proximo++;
            const c = candidatas[i];
            if (recusa) {
                vereditos[i] = { ...c, resultado: 'erro', ...recusa };
                continue;
            }
            const r = await chamarNaFila(o.fila, () => chamar(c));
            const v: Veredito = r == null ? { ...c, resultado: 'erro', status: 0, mensagem: SEM_TEMPO_NA_FILA }
                : 'falha' in r ? { ...c, resultado: 'erro', status: 0, mensagem: r.falha }
                    : vereditoDaResposta(c, r.status, r.corpo);
            if (v.resultado === 'erro' && (v.status === 401 || v.status === 403)) recusa = recusa || { status: v.status, mensagem: v.mensagem };
            vereditos[i] = v;
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concorrencia, candidatas.length)) }, trabalhador));
    return vereditos;
}

// ─── A decisão ───────────────────────────────────────────────────────────────

/** A transportadora do reenvio antes da cotação: o serviço do Cosmos, o id na Intelipost (0 sem um) e o nome da coluna. */
export interface OriginalDaCotacao {
    servico: string;
    id: number;
    nome: string;
}

/** Por que a original não fica: não atende o CEP, está fora do cadastro da conta, ou é de um serviço desativado. */
export type PorqueDaOriginal = 'nao_atende' | 'fora_do_cadastro' | 'desativada';

export type DecisaoDaCotacao =
    | { tipo: 'original_atende'; prazoDias: number | null; preco: number | null }
    | {
        tipo: 'troca';
        /**
         * A original não atende o CEP, nem está no cadastro da conta (não foi perguntada), ou é de um serviço desativado
         * (`servicosDesativados.ts`, 2026-12-08: nem perguntada).
         */
        porque: PorqueDaOriginal;
        nova: Candidata & { prazoDias: number | null; preco: number | null };
    }
    | { tipo: 'nenhuma_atende'; porque: PorqueDaOriginal; atendemForaDoMapa: string[] }
    | { tipo: 'sem_resposta'; motivo: string };

/**
 * A decisão da cotação (pedido do usuário em 07/12/2026):
 * - sem o cadastro da conta, não há como saber quem perguntar: sem resposta;
 * - a original no cadastro: atende ⇒ fica; sem resposta ⇒ sem resposta (ela pode atender, e trocar seria chutar);
 * - a original não atende (ou está fora do cadastro): a de menor custo entre as que atendem e que o `CARRIER_MAP` da
 *   marca conhece (`podeUsar`); no empate, o menor prazo; depois, a ordem do cadastro. A sem custo fica por último;
 * - nenhuma atende: com alguma sem resposta, sem resposta (a que não respondeu pode atender); senão, nenhuma atende.
 * A troca não espera as que não responderam: entre as que atendem, escolhe a mais barata que se conhece.
 *
 * O serviço desativado (`servicosDesativados.ts`, 2026-12-08: a DiasLog SP) conta como "não atende" e nunca é escolhido:
 * a original desativada vai direto para a troca (`porque: 'desativada'`), mesmo que alguma conta volte a cadastrá-la.
 */
export function decidirCotacao(e: {
    original: OriginalDaCotacao;
    cadastro: MetodoDoCadastro[] | null;
    vereditos: Veredito[];
    podeUsar: (servico: string) => boolean;
}): DecisaoDaCotacao {
    const { original, cadastro, vereditos, podeUsar } = e;
    if (!cadastro) return { tipo: 'sem_resposta', motivo: 'sem o cadastro de transportadoras da conta na Intelipost' };

    const desativada = servicoDesativado(original.servico) !== null;
    const noCadastro = !desativada && original.id > 0 && cadastro.some(m => m.id === original.id);
    const daOriginal = noCadastro ? vereditos.find(v => v.id === original.id) : undefined;
    if (noCadastro) {
        if (daOriginal?.resultado === 'atende') return { tipo: 'original_atende', prazoDias: daOriginal.prazoDias, preco: daOriginal.preco };
        if (!daOriginal || daOriginal.resultado === 'erro') {
            const porque = daOriginal?.resultado === 'erro' ? daOriginal.mensagem : 'não foi perguntada';
            return { tipo: 'sem_resposta', motivo: `a Intelipost não respondeu pela ${original.nome} (${porque})` };
        }
    }
    const porque: PorqueDaOriginal = desativada ? 'desativada' : noCadastro ? 'nao_atende' : 'fora_do_cadastro';

    const outras = vereditos.filter(v => v.id !== original.id);
    // A desativada que atende não conta, nem como "atende, mas fora do mapa" no motivo do registro sem automação.
    const atendem = outras.filter((v): v is Extract<Veredito, { resultado: 'atende' }> =>
        v.resultado === 'atende' && !servicoDesativado(v.servico));
    const usaveis = atendem.filter(v => v.servico && podeUsar(v.servico));
    if (usaveis.length) {
        const chave = (n: number | null) => (n == null ? Number.POSITIVE_INFINITY : n);
        const ordem = new Map(outras.map((v, i) => [v.id, i] as const));
        const nova = [...usaveis].sort((a, b) =>
            chave(a.preco) - chave(b.preco) || chave(a.prazoDias) - chave(b.prazoDias) || (ordem.get(a.id) ?? 0) - (ordem.get(b.id) ?? 0))[0];
        return {
            tipo: 'troca',
            porque,
            nova: { servico: nova.servico, id: nova.id, nome: nova.nome, prazoDias: nova.prazoDias, preco: nova.preco },
        };
    }

    const semResposta = outras.filter(v => v.resultado === 'erro');
    if (semResposta.length) {
        const primeira = semResposta[0] as Extract<Veredito, { resultado: 'erro' }>;
        return {
            tipo: 'sem_resposta',
            motivo: `nenhuma das que responderam atende o CEP, e ${semResposta.length} ficaram sem resposta (${primeira.mensagem})`,
        };
    }
    return { tipo: 'nenhuma_atende', porque, atendemForaDoMapa: atendem.map(v => v.nome) };
}

const reais = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;

/** O custo e o prazo de uma opção, para o log e a anotação ("R$ 12,30, 5 dias úteis"), ou ''. */
export function custoEPrazo(o: { preco: number | null; prazoDias: number | null }): string {
    return [o.preco != null ? reais(o.preco) : '', o.prazoDias != null ? `${o.prazoDias} dias úteis` : ''].filter(Boolean).join(', ');
}

/**
 * A anotação da troca nos comentários da linha (o formato pedido pelo usuário em 07/12/2026): "Original DiasLog SP não
 * atende o CEP 01310-xxx na Intelipost; reenvio por J&T Express (cotação)". `nomeDaNova` é a chave do `CARRIER_MAP`,
 * a mesma da coluna da transportadora do reenvio. A original desativada (2026-12-08) diz o porquê dela, sem o CEP: "Original
 * Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação)".
 */
export function anotacaoDaTroca(
    decisao: Extract<DecisaoDaCotacao, { tipo: 'troca' }>, nomeDaOriginal: string, nomeDaNova: string, cep: string,
    serviceNameDaOriginal?: string,
): string {
    const detalhe = custoEPrazo(decisao.nova);
    const nova = `reenvio por ${nomeDaNova} (cotação${detalhe ? `: ${detalhe}` : ''})`;
    if (decisao.porque === 'desativada') {
        const resumo = servicoDesativado(serviceNameDaOriginal)?.resumo || 'serviço desativado no CX Hub';
        return `Original ${nomeDaOriginal || '(sem nome)'}: ${resumo}; ${nova}`;
    }
    const fora = decisao.porque === 'fora_do_cadastro' ? ' (fora do cadastro da conta)' : '';
    return `Original ${nomeDaOriginal || '(sem nome)'} não atende o CEP ${cepMascarado(cep)} na Intelipost${fora}; ${nova}`;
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
