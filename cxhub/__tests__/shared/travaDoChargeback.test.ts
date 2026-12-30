import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// A trava do chargeback (2026-12-04, decisão do usuário). O Data Mart é substituído na fonte (`consultarDataMart`): a
// trava é a real, e o registro também. O dedup, a fila, a planilha e a consulta ao Cosmos antes do POST /resend são os
// simulados de sempre (cada um tem testes próprios); o POST /resend é o `fetch`.
vi.unmock('@shared/lib/datamart/chargebackServer');
vi.mock('@shared/lib/metabase', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/metabase')>()),
    consultarDataMart: vi.fn(),
}));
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
vi.mock('@modules/reenvios/actions/reenvioRecenteNoCosmos', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@modules/reenvios/actions/reenvioRecenteNoCosmos')>()),
    reenvioRecenteNoCosmos: vi.fn(),
}));

import { consultarDataMart, MetabaseError } from '@shared/lib/metabase';
import { enfileirarAtualizacao, enfileirarCasos, prazoDaFila, solicitacaoRecenteNoRegistro, tentativaSemExecucao } from '@shared/lib/fila';
import { gravarNasPlanilhas } from '@shared/lib/sheets/gravarLinha';
import { NOTA_DO_CHARGEBACK_NAO_CONFERIDO, TETO_DA_TRAVA_MS, travaDoChargeback } from '@shared/lib/datamart/chargebackServer';
import { processResend, type ProcessResendInput } from '@modules/reenvios/actions/processResend';
import { processRefund } from '@modules/reembolsos/actions/processRefund';
import { reenvioRecenteNoCosmos } from '@modules/reenvios/actions/reenvioRecenteNoCosmos';
import type { RefundSubmissionData } from '@modules/reembolsos/types';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { stubRegistroEnv } from '../helpers/registro-env';

const dataMart = vi.mocked(consultarDataMart);
const buscar = vi.mocked(solicitacaoRecenteNoRegistro);
const enfileirar = vi.mocked(enfileirarCasos);
const atualizar = vi.mocked(enfileirarAtualizacao);
const planilhas = vi.mocked(gravarNasPlanilhas);

/** As linhas da consulta (`fonte, gateway, motivo, entrada`), como o Metabase as devolve. */
const DA_UNIFICADA = [['unificada', 'rede', 'Mercadoria com Defeito', '2026-11-23']];
const DO_PAGARME = [['dossie', 'pagarme', null, '2026-12-30']];
const SO_DO_DOSSIE = [['dossie', 'mp', null, '2026-12-04']];
const MENSAGEM_DA_UNIFICADA = 'O pedido #SHOPIFY220183 tem chargeback na Rede (Mercadoria com Defeito, aberto em 23/11/2026): '
    + 'o dinheiro volta à cliente pela contestação. Nada foi registrado.';

/** O Data Mart: a consulta do chargeback responde `linhas`; qualquer outra, nada. */
const chargebackResponde = (linhas: unknown[][]) =>
    dataMart.mockImplementation(async (sql) => (sql.includes('raw.cb_dossies') ? linhas : []));

const AGORA = new Date(Date.UTC(2026, 11, 4, 18, 0, 0));
const REENVIO: ProcessResendInput = { brand: 'kokeshi', data: RESEND_DATA, token: 'cosmos-token', agora: AGORA };
const REEMBOLSO: RefundSubmissionData = {
    brand: 'barbours', data_criacao: '20/10/2026', handledBy: 'Ana', sourceChannel: 'Chat Atendimento', supportTicketId: 'T-1',
    originWarehouse: 'SP', customerName: 'Cliente Fictícia', invoiceNumber: '555', nfeAccessKey: 'CHAVE', batchNumber: null,
    ecommerceOrderId: 'SH2800795BB', policyException: false, refundAmount: 99.9, refundReason: 'Avaria', refundScope: 'SKU01 - 1',
    requiresReturn: false, carrierTicketId: 'TK-1', carrierName: 'PAC', orderStatus: 'Entregue', isFullRefund: true, notes: 'NOTA',
};

