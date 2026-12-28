import { describe, expect, it } from 'vitest';
import {
    anotacaoDaTroca,
    cepMascarado,
    corpoDaCotacao,
    decidirCotacao,
    leituraDaCotacao,
    mensagemDaCotacao,
    modoDaCotacao,
    opcoesDaCotacao,
    originalSemCotar,
    precoEPrazo,
    remessaDaLinha,
    servicoDoNome,
    type CotacaoDoSite,
    type DecisaoDaCotacao,
    type OpcaoDoSite,
    type OriginalDaCotacao,
} from '@shared/lib/cotacao/cotacao';
import {
    corpoDaIntelipost,
    leituraDaIntelipost,
    origemDoCd,
    type CotacaoDaIntelipost,
    type OpcaoDaIntelipost,
    type RespostaDaIntelipost,
} from '@shared/lib/cotacao/cotacaoDaIntelipost';

/**
 * As regras puras da cotação do bot na API de cotação do site da Gobeaute (2026-12-10): a leitura da resposta, o corpo
 * da pergunta e a decisão. As respostas imitam as sondas da Central (08/12/2026): `service_code` no formato do Cosmos,
 * `name` a modalidade, `price` o frete do checkout e o `quote_id` nulo na contingência.
 */

const quote = (service_code: string, service: string, price: number | null, days: number | null, extra: Record<string, unknown> = {}) =>
    ({ service_code, name: service_code.startsWith('EXPRESSO_') ? 'Expresso' : 'Normal', service, price, days, quote_id: 1, ...extra });

const opcao = (servico: string, nome: string, preco: number | null, prazoDias: number | null = 5, modalidade = 'Normal'): OpcaoDoSite =>
    ({ servico, nome, modalidade, preco, prazoDias });

const site = (...opcoes: OpcaoDoSite[]): CotacaoDoSite => ({ ok: true, opcoes });
const original = (serviceName: string, nome: string): OriginalDaCotacao => ({ servico: servicoDoNome(serviceName), nome });
const DIASLOG_STANDARD = original('EXPRESSO_DIASLOG_STANDARD', 'DiasLog Standard');
const todasUsaveis = () => true;

function decidir(o: OriginalDaCotacao, s: CotacaoDoSite | null, podeUsar: (s: string) => boolean = todasUsaveis): DecisaoDaCotacao {
    return decidirCotacao({ original: o, site: s, podeUsar });
}

describe('servicoDoNome — o serviço do Cosmos ou do site, sem modalidade', () => {
    it('tira a modalidade, os acentos e os espaços; J&T SP é a J&T', () => {
        expect(servicoDoNome('NORMAL_DIASLOG_STANDARD')).toBe('DIASLOG_STANDARD');
        expect(servicoDoNome('EXPRESSO_J&T_SP')).toBe('J&T');
        expect(servicoDoNome('Log Serviços')).toBe('LOG_SERVICOS');
        expect(servicoDoNome('Expresso Logan Express')).toBe('LOGAN_EXPRESS');
        expect(servicoDoNome(undefined)).toBe('');
    });
});

