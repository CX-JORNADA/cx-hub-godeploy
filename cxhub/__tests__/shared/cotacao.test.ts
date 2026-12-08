import { describe, expect, it } from 'vitest';
import {
    anotacaoDaTroca,
    cadastroDaInfo,
    candidatosDoCadastro,
    cepMascarado,
    chamarNaFila,
    corpoDaCotacao,
    cotarUmaPorUma,
    decidirCotacao,
    filaDoGoAccess,
    idDoServico,
    mensagemDaCotacao,
    modoDaCotacao,
    remessaDaLinha,
    SEM_TEMPO_NA_FILA,
    vereditoDaResposta,
    type Candidata,
    type DecisaoDaCotacao,
    type MetodoDoCadastro,
    type OriginalDaCotacao,
    type RespostaDaChamada,
    type Veredito,
} from '@shared/lib/intelipost/cotacao';

/**
 * As regras puras da cotação do bot na Intelipost (2026-12-08): a leitura de cada resposta, a fila no ritmo do GoAccess e a
 * decisão. Os ids são os do Cosmos (`carriers.intelipost_id`) e o cadastro é o da conta lescent em 04/12/2026.
 */

const CADASTRO: MetodoDoCadastro[] = [
    { id: 2, nome: 'Correios Sedex' },
    { id: 19145, nome: 'Logan Express' },
    { id: 528, nome: 'Diálogo' },
    { id: 4682, nome: 'DiasLog Standard' },
    { id: 17867, nome: 'J&T Express' },
    { id: 20565, nome: 'Log Serviços' },
    { id: 18105, nome: 'Anjun Express' },
];

const c = (id: number): Candidata => candidatosDoCadastro(CADASTRO, id)[0];
const atende = (id: number, preco: number | null, prazoDias: number | null = 5): Veredito => ({ ...c(id), resultado: 'atende', preco, prazoDias });
const naoAtende = (id: number): Veredito => ({ ...c(id), resultado: 'nao_atende' });
const semResposta = (id: number, mensagem = 'HTTP 503'): Veredito => ({ ...c(id), resultado: 'erro', status: 503, mensagem });
const original = (serviceName: string, nome: string): OriginalDaCotacao => ({
    servico: serviceName.replace(/^(NORMAL|EXPRESSO)_/, ''), id: idDoServico(serviceName), nome,
});
const DIASLOG_STANDARD = original('EXPRESSO_DIASLOG_STANDARD', 'DiasLog Standard');
const todasUsaveis = () => true;

function decidir(o: OriginalDaCotacao, vereditos: Veredito[], podeUsar: (s: string) => boolean = todasUsaveis): DecisaoDaCotacao {
    return decidirCotacao({ original: o, cadastro: CADASTRO, vereditos, podeUsar });
}

describe('vereditoDaResposta — o que a Intelipost respondeu por UMA transportadora', () => {
    const j = c(17867);

    it('200 com a opção dela: atende, com o prazo em dias úteis e o custo da transportadora', () => {
        const corpo = { content: { delivery_options: [{ delivery_method_id: 17867, delivery_estimate_business_days: 6, provider_shipping_cost: 12.3 }] } };
        expect(vereditoDaResposta(j, 200, corpo)).toMatchObject({ resultado: 'atende', prazoDias: 6, preco: 12.3 });
    });

    it('200 sem a opção dela, ou 400 quote.no.delivery.options: não atende', () => {
        expect(vereditoDaResposta(j, 200, { content: { delivery_options: [{ delivery_method_id: 2 }] } }).resultado).toBe('nao_atende');
        const corpo = { messages: [{ key: 'quote.no.delivery.options', text: 'Sem opções de entrega viável' }] };
        expect(vereditoDaResposta(j, 400, corpo).resultado).toBe('nao_atende');
    });

    it('403 write_not_allowed (a chave sem escrita), 401, 429, 5xx e outro 400 são sem resposta, com a mensagem', () => {
        expect(vereditoDaResposta(j, 403, { error: 'write_not_allowed' })).toMatchObject({ resultado: 'erro', status: 403, mensagem: 'write_not_allowed' });
        expect(vereditoDaResposta(j, 401, null)).toMatchObject({ resultado: 'erro', mensagem: 'HTTP 401' });
        expect(vereditoDaResposta(j, 429, null).resultado).toBe('erro');
        expect(vereditoDaResposta(j, 502, null).resultado).toBe('erro');
        expect(vereditoDaResposta(j, 400, { messages: [{ key: 'outra.coisa', text: 'CEP inválido' }] })).toMatchObject({ resultado: 'erro', mensagem: 'CEP inválido' });
        expect(vereditoDaResposta(j, 200, { content: {} })).toMatchObject({ resultado: 'erro', mensagem: 'resposta sem delivery_options' });
    });
});

