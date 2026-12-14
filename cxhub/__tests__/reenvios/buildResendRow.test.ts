import { describe, it, expect } from 'vitest';
import { buildResendRow, colunasDaAutomacao, pedidoDoReenvio } from '@modules/reenvios/actions/buildResendRow';
import { RESEND_DATA as D } from '../helpers/resend-fixtures';

const C = '27/10/2026 15:00:00';
const P = '220183';
const T = '(11) 99999-0000';
const A = 'Automação';

describe('normalização do node "Data"', () => {
    it('tira o #SHOPIFY do pedido', () => {
        expect(pedidoDoReenvio(D)).toBe(P);
        expect(pedidoDoReenvio({ ...D, numeroPedido: '220183' })).toBe(P);
    });

    it('pedido ausente não derruba a linha (no n8n o .replace() em undefined perdia a solicitação)', () => {
        expect(pedidoDoReenvio({ ...D, numeroPedido: undefined } as unknown as typeof D)).toBe('');
    });
});

// Esperado transcrito dos code nodes `Create <Marca> Row` do `[PROD] - Webhook CXHub`, menos a Lescent e a Auá, alinhadas
// ao cabeçalho de produção em 2026-12-14 (as planilhas mudaram de colunas depois do n8n).
describe('buildResendRow — paridade com o n8n', () => {
    it('Lescent (tipo de solicitação em B e em X; desde 14/12, o "Automação" no Responsável Reenvio, AJ)', () => {
        expect(buildResendRow('lescent', D, C)).toEqual([
            C, 'TIPO', 'RESP', 'NOME', P, 'ORIGEM', 'ID', 'CD', 'NF', 'CHAVE', 'END', 'CEP', 'UF', 'PROD_PROB',
            'PROD_REEN', 'LOTE', null, null, 'PROBLEMA', 'T_ORIG', 'T_REEN', T, 'DEVOL', 'TIPO', 'STATUS_PED',
            'TICKET', null, 'COMPLETO', 'DATA_SOL', null, null, null, 'STATUS', 'VALOR', null, A, 'NFD', null,
            null, null, 'COMENT',
        ]);
    });

    it('Kokeshi', () => {
        expect(buildResendRow('kokeshi', D, C)).toEqual([
            C, null, 'RESP', 'NOME', 'NF', 'CHAVE', P, 'ORIGEM', 'ID', 'CD', 'END', 'CEP', 'UF', 'PROD_PROB',
            'PROD_REEN', 'LOTE', null, null, 'PROBLEMA', 'T_ORIG', 'T_REEN', T, 'DEVOL', 'TIPO', 'TICKET', null,
            'STATUS_PED', 'COMPLETO', null, 'DATA_SOL', null, null, 'STATUS', 'VALOR', null, 'NFD', null, null,
            'COMENT', null, null, null, null, A,
        ]);
    });

    it('BySamia (comentários em Q e em AA; sem CEP)', () => {
        expect(buildResendRow('bysamia', D, C)).toEqual([
            C, 'RESP', 'ORIGEM', 'ID', 'CD', 'NOME', 'NF', 'CHAVE', P, 'END', 'UF', 'PROD_PROB', 'PROD_REEN',
            'PROBLEMA', 'LOTE', 'T_ORIG', 'COMENT', T, 'DEVOL', 'TIPO', 'TICKET', 'STATUS_PED', 'COMPLETO', null,
            null, null, 'COMENT', 'DATA_SOL', null, 'STATUS', 'VALOR', null, 'NFD', null, null, null, null, A,
        ]);
    });

    it('Auá (desde 14/12, com a Data NFD em AD: os comentários em AE e o "Automação" no Responsável Reenvio, AI)', () => {
        expect(buildResendRow('aua', D, C)).toEqual([
            C, 'RESP', 'ORIGEM', 'ID', 'CD', 'NOME', 'NF', 'CHAVE', P, 'END', 'UF', 'PROD_PROB', 'PROD_REEN',
            'PROBLEMA', 'LOTE', 'DEVOL', 'T_ORIG', 'COMENT', T, 'TICKET', 'STATUS_PED', 'COMPLETO', null, 'STATUS',
            'VALOR', null, null, 'NFD', null, null, 'COMENT', null, null, null, A,
        ]);
    });

    it('Barbours (com ERP)', () => {
        expect(buildResendRow('barbours', D, C)).toEqual([
            C, 'RESP', 'ORIGEM', 'ID', 'CD', 'NOME', 'NF', 'CHAVE', P, 'END', 'UF', 'PROD_PROB', 'PROD_REEN',
            'PROBLEMA', 'T_ORIG', T, 'COMENT', 'LOTE', 'DEVOL', 'TICKET', 'STATUS_PED', 'COMPLETO', 'TIPO',
            'DATA_SOL', null, 'STATUS', 'VALOR', 'ERP', 'NFD', null, A, 'COMENT',
        ]);
    });

    it('Rituária (valor na coluna H; com ERP)', () => {
        expect(buildResendRow('rituaria', D, C)).toEqual([
            C, 'RESP', 'ORIGEM', 'ID', 'CD', 'NOME', 'NF', 'VALOR', 'CHAVE', P, 'END', 'PROBLEMA', 'PROD_REEN',
            'PROD_PROB', 'COMENT', 'T_ORIG', 'COMPLETO', 'LOTE', T, null, null, null, 'UF', 'TICKET', 'DEVOL',
            'STATUS_PED', 'TIPO', null, 'ERP', 'NFD', null, null, null, 'STATUS', A,
        ]);
    });

    it('o carimbo da linha é o recebido (o criado_em do caso), não o `timestamp` do corpo, que o formulário monta antes', () => {
        const linha = buildResendRow('kokeshi', { ...D, timestamp: '01/01/2020, 00:00:00' }, C);

        expect(linha[0]).toBe(C);
        expect(linha).not.toContain('01/01/2020, 00:00:00');
        expect(linha).not.toContain('01/01/2020 00:00:00');
    });
});