beforeEach(() => {
    dataMart.mockReset();
    chargebackResponde([]);
    buscar.mockReset().mockResolvedValue(null);
    enfileirar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    atualizar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    vi.mocked(prazoDaFila).mockReset().mockReturnValue(1_900_000_000_000);
    vi.mocked(tentativaSemExecucao).mockReset().mockResolvedValue(null);
    planilhas.mockReset().mockResolvedValue({ ok: true });
    vi.mocked(reenvioRecenteNoCosmos).mockReset().mockResolvedValue({ tipo: 'nenhum' });
    stubRegistroEnv();
    vi.stubEnv('COSMOS_API_URL', 'https://cosmos.test/api/v3');
    vi.stubEnv('COSMOS_RESEND_SIMULADO', '');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('travaDoChargeback', () => {
    it('da unificada: o motivo e a data de entrada, pelo índice da marca no Data Mart (by_samia), com o teto curto', async () => {
        chargebackResponde(DA_UNIFICADA);

        expect(await travaDoChargeback('bysamia', 'SH39996BS')).toEqual({
            tipo: 'existe',
            message: 'O pedido SH39996BS tem chargeback na Rede (Mercadoria com Defeito, aberto em 23/11/2026): '
                + 'o dinheiro volta à cliente pela contestação. Nada foi registrado.',
        });
        const [sql, opcoes] = dataMart.mock.calls[0];
        expect(sql).toContain("brand = 'by_samia' and order_number = 39996");
        expect(opcoes).toEqual({ timeoutMs: TETO_DA_TRAVA_MS });
    });

    it('só do dossiê (o Mercado Pago, sem motivo): a operadora e a data do dossiê', async () => {
        chargebackResponde(SO_DO_DOSSIE);

        expect(await travaDoChargeback('barbours', 'SH2800795BB')).toEqual({
            tipo: 'existe',
            message: 'O pedido SH2800795BB tem chargeback no Mercado Pago (dossiê de 04/12/2026): '
                + 'o dinheiro volta à cliente pela contestação. Nada foi registrado.',
        });
    });

    it('o Pagar.me, só pelo nome do pedido na loja (com a sigla da marca), junto do caminho das tags', async () => {
        chargebackResponde(DO_PAGARME);

        expect(await travaDoChargeback('barbours', '#2800795')).toMatchObject({
            tipo: 'existe', message: expect.stringContaining('tem chargeback no Pagar.me (dossiê de 30/12/2026)'),
        });
        const [sql] = dataMart.mock.calls[0];
        expect(sql).toContain("upper(btrim(d.numero_pedido_loja, '# ')) = 'SH2800795BB'");
        expect(sql).toContain('d.numero_pedido in (select x from unnest(');
    });

    it('sem chargeback ⇒ livre', async () => {
        expect(await travaDoChargeback('kokeshi', 'SH1714289KS')).toEqual({ tipo: 'livre' });
    });

    it('a gobeaute (o site multimarca) não está no Data Mart: a trava não roda', async () => {
        expect(await travaDoChargeback('gobeaute', 'SH123GB')).toEqual({ tipo: 'livre' });
        expect(dataMart).not.toHaveBeenCalled();
    });

    it('Data Mart fora ou número ilegível ⇒ não conferido, nunca lança', async () => {
        dataMart.mockRejectedValue(new MetabaseError(0, 'Metabase não respondeu em 3s'));
        expect(await travaDoChargeback('kokeshi', 'SH1714289KS')).toEqual({ tipo: 'nao_conferido', motivo: 'Metabase não respondeu em 3s' });
        expect(await travaDoChargeback('kokeshi', 'sem número')).toMatchObject({ tipo: 'nao_conferido' });
    });
});

describe('a trava no reenvio (bot e /api/sheets/append, pelo processResend)', () => {
    it.each([
        ['da unificada', DA_UNIFICADA, 'na Rede (Mercadoria com Defeito, aberto em 23/11/2026)'],
        ['só do dossiê', SO_DO_DOSSIE, 'no Mercado Pago (dossiê de 04/12/2026)'],
    ])('sem o campo e com chargeback %s ⇒ 200 CHARGEBACK_EXISTS, sem Cosmos, fila nem planilha', async (_, linhas, onde) => {
        chargebackResponde(linhas);
        const cosmos = vi.spyOn(global, 'fetch');

        const { body, status } = await processResend(REENVIO);

        expect(status).toBe(200);
        expect(body).toEqual({
            code: 'CHARGEBACK_EXISTS',
            message: `O pedido #SHOPIFY220183 tem chargeback ${onde}: o dinheiro volta à cliente pela contestação. Nada foi registrado.`,
            sentToAPI: false,
        });
        expect(cosmos).not.toHaveBeenCalled();
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('desligada: nem consulta o chargeback, e registra com quem pediu nas observações', async () => {
        chargebackResponde(DA_UNIFICADA);
        vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 99 }), { status: 201 }));

        const { body } = await processResend({ ...REENVIO, travaChargeback: 'desligada' });

        expect(body.code).toBe('SUCCESS');
        // O Data Mart só é lido para o SKU atual (2026-12-15, `skuAtual.ts`), nunca para o chargeback.
        expect(dataMart.mock.calls.filter(([sql]) => sql.includes('cb_'))).toEqual([]);
        expect(JSON.stringify(planilhas.mock.calls[0][0]))
            .toContain(`[TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE ${RESEND_DATA.responsavel}] | COMENT`);
    });

    it.each([['com o Data Mart fora', RESEND_DATA.numeroPedido], ['sem o número do pedido', '']])(
        'estrita, %s ⇒ 200 CHARGEBACK_NOT_CHECKED, sem Cosmos, fila nem planilha', async (_, numeroPedido) => {
            dataMart.mockRejectedValue(new MetabaseError(0, 'Metabase não respondeu em 3s'));
            const cosmos = vi.spyOn(global, 'fetch');

            const { body, status } = await processResend({
                ...REENVIO, data: { ...RESEND_DATA, numeroPedido }, registrarFalha: true, travaChargeback: 'estrita',
            });

            expect(status).toBe(200);
            expect(body).toMatchObject({ code: 'CHARGEBACK_NOT_CHECKED', retryable: true, sentToAPI: false });
            expect(cosmos).not.toHaveBeenCalled();
            expect(enfileirar).not.toHaveBeenCalled();
            expect(atualizar).not.toHaveBeenCalled();
            expect(planilhas).not.toHaveBeenCalled();
        });

    it('estrita e conferido sem chargeback ⇒ segue como sempre', async () => {
        vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 99 }), { status: 201 }));

        expect((await processResend({ ...REENVIO, travaChargeback: 'estrita' })).body.code).toBe('SUCCESS');
    });

    it('o duplicado responde antes: DUPLICATE_RESEND', async () => {
        chargebackResponde(DA_UNIFICADA);
        buscar.mockResolvedValue({ idSolicitacao: 'id-0', pedido: '220183', responsavel: 'Ana', solicitadoEm: '2026-12-04T16:00:00Z' });

        expect((await processResend(REENVIO)).body.code).toBe('DUPLICATE_RESEND');
    });

    it('no modo de teste, a trava também responde', async () => {
        chargebackResponde(DA_UNIFICADA);

        expect((await processResend({ ...REENVIO, testMode: true })).body).toMatchObject({ code: 'CHARGEBACK_EXISTS', message: MENSAGEM_DA_UNIFICADA });
    });

    it('com o registro sem execução ligado, o chargeback não grava nem a tentativa', async () => {
        chargebackResponde(DA_UNIFICADA);

        expect((await processResend({ ...REENVIO, registrarFalha: true })).body.code).toBe('CHARGEBACK_EXISTS');
        expect(enfileirar).not.toHaveBeenCalled();
        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('Data Mart fora ⇒ não barra: registra, com a nota nas observações', async () => {
        dataMart.mockRejectedValue(new MetabaseError(0, 'Metabase não respondeu em 3s'));
        vi.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 99 }), { status: 201 }));

        const { body } = await processResend(REENVIO);

        expect(body.code).toBe('SUCCESS');
        expect(JSON.stringify(planilhas.mock.calls[0][0])).toContain(`${NOTA_DO_CHARGEBACK_NAO_CONFERIDO} | COMENT`);
    });
});