describe('o cadastro e as perguntadas', () => {
    it('lê o content.delivery_methods do GET /info, um por id', () => {
        const corpo = { content: { delivery_methods: [{ id: 17867, name: 'J&T Express' }, { id: 17867, name: 'repetida' }, { id: 0 }, { id: 2, name: 'Correios Sedex' }] } };
        expect(cadastroDaInfo(corpo)).toEqual([{ id: 17867, nome: 'J&T Express' }, { id: 2, nome: 'Correios Sedex' }]);
        expect(cadastroDaInfo({ content: { delivery_methods: [] } })).toBeNull();
    });

    it('pergunta todo o cadastro, a original primeiro; fora do cadastro (Loggi) ela nem entra', () => {
        expect(candidatosDoCadastro(CADASTRO, 4682).map(x => x.id)).toEqual([4682, 2, 19145, 528, 17867, 20565, 18105]);
        expect(candidatosDoCadastro(CADASTRO, 264).map(x => x.id)).toEqual(CADASTRO.map(m => m.id));
        expect(candidatosDoCadastro(CADASTRO, 4682)[0]).toEqual({ servico: 'DIASLOG_STANDARD', id: 4682, nome: 'DiasLog Standard' });
    });

    it('o id do serviço do Cosmos, com ou sem a modalidade; J&T SP pergunta pela J&T; DiasLog RJ não tem id', () => {
        expect(idDoServico('NORMAL_DIASLOG_STANDARD')).toBe(4682);
        expect(idDoServico('EXPRESSO_DIASLOG_SP')).toBe(21196);
        expect(idDoServico('NORMAL_J&T_SP')).toBe(17867);
        expect(idDoServico('EXPRESSO_LOGGI_STANDARD')).toBe(264);
        expect(idDoServico('NORMAL_DIASLOG_RJ')).toBe(0);
    });
});

