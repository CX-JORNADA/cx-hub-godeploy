import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';

// As planilhas desligadas, o padrão desde 2026-12-11 (decisão do usuário: as agentes, a operação e o financeiro deixaram
// as planilhas). O registro e a gestão do reembolso vão só à fila: sem a conta do Google, sem uma chamada ao Google, sem
// aviso de planilha e sem nenhum erro de planilha na resposta (`SHEET_WRITE_FAILED`, `SHEET_ROW_NOT_FOUND`,
// `SHEET_READ_FAILED`). O caminho com elas ligadas (`PLANILHAS=on`) tem os testes de sempre.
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
    reenvioNoCosmosDesde: vi.fn(),
}));
// A conferência da Ápice no Data Mart tem testes próprios: aqui, `nao_se_aplica` (nada muda).
vi.mock('@shared/lib/datamart/conferenciaServer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/datamart/conferenciaServer')>()),
    conferirPedidoNoDataMart: vi.fn(),
}));
vi.mock('@shared/lib/alerts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/alerts')>()),
    sendAlert: vi.fn(),
}));

import { sendAlert } from '@shared/lib/alerts';
import { configuracaoQueFalta } from '@shared/lib/backendDireto';
import { conferirPedidoNoDataMart } from '@shared/lib/datamart/conferenciaServer';
import { processCancellation } from '@shared/lib/cancellation/processCancellation';
import type { CancellationPayload } from '@shared/lib/cancellation/types';
import { enfileirarAtualizacao, enfileirarCasos, prazoDaFila, solicitacaoRecenteNoRegistro, tentativaSemExecucao } from '@shared/lib/fila';
import { gravarNasPlanilhas } from '@shared/lib/sheets/gravarLinha';
import { planilhasLigadas } from '@shared/lib/sheets';
import { processRefund } from '@modules/reembolsos/actions/processRefund';
import { concluirReembolso, sincronizarReembolso } from '@modules/reembolsos/actions/refundExecucao';
import { cancelarReembolsoNaGold } from '@modules/reembolsos/actions/refundGold';
import type { RefundGestaoDeps } from '@modules/reembolsos/actions/refundGestaoDeps';
import type { RefundSubmissionData } from '@modules/reembolsos/types';
import { reenvioRecenteNoCosmos } from '@modules/reenvios/actions/reenvioRecenteNoCosmos';
import { processResend, type ProcessResendInput } from '@modules/reenvios/actions/processResend';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { REGISTRO_ENV } from '../helpers/registro-env';
import { casoNaRaw, depsFalsas, ID_EXEMPLO } from '../helpers/refund-gestao-deps';

const buscar = vi.mocked(solicitacaoRecenteNoRegistro);
const enfileirar = vi.mocked(enfileirarCasos);
const atualizar = vi.mocked(enfileirarAtualizacao);
const planilhas = vi.mocked(gravarNasPlanilhas);
const recente = vi.mocked(reenvioRecenteNoCosmos);
const avisar = vi.mocked(sendAlert);

// 27/10/2026 15:00 em SP
const AGORA = new Date(Date.UTC(2026, 9, 27, 18, 0, 0));
const COSMOS_URL = 'https://cosmos.test/api/v3';
const SUCESSO_DO_REENVIO = 'Reenvio registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).';
const SUCESSO_DO_REEMBOLSO = 'Reembolso registrado com sucesso. O Metabase recebe no próximo lote (até 20 min).';
const ERRO_DE_PLANILHA = /SHEET_WRITE_FAILED|SHEET_ROW_NOT_FOUND|SHEET_READ_FAILED/;

const base: ProcessResendInput = { brand: 'kokeshi', data: RESEND_DATA, token: 'cosmos-token', agora: AGORA };

const REEMBOLSO: RefundSubmissionData = {
    brand: 'lescent',
    data_criacao: '27/10/2026',
    handledBy: 'Ana',
    sourceChannel: 'Chat Atendimento',
    supportTicketId: 'T-1',
    originWarehouse: 'SP',
    customerName: 'Cliente',
    invoiceNumber: '555',
    nfeAccessKey: 'CHAVE',
    batchNumber: null,
    ecommerceOrderId: '220183',
    policyException: false,
    refundAmount: 99.9,
    refundReason: 'Avaria',
    refundScope: 'SKU01 - 1',
    requiresReturn: false,
    carrierTicketId: null,
    carrierName: 'PAC',
    orderStatus: 'Entregue',
    isFullRefund: true,
    notes: null,
    pixKey: 'cliente@exemplo.com',
};

const CANCELAMENTO: CancellationPayload = {
    brand: 'kokeshi',
    'Responsável': 'Maria',
    'Nome do(a) cliente': 'Cliente',
    'Número do pedido (Shopify)': '220183',
    'Observações': '',
    'Número da NF': '123456',
    'CD de origem': 'Unilog SP',
    'Status': 'Realizado',
    'Local da Tratativa': 'Transportador',
    'Tratativa': 'Reenvio',
};