describe('leituraDaCotacao — o que o site respondeu', () => {
    it('200 com quotes: uma opção por serviço, pelo service_code, com o frete e o prazo', () => {
        const r = leituraDaCotacao(200, { quotes: [
            quote('NORMAL_J&T', 'J&T', 6.9, 3),
            quote('EXPRESSO_ANJUN_EXPRESS', 'Anjun Express', 19.9, 1),
        ] });
        expect(r).toEqual({ ok: true, opcoes: [
            { servico: 'J&T', nome: 'J&T', modalidade: 'Normal', preco: 6.9, prazoDias: 3 },
            { servico: 'ANJUN_EXPRESS', nome: 'Anjun Express', modalidade: 'Expresso', preco: 19.9, prazoDias: 1 },
        ] });
    });

    it('o mesmo serviço nas duas modalidades fica uma vez, com o menor frete; no empate, o menor prazo', () => {
        const r = leituraDaCotacao(200, { quotes: [
            quote('EXPRESSO_ANJUN_EXPRESS', 'Anjun Express', 29.9, 2),
            quote('NORMAL_ANJUN_EXPRESS', 'Anjun Express', 12.9, 6),
            quote('NORMAL_J&T', 'J&T', 9.9, 5),
            quote('EXPRESSO_J&T', 'J&T', 9.9, 3),
        ] });
        expect(r).toMatchObject({ ok: true, opcoes: [
            { servico: 'ANJUN_EXPRESS', modalidade: 'Normal', preco: 12.9 },
            { servico: 'J&T', modalidade: 'Expresso', prazoDias: 3 },
        ] });
    });

    it('o serviço que o CX Hub não conhece pelo código vem pelo nome; o que ninguém conhece fica com o código', () => {
        const r = leituraDaCotacao(200, { quotes: [
            quote('NORMAL_X1', 'DiasLog Standard', 12.9, 5),
            quote('NORMAL_RODONAVES', 'Rodonaves', 15.9, 7),
        ] });
        expect(r).toMatchObject({ ok: true, opcoes: [{ servico: 'DIASLOG_STANDARD' }, { servico: 'RODONAVES', nome: 'Rodonaves' }] });
    });

    it('a DiasLog SP desativada fica de fora, pelo código ou pelo nome', () => {
        const r = leituraDaCotacao(200, { quotes: [
            quote('NORMAL_DIASLOG_SP', 'DiasLog SP', 5.9, 3),
            quote('EXPRESSO_X', 'DiasLog SP', 7.9, 2),
            quote('NORMAL_J&T', 'J&T', 6.9, 5),
        ] });
        expect(r).toMatchObject({ ok: true, opcoes: [{ servico: 'J&T' }] });
        expect((r as { opcoes: OpcaoDoSite[] }).opcoes).toHaveLength(1);
    });

    it('a contingência (quote_id nulo) vale igual, marcada para o log', () => {
        const r = leituraDaCotacao(200, { quotes: [quote('NORMAL_J&T', 'J&T', 6.9, 3, { quote_id: null })] });
        expect(r).toEqual({ ok: true, opcoes: [{ servico: 'J&T', nome: 'J&T', modalidade: 'Normal', preco: 6.9, prazoDias: 3, semQuoteId: true }] });
    });

    it('quotes vazia: nenhuma opção; sem quotes, fora do 200 ou chave recusada: falha, com a mensagem', () => {
        expect(leituraDaCotacao(200, { quotes: [] })).toEqual({ ok: true, opcoes: [] });
        expect(leituraDaCotacao(200, { erro: 'x' })).toEqual({ ok: false, mensagem: 'resposta sem quotes' });
        expect(leituraDaCotacao(502, null)).toEqual({ ok: false, mensagem: 'HTTP 502' });
        expect(leituraDaCotacao(401, { message: 'invalid api key' })).toEqual({ ok: false, mensagem: 'invalid api key' });
    });

    it('o CEP que o site repetir na mensagem de erro sai mascarado (a mensagem vai ao log, à saúde e ao aviso)', () => {
        expect(leituraDaCotacao(400, { message: 'zipcode 01310-100 inválido' })).toEqual({ ok: false, mensagem: 'zipcode 01310-xxx inválido' });
        expect(mensagemDaCotacao({ error: { message: 'CEP 01310100' } })).toBe('CEP 01310-xxx');
        expect(mensagemDaCotacao({ error: 'id 123456789 sem CEP' })).toBe('id 123456789 sem CEP');
    });
});

