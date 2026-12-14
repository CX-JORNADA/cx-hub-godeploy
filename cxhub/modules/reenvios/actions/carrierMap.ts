/**
 * Mapa de transportadoras por marca.
 * Para cada marca, mapeia o nome da transportadora de reenvio
 * para [service_name, carrier_id] usados na API Cosmos.
 *
 * Os ids são os "(Expresso)" da organização da marca na tabela `carriers` do Cosmos (banco 38 do Metabase). Conferidos em
 * 07/12/2026 (decisão deste app):
 * - entraram DiasLog Standard, Anjun Express e Log Serviços, que o Typebot e o pedido já usavam. Sem a DiasLog Standard,
 *   o nome "Diaslog" caía na chave da DiasLog SP, que é outro serviço e não está cadastrada em nenhuma conta da
 *   Intelipost (9 reenvios do Typebot em 06 e 07/12);
 * - a Rituária (organização 9) tinha os ids da Barbour's (organização 8). O Cosmos não recusa o id de outra organização:
 *   grava o reenvio com o carrier do pedido original e o service_name pedido, um par trocado.
 *
 * A chave 'Diaslog' (EXPRESSO_DIASLOG_SP) fica só para reconhecer o nome (2026-12-08, decisão do usuário): a DiasLog SP
 * está desativada (`shared/lib/servicosDesativados.ts`), e um reenvio por ela nunca chega ao Cosmos. A chave leva o
 * reenvio do bot à cotação com a original desativada, que a troca. Tirar quando o log não mostrar mais
 * `[Serviço desativado]` por alguns dias.
 *
 * A chave 'Logan' (EXPRESSO_LOGAN_EXPRESS) fica pelo mesmo motivo (2026-12-14): a Logan não coleta mais na Unilog, de onde
 * saem as 6 marcas. Sem a chave, o pedido que foi pela Logan não teria a original para a cotação trocar.
 */

import { desativadoPeloNome } from '../../../shared/lib/servicosDesativados';

type CarrierInfo = [serviceName: string, carrierId: number];

const CARRIER_MAP: Record<string, Record<string, CarrierInfo>> = {
    lescent: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 23],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 27],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 33],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 21],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 25],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 31],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 139],
        'J&T Express': ['EXPRESSO_J&T', 29],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 131],
        'Magalog': ['EXPRESSO_MAGALOG', 141],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 37],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 259],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 247],
    },
    bysamia: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 53],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 57],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 63],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 49],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 73],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 69],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 135],
        'J&T Express': ['EXPRESSO_J&T', 59],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 125],
        'Magalog': ['EXPRESSO_MAGALOG', 145],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 41],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 255],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 243],
    },
    kokeshi: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 52],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 56],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 62],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 48],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 72],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 68],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 137],
        'J&T Express': ['EXPRESSO_J&T', 58],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 129],
        'Magalog': ['EXPRESSO_MAGALOG', 143],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 40],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 257],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 245],
    },
    aua: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 114],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 113],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 111],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 115],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 109],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 110],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 133],
        'J&T Express': ['EXPRESSO_J&T', 112],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 127],
        'Magalog': ['EXPRESSO_MAGALOG', 147],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 107],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 253],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 241],
    },
    barbours: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 166],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 165],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 163],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 167],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 161],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 162],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 183],
        'J&T Express': ['EXPRESSO_J&T', 164],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 179],
        'Magalog': ['EXPRESSO_MAGALOG', 182],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 177],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 261],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 249],
    },
    rituaria: {
        'PAC': ['EXPRESSO_CORREIOS_PAC', 213],
        'Sedex': ['EXPRESSO_CORREIOS_SEDEX', 212],
        'Logan': ['EXPRESSO_LOGAN_EXPRESS', 210],
        'Loggi': ['EXPRESSO_LOGGI_STANDARD', 214],
        'Dialogo': ['EXPRESSO_DIALOGO_STANDARD', 209],
        'Diaslog': ['EXPRESSO_DIASLOG_SP', 237],
        'Clique Retire': ['EXPRESSO_CLIQUE_E_RETIRE', 229],
        'J&T Express': ['EXPRESSO_J&T', 211],
        'Dissudes': ['EXPRESSO_DISSUDES_STANDARD', 225],
        'Magalog': ['EXPRESSO_MAGALOG', 228],
        'DiasLog Standard': ['EXPRESSO_DIASLOG_STANDARD', 223],
        'Anjun Express': ['EXPRESSO_ANJUN_EXPRESS', 263],
        'Log Serviços': ['EXPRESSO_LOG_SERVICOS', 251],
    },
};

/**
 * Resolve carrierId e carrierServiceName a partir da marca e nome da transportadora de reenvio.
 * @returns [serviceName, carrierId] ou null se não encontrar.
 */
export function resolveCarrier(brand: string, carrierName: string): CarrierInfo | null {
    const brandMap = CARRIER_MAP[brand.toLowerCase()];
    if (!brandMap) return null;
    return brandMap[carrierName] || null;
}

/** Resultado do casamento tolerante: a chave canônica do mapa + o par que a API do Cosmos espera. */
export interface CarrierLooseMatch {
    /** Chave canônica do mapa (ex.: 'PAC', 'Clique Retire') — serve à planilha e ao resolveCarrier estrito */
    carrierName: string;
    serviceName: string;
    carrierId: number;
}

/**
 * Normaliza para comparação: sem acento, sem caixa, pontuação virando espaço e espaços colapsados.
 * Ex.: 'CORREIOS - PAC' → 'correios pac'; 'Diálogo' → 'dialogo'; 'J&T Express' → 'j t express'.
 */