/** O Cosmos aceita tudo; qualquer chamada ao Google falha o teste (desligadas, nada fala com ele). */
let rede: MockInstance<typeof fetch>;
const chamadasAoGoogle = () => rede.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('googleapis.com'));

beforeEach(() => {
    buscar.mockReset().mockResolvedValue(null);
    enfileirar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    atualizar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    vi.mocked(prazoDaFila).mockReset().mockReturnValue(1_900_000_000_000);
    vi.mocked(tentativaSemExecucao).mockReset().mockResolvedValue(null);
    planilhas.mockReset().mockResolvedValue({ ok: false, motivo: 'não devia ser chamada' });
    recente.mockReset().mockResolvedValue({ tipo: 'nenhum' });
    vi.mocked(conferirPedidoNoDataMart).mockReset().mockResolvedValue({ tipo: 'nao_se_aplica' });
    avisar.mockReset().mockResolvedValue(true);
    rede = vi.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ id: 99 }), { status: 201 }));
    // Só a fila e o Cosmos: sem a conta do Google, sem SHEETS_ENV e sem PLANILHAS (o padrão: desligadas).
    vi.stubEnv('CXHUB_FILA_URL', REGISTRO_ENV.CXHUB_FILA_URL);
    vi.stubEnv('CXHUB_FILA_TOKEN', REGISTRO_ENV.CXHUB_FILA_TOKEN);
    for (const nome of ['PLANILHAS', 'GOOGLE_PLANILHAS_EMAIL', 'GOOGLE_PLANILHAS_TOKEN', 'SHEETS_ENV']) vi.stubEnv(nome, '');
    vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
    vi.stubEnv('COSMOS_RESEND_SIMULADO', '');
    vi.stubEnv('VERCEL_ENV', '');
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