describe('decidirCotacao — os casos pedidos', () => {
    it('a original que o site trouxe: segue com ela, mesmo com outra mais barata', () => {
        const d = decidir(DIASLOG_STANDARD, site(opcao('DIASLOG_STANDARD', 'DiasLog Standard', 12.9, 5), opcao('J&T', 'J&T', 6.9, 3)));
        expect(d).toEqual({ tipo: 'original_atende', prazoDias: 5, preco: 12.9 });
    });

    it('a original fora da resposta: troca pela de menor frete; no empate, a de menor prazo', () => {
        const d = decidir(DIASLOG_STANDARD, site(
            opcao('CORREIOS_SEDEX', 'Correios Sedex', 32.9, 2),
            opcao('J&T', 'J&T', 12.9, 7),
            opcao('ANJUN_EXPRESS', 'Anjun Express', 12.9, 4),
        ));
        expect(d).toMatchObject({ tipo: 'troca', porque: 'nao_atende', nova: { servico: 'ANJUN_EXPRESS', preco: 12.9, prazoDias: 4 } });
    });

    it('a sem frete informado fica por último', () => {
        const d = decidir(DIASLOG_STANDARD, site(opcao('J&T', 'J&T', null, 1), opcao('ANJUN_EXPRESS', 'Anjun Express', 40, 3)));
        expect(d).toMatchObject({ tipo: 'troca', nova: { servico: 'ANJUN_EXPRESS' } });
    });

    it('só troca para a que o CARRIER_MAP da marca conhece', () => {
        const d = decidir(DIASLOG_STANDARD, site(opcao('J&T', 'J&T', 5), opcao('ANJUN_EXPRESS', 'Anjun Express', 30)), s => s !== 'J&T');
        expect(d).toMatchObject({ tipo: 'troca', nova: { servico: 'ANJUN_EXPRESS' } });
    });

    it('nenhuma opção: nenhuma atende; só opções fora do mapa: nenhuma atende, com os nomes delas', () => {
        expect(decidir(DIASLOG_STANDARD, site())).toEqual({ tipo: 'nenhuma_atende', porque: 'nao_atende', atendemForaDoMapa: [] });
        expect(decidir(DIASLOG_STANDARD, site(opcao('RODONAVES', 'Rodonaves', 15.9)), s => s !== 'RODONAVES'))
            .toEqual({ tipo: 'nenhuma_atende', porque: 'nao_atende', atendemForaDoMapa: ['Rodonaves'] });
    });

    it('o site sem resposta: sem resposta, com a mensagem dele', () => {
        expect(decidir(DIASLOG_STANDARD, { ok: false, mensagem: 'HTTP 503' }))
            .toEqual({ tipo: 'sem_resposta', motivo: 'a cotação do site não respondeu (HTTP 503)' });
    });

    it('a original sem serviço (sem service_name) não casa com nenhuma opção: troca', () => {
        expect(decidir({ servico: '', nome: 'Transportadora' }, site(opcao('J&T', 'J&T', 6.9)))).toMatchObject({ tipo: 'troca', porque: 'nao_atende' });
    });

    it('J&T SP original e J&T na resposta: é a mesma transportadora, e fica', () => {
        expect(decidir(original('EXPRESSO_J&T_SP', 'J&T SP'), site(opcao('J&T', 'J&T', 6.9))).tipo).toBe('original_atende');
    });
});

// 2026-12-10, pedido do usuário: "Correios ficam sempre". O site só traz a melhor opção de cada modalidade, e os Correios
// atendem todo CEP (a regra da Central de 26/11/2026): a original Sedex ou PAC nunca é trocada, e o site nem é perguntado.
describe('decidirCotacao — a original dos Correios', () => {
    it('Sedex e PAC ficam sem cotar; o resto é cotado', () => {
        expect(originalSemCotar(servicoDoNome('EXPRESSO_CORREIOS_SEDEX'))).toBe(true);
        expect(originalSemCotar(servicoDoNome('NORMAL_CORREIOS_PAC'))).toBe(true);
        expect(originalSemCotar(servicoDoNome('NORMAL_J&T'))).toBe(false);
        expect(decidir(original('EXPRESSO_CORREIOS_SEDEX', 'Sedex'), null))
            .toEqual({ tipo: 'original_atende', prazoDias: null, preco: null, correios: true });
    });

    it('fica mesmo com o site trazendo outras mais baratas, ou fora do ar', () => {
        const pac = original('NORMAL_CORREIOS_PAC', 'PAC');
        expect(decidir(pac, site(opcao('J&T', 'J&T', 6.9))).tipo).toBe('original_atende');
        expect(decidir(pac, { ok: false, mensagem: 'HTTP 503' }).tipo).toBe('original_atende');
    });

    it('o Sedex na resposta é uma opção como as outras para a troca', () => {
        const d = decidir(DIASLOG_STANDARD, site(opcao('CORREIOS_SEDEX', 'Correios Sedex', 19.9, 2)));
        expect(d).toMatchObject({ tipo: 'troca', nova: { servico: 'CORREIOS_SEDEX' } });
    });
});

