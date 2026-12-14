import { describe, expect, it } from 'vitest';
import {
    anotacaoDaTroca,
    cepMascarado,
    corpoDaCotacao,
    decidirCotacao,
    leituraDaCotacao,
    mensagemDaCotacao,
    modoDaCotacao,
    originalSemCotar,
    precoEPrazo,
    remessaDaLinha,
    servicoDoNome,
    type CotacaoDoSite,
    type DecisaoDaCotacao,
    type OpcaoDoSite,
    type OriginalDaCotacao,
} from '@shared/lib/cotacao/cotacao';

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

// 2026-12-14: a Logan não coleta mais na Unilog, de onde saem as 6 marcas do Cosmos (aviso do time de transportes). O site
// ainda pode trazê-la, e a mais barata: ela nunca é opção, e o pedido que foi por ela vai à troca.
describe('a Logan desativada', () => {
    const LOGAN = original('EXPRESSO_LOGAN_EXPRESS', 'Logan');

    it('o site trazendo a Logan, mesmo a mais barata e nas duas modalidades: ela fica fora das opções', () => {
        const r = leituraDaCotacao(200, { quotes: [
            quote('NORMAL_LOGAN_EXPRESS', 'Logan Express', 5.9, 2),
            quote('EXPRESSO_LOGAN_EXPRESS', 'Logan Express', 9.9, 1),
            quote('NORMAL_J&T', 'J&T', 11, 6),
        ] });
        expect(r).toEqual({ ok: true, opcoes: [{ servico: 'J&T', nome: 'J&T', modalidade: 'Normal', preco: 11, prazoDias: 6 }] });
    });

    it('o pedido que foi pela Logan: troca pela de menor frete, porque desativada; o par cru do pedido também', () => {
        expect(decidir(LOGAN, site(opcao('J&T', 'J&T', 11, 6), opcao('ANJUN_EXPRESS', 'Anjun Express', 30))))
            .toMatchObject({ tipo: 'troca', porque: 'desativada', nova: { servico: 'J&T' } });
        expect(decidir(original('NORMAL_LOGAN_EXPRESS', 'Logan Express'), site(opcao('J&T', 'J&T', 11, 6))))
            .toMatchObject({ tipo: 'troca', porque: 'desativada' });
    });

    it('nenhuma outra: nenhuma atende, porque desativada', () => {
        expect(decidir(LOGAN, site())).toEqual({ tipo: 'nenhuma_atende', porque: 'desativada', atendemForaDoMapa: [] });
    });

    it('a anotação diz o porquê, sem o CEP', () => {
        const d = decidir(LOGAN, site(opcao('J&T', 'J&T', 11, 6))) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(d, 'Logan', 'J&T Express', '01310-100', 'EXPRESSO_LOGAN_EXPRESS'))
            .toBe('Original Logan: Logan desativada (não coleta mais na Unilog desde 14/12/2026); reenvio por J&T Express (cotação: frete R$ 11,00, 6 dias)');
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
