import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// A checagem cruzada nas duas rotas (2026-11-30, decisão deste app: api/checagemCruzada.ts). O registro de cada rota
// (processResend, processRefund) e a consulta ao registro (checarOutroTipo) são substituídos: aqui só a porta.
vi.mock('@modules/reenvios/actions/processResend', () => ({ processResend: vi.fn() }));
vi.mock('@modules/reembolsos/actions/processRefund', () => ({ processRefund: vi.fn() }));
vi.mock('../../../api/checagemCruzada', async (original) => ({
    ...(await original<typeof import('../../../api/checagemCruzada')>()),
    checarOutroTipo: vi.fn(),
}));

import { POST as postBot } from '../../app/api/reenvio/bot/route';
import { POST as postReembolso } from '../../app/api/refund/submit/route';
import { POST as postTela } from '../../app/api/sheets/append/route';
import { processResend } from '@modules/reenvios/actions/processResend';
import { processRefund } from '@modules/reembolsos/actions/processRefund';
import { checarOutroTipo } from '../../../api/checagemCruzada';
import { createRequest } from '../helpers/api-test-utils';

const processResendMock = vi.mocked(processResend);
const processRefundMock = vi.mocked(processRefund);
const checarMock = vi.mocked(checarOutroTipo);

const BOT_SECRET = 'segredo-do-bot-123';
const REENVIO = {
    brand: 'lescent',
    handledBy: 'Ana Souza',
    sourceChannel: 'Tratativas de Logística',
    order: { ecommerceOrderId: 'SH220183LC' },
    reshipment: { isFullReshipment: true, requiresReturn: false, reason: 'Pedido consta como extraviado/carga roubada' },
};
const REEMBOLSO = {
    brand: 'lescent',
    data: { brand: 'lescent', handledBy: 'Ana Souza', ecommerceOrderId: 'SH220183LC', refundAmount: 10, isFullRefund: true },
};
const JA_TEM = { tipo: 'existe' as const, message: 'Já existe um … para o pedido 220183 feito por Ana Souza em 30/11/2026 10:05:00' };

const bot = (body: unknown) =>
    postBot(createRequest('http://localhost/api/reenvio/bot', { method: 'POST', body, headers: { 'x-bot-secret': BOT_SECRET } }));
const reembolso = (body: unknown) => postReembolso(createRequest('http://localhost/api/refund/submit', { method: 'POST', body }));