describe('decidirCotacao — os casos pedidos', () => {
    it('a original atende: segue com ela, mesmo com outra mais barata', () => {
        const d = decidir(DIASLOG_STANDARD, [atende(4682, 20), atende(17867, 9)]);
        expect(d).toEqual({ tipo: 'original_atende', prazoDias: 5, preco: 20 });
    });

    it('a original não atende e outras atendem: troca pela de menor custo; no empate, a de menor prazo', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), atende(2, 30, 2), atende(17867, 12.3, 7), atende(19145, 12.3, 4), naoAtende(528)]);
        expect(d).toMatchObject({ tipo: 'troca', porque: 'nao_atende', nova: { id: 19145, servico: 'LOGAN_EXPRESS', preco: 12.3, prazoDias: 4 } });
    });

    it('a sem custo informado fica por último', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), atende(17867, null, 1), atende(2, 40, 3)]);
        expect(d).toMatchObject({ tipo: 'troca', nova: { id: 2 } });
    });

    it('só troca para a que o CARRIER_MAP da marca conhece', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), atende(17867, 5), atende(2, 30)], s => s !== 'J&T');
        expect(d).toMatchObject({ tipo: 'troca', nova: { id: 2 } });
    });

    it('nenhuma atende: registro sem automação, e diz as que atendem mas o mapa não conhece', () => {
        expect(decidir(DIASLOG_STANDARD, CADASTRO.map(m => naoAtende(m.id)))).toEqual({ tipo: 'nenhuma_atende', porque: 'nao_atende', atendemForaDoMapa: [] });
        const soForaDoMapa = decidir(DIASLOG_STANDARD, [naoAtende(4682), atende(17867, 5)], () => false);
        expect(soForaDoMapa).toEqual({ tipo: 'nenhuma_atende', porque: 'nao_atende', atendemForaDoMapa: ['J&T Express'] });
    });

    it('sem resposta pela original: sem resposta, mesmo com outra que atende (ela pode atender)', () => {
        const d = decidir(DIASLOG_STANDARD, [semResposta(4682, 'write_not_allowed'), atende(17867, 5)]);
        expect(d).toEqual({ tipo: 'sem_resposta', motivo: 'a Intelipost não respondeu pela DiasLog Standard (write_not_allowed)' });
    });

    it('a original não atende, nenhuma das que responderam atende e uma ficou sem resposta: sem resposta', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), naoAtende(17867), semResposta(2)]);
        expect(d.tipo).toBe('sem_resposta');
    });

    it('a original não atende e uma outra atende, com uma sem resposta: troca pela que se conhece', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), semResposta(2), atende(17867, 12)]);
        expect(d).toMatchObject({ tipo: 'troca', nova: { id: 17867 } });
    });

    it('sem o cadastro da conta: sem resposta', () => {
        expect(decidirCotacao({ original: DIASLOG_STANDARD, cadastro: null, vereditos: [], podeUsar: todasUsaveis }))
            .toEqual({ tipo: 'sem_resposta', motivo: 'sem o cadastro de transportadoras da conta na Intelipost' });
    });

    it('a original Loggi está fora do cadastro: vale como não atende, sem ser perguntada, e troca', () => {
        const loggi = original('EXPRESSO_LOGGI_STANDARD', 'Loggi');
        const d = decidir(loggi, [atende(17867, 11, 6), atende(4682, 14, 5), naoAtende(2)]);
        expect(d).toMatchObject({ tipo: 'troca', porque: 'fora_do_cadastro', nova: { id: 17867, servico: 'J&T' } });
        expect(decidir(loggi, CADASTRO.map(m => naoAtende(m.id)))).toMatchObject({ tipo: 'nenhuma_atende', porque: 'fora_do_cadastro' });
    });

    it('a original DiasLog Standard (o serviço exato, não a DiasLog SP) é a primeira perguntada e decide', () => {
        expect(candidatosDoCadastro(CADASTRO, DIASLOG_STANDARD.id)[0].id).toBe(4682);
        expect(decidir(DIASLOG_STANDARD, [atende(4682, 18)]).tipo).toBe('original_atende');
        // A DiasLog SP não entra na rodada: está desativada (2026-12-08), e a família não a põe lá.
        expect(decidir(original('EXPRESSO_DIASLOG_SP', 'Diaslog'), [atende(4682, 18)])).toMatchObject({
            tipo: 'troca', porque: 'desativada', nova: { id: 4682 },
        });
    });
});

