import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// O reenvio da Denavita e da Gobeaute no Bling dentro do processResend (2026-12-08): quando a etapa roda e o que cada
// desfecho dela faz com o caso, a execução na fila, a linha e a resposta. A etapa em si (`reenviarNoBling`) tem testes
// próprios (`reenvioNoBling.test.ts`); como em `processResend.test.ts`, o dedup, a fila e a planilha são falsos.
vi.mock('@shared/lib/fila', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/fila')>()),
    solicitacaoRecenteNoRegistro: vi.fn(),
    enfileirarCasos: vi.fn(),
    enfileirarAtualizacao: vi.fn(),
    prazoDaFila: vi.fn(),
    tentativaSemExecucao: vi.fn(),
}));
vi.mock('@shared/lib/sheets/gravarLinha', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/sheets/gravarLinha')>()),
    gravarNasPlanilhas: vi.fn(),
}));
vi.mock('@shared/lib/datamart/conferenciaServer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/datamart/conferenciaServer')>()),
    conferirPedidoNoDataMart: vi.fn(),
}));
vi.mock('@modules/reenvios/actions/reenvioNoBling', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@modules/reenvios/actions/reenvioNoBling')>()),
    reenviarNoBling: vi.fn(),
    desistirDaPendenciaNoBling: vi.fn(),
}));

import { conferirPedidoNoDataMart } from '@shared/lib/datamart/conferenciaServer';
import { enfileirarAtualizacao, enfileirarCasos, prazoDaFila, solicitacaoRecenteNoRegistro, tentativaSemExecucao } from '@shared/lib/fila';
import { colunaDoCabecalho } from '@shared/lib/sheets/cabecalhos';
import { gravarNasPlanilhas } from '@shared/lib/sheets/gravarLinha';
import { colunasDaAutomacao } from '@modules/reenvios/actions/buildResendRow';
import { processResend, type ProcessResendInput } from '@modules/reenvios/actions/processResend';
import {
    desistirDaPendenciaNoBling,
    MENSAGEM_DO_EM_ANDAMENTO,
    NOTA_DO_PENDENTE_NO_BLING,
    reenviarNoBling,
} from '@modules/reenvios/actions/reenvioNoBling';
import type { ResendSubmissionData } from '@modules/reenvios/types';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { stubRegistroEnv } from '../helpers/registro-env';

const bling = vi.mocked(reenviarNoBling);
const enfileirar = vi.mocked(enfileirarCasos);
const atualizar = vi.mocked(enfileirarAtualizacao);
const planilhas = vi.mocked(gravarNasPlanilhas);

/** 08/12/2026 10:00 em SP */
const AGORA = new Date(Date.UTC(2026, 11, 8, 13, 0, 0));
const HOJE = '08/12/2026';

const { apiData: _semApiData, ...SEM_API_DATA } = RESEND_DATA;
const DADOS: ResendSubmissionData = {
    ...SEM_API_DATA,
    numeroPedido: 'SH1234567DN',
    produtoReenviar: 'DN-COLAGENO-30 - 1',
    comentarios: 'Cliente pediu urgência',
    automacao: '',
    status: '',
    erp: '',
};

const BASE: ProcessResendInput = { brand: 'denavita', data: DADOS, agora: AGORA, emNomeDe: 'agente@exemplo.com' };

function linhaGravada(): { linha: unknown[]; valoresDaOperacao?: Record<string, unknown> } {
    expect(planilhas).toHaveBeenCalledTimes(1);
    return planilhas.mock.calls[0][0][0] as never;
}

const comentariosDaLinha = () => {
    const [coluna] = colunasDaAutomacao('denavita').comentarios;
    return String(linhaGravada().linha[coluna]);
};