// As colunas da automação, que o cron também reescreve (`colunasDaAutomacao`), contra o cabeçalho de produção lido em
// 2026-12-14. O "Automação" vai sempre ao "Responsável Reenvio"; os comentários, aos COMENTÁRIOS GERAIS e às
// "Observações - Extra Caso" (a Rituária só tem a segunda; a Lescent e a Kokeshi, só a primeira).
describe('buildResendRow — as colunas da automação no cabeçalho de produção', () => {
    const ESPERADO = {
        lescent: { status: 'AG', codNfd: 'AK', automacao: 'AJ', comentarios: ['AO'] },
        kokeshi: { status: 'AG', codNfd: 'AJ', automacao: 'AR', comentarios: ['AM'] },
        bysamia: { status: 'AD', codNfd: 'AG', automacao: 'AL', comentarios: ['Q', 'AA'] },
        aua: { status: 'X', codNfd: 'AB', automacao: 'AI', comentarios: ['R', 'AE'] },
        barbours: { status: 'Z', codNfd: 'AC', automacao: 'AE', comentarios: ['Q', 'AF'] },
        rituaria: { status: 'AH', codNfd: 'AD', automacao: 'AI', comentarios: ['O'] },
    } as const;
    const letra = (i: number | null) => (i === null ? null : i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

    for (const [marca, colunas] of Object.entries(ESPERADO) as Array<[keyof typeof ESPERADO, (typeof ESPERADO)[keyof typeof ESPERADO]]>) {
        it(marca, () => {
            const achadas = colunasDaAutomacao(marca);

            expect({
                status: letra(achadas.status),
                codNfd: letra(achadas.codNfd),
                automacao: letra(achadas.automacao),
                comentarios: achadas.comentarios.map(letra),
            }).toEqual(colunas);
        });
    }
});

// 2026-12-14: um Apps Script da operação preenchia a coluna até 08/12 e parou. A coluna de cada marca foi lida do
// cabeçalho da planilha de produção em 14/12.
describe('buildResendRow — a "Data de Execução" da linha que entra Realizada', () => {
    const HOJE = '27/10/2026';
    const REALIZADO = { ...D, status: 'Realizado' };
    const COLUNA = { lescent: 'AI', kokeshi: 'AI', bysamia: 'AF', aua: 'Z', barbours: 'AD', rituaria: 'AB' } as const;
    const indice = (letra: string) => [...letra].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

    for (const [marca, letra] of Object.entries(COLUNA) as Array<[keyof typeof COLUNA, string]>) {
        it(`${marca}: o dia vai à coluna ${letra}, e o resto da linha não muda`, () => {
            const com = buildResendRow(marca, REALIZADO, C, HOJE);
            const sem = buildResendRow(marca, REALIZADO, C);

            expect(sem[indice(letra)]).toBeNull();
            expect(com[indice(letra)]).toBe(HOJE);
            expect(com.length).toBe(sem.length);
            expect(com.filter((_, i) => i !== indice(letra))).toEqual(sem.filter((_, i) => i !== indice(letra)));
        });
    }

    it('sem Realizado (o caso sem automação, o sem execução), a célula fica vazia mesmo com a data', () => {
        for (const marca of Object.keys(COLUNA) as Array<keyof typeof COLUNA>) {
            expect(buildResendRow(marca, { ...D, status: '' }, C, HOJE)).not.toContain(HOJE);
            expect(buildResendRow(marca, { ...D, status: 'Reenvio não realizado (erro de comunicação com o Cosmos)' }, C, HOJE))
                .not.toContain(HOJE);
        }
    });

    it('as marcas sem Cosmos não têm a coluna nesta linha (a Denavita a recebe do Bling, pelas colunas da operação)', () => {
        for (const marca of ['apice', 'yenzah', 'denavita'] as const) {
            expect(buildResendRow(marca, REALIZADO, C, HOJE)).toEqual(buildResendRow(marca, REALIZADO, C));
        }
    });
});