// 2026-12-08: a DiasLog SP (21196) está desativada. Até a v38 a regra dependia de ela estar fora do cadastro das contas:
// uma conta que a cadastrasse a teria de volta, como original que atende ou como a troca mais barata.
describe('decidirCotacao — o serviço desativado (a DiasLog SP)', () => {
    const COM_A_SP: MetodoDoCadastro[] = [...CADASTRO, { id: 21196, nome: 'DiasLog SP' }];
    const sp = (preco: number): Veredito => ({ servico: 'DIASLOG_SP', id: 21196, nome: 'DiasLog SP', resultado: 'atende', preco, prazoDias: 3 });
    const SP = original('EXPRESSO_DIASLOG_SP', 'Diaslog');

    it('nunca é perguntada, nem cadastrada, nem quando é a original', () => {
        expect(candidatosDoCadastro(COM_A_SP, 21196).map(x => x.id)).toEqual(CADASTRO.map(m => m.id));
        expect(candidatosDoCadastro(COM_A_SP, 4682).map(x => x.id)).not.toContain(21196);
    });

    it('a original desativada, cadastrada e atendendo: troca pela de menor custo, porque desativada', () => {
        const d = decidirCotacao({ original: SP, cadastro: COM_A_SP, vereditos: [sp(5), atende(17867, 11, 6), atende(2, 30)], podeUsar: todasUsaveis });
        expect(d).toMatchObject({ tipo: 'troca', porque: 'desativada', nova: { id: 17867 } });
        // O par cru do pedido do CD SP é o mesmo serviço.
        const doPedido = original('NORMAL_DIASLOG_SP', 'Dias Log SP');
        expect(decidirCotacao({ original: doPedido, cadastro: COM_A_SP, vereditos: [atende(17867, 11, 6)], podeUsar: todasUsaveis }))
            .toMatchObject({ tipo: 'troca', porque: 'desativada' });
    });

    it('nunca é a troca, nem a mais barata que atende', () => {
        const d = decidirCotacao({ original: DIASLOG_STANDARD, cadastro: COM_A_SP, vereditos: [naoAtende(4682), sp(5), atende(17867, 11)], podeUsar: todasUsaveis });
        expect(d).toMatchObject({ tipo: 'troca', porque: 'nao_atende', nova: { id: 17867 } });
        const soElaAtende = decidirCotacao({ original: DIASLOG_STANDARD, cadastro: COM_A_SP, vereditos: [naoAtende(4682), sp(5)], podeUsar: todasUsaveis });
        expect(soElaAtende).toEqual({ tipo: 'nenhuma_atende', porque: 'nao_atende', atendemForaDoMapa: [] });
    });

    it('nenhuma outra atende: nenhuma atende, porque desativada', () => {
        expect(decidirCotacao({ original: SP, cadastro: COM_A_SP, vereditos: CADASTRO.map(m => naoAtende(m.id)), podeUsar: todasUsaveis }))
            .toEqual({ tipo: 'nenhuma_atende', porque: 'desativada', atendemForaDoMapa: [] });
    });

    it('a anotação diz o porquê, sem o CEP', () => {
        const d = decidirCotacao({ original: SP, cadastro: CADASTRO, vereditos: [atende(17867, 11, 6)], podeUsar: todasUsaveis });
        expect(anotacaoDaTroca(d as Extract<DecisaoDaCotacao, { tipo: 'troca' }>, 'Diaslog', 'J&T Express', '01310-100', 'EXPRESSO_DIASLOG_SP'))
            .toBe('Original Diaslog: DiasLog SP desativada (CD SP fechado em 03/2026); reenvio por J&T Express (cotação: R$ 11,00, 6 dias úteis)');
    });
});

describe('a anotação e o CEP', () => {
    it('a anotação da troca no formato pedido, com o CEP só até o quinto dígito', () => {
        const d = decidir(DIASLOG_STANDARD, [naoAtende(4682), atende(17867, 12.3, 6)]) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(d, 'DiasLog Standard', 'J&T Express', '01310-100'))
            .toBe('Original DiasLog Standard não atende o CEP 01310-xxx na Intelipost; reenvio por J&T Express (cotação: R$ 12,30, 6 dias úteis)');
        const fora = decidir(original('EXPRESSO_LOGGI_STANDARD', 'Loggi'), [atende(17867, null, null)]) as Extract<DecisaoDaCotacao, { tipo: 'troca' }>;
        expect(anotacaoDaTroca(fora, 'Loggi', 'J&T Express', '01310100'))
            .toBe('Original Loggi não atende o CEP 01310-xxx na Intelipost (fora do cadastro da conta); reenvio por J&T Express (cotação)');
    });

    it('cepMascarado nunca mostra os 3 últimos dígitos', () => {
        expect(cepMascarado('01310-100')).toBe('01310-xxx');
        expect(cepMascarado('')).toBe('sem CEP');
    });

    it('o CEP que a Intelipost repetir na mensagem de erro sai mascarado (a mensagem vai ao log, à saúde e ao aviso)', () => {
        const v = vereditoDaResposta(c(17867), 400, { messages: [{ key: 'quote.invalid', text: 'CEP de destino 01310-100 inválido; origem 29170740' }] });
        expect(v).toMatchObject({ resultado: 'erro', mensagem: 'CEP de destino 01310-xxx inválido; origem 29170-xxx' });
        expect(mensagemDaCotacao({ error: 'id 123456789 sem CEP' })).toBe('id 123456789 sem CEP');
    });
});