function normalizeCarrierName(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

/** Casa a chave como SEQUÊNCIA DE PALAVRAS INTEIRAS dentro do nome — 'Pacote' nunca vira 'PAC'. */
function containsAsWords(haystack: string, needle: string): boolean {
    const words = haystack.split(' ');
    const target = needle.split(' ');
    for (let i = 0; i + target.length <= words.length; i++) {
        if (target.every((word, j) => words[i + j] === word)) return true;
    }
    return false;
}

/**
 * Casa o nome de transportadora que o ERP devolve (`order.carrier.name`) com a chave canônica do mapa
 * da marca. Existe porque o Cosmos não fala o mesmo vocabulário do dropdown da UI: de lá vem
 * 'Correios PAC', 'Loggi Standard', 'Diálogo'.
 *
 * SEM MATCH ⇒ `null`, sempre. Nunca devolve um palpite: transportadora é para onde a caixa vai
 * fisicamente, e no caminho automático não há agente conferindo. Nome ambíguo (duas chaves distintas
 * no mesmo texto) também é `null` — escolher uma seria chutar.
 */
export function resolveCarrierLoose(brand: string, carrierName: string): CarrierLooseMatch | null {
    const brandMap = CARRIER_MAP[brand.toLowerCase()];
    if (!brandMap) return null;

    const normalized = normalizeCarrierName(carrierName || '');
    if (!normalized) return null;

    const keys = Object.keys(brandMap);

    // 1. Igualdade normalizada — o caso simples ('pac', 'Diálogo', 'CLIQUE-RETIRE')
    const exact = keys.find(key => normalizeCarrierName(key) === normalized);
    if (exact) return toMatch(exact, brandMap[exact]);

    // 2. Palavra inteira, chaves da mais longa para a mais curta (uma chave de duas palavras ganha
    //    de uma de uma palavra contida nela)
    const matches = keys
        .filter(key => containsAsWords(normalized, normalizeCarrierName(key)))
        .sort((a, b) => normalizeCarrierName(b).length - normalizeCarrierName(a).length);

    if (matches.length === 0) return null;

    // Descarta a chave que é sub-sequência de outra já casada (não é ambiguidade, é especificidade)
    const distintas = matches.filter(
        key => !matches.some(
            outra => outra !== key && containsAsWords(normalizeCarrierName(outra), normalizeCarrierName(key))
        )
    );

    // Duas chaves distintas no mesmo nome ⇒ ambíguo ⇒ null (ver doc acima)
    if (distintas.length !== 1) return null;

    return toMatch(distintas[0], brandMap[distintas[0]]);
}

function toMatch(key: string, info: CarrierInfo): CarrierLooseMatch {
    const [serviceName, carrierId] = info;
    return { carrierName: key, serviceName, carrierId };
}

/** O serviço de um `service_name` do Cosmos sem a modalidade: 'NORMAL_DIASLOG_STANDARD' → 'DIASLOG_STANDARD'. */
export function servicoSemModalidade(serviceName: string | null | undefined): string {
    return String(serviceName ?? '').trim().toUpperCase().replace(/^(NORMAL|EXPRESSO)_/, '');
}

/**
 * A chave do mapa da marca que reenvia pelo MESMO serviço do pedido, na modalidade EXPRESSO_ (07/12/2026, decisão deste
 * app): 'NORMAL_DIASLOG_STANDARD' → 'DiasLog Standard' (EXPRESSO_DIASLOG_STANDARD). O `service_name` é o serviço exato que
 * levou o pedido; o nome da transportadora ('Dias Log') é só a família, e não separa a Standard da SP.
 * `null` quando o mapa da marca não tem o serviço (DiasLog RJ, Rede Sul, J&T SP): aí vale o caminho de antes.
 */
export function chaveDoServico(brand: string, serviceName: string | null | undefined): CarrierLooseMatch | null {
    const brandMap = CARRIER_MAP[brand.toLowerCase()];
    const servico = servicoSemModalidade(serviceName);
    if (!brandMap || !servico) return null;
    const alvo = `EXPRESSO_${servico}`;
    const chave = Object.keys(brandMap).find(key => brandMap[key][0] === alvo);
    return chave ? toMatch(chave, brandMap[chave]) : null;
}

/**
 * A chave do mapa da marca para o serviço desativado que o nome só pode querer dizer ('Dias Log', 'DiasLog SP' → a chave
 * 'Diaslog', EXPRESSO_DIASLOG_SP), ou null. Só reconhece o nome: quem decide o que fazer com ele é o
 * `escolherTransportadora`, e quem barra é a cotação ou o `processResend`.
 */
export function chaveDoNomeDesativado(brand: string, nome: string | null | undefined): CarrierLooseMatch | null {
    const desativado = desativadoPeloNome(nome);
    return desativado ? chaveDoServico(brand, `EXPRESSO_${desativado.servico}`) : null;
}

/**
 * O nome cabe no serviço: sem acento, caixa, espaço e pontuação, ele é um pedaço do serviço sem a modalidade. Diz que o
 * nome fala da mesma transportadora do serviço, pela família: 'Diaslog' e 'Dias Log' cabem em DIASLOG_STANDARD, e 'Loggi'
 * em LOGGI_STANDARD. 'DiasLog SP' não cabe em DIASLOG_STANDARD, nem 'J&T' em LOGGI_STANDARD.
 */
export function nomeCabeNoServico(nome: string | null | undefined, serviceName: string | null | undefined): boolean {
    const compacto = (valor: string) => normalizeCarrierName(valor).replace(/ /g, '');
    const doNome = compacto(String(nome ?? ''));
    const doServico = compacto(servicoSemModalidade(serviceName).replace(/_/g, ' '));
    return doNome.length > 0 && doServico.length > 0 && doServico.includes(doNome);
}
