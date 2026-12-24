/**
 * Os serviços de transportadora que o CX Hub não usa mais num reenvio (2026-12-08, decisão deste app). É a lista única:
 * a porta do Cosmos (`processResend`) barra o reenvio que chega com um deles, e a cotação do bot (`decidirCotacao`)
 * conta a original desativada como "não atende" e nunca a escolhe.
 *
 * O serviço é o `service_name` do Cosmos sem a modalidade: a mesma entrada vale para o `EXPRESSO_` (o do mapa de
 * transportadoras) e o `NORMAL_` (o par cru do pedido, que o bot usa quando o nome não está no mapa).
 *
 * Puro: sem I/O, para a rota, a cotação e os testes.
 */

export interface ServicoDesativado {
    /** O `service_name` sem `NORMAL_`/`EXPRESSO_`, em maiúsculas. */
    servico: string;
    /** Quando entrou na lista. */
    desde: string;
    /** Curto, para a anotação da troca e o log. */
    resumo: string;
    /** Para quem trata a linha registrada sem automação, e para quem pediu. */
    motivo: string;
    /**
     * Os nomes (sem acento, caixa, espaço e pontuação) que, sem o serviço do pedido, só podem querer dizer este serviço.
     * Servem para o reenvio ir à cotação com a original desativada, em vez de cair como transportadora não reconhecida.
     */
    nomes: readonly string[];
    /** As marcas em que o serviço segue valendo. */
    menosEm?: readonly string[];
}

/**
 * - DIASLOG_SP (id 21196 na Intelipost): a DiasLog do CD SP (origem 06696-110), que deixou de ser usado em março de 2026.
 *   Desde outubro nenhuma remessa por ela foi entregue (`gold.fct_intelipost_orders`), ela não está no cadastro de
 *   nenhuma conta na Intelipost (sonda de 04/12) e, de 13/11 a 07/12, 169 reenvios saíram por ela e nunca foram
 *   despachados. "Diaslog" e "Dias Log" eram a chave dela no mapa de transportadoras.
 * - LOGAN_EXPRESS (a Logan Express): o time de transportes avisou em 14/12/2026 que ela não coleta mais na Unilog, e só
 *   segue coletando na Estoca, para a Ápice (CD ES, "AP COSMETICS" na Intelipost). As 6 marcas do Cosmos saem da Unilog
 *   ("LESCENT/KOKESHI ES" e "BEAUTY HUB VAREJO LTDA ES"), e lá as remessas pela Logan pararam entre 06 e 09/12
 *   (`gold.fct_intelipost_orders`); de 14/11 a 08/12, o Cosmos recebeu 570 reenvios por ela.
 *   A Ápice segue com a Logan (`menosEm`).
 * - LOGGI_STANDARD (a Loggi, 2026-12-23): não coleta mais na Estoca. Dos 65 envios da Ápice criados por ela desde 29/11,
 *   nenhum foi despachado. Nas 6 marcas do Cosmos, o site já não a oferecia, e a cotação já a trocava.
 */
export const SERVICOS_DESATIVADOS: readonly ServicoDesativado[] = [
    {
        servico: 'DIASLOG_SP',
        desde: '2026-12-08',
        resumo: 'DiasLog SP desativada (CD SP fechado em 03/2026)',
        motivo: 'DiasLog SP desativada (CD SP fechado em 03/2026): escolha outra transportadora',
        nomes: ['diaslog', 'diaslogsp'],
        // Na Ápice, "DiasLog" é a Standard do ES, que está ativa.
        menosEm: ['apice'],
    },
    {
        servico: 'LOGAN_EXPRESS',
        desde: '2026-12-14',
        resumo: 'Logan desativada (não coleta mais na Unilog desde 14/12/2026)',
        motivo: 'Logan desativada (não coleta mais na Unilog desde 14/12/2026): escolha outra transportadora',
        nomes: ['logan', 'loganexpress'],
        menosEm: ['apice'],
    },
    {
        servico: 'LOGGI_STANDARD',
        desde: '2026-12-23',
        resumo: 'Loggi desativada (não coleta mais na Estoca)',
        motivo: 'Loggi desativada (não coleta mais na Estoca): escolha outra transportadora',
        nomes: ['loggi', 'loggistandard'],
    },
];

/** 'NORMAL_DIASLOG_SP', 'EXPRESSO_DIASLOG_SP' e 'DIASLOG_SP' → 'DIASLOG_SP'. */
function semModalidade(serviceName: string | null | undefined): string {
    return String(serviceName ?? '').trim().toUpperCase().replace(/^(NORMAL|EXPRESSO)_/, '');
}

/** O serviço desativado de um `service_name` do Cosmos (com ou sem a modalidade), ou null. `marca`: aplica o `menosEm`. */
export function servicoDesativado(serviceName: string | null | undefined, marca?: string): ServicoDesativado | null {
    const servico = semModalidade(serviceName);
    if (!servico) return null;
    return SERVICOS_DESATIVADOS.find(s => s.servico === servico && !(marca && s.menosEm?.includes(marca))) ?? null;
}

/** O serviço desativado que o nome ('Diaslog', 'Dias Log', 'DiasLog SP') só pode querer dizer, ou null. */
export function desativadoPeloNome(nome: string | null | undefined, marca?: string): ServicoDesativado | null {
    const compacto = String(nome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!compacto) return null;
    return SERVICOS_DESATIVADOS.find(s => s.nomes.includes(compacto) && !(marca && s.menosEm?.includes(marca))) ?? null;
}

/**
 * A linha do log quando um serviço desativado é barrado (pedido do usuário: marca, pedido, serviço barrado e destino, sem
 * CEP nem dado da cliente). Quem procura: `[Serviço desativado]` no `getAppLogs`.
 */
export function linhaDoServicoDesativado(o: {
    marca: string;
    pedido: string;
    serviceName: string;
    destino: string;
    testMode?: boolean;
}): string {
    return `[Serviço desativado] ${o.marca} ${o.pedido || '(sem número)'}${o.testMode ? ' (ensaio)' : ''}: `
        + `${o.serviceName} barrado → ${o.destino}`;
}