describe('o corpo da pergunta', () => {
    it('origem e destino com hífen, o id da transportadora, o canal e o peso da remessa dividido pelas unidades', () => {
        const remessa = remessaDaLinha([0.6, 150, '29170740', 'LESCENT-ES']);
        const corpo = corpoDaCotacao('29170740', '01310100', [{ sku: 'SKU-A', quantidade: 2, preco: 50 }, { sku: 'SKU-B', quantidade: 1, preco: 20 }], remessa, 17867, 's');
        expect(corpo).toMatchObject({
            origin_zip_code: '29170-740',
            destination_zip_code: '01310-100',
            additional_information: { delivery_method_ids: [17867], sales_channel: 'LESCENT-ES' },
            products: [{ sku_id: 'SKU-A', quantity: 2, weight: 0.2, cost_of_goods: 50 }, { sku_id: 'SKU-B', quantity: 1, weight: 0.2 }],
        });
    });

    it('sem remessa: 1 kg, sem canal', () => {
        const corpo = corpoDaCotacao('29170740', '01310100', [{ sku: 'SKU-A', quantidade: 1, preco: 50 }], null, 2, 's');
        expect(corpo.additional_information).toEqual({ delivery_method_ids: [2] });
        expect((corpo.products as Array<{ weight: number }>)[0].weight).toBe(1);
        expect(remessaDaLinha([0, 10, '29170740', 'X'])).toBeNull();
    });
});

describe('a fila do GoAccess', () => {
    function relogio() {
        let t = 0;
        return { agora: () => t, esperar: async (ms: number) => { t += ms; } };
    }

    it('no máximo 10 consultas a cada 10 s; a 11ª espera a janela', async () => {
        const r = relogio();
        const fila = filaDoGoAccess({ consultas: 10, janelaMs: 10_000, prazoTotalMs: 60_000, ...r });
        for (let i = 0; i < 10; i++) expect(await fila.vez()).toBe(true);
        expect(r.agora()).toBe(0);
        expect(await fila.vez()).toBe(true);
        expect(r.agora()).toBe(10_000);
    });

    it('depois de um 429 volta para a fila, com a pausa do Retry-After, até responder', async () => {
        const r = relogio();
        const fila = filaDoGoAccess({ consultas: 10, janelaMs: 10_000, prazoTotalMs: 60_000, ...r });
        const respostas: RespostaDaChamada[] = [
            { status: 429, corpo: null, retryAfter: '2' },
            { status: 429, corpo: null, retryAfter: null },
            { status: 200, corpo: {}, retryAfter: null },
        ];
        const resposta = await chamarNaFila(fila, async () => respostas.shift()!);
        expect(resposta).toMatchObject({ status: 200 });
        expect(r.agora()).toBe(3_000);
    });

    it('a falha passageira (tempo, rede, 5xx) tem UMA nova tentativa; o 403 não', async () => {
        const fila = filaDoGoAccess({ consultas: 10, janelaMs: 10_000, prazoTotalMs: 60_000, ...relogio() });
        let chamadas = 0;
        expect(await chamarNaFila(fila, async () => { chamadas++; return { falha: 'sem resposta em 8 s' }; })).toEqual({ falha: 'sem resposta em 8 s' });
        expect(chamadas).toBe(2);
        chamadas = 0;
        await chamarNaFila(fila, async () => { chamadas++; return { status: 403, corpo: null, retryAfter: null }; });
        expect(chamadas).toBe(1);
    });

    it('o que o prazo não deixa perguntar volta como sem resposta; a chave recusada não é perguntada de novo', async () => {
        const r = relogio();
        const fila = filaDoGoAccess({ consultas: 1, janelaMs: 10_000, prazoTotalMs: 15_000, ...r });
        const vs = await cotarUmaPorUma([c(4682), c(2), c(17867)], async () => ({ status: 400, corpo: { messages: [{ key: 'quote.no.delivery.options' }] }, retryAfter: null }), { concorrencia: 1, fila });
        expect(vs.map(v => v.resultado)).toEqual(['nao_atende', 'nao_atende', 'erro']);
        expect(vs[2]).toMatchObject({ mensagem: SEM_TEMPO_NA_FILA });

        let perguntas = 0;
        const recusada = await cotarUmaPorUma([c(4682), c(2), c(17867)], async () => {
            perguntas++;
            return { status: 403, corpo: { error: 'write_not_allowed' }, retryAfter: null };
        }, { concorrencia: 1, fila: filaDoGoAccess({ consultas: 10, janelaMs: 10_000, prazoTotalMs: 60_000, ...relogio() }) });
        expect(perguntas).toBe(1);
        expect(recusada.every(v => v.resultado === 'erro' && v.mensagem === 'write_not_allowed')).toBe(true);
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