beforeEach(() => {
    vi.mocked(solicitacaoRecenteNoRegistro).mockReset().mockResolvedValue(null);
    enfileirar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    atualizar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    vi.mocked(prazoDaFila).mockReset().mockReturnValue(1_900_000_000_000);
    vi.mocked(tentativaSemExecucao).mockReset().mockResolvedValue(null);
    vi.mocked(conferirPedidoNoDataMart).mockReset().mockResolvedValue({ tipo: 'nao_se_aplica' });
    planilhas.mockReset().mockResolvedValue({ ok: true });
    bling.mockReset().mockResolvedValue({ tipo: 'criado', pedidoNovo: '#1021-R-1', nfd: { returnInvoiceId: 1, blingNfeId: '900', situacao: 5 } });
    vi.mocked(desistirDaPendenciaNoBling).mockReset().mockResolvedValue();
    stubRegistroEnv();
    vi.stubEnv('SHEETS_ENV', 'prod');
    vi.stubEnv('REENVIO_NO_BLING', 'on');
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('processResend — reenvio no Bling', () => {
    it('desligado, a Denavita só registra, como antes', async () => {
        vi.stubEnv('REENVIO_NO_BLING', '');

        const { body } = await processResend(BASE);

        expect(bling).not.toHaveBeenCalled();
        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(atualizar).not.toHaveBeenCalled();
    });

    it('nunca nas outras marcas, nem no modo de teste', async () => {
        await processResend({ ...BASE, brand: 'apice', data: { ...DADOS, numeroPedido: 'SH1234567AP' } });
        await processResend({ ...BASE, testMode: true });
        expect(bling).not.toHaveBeenCalled();
    });

    it('o prazo da fila só começa depois do Bling: a etapa lenta não consome o tempo do registro (2026-12-22)', async () => {
        await processResend(BASE);

        const [fimDoBling] = bling.mock.invocationCallOrder;
        const [inicioDoPrazo] = vi.mocked(prazoDaFila).mock.invocationCallOrder;
        expect(inicioDoPrazo).toBeGreaterThan(fimDoBling);
        expect(enfileirar.mock.calls[0][1]).toBe(1_900_000_000_000);
    });

    it('criado: SUCCESS executado, o caso com automação e Realizado, a linha com o checkbox e a nota', async () => {
        const { body, status } = await processResend({ ...BASE, prazoDoBling: 123, shopifyOrderId: '42' });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SUCCESS', sentToAPI: true });
        expect(body.message).toMatch(/^O reenvio #1021-R-1 foi criado no Bling, com a NFD de devolução\. Reenvio registrado com sucesso/);
        const chamada = bling.mock.calls[0][0];
        expect(chamada).toMatchObject({ marca: 'denavita', emNomeDe: 'agente@exemplo.com', shopifyOrderId: '42', prazo: 123, criadoEm: AGORA });
        expect(chamada.idSolicitacao).toBe(body.idSolicitacao);

        const caso = enfileirar.mock.calls[0][0][0];
        expect(caso.automacao).toBe(true);
        expect(atualizar).toHaveBeenCalledWith(caso.id_solicitacao, {
            status_execucao: 'Realizado', data_execucao: HOJE, responsavel_execucao: 'Automação',
        }, 1_900_000_000_000);

        const { valoresDaOperacao } = linhaGravada();
        expect(valoresDaOperacao).toMatchObject({
            [colunaDoCabecalho('reenvio', 'denavita', 'Reenvio Feito') as string]: 'TRUE',
            [colunaDoCabecalho('reenvio', 'denavita', 'Executor') as string]: 'Automação',
        });
        expect(comentariosDaLinha()).toBe('[CXHub] Reenvio #1021-R-1 criado no Bling pelo CX Hub, com a NFD de devolução. | Cliente pediu urgência');
    });

    it('pendente: registrado sem execução no Bling, Pendente com "Automação", e a nota para não criar à mão', async () => {
        bling.mockResolvedValue({ tipo: 'pendente', motivo: 'a NFD de devolução ainda não foi autorizada (Pendente)' });

        const { body } = await processResend(BASE);

        expect(body).toMatchObject({ code: 'SUCCESS_SHEETS_ONLY', sentToAPI: false });
        expect(body.message).toContain('o CX Hub tenta de novo sozinho por até 24 h');
        expect(enfileirar.mock.calls[0][0][0].automacao).toBe(false);
        expect(atualizar).toHaveBeenCalledWith(expect.any(String), { status_execucao: 'Pendente', responsavel_execucao: 'Automação' }, expect.any(Number));
        expect(comentariosDaLinha()).toBe(`${NOTA_DO_PENDENTE_NO_BLING} | Cliente pediu urgência`);
    });

    it('manual: Pendente na fila, sem responsável, com a nota "faça à mão" e o motivo (v60, 2026-12-21)', async () => {
        bling.mockResolvedValue({ tipo: 'manual', motivo: 'o reenvio: HTTP 422 (SKU fora do pedido)' });

        const { body } = await processResend(BASE);

        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(body.message).toBe('Reenvio registrado, mas não foi criado no Bling (o reenvio: HTTP 422 (SKU fora do pedido)): a operação faz à mão.');
        expect(enfileirar.mock.calls[0][0][0].automacao).toBe(false);
        // Até a v59 ia sem execução, e o caso saía do filtro de pendentes da operação.
        expect(atualizar).toHaveBeenCalledWith(expect.any(String), { status_execucao: 'Pendente', responsavel_execucao: '' }, expect.any(Number));
        expect(comentariosDaLinha()).toContain('[CXHub] Reenvio não criado no Bling (o reenvio: HTTP 422 (SKU fora do pedido)): faça à mão.');
    });

    it('outra solicitação do pedido no Bling agora: DUPLICATE_RESEND, nada registrado', async () => {
        bling.mockResolvedValue({ tipo: 'em_andamento' });

        expect(await processResend(BASE)).toEqual({
            body: { code: 'DUPLICATE_RESEND', message: MENSAGEM_DO_EM_ANDAMENTO, sentToAPI: false }, status: 200,
        });
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('o registro que o bot degradou não vai ao Bling: a linha leva o motivo para a operação', async () => {
        const { body } = await processResend({ ...BASE, foraDoBling: 'o bot não confirmou o pedido na Shopify' });

        expect(bling).not.toHaveBeenCalled();
        expect(body.message).toContain('não foi criado no Bling (o bot não confirmou o pedido na Shopify)');
    });

    it('a fila que recusa o caso pendente encerra a pendência (sem o caso, o cron criaria um reenvio sem registro)', async () => {
        bling.mockResolvedValue({ tipo: 'pendente', motivo: 'x' });
        enfileirar.mockResolvedValue({ status: 'recusado', motivo: 'HTTP 422' });

        const { body } = await processResend(BASE);

        expect(body).toMatchObject({ code: 'SHEETS_ERROR', reason: 'RECORD_UNAVAILABLE' });
        expect(desistirDaPendenciaNoBling).toHaveBeenCalledWith(enfileirar.mock.calls[0][0][0].id_solicitacao, 'a fila recusou o caso (HTTP 422)');
    });

    it('a fila que recusa o reenvio já criado: a resposta diz que ele saiu', async () => {
        enfileirar.mockResolvedValue({ status: 'recusado', motivo: 'HTTP 422' });

        const { body } = await processResend(BASE);

        expect(body).toMatchObject({ code: 'SHEETS_ERROR', sentToAPI: true });
        expect(body.message).toMatch(/^O reenvio #1021-R-1 foi criado no Bling, com a NFD de devolução, porém houve um erro ao registrar/);
    });

    it.each([['gobeaute', 'SH1234567GB'], ['bncachos', 'SH40133BN']] as const)('%s, sem planilha: o registro termina na fila, com a mesma resposta', async (brand, numeroPedido) => {
        const { body } = await processResend({ ...BASE, brand, data: { ...DADOS, numeroPedido } });

        expect(bling).toHaveBeenCalledTimes(1);
        expect(body).toMatchObject({ code: 'SUCCESS', sentToAPI: true });
        expect(planilhas).not.toHaveBeenCalled();
        expect(atualizar).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ status_execucao: 'Realizado' }), expect.any(Number));
    });
});