// 2026-12-08: a DiasLog SP está desativada. Ela nunca chega às opções (leituraDaCotacao), e a original desativada vai à troca.
describe('decidirCotacao — o serviço desativado (a DiasLog SP)', () => {
    const SP = original('EXPRESSO_DIASLOG_SP', 'Diaslog');

    it('a original desativada: troca pela de menor frete, porque desativada; o par cru do pedido também', () => {
        expect(decidir(SP, site(opcao('J&T', 'J&T', 11, 6), opcao('ANJUN_EXPRESS', 'Anjun Express', 30))))
            .toMatchObject({ tipo: 'troca', porque: 'desativada', nova: { servico: 'J&T' } });
        expect(decidir(original('NORMAL_DIASLOG_SP', 'Dias Log SP'), site(opcao('J&T', 'J&T', 11, 6))))
            .toMatchObject({ tipo: 'troca', porque: 'desativada' });
    });

    it('nenhuma outra: nenhuma atende, porque desativada', () => {
        expect(decidir(SP, site())).toEqual({ tipo: 'nenhuma_atende', porque: 'desativada', atendemForaDoMapa: [] });
    });

    it('a anotação diz o porquê, sem o CEP', () => {
        const d = decidir(SP, site(opcao('J&T', 'J&T', 11, 6))) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(d, 'Diaslog', 'J&T Express', '01310-100', 'EXPRESSO_DIASLOG_SP'))
            .toBe('Original Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação: frete R$ 11,00, 6 dias)');
    });
});

// 2026-12-24: a Logan voltou a coletar na Unilog em 17/12 e saiu da lista dos desativados (esteve nela desde 14/12).
describe('a Logan de volta', () => {
    const LOGAN_NO_SITE = { quotes: [quote('NORMAL_LOGAN_EXPRESS', 'Logan Express', 5.9, 2)] };

    it('só a Logan no site: a original Logan segue, e a que ficou fora vai para ela', () => {
        const lida = leituraDaCotacao(200, LOGAN_NO_SITE);
        expect(lida).toMatchObject({ ok: true, opcoes: [{ servico: 'LOGAN_EXPRESS', preco: 5.9, prazoDias: 2 }] });
        expect(decidir(original('EXPRESSO_LOGAN_EXPRESS', 'Logan'), lida)).toMatchObject({ tipo: 'original_atende', preco: 5.9 });
        expect(decidir(DIASLOG_STANDARD, lida)).toMatchObject({ tipo: 'troca', porque: 'nao_atende', nova: { servico: 'LOGAN_EXPRESS' } });
    });
});

describe('a anotação e o CEP', () => {
    it('a anotação da troca no formato pedido, com o CEP só até o quinto dígito', () => {
        const d = decidir(DIASLOG_STANDARD, site(opcao('J&T', 'J&T', 12.3, 6))) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(d, 'DiasLog Standard', 'J&T Express', '01310-100'))
            .toBe('Original DiasLog Standard não atende o CEP 01310-xxx na cotação do site; reenvio por J&T Express (cotação: frete R$ 12,30, 6 dias)');
        const semDetalhe = decidir(DIASLOG_STANDARD, site(opcao('J&T', 'J&T', null, null))) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(semDetalhe, 'DiasLog Standard', 'J&T Express', '01310100'))
            .toBe('Original DiasLog Standard não atende o CEP 01310-xxx na cotação do site; reenvio por J&T Express (cotação)');
    });

    it('precoEPrazo e cepMascarado', () => {
        expect(precoEPrazo({ preco: 6.9, prazoDias: 3 })).toBe('frete R$ 6,90, 3 dias');
        expect(precoEPrazo({ preco: null, prazoDias: 1 })).toBe('1 dia');
        expect(precoEPrazo({ preco: null, prazoDias: null })).toBe('');
        expect(cepMascarado('01310-100')).toBe('01310-xxx');
        expect(cepMascarado('')).toBe('sem CEP');
    });
});