afterEach(() => {
    // Em nenhum cenário as planilhas são tocadas, nem há aviso de planilha.
    expect(planilhas).not.toHaveBeenCalled();
    expect(chamadasAoGoogle()).toEqual([]);
    expect(avisar.mock.calls.filter(([ctx]) => String(ctx.reason).startsWith('SHEET_'))).toEqual([]);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('o interruptor', () => {
    it('só PLANILHAS=on liga; ausente, vazio ou outro valor, desligadas', () => {
        expect(planilhasLigadas()).toBe(false);
        for (const valor of ['off', 'ON', 'true', '1']) {
            vi.stubEnv('PLANILHAS', valor);
            expect(planilhasLigadas()).toBe(false);
        }
        vi.stubEnv('PLANILHAS', 'on');
        expect(planilhasLigadas()).toBe(true);
    });

    it('a configuração do registro não pede a conta do Google; ligadas, pede', () => {
        expect(configuracaoQueFalta()).toBeNull();
        vi.stubEnv('PLANILHAS', 'on');
        expect(configuracaoQueFalta()).toContain('GOOGLE_PLANILHAS');
    });
});

describe('processResend: as marcas do Cosmos e as sem Cosmos registram só na fila', () => {
    it('com automação: Cosmos → fila ⇒ SUCCESS com o id, sem a conta do Google', async () => {
        const { body, status } = await processResend({ ...base, idSolicitacao: 'req-1' });

        expect(status).toBe(200);
        expect(body).toEqual({ code: 'SUCCESS', message: SUCESSO_DO_REENVIO, sentToAPI: true, idSolicitacao: 'req-1' });
        expect(enfileirar.mock.calls[0][0][0]).toMatchObject({ id_solicitacao: 'req-1', marca: 'kokeshi', automacao: true });
    });

    it('sem automação ⇒ SUCCESS_SHEETS_ONLY, o código de sempre (a Central e o Typebot o conhecem)', async () => {
        const { body } = await processResend({ ...base, data: { ...RESEND_DATA, automacao: '' }, idSolicitacao: 'req-2' });

        expect(body).toEqual({ code: 'SUCCESS_SHEETS_ONLY', message: SUCESSO_DO_REENVIO, sentToAPI: false, idSolicitacao: 'req-2' });
    });

    it('o reenvio que o Cosmos já tinha: a frase dele segue na resposta, como com a planilha', async () => {
        recente.mockResolvedValue({ tipo: 'existe', externalId: 'SH220183KS-R-1', criadoEm: '2026-10-27T14:59:30-03:00', fonte: 'cosmos' });

        const { body } = await processResend({ ...base, idSolicitacao: 'req-3' });

        expect(body).toEqual({
            code: 'SUCCESS',
            message: `O reenvio SH220183KS-R-1 já estava no Cosmos (nenhum outro foi criado). ${SUCESSO_DO_REENVIO}`,
            sentToAPI: true,
            idSolicitacao: 'req-3',
        });
    });

    it('a DiasLog SP desativada: o CARRIER_DISABLED segue na resposta, sem Cosmos', async () => {
        const data = { ...RESEND_DATA, apiData: { ...RESEND_DATA.apiData!, carrierId: 68, carrierServiceName: 'EXPRESSO_DIASLOG_SP' } };

        const { body } = await processResend({ ...base, data, idSolicitacao: 'req-sp' });

        expect(body).toMatchObject({ code: 'SUCCESS_SHEETS_ONLY', sentToAPI: false, idSolicitacao: 'req-sp', reason: 'CARRIER_DISABLED' });
        expect(body.message).toContain('registrado sem automação');
        expect(rede).not.toHaveBeenCalled();
    });

    it('a marca sem Cosmos (Ápice) também: SUCCESS_SHEETS_ONLY, sem a conta do Google', async () => {
        const { body } = await processResend({
            brand: 'apice',
            data: { ...RESEND_DATA, numeroPedido: 'SH1840791AP', automacao: '', cosmosId: '' },
            agora: AGORA,
            idSolicitacao: 'req-ap',
        });

        expect(body).toMatchObject({ code: 'SUCCESS_SHEETS_ONLY', sentToAPI: false, idSolicitacao: 'req-ap' });
    });

    it('fila incerta ⇒ ROW_UNCERTAIN com o id (a Central trata como enviado), sem falar de planilha', async () => {
        enfileirar.mockResolvedValueOnce({ status: 'incerto', motivo: 'timeout' });

        const { body, status } = await processResend({ ...base, idSolicitacao: 'req-4' });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SHEETS_ERROR', reason: 'ROW_UNCERTAIN', sentToAPI: true, idSolicitacao: 'req-4' });
        expect(body.message).toContain('NÃO repita');
        expect(body.message).not.toMatch(/planilha/i);
    });

    it('fila recusou ⇒ RECORD_UNAVAILABLE, como sempre (é a fila, não a planilha)', async () => {
        enfileirar.mockResolvedValueOnce({ status: 'recusado', motivo: 'fila fora' });

        const { body } = await processResend({ ...base, data: { ...RESEND_DATA, automacao: '' } });

        expect(body).toMatchObject({ code: 'SHEETS_ERROR', reason: 'RECORD_UNAVAILABLE', sentToAPI: false });
    });

    it('a falha da tela registrada (REGISTRAR_FALHA_DA_TELA): o caso vai à fila sem execução, e nenhuma linha', async () => {
        recente.mockResolvedValue({ tipo: 'indefinido', motivo: 'o Cosmos não respondeu em 5000 ms' });

        const { body } = await processResend({ ...base, idSolicitacao: 'req-5', registrarFalha: true });

        expect(body).toMatchObject({ idSolicitacao: 'req-5', reason: 'REGISTRADO_SEM_EXECUCAO' });
        expect(atualizar).toHaveBeenCalledWith('req-5', { status_execucao: 'Cancelado', responsavel_execucao: 'CX Hub' }, expect.any(Number));
    });
});

describe('processRefund: só a fila, e a chave Pix continua indo (cifrada pelo cliente da fila)', () => {
    it('SUCCESS com o id; o caso leva a chave Pix', async () => {
        const { body, status } = await processRefund('lescent', REEMBOLSO, { agora: AGORA });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SUCCESS', message: SUCESSO_DO_REEMBOLSO });
        expect(body.idSolicitacao).toBeTruthy();
        expect(enfileirar.mock.calls[0][0][0]).toMatchObject({ tipo: 'REEMBOLSO', marca: 'lescent', chave_pix: 'cliente@exemplo.com' });
    });

    it('o do Bot leva o cancelamento junto, na mesma entrega à fila', async () => {
        const { body } = await processRefund('lescent', { ...REEMBOLSO, handledBy: 'Bot' }, { agora: AGORA });

        expect(body.code).toBe('SUCCESS');
        expect(enfileirar.mock.calls[0][0].map((caso) => caso.tipo)).toEqual(['REEMBOLSO', 'CANCELAMENTO']);
    });

    it('fila incerta ⇒ API_TIMEOUT com o id (a Central trata como enviado), sem falar de planilha', async () => {
        enfileirar.mockResolvedValueOnce({ status: 'incerto', motivo: 'timeout' });

        const { body, status } = await processRefund('lescent', REEMBOLSO, { agora: AGORA });

        expect(status).toBe(504);
        expect(body).toMatchObject({ code: 'API_TIMEOUT' });
        expect(body.idSolicitacao).toBeTruthy();
        expect(body.message).not.toMatch(/planilha/i);
    });
});

describe('processCancellation: só a fila', () => {
    it('SUCCESS com o id', async () => {
        const { body, status } = await processCancellation('kokeshi', CANCELAMENTO, { agora: AGORA });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SUCCESS', message: 'Cancelamento registrado com sucesso' });
        expect(body.idSolicitacao).toBeTruthy();
        expect(body).not.toHaveProperty('reason');
    });

    it('fila incerta ⇒ API_TIMEOUT com o id, sem falar de planilha', async () => {
        enfileirar.mockResolvedValueOnce({ status: 'incerto', motivo: 'timeout' });

        const { body, status } = await processCancellation('kokeshi', CANCELAMENTO, { agora: AGORA });

        expect(status).toBe(504);
        expect(body).toMatchObject({ code: 'API_TIMEOUT' });
        expect(body.idSolicitacao).toBeTruthy();
        expect(body.message).not.toMatch(/planilha/i);
    });
});

describe('a gestão do reembolso sem planilha (deps.planilha nulo)', () => {
    const semPlanilha = (): RefundGestaoDeps & ReturnType<typeof depsFalsas> =>
        ({ ...depsFalsas(), planilha: null }) as unknown as RefundGestaoDeps & ReturnType<typeof depsFalsas>;
    const PEDIDO = { brand: 'lescent' as const, idSolicitacao: ID_EXEMPLO, handledBy: 'Ana' };

    it('concluir ⇒ SUCCESS sem reason, a fila com o Realizado, nenhum aviso', async () => {
        const deps = semPlanilha();

        const r = await concluirReembolso(PEDIDO, deps);

        expect(r.status).toBe(200);
        expect(r.body).toEqual({ code: 'SUCCESS', message: 'Reembolso marcado como concluído. O Metabase recebe no próximo lote (até 20 min).' });
        expect(deps.enfileirarAtualizacao).toHaveBeenCalledWith(ID_EXEMPLO, expect.objectContaining({ status_execucao: 'Realizado' }));
        expect(deps.avisar).not.toHaveBeenCalled();
    });

    it('concluir o que já está Realizado ⇒ a trava, sem frase de planilha', async () => {
        const deps = semPlanilha();
        deps.buscarCasoPorId.mockResolvedValue(casoNaRaw({ status: 'realizado' }));

        const r = await concluirReembolso(PEDIDO, deps);

        expect(r.status).toBe(422);
        expect(r.body).toEqual({ code: 'ALREADY_EXECUTED', message: 'O reembolso já foi marcado como realizado: não dá para concluir de novo.' });
    });

    it('fila incerta ⇒ API_TIMEOUT sem o "a planilha não foi atualizada"', async () => {
        const deps = semPlanilha();
        deps.enfileirarAtualizacao.mockResolvedValue({ status: 'incerto', motivo: 'timeout' });

        const r = await concluirReembolso(PEDIDO, deps);

        expect(r.status).toBe(504);
        expect(r.body.message).not.toMatch(/planilha/i);
    });

    it('sincronizar ⇒ 200 NO_CHANGE (o código que a tela conhece), sem tocar a fila', async () => {
        const deps = semPlanilha();

        const r = await sincronizarReembolso(PEDIDO, deps);

        expect(r.status).toBe(200);
        expect(r.body.code).toBe('NO_CHANGE');
        expect(r.body).not.toHaveProperty('reason');
        expect(deps.enfileirarAtualizacao).not.toHaveBeenCalled();
    });

    it('cancelar ⇒ SUCCESS sem reason; cancelar de novo ⇒ só a trava', async () => {
        const deps = semPlanilha();
        const alvo = { idSolicitacao: ID_EXEMPLO, numeroPedido: '220183', criadoEm: AGORA, status: 'aberto' };
        deps.buscarReembolsoMaisRecente.mockResolvedValue(alvo);
        const CANCELAR = { brand: 'lescent' as const, ecommerceOrderId: '220183', handledBy: 'Ana', reason: 'Desistiu' };

        const r = await cancelarReembolsoNaGold(CANCELAR, deps);
        expect(r.body).toEqual({ code: 'SUCCESS', message: 'Reembolso cancelado. O Metabase recebe no próximo lote (até 20 min).' });

        deps.buscarReembolsoMaisRecente.mockResolvedValue({ ...alvo, status: 'cancelado' });
        const deNovo = await cancelarReembolsoNaGold(CANCELAR, deps);
        expect(deNovo.status).toBe(422);
        expect(deNovo.body).toEqual({
            code: 'ALREADY_EXECUTED',
            message: 'A solicitação mais recente deste pedido já está cancelada: não dá mais para alterar.',
        });
        expect(JSON.stringify([r.body, deNovo.body])).not.toMatch(ERRO_DE_PLANILHA);
        expect(deps.avisar).not.toHaveBeenCalled();
    });
});