describe('checagem cruzada nas rotas', () => {
    beforeEach(() => {
        processResendMock.mockReset();
        processRefundMock.mockReset();
        checarMock.mockReset();
        processResendMock.mockResolvedValue({ body: { code: 'SUCCESS_SHEETS_ONLY', message: 'ok', sentToAPI: false }, status: 200 });
        processRefundMock.mockResolvedValue({ body: { code: 'SUCCESS', message: 'ok', idSolicitacao: 'id-1' }, status: 200 });
        vi.stubEnv('TIMEOUT', '10000');
        vi.stubEnv('BOT_RESEND_SECRET', BOT_SECRET);
        // Sem o Cosmos, o bot degrada para registro sem automação: basta para ver se o registro foi chamado.
        vi.stubEnv('COSMOS_API_URL', undefined as unknown as string);
        vi.stubEnv('COSMOS_EMAIL', undefined as unknown as string);
        vi.stubEnv('COSMOS_PASSWORD', undefined as unknown as string);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    describe('POST /api/reenvio/bot', () => {
        it('sem crossDedup, nada muda: não consulta o outro tipo', async () => {
            const res = await bot(REENVIO);
            expect(res.status).toBe(200);
            expect(checarMock).not.toHaveBeenCalled();
            expect(processResendMock).toHaveBeenCalledTimes(1);
        });

        it('com crossDedup e reembolso do pedido: 200 REFUND_EXISTS, sem registro nem Cosmos', async () => {
            checarMock.mockResolvedValue({ ...JA_TEM, code: 'REFUND_EXISTS' });
            const res = await bot({ ...REENVIO, crossDedup: true });
            expect(res.status).toBe(200);
            expect(await res.json()).toEqual({ code: 'REFUND_EXISTS', message: JA_TEM.message, sentToAPI: false });
            expect(checarMock).toHaveBeenCalledWith('REENVIO', 'lescent', 'SH220183LC');
            expect(processResendMock).not.toHaveBeenCalled();
        });

        it('vale também no modo de teste e com executeResend false (antes do interruptor)', async () => {
            checarMock.mockResolvedValue({ ...JA_TEM, code: 'REFUND_EXISTS' });
            expect((await (await bot({ ...REENVIO, crossDedup: true, testMode: true })).json()).code).toBe('REFUND_EXISTS');
            expect((await (await bot({ ...REENVIO, crossDedup: true, executeResend: false })).json()).code).toBe('REFUND_EXISTS');
            expect(processResendMock).not.toHaveBeenCalled();
        });

        it('com crossDedup e sem reembolso: segue como sempre', async () => {
            checarMock.mockResolvedValue({ tipo: 'livre' });
            const res = await bot({ ...REENVIO, crossDedup: true });
            expect(res.status).toBe(200);
            expect(processResendMock).toHaveBeenCalledTimes(1);
        });

        it('registro fora: 503 RECORD_UNAVAILABLE, nada registrado', async () => {
            checarMock.mockResolvedValue({ tipo: 'falha' });
            const res = await bot({ ...REENVIO, crossDedup: true });
            expect(res.status).toBe(503);
            expect(await res.json()).toMatchObject({ code: 'UNKNOWN_ERROR', reason: 'RECORD_UNAVAILABLE', sentToAPI: false });
            expect(processResendMock).not.toHaveBeenCalled();
        });

        it('a string "true" não pede a checagem', async () => {
            await bot({ ...REENVIO, crossDedup: 'true' });
            expect(checarMock).not.toHaveBeenCalled();
        });
    });

    describe('POST /api/refund/submit', () => {
        it('sem crossDedup, nada muda (a tela)', async () => {
            const res = await reembolso(REEMBOLSO);
            expect(res.status).toBe(200);
            expect(checarMock).not.toHaveBeenCalled();
            expect(processRefundMock).toHaveBeenCalledTimes(1);
        });

        it('com crossDedup e reenvio do pedido: 200 RESEND_EXISTS, sem registro', async () => {
            checarMock.mockResolvedValue({ ...JA_TEM, code: 'RESEND_EXISTS' });
            const res = await reembolso({ ...REEMBOLSO, crossDedup: true });
            expect(res.status).toBe(200);
            expect(await res.json()).toEqual({ code: 'RESEND_EXISTS', message: JA_TEM.message });
            expect(checarMock).toHaveBeenCalledWith('REEMBOLSO', 'lescent', 'SH220183LC');
            expect(processRefundMock).not.toHaveBeenCalled();
        });

        it('com crossDedup e sem reenvio: segue como sempre', async () => {
            checarMock.mockResolvedValue({ tipo: 'livre' });
            expect((await reembolso({ ...REEMBOLSO, crossDedup: true })).status).toBe(200);
            expect(processRefundMock).toHaveBeenCalledTimes(1);
        });

        it('registro fora: 503, nada registrado', async () => {
            checarMock.mockResolvedValue({ tipo: 'falha' });
            const res = await reembolso({ ...REEMBOLSO, crossDedup: true });
            expect(res.status).toBe(503);
            expect(await res.json()).toMatchObject({ code: 'UNKNOWN_ERROR' });
            expect(processRefundMock).not.toHaveBeenCalled();
        });
    });

    // A trava do chargeback (2026-12-04): a rota só repassa o pedido dela ao registro, que a roda depois do dedup.
    describe('travaChargeback', () => {
        const CHARGEBACK = { code: 'CHARGEBACK_EXISTS' as const, message: 'O pedido SH220183LC tem chargeback na Rede (…). Nada foi registrado.' };

        it.each([
            ['sem o campo', {}, 'ligada'],
            ['com true', { travaChargeback: true }, 'ligada'],
            ['com a string "false", que não vale', { travaChargeback: 'false' }, 'ligada'],
            ['com false', { travaChargeback: false }, 'desligada'],
            ['estrita', { travaChargebackEstrita: true }, 'estrita'],
            ['com a string "true" na estrita, que não vale', { travaChargebackEstrita: 'true' }, 'ligada'],
            ['false vence a estrita', { travaChargeback: false, travaChargebackEstrita: true }, 'desligada'],
        ])('as três rotas repassam a trava %s', async (_, campos, modo) => {
            await bot({ ...REENVIO, ...campos });
            await reembolso({ ...REEMBOLSO, ...campos });
            await postTela(createRequest('http://localhost/api/sheets/append', {
                method: 'POST', body: { brand: 'lescent', data: { numeroPedido: 'SH220183LC' }, ...campos },
            }));
            expect(processResendMock.mock.calls.map(([input]) => input.travaChargeback)).toEqual([modo, modo]);
            expect(processRefundMock.mock.calls[0][2]).toMatchObject({ travaChargeback: modo });
        });

        const NAO_CONFERIDO = { code: 'CHARGEBACK_NOT_CHECKED' as const, message: 'Não deu para conferir (…)', retryable: true as const };

        it.each([['CHARGEBACK_EXISTS', CHARGEBACK], ['CHARGEBACK_NOT_CHECKED', NAO_CONFERIDO]])(
            'no bot, o %s volta sozinho: sem a causa da degradação, sem reason e sem aviso', async (_, recusa) => {
                processResendMock.mockResolvedValue({ body: { ...recusa, sentToAPI: false }, status: 200 });
                const res = await bot({ ...REENVIO, travaChargebackEstrita: true });
                expect(res.status).toBe(200);
                expect(await res.json()).toEqual({ ...recusa, sentToAPI: false });
            });

        it('o reembolso devolve a recusa como veio', async () => {
            processRefundMock.mockResolvedValue({ body: CHARGEBACK, status: 200 });
            expect(await (await reembolso(REEMBOLSO)).json()).toEqual(CHARGEBACK);
        });
    });
});