describe('o corpo da pergunta', () => {
    it('o CEP com hífen e os SKUs com o peso da remessa dividido pelas unidades, sem a origem', () => {
        const remessa = remessaDaLinha([0.6, 150]);
        const corpo = corpoDaCotacao('01310100', [{ sku: 'SKU-A', quantidade: 2, preco: 50 }, { sku: 'SKU-B', quantidade: 1, preco: 20 }], remessa);
        expect(corpo).toEqual({
            zipcode: '01310-100',
            skus: [
                { sku: 'SKU-A', weight: 0.2, price: 50, quantity: 2, width: 15, height: 15, length: 15 },
                { sku: 'SKU-B', weight: 0.2, price: 20, quantity: 1, width: 15, height: 15, length: 15 },
            ],
            cart: { promocode: null },
        });
    });

    it('sem remessa: 1 kg; sem itens: um SKU só com o valor da NF', () => {
        expect((corpoDaCotacao('01310100', [{ sku: 'SKU-A', quantidade: 1, preco: 50 }], null).skus as Array<{ weight: number }>)[0].weight).toBe(1);
        expect(corpoDaCotacao('01310100', [], { peso: 0.8, valor: 120 }).skus).toEqual([
            { sku: 'PEDIDO', weight: 0.8, price: 120, quantity: 1, width: 15, height: 15, length: 15 },
        ]);
        expect(remessaDaLinha([0, 10])).toBeNull();
    });
});

describe('modoDaCotacao — o secret COTACAO_NO_BOT', () => {
    it('ausente ou desligado: desligado; simular e ligado valem; outro valor desliga e avisa', () => {
        expect(modoDaCotacao(undefined)).toEqual({ modo: 'desligado' });
        expect(modoDaCotacao(' Simular ')).toEqual({ modo: 'simular' });
        expect(modoDaCotacao('ligado')).toEqual({ modo: 'ligado' });
        expect(modoDaCotacao('on')).toEqual({ modo: 'desligado', invalido: 'on' });
    });
});

// ─── As duas fontes (2026-12-28) ─────────────────────────────────────────────

const cotada = (servico: string, custo: number | null, prazoDias = 5): OpcaoDaIntelipost => ({ servico, nome: servico, custo, prazoDias });
const respondeu = (...opcoes: OpcaoDaIntelipost[]): CotacaoDaIntelipost => ({ ok: true, opcoes });
const NAO_ATENDE = respondeu();
const FALHA: CotacaoDaIntelipost = { ok: false, mensagem: 'HTTP 403 write_not_allowed' };
const daIntelipost = (doId: CotacaoDaIntelipost | null, conta: CotacaoDaIntelipost, ...peloId: OpcaoDaIntelipost[]): RespostaDaIntelipost =>
    ({ original: doId, conta, peloId: new Map(peloId.map(o => [o.servico, o])) });
const SITE_FORA: CotacaoDoSite = { ok: false, mensagem: 'sem resposta em 8 s' };