describe('a trava no reembolso (/api/refund/submit, pelo processRefund)', () => {
    it('sem o campo e com chargeback ⇒ 200 CHARGEBACK_EXISTS, sem fila nem planilha', async () => {
        chargebackResponde(SO_DO_DOSSIE);

        const { body, status } = await processRefund('barbours', REEMBOLSO, { agora: AGORA });

        expect(status).toBe(200);
        expect(body).toEqual({
            code: 'CHARGEBACK_EXISTS',
            message: 'O pedido SH2800795BB tem chargeback no Mercado Pago (dossiê de 04/12/2026): '
                + 'o dinheiro volta à cliente pela contestação. Nada foi registrado.',
        });
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('desligada, registra com quem pediu nas observações; ligada, o duplicado responde antes', async () => {
        chargebackResponde(SO_DO_DOSSIE);
        expect((await processRefund('barbours', REEMBOLSO, { agora: AGORA, travaChargeback: 'desligada' })).body.code).toBe('SUCCESS');
        expect(dataMart).not.toHaveBeenCalled();
        expect(JSON.stringify(planilhas.mock.calls[0][0])).toContain('[TRAVA DO CHARGEBACK DESLIGADA A PEDIDO DE Ana] | NOTA');

        buscar.mockResolvedValue({ idSolicitacao: 'id-0', pedido: '2800795', responsavel: 'Bia', solicitadoEm: '2026-12-04T16:00:00Z' });
        expect((await processRefund('barbours', REEMBOLSO, { agora: AGORA })).body.code).toBe('DUPLICATE_REFUND');
    });

    it('Data Mart fora ⇒ não barra: registra, com a nota nas observações', async () => {
        dataMart.mockRejectedValue(new MetabaseError(0, 'Metabase não respondeu em 3s'));

        expect((await processRefund('barbours', REEMBOLSO, { agora: AGORA })).body.code).toBe('SUCCESS');
        expect(JSON.stringify(planilhas.mock.calls[0][0])).toContain(`${NOTA_DO_CHARGEBACK_NAO_CONFERIDO} | NOTA`);
    });

    it('estrita e Data Mart fora ⇒ 200 CHARGEBACK_NOT_CHECKED, sem fila nem planilha', async () => {
        dataMart.mockRejectedValue(new MetabaseError(0, 'Metabase não respondeu em 3s'));

        const { body, status } = await processRefund('barbours', REEMBOLSO, { agora: AGORA, registrarFalha: true, travaChargeback: 'estrita' });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'CHARGEBACK_NOT_CHECKED', retryable: true });
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });
});