describe('decidirCotacao — a Intelipost e o site juntos', () => {
    const JT = original('EXPRESSO_J&T', 'J&T Express');
    const SEDEX = original('EXPRESSO_CORREIOS_SEDEX', 'Sedex');
    const DIASLOG_SP = original('EXPRESSO_DIASLOG_SP', 'Diaslog');
    const ANJUN = opcao('ANJUN_EXPRESS', 'Anjun Express', 9.9, 4);
    const LOGAN = opcao('LOGAN_EXPRESS', 'Logan Express', 0, 2);

    type Caso = [
        nome: string,
        e: { original?: OriginalDaCotacao; site: CotacaoDoSite; intelipost: RespostaDaIntelipost; fixa?: boolean; vetadas?: string[]; fora?: string[] },
        saida: Record<string, unknown>,
    ];
    const casos: Caso[] = [
        // O lote de 24/12/2026: a Intelipost cotava a J&T, e o site trouxe outra.
        ['a J&T só na Intelipost, a Anjun no site (SH3030850BB): fica a J&T',
            { site: site(ANJUN), intelipost: daIntelipost(respondeu(cotada('J&T', 11.32, 6)), NAO_ATENDE) },
            { tipo: 'original_atende', fonte: 'intelipost', custo: 11.32, prazoDias: 6 }],
        ['a J&T só na Intelipost, o Sedex no site (os 9): fica a J&T',
            { site: site(opcao('CORREIOS_SEDEX', 'Correios Sedex', 5.9)), intelipost: daIntelipost(respondeu(cotada('J&T', 14)), respondeu(cotada('CORREIOS_SEDEX', 9))) },
            { tipo: 'original_atende', fonte: 'intelipost' }],
        ['a J&T só na Intelipost, a Logan no site (os 4): fica a J&T, mesmo mais cara',
            { site: site(LOGAN), intelipost: daIntelipost(respondeu(cotada('J&T', 30)), respondeu(cotada('LOGAN_EXPRESS', 5))) },
            { tipo: 'original_atende', fonte: 'intelipost', custo: 30 }],
        ['a pedida só no site: fica',
            { site: site(opcao('J&T', 'J&T', 6.9, 3)), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('ANJUN_EXPRESS', 2))) },
            { tipo: 'original_atende', fonte: 'site', custo: null, preco: 6.9 }],
        ['a pergunta pelo id falhou, mas a da conta trouxe a pedida: fica',
            { site: site(ANJUN), intelipost: daIntelipost(FALHA, respondeu(cotada('J&T', 12))) },
            { tipo: 'original_atende', fonte: 'intelipost' }],
        ['as duas listas iguais: vale o custo da Intelipost, não o preço do site',
            { site: site(LOGAN, ANJUN), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('LOGAN_EXPRESS', 20), cotada('ANJUN_EXPRESS', 8))) },
            { tipo: 'troca', porque: 'nao_atende', nova: expect.objectContaining({ servico: 'ANJUN_EXPRESS', custo: 8, preco: 9.9, fonte: 'intelipost_e_site' }) }],
        ['só no site, com custo pelo id: concorre por ele e ganha',
            { site: site(ANJUN), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('CORREIOS_SEDEX', 21)), cotada('ANJUN_EXPRESS', 8.5, 3)) },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'ANJUN_EXPRESS', custo: 8.5, custoPeloId: true, fonte: 'site', prazoDias: 3 }) }],
        ['só no site, sem custo: perde da mais cara da Intelipost, mesmo com o site a R$ 0',
            { site: site(LOGAN), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('CORREIOS_SEDEX', 99))) },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'CORREIOS_SEDEX', fonte: 'intelipost' }) }],
        ['só as sem custo: a de menor prazo, não a de menor preço do site',
            { site: site(opcao('ANJUN_EXPRESS', 'Anjun Express', 1, 9), opcao('LOGAN_EXPRESS', 'Logan Express', 50, 2)), intelipost: daIntelipost(NAO_ATENDE, NAO_ATENDE) },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'LOGAN_EXPRESS', custo: null }) }],
        ['no empate do custo, o menor prazo',
            { site: site(), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('ANJUN_EXPRESS', 8, 5), cotada('LOGAN_EXPRESS', 8, 2))) },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'LOGAN_EXPRESS' }) }],
        ['a mais barata fora do CARRIER_MAP: a seguinte',
            { site: site(), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('RODONAVES', 1), cotada('ANJUN_EXPRESS', 8))), fora: ['RODONAVES'] },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'ANJUN_EXPRESS' }) }],
        ['a mais barata vetada: a seguinte',
            { site: site(ANJUN), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('CORREIOS_SEDEX', 21)), cotada('ANJUN_EXPRESS', 8)), vetadas: ['ANJUN_EXPRESS'] },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'CORREIOS_SEDEX' }) }],
        ['só vetadas: nenhuma atende, com os nomes delas',
            { site: site(ANJUN), intelipost: daIntelipost(NAO_ATENDE, NAO_ATENDE), vetadas: ['ANJUN_EXPRESS'] },
            { tipo: 'nenhuma_atende', atendemForaDoMapa: [], atendemVetadas: ['Anjun Express'] }],
        ['fixa sem cobertura: nenhuma atende, sem troca',
            { site: site(ANJUN), intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('CORREIOS_SEDEX', 9))), fixa: true },
            { tipo: 'nenhuma_atende', porque: 'nao_atende', fixa: true }],
        ['fixa com cobertura: fica',
            { site: site(), intelipost: daIntelipost(respondeu(cotada('J&T', 11)), NAO_ATENDE), fixa: true },
            { tipo: 'original_atende' }],
        ['ninguém atende o CEP: nenhuma atende',
            { site: site(), intelipost: daIntelipost(NAO_ATENDE, NAO_ATENDE) },
            { tipo: 'nenhuma_atende', atendemForaDoMapa: [] }],
        ['a Intelipost falhou inteira: o site como hoje, pelo menor preço dele',
            { site: site(ANJUN, LOGAN), intelipost: daIntelipost(FALHA, FALHA) },
            { tipo: 'troca', nova: LOGAN }],
        ['o site falhou, e a Intelipost negou a pedida: troca pela Intelipost',
            { site: SITE_FORA, intelipost: daIntelipost(NAO_ATENDE, respondeu(cotada('ANJUN_EXPRESS', 8))) },
            { tipo: 'troca', nova: expect.objectContaining({ servico: 'ANJUN_EXPRESS' }) }],
        // A lista da conta só traz a melhor de cada modalidade: faltar nela não nega a pedida. É o erro de 24/12 com o site.
        ['o site falhou, e a Intelipost não disse nada da pedida: sem resposta, nunca uma troca no escuro',
            { site: SITE_FORA, intelipost: daIntelipost(FALHA, respondeu(cotada('ANJUN_EXPRESS', 8))) },
            { tipo: 'sem_resposta', motivo: expect.stringContaining('HTTP 403') }],
        ['as duas falharam: sem resposta, com o motivo das duas',
            { site: SITE_FORA, intelipost: daIntelipost(FALHA, FALHA) },
            { tipo: 'sem_resposta', motivo: 'a cotação do site não respondeu (sem resposta em 8 s), e a Intelipost também não (HTTP 403 write_not_allowed)' }],
        ['os Correios ficam, com as duas dizendo que não',
            { original: SEDEX, site: site(ANJUN), intelipost: daIntelipost(NAO_ATENDE, NAO_ATENDE) },
            { tipo: 'original_atende', correios: true }],
        ['a pedida desativada nunca atende: troca pelo menor custo',
            { original: DIASLOG_SP, site: site(LOGAN), intelipost: daIntelipost(null, respondeu(cotada('ANJUN_EXPRESS', 8))) },
            { tipo: 'troca', porque: 'desativada', nova: expect.objectContaining({ servico: 'ANJUN_EXPRESS' }) }],
    ];

    it.each(casos)('%s', (_nome, e, saida) => {
        const { original: o = JT, fora = [], ...resto } = e;
        expect(decidirCotacao({ original: o, podeUsar: s => !fora.includes(s), ...resto })).toMatchObject(saida);
    });

    it('a lista: do menor custo para o maior, e as sem custo no fim, pelo prazo', () => {
        const lista = opcoesDaCotacao(
            site(opcao('LOGAN_EXPRESS', 'Logan Express', 0, 9), opcao('MAGALOG', 'Magalog', 30, 1), ANJUN),
            daIntelipost(NAO_ATENDE, respondeu(cotada('CORREIOS_SEDEX', 21), cotada('DISSUDES_STANDARD', null, 1)), cotada('ANJUN_EXPRESS', 30)),
        );
        expect(lista.map(o => [o.servico, o.fonte, o.custo])).toEqual([
            ['CORREIOS_SEDEX', 'intelipost', 21], ['ANJUN_EXPRESS', 'site', 30],
            ['MAGALOG', 'site', null], ['DISSUDES_STANDARD', 'intelipost', null], ['LOGAN_EXPRESS', 'site', null],
        ]);
    });
});

describe('a Intelipost: a resposta e o corpo', () => {
    const op = (id: number, nome: string, custo: number, prazo = 6) =>
        ({ delivery_method_id: id, delivery_method_name: nome, provider_shipping_cost: custo, final_shipping_cost: 99, delivery_estimate_business_days: prazo });
    const corpo = (...opcoes: unknown[]) => ({ content: { delivery_options: opcoes } });

    it('200: o serviço pelo id, o custo da transportadora e o prazo; a desativada fica de fora', () => {
        expect(leituraDaIntelipost(200, corpo(op(17867, 'JT Express', 11.32), op(21196, 'DiasLog SP', 1), op(264, 'Loggi', 2), op(777, 'Rede Sul', 40)))).toEqual({
            ok: true,
            opcoes: [
                { servico: 'J&T', nome: 'JT Express', custo: 11.32, prazoDias: 6 },
                { servico: 'REDE_SUL', nome: 'Rede Sul', custo: 40, prazoDias: 6 },
            ],
        });
    });

    it('400 quote.no.delivery.options: nenhuma atende; o resto é falha, com o CEP mascarado', () => {
        expect(leituraDaIntelipost(400, { messages: [{ key: 'quote.no.delivery.options', text: 'Sem opções' }] })).toEqual({ ok: true, opcoes: [] });
        expect(leituraDaIntelipost(400, { messages: [{ key: 'invalid.zip', text: 'CEP 01310-100 inválido' }] }))
            .toEqual({ ok: false, mensagem: 'HTTP 400 CEP 01310-xxx inválido' });
        expect(leituraDaIntelipost(403, { error: 'write_not_allowed' })).toEqual({ ok: false, mensagem: 'HTTP 403 write_not_allowed' });
        expect(leituraDaIntelipost(200, null)).toEqual({ ok: false, mensagem: 'resposta sem delivery_options' });
    });

    it('o corpo: a origem e o canal da remessa, e o id só quando há', () => {
        const remessa = remessaDaLinha([0.6, 150, '29170740', 'LESCENT-ES']);
        const itens = [{ sku: 'SKU-A', quantidade: 2, preco: 75 }];
        expect(corpoDaIntelipost(remessa!.origem!, '01310100', itens, remessa, 17867, 's')).toEqual({
            origin_zip_code: '29170-740',
            destination_zip_code: '01310-100',
            products: [{ sku_id: 'SKU-A', quantity: 2, weight: 0.3, cost_of_goods: 75, width: 15, height: 15, length: 15 }],
            additional_information: { delivery_method_ids: [17867], sales_channel: 'LESCENT-ES' },
            identification: { session: 's' },
        });
        expect(corpoDaIntelipost('29170740', '01310100', itens, null, null, 's')).toMatchObject({ additional_information: {}, products: [{ weight: 0.5 }] });
    });

    it('sem a remessa, a origem é a do CD; na Ápice, o ES é a Estoca', () => {
        expect([origemDoCd('lescent', 'ES'), origemDoCd('lescent', undefined), origemDoCd('lescent', 'CD RJ'), origemDoCd('apice', 'ES')])
            .toEqual(['29170740', '29170740', '21535501', '29161389']);
    });
});
