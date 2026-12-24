import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Como em `processRefund.test.ts` e `processResend.test.ts`: o dedup e a fila têm testes próprios, e a linha na
// planilha também (`gravarLinha*.test.ts`). Aqui importa o que o `process*` faz com as marcas sem Cosmos (ADR-013).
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
// A leitura do Data Mart tem testes próprios (`pedidoNoDataMart.test.ts`, `pedidoSemCosmos.test.ts`); aqui importa o que
// o `process*` faz com o que a conferência devolve (ADR-018). Sem conferência, `nao_se_aplica`: nada muda.
vi.mock('@shared/lib/datamart/conferenciaServer', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/datamart/conferenciaServer')>()),
    conferirPedidoNoDataMart: vi.fn(),
}));

import { problemaNaAtualizacao, problemaNoCaso } from '@shared/lib/airflow';
import { conferirPedidoNoDataMart } from '@shared/lib/datamart/conferenciaServer';
import type { ContextoDoPedido } from '@shared/lib/datamart/pedidoTipos';
import { enfileirarAtualizacao, enfileirarCasos, prazoDaFila, solicitacaoRecenteNoRegistro, tentativaSemExecucao } from '@shared/lib/fila';
import { gravarNasPlanilhas } from '@shared/lib/sheets/gravarLinha';
import { processRefund } from '@modules/reembolsos/actions/processRefund';
import { buildRefundRow, COLUNA_DA_CHAVE_PIX, prepararReembolso } from '@modules/reembolsos/actions/buildRefundRow';
import { processResend } from '@modules/reenvios/actions/processResend';
import { usarGuardaDoEndereco } from '@shared/lib/enderecoDoReenvio';
import type { RefundSubmissionData } from '@modules/reembolsos/types';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { stubRegistroEnv } from '../helpers/registro-env';
import { semOTextoEmClaro } from '../helpers/texto-em-claro';

const buscar = vi.mocked(solicitacaoRecenteNoRegistro);
const enfileirar = vi.mocked(enfileirarCasos);
const planilhas = vi.mocked(gravarNasPlanilhas);
const conferir = vi.mocked(conferirPedidoNoDataMart);
const atualizar = vi.mocked(enfileirarAtualizacao);
const tentativa = vi.mocked(tentativaSemExecucao);

/** O pedido SH1731559AP como o Data Mart o tem (NF 10157987, CD ES, Kit Cachos e Kit Brilho), com o que se trocar. */
function contexto(parcial: Partial<ContextoDoPedido> = {}): ContextoDoPedido {
    return {
        marca: 'apice',
        numero: '1731559',
        pedido: 'SH1731559AP',
        nf: { estado: 'achada', numero: '10157987', origem: 'datamart' },
        cd: { valor: 'CD ES', conferido: true },
        statusSugerido: 'Pedido não entregue (em trânsito)',
        avisos: [],
        kits: [
            {
                sku: '40132',
                componentes: ['20683', '20684', '20688', '20690', '20696'].map((sku) => ({ sku, quantidade: 1 })),
            },
            { sku: '46194', componentes: [{ sku: '20910', quantidade: 1 }, { sku: '20911', quantidade: 1 }] },
        ],
        baseDoValor: {
            total: 305.7,
            produtos: 289.8,
            desconto: 0,
            frete: 15.9,
            precos: { '20683': 37.2, '20684': 38.76, '20688': 37.2, '20690': 41.86, '20696': 34.88, '20910': 48.13, '20911': 51.77 },
        },
        baseConferida: true,
        unidadesDoPedido: { '20683': 1, '20684': 1, '20688': 1, '20690': 1, '20696': 1, '20910': 1, '20911': 1 },
        ...parcial,
    };
}

/** O Data Mart fora do ar: nenhuma leitura respondeu. */
const SEM_RESPOSTA: Partial<ContextoDoPedido> = {
    nf: { estado: 'desconhecida', numero: null, motivo: 'sem_resposta' },
    cd: { valor: null, conferido: false, motivo: 'sem_resposta' },
    statusSugerido: null,
    kits: [],
    baseDoValor: null,
    baseConferida: false,
    unidadesDoPedido: {},
};

/**
 * O caso SH1832330AP antes de a Intelipost chegar ao gold: cancelado no ES, refeito no RJ, e a NF do RJ emitida no Tiny,
 * mas ainda fora da tabela de NFs.
 */
const NF_FORA_DO_DATA_MART: Partial<ContextoDoPedido> = {
    pedido: 'SH1832330AP',
    nf: { estado: 'desconhecida', numero: null, motivo: 'nf_fora_do_data_mart' },
    cd: { valor: 'CD RJ', conferido: true },
    baseDoValor: null,
    unidadesDoPedido: {},
};

/** O Tiny só tem o pedido cancelado, e a Intelipost ainda não tem a remessa: nem a NF nem o CD dá para afirmar. */
const SO_CANCELADO_NO_TINY: Partial<ContextoDoPedido> = {
    nf: { estado: 'desconhecida', numero: null, motivo: 'pedido_cancelado_no_tiny' },
    cd: { valor: null, conferido: false, motivo: 'pedido_cancelado_no_tiny' },
    baseDoValor: null,
    unidadesDoPedido: {},
};

const PIX = 'cliente.secreta@exemplo.com';
const REEMBOLSO: RefundSubmissionData = {
    brand: 'apice',
    data_criacao: '20/10/2026',
    handledBy: 'Ana',
    sourceChannel: 'Chat Atendimento',
    supportTicketId: 'T-1',
    originWarehouse: 'CD ES',
    customerName: 'Cliente',
    invoiceNumber: '-',
    nfeAccessKey: '',
    batchNumber: 'L1',
    ecommerceOrderId: 'SH1629891AP',
    policyException: false,
    refundAmount: 94.82,
    refundReason: 'Ruptura de Estoque',
    refundScope: 'AP001 - 1',
    requiresReturn: false,
    carrierTicketId: null,
    carrierName: 'J&T Express',
    orderStatus: 'Pedido não foi enviado',
    isFullRefund: false,
    notes: null,
    pixKey: PIX,
};

/** 05/11/2026 15:00 em SP */
const AGORA = new Date(Date.UTC(2026, 10, 5, 18, 0, 0));

beforeEach(() => {
    buscar.mockReset().mockResolvedValue(null);
    enfileirar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    vi.mocked(prazoDaFila).mockReset().mockReturnValue(1_900_000_000_000);
    planilhas.mockReset().mockResolvedValue({ ok: true });
    conferir.mockReset().mockResolvedValue({ tipo: 'nao_se_aplica' });
    atualizar.mockReset().mockResolvedValue({ status: 'enfileirado' });
    tentativa.mockReset().mockResolvedValue(null);
    stubRegistroEnv();
    // As planilhas das marcas sem Cosmos só existem em produção, por enquanto.
    vi.stubEnv('SHEETS_ENV', 'prod');
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('processRefund — marcas sem Cosmos', () => {
    it('registra na fila e na planilha da marca; a chave Pix vai à linha e ao caso (que a fila cifra, desde 11/12)', async () => {
        const { body, status } = await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ tipo: 'REEMBOLSO', marca: 'apice', numero_pedido: 'SH1629891AP', valor: 94.82 });
        expect(problemaNoCaso(semOTextoEmClaro(caso))).toBeNull();
        expect(caso.chave_pix).toBe(PIX);

        const [linhas] = planilhas.mock.calls[0];
        expect(linhas).toHaveLength(1);
        expect(linhas[0]).toMatchObject({ fluxo: 'reembolso', marca: 'apice', colunasSensiveis: [COLUNA_DA_CHAVE_PIX.apice] });
        expect(linhas[0].linha).toEqual(buildRefundRow('apice', prepararReembolso(REEMBOLSO, '05/11/2026 15:00:00')));
    });

    it('sem a planilha da marca no ambiente (staging ainda sem cópia) ⇒ 503 antes do dedup e da fila', async () => {
        vi.stubEnv('SHEETS_ENV', 'staging');

        const { body, status } = await processRefund('yenzah', { ...REEMBOLSO, brand: 'yenzah' }, { agora: AGORA });

        expect(status).toBe(503);
        expect(body.message).toContain('não há planilha de reembolso da marca yenzah em staging');
        expect(buscar).not.toHaveBeenCalled();
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('o Bot registra o reembolso dessas marcas com o cancelamento junto, mas o cancelamento vai só à fila (ADR-015)', async () => {
        const { body, status } = await processRefund('denavita', { ...REEMBOLSO, brand: 'denavita', handledBy: 'Bot' }, { agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        const casos = enfileirar.mock.calls[0][0];
        expect(casos.map((c) => c.tipo)).toEqual(['REEMBOLSO', 'CANCELAMENTO']);
        expect(casos[1]).toMatchObject({
            marca: 'denavita', numero_pedido: 'SH1629891AP', responsavel: 'Bot', tratativa: 'Reembolso', cd_origem: 'CD ES',
        });
        for (const caso of casos) expect(problemaNoCaso(semOTextoEmClaro(caso))).toBeNull();
        // Uma linha só, a do reembolso: não há planilha de cancelamento das marcas sem Cosmos.
        const [linhas] = planilhas.mock.calls[0];
        expect(linhas.map((l) => l.fluxo)).toEqual(['reembolso']);
    });

    it('só as fórmulas faltaram ⇒ SHEET_WRITE_FAILED, dizendo que a linha entrou e para NÃO repetir', async () => {
        planilhas.mockResolvedValueOnce({ ok: false, motivo: 'a linha 12 entrou, mas as fórmulas da operação não', linhasGravadas: true });

        const { body } = await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(body).toMatchObject({ code: 'SHEETS_ERROR', reason: 'SHEET_WRITE_FAILED' });
        expect(body.message).toBe('O reembolso entrou na fila do Metabase, mas a linha entrou na planilha sem as fórmulas de prazo e SLA (o suporte foi avisado para completar). NÃO repita a solicitação.');
    });
});

describe('processResend — marcas sem Cosmos', () => {
    const DATA = { ...RESEND_DATA, numeroPedido: 'SH416884DN', cdOrigem: 'CD MG', cosmosId: '' };

    it('nunca chama o Cosmos, nem com automação no corpo: registra sem automação', async () => {
        const fetchSpy = vi.spyOn(global, 'fetch');

        const { body, status } = await processResend({ brand: 'denavita', data: DATA, token: 'tk', agora: AGORA });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SUCCESS_SHEETS_ONLY', sentToAPI: false });
        expect(fetchSpy).not.toHaveBeenCalled();
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ marca: 'denavita', automacao: false, cd_origem: 'CD MG' });
        expect(planilhas.mock.calls[0][0][0]).toMatchObject({ fluxo: 'reenvio', marca: 'denavita' });
    });

    // 2026-12-24: os robôs da Ápice leem o endereço no detalhe do backoffice (`enderecoDoReenvio.ts`).
    it('o endereço da Ápice é guardado com o id do caso, só quando ele é registrado, e não vai à fila', async () => {
        const guarda = vi.fn().mockResolvedValue(undefined);
        usarGuardaDoEndereco(guarda);
        try {
            const enderecoEntrega = { logradouro: 'Rua Separada', numero: '7', complemento: '', bairro: 'Centro', cidade: 'Campinas' };
            const data = { ...DATA, cep: '13010-000', enderecoEntrega };
            await processResend({ brand: 'apice', data, agora: AGORA, testMode: true });
            enfileirar.mockResolvedValueOnce({ status: 'recusado', motivo: 'fora do contrato' });
            await processResend({ brand: 'apice', data, agora: AGORA });
            await processResend({ brand: 'denavita', data, agora: AGORA });
            expect(guarda).not.toHaveBeenCalled();

            const { body } = await processResend({ brand: 'apice', data, agora: AGORA });
            expect(guarda).toHaveBeenCalledTimes(1);
            expect(guarda).toHaveBeenCalledWith(body.idSolicitacao, { ...enderecoEntrega, cep: '13010-000' }, AGORA.getTime());
            expect(JSON.stringify(enfileirar.mock.calls)).not.toContain('Rua Separada');
        } finally {
            usarGuardaDoEndereco(null);
        }
    });

    it('sem a planilha da marca no ambiente ⇒ 503 RECORD_UNAVAILABLE antes do dedup', async () => {
        vi.stubEnv('SHEETS_ENV', 'staging');

        const { body, status } = await processResend({ brand: 'apice', data: DATA, agora: AGORA });

        expect(status).toBe(503);
        expect(body).toMatchObject({ code: 'UNKNOWN_ERROR', reason: 'RECORD_UNAVAILABLE', sentToAPI: false });
        expect(body.message).toContain('não há planilha de reenvio da marca apice em staging');
        expect(buscar).not.toHaveBeenCalled();
    });

    // 2026-12-07: o reenvio dessas marcas é da operação. A linha "não realizado" a tirava do fluxo (SH1840791AP, 3 linhas).
    it('a falha da tela nunca é registrada sem execução, mesmo com a trava: nem caso, nem linha, nem status', async () => {
        buscar.mockRejectedValue(new Error('a fila não respondeu'));
        const foraDoAr = await processResend({ brand: 'apice', data: DATA, agora: AGORA, registrarFalha: true, tentativaAnterior: 'caso-1' });
        expect(foraDoAr.status).toBe(503);
        expect(foraDoAr.body).toMatchObject({ code: 'UNKNOWN_ERROR', reason: 'RECORD_UNAVAILABLE' });
        // O pedido sem NF, que era o outro 422 daqui, é registrado desde 2026-12-17 (o teste da conferência, abaixo).

        expect(tentativa).not.toHaveBeenCalled();
        expect(enfileirar).not.toHaveBeenCalled();
        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });
});

describe('processResend — a conferência do pedido no Data Mart (ADR-018)', () => {
    /** Um reenvio do 20688 do Kit Cachos, como a tela manda: NF digitada e o CD que ela fixa na Ápice. */
    const REENVIO = {
        ...RESEND_DATA,
        numeroPedido: 'SH1731559AP',
        cdOrigem: 'CD ES',
        cosmosId: '',
        numeroNF: '10157988',
        produtoReenviar: '20688 - 1',
        itensOriginaisReenviados: [{ sku: '20688', quantidade: 1 }],
        valorReenvio: '35,36',
        comentarios: 'Cliente pediu urgência',
    };

    it('o pedido sem NF de venda não é recusado (2026-12-17): vai à fila e à linha com a NF que veio e a nota', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto({ nf: { estado: 'ausente', numero: null } }) });

        // Com a trava da falha da tela ligada também: não é falha, então não há registro sem execução.
        const { body, status } = await processResend({ brand: 'apice', data: REENVIO, agora: AGORA, registrarFalha: true });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(body).not.toHaveProperty('reason');
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '10157988', observacoes: '[SEM NF DE VENDA: PEDIDO NÃO FATURADO] | Cliente pediu urgência' });
        // A única execução é a do responsável padrão da Ápice (2026-12-22): nenhuma marca de sem execução.
        expect(atualizar.mock.calls.map(([, execucao]) => execucao)).toEqual([{ status_execucao: 'Pendente', responsavel_execucao: 'Grok Bot' }]);
        expect(JSON.stringify(planilhas.mock.calls[0][0][0].linha)).toContain('[SEM NF DE VENDA: PEDIDO NÃO FATURADO]');
        expect(vi.mocked(console.log).mock.calls.flat().join(' ')).toContain('não tem NF de venda — registrado assim mesmo');
    });

    it('a NF, o CD e o valor do Data Mart vão para a fila e para a linha; o valor da Ápice vai na coluna AC da operação', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto({ cd: { valor: 'CD RJ', conferido: true } }) });

        const { body, status } = await processResend({ brand: 'apice', data: REENVIO, agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(conferir).toHaveBeenCalledWith('apice', 'SH1731559AP', expect.any(Number));
        const [caso] = enfileirar.mock.calls[0][0];
        // 37,20 + o frete proporcional (2,04): o caso SH1731559AP
        expect(caso).toMatchObject({ nf: '10157987', cd_origem: 'CD RJ', valor: '39,24' });
        const [linha] = planilhas.mock.calls[0][0];
        // Com o "Pendente" e o "Grok Bot" do responsável padrão da Ápice (2026-12-22) no AF e no AG.
        expect(linha.valoresDaOperacao).toEqual({ AC: 39.24, AF: 'Pendente', AG: 'Grok Bot' });
        expect(linha.linha).toContain('10157987');
        expect(linha.linha).toContain('CD RJ');
        expect(linha.linha).not.toContain('10157988');
        // A NF digitada que diverge vai para o log, com as duas.
        expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toMatch(/10157988.*10157987/);
    });

    it('na Denavita o valor é coluna do formulário: vai na linha pelo valorReenvio, sem coluna da operação', async () => {
        conferir.mockResolvedValue({
            tipo: 'lido',
            contexto: contexto({
                marca: 'denavita',
                pedido: 'SH423209DN',
                cd: { valor: 'CD MG', conferido: true },
                kits: [],
                baseDoValor: { total: 137.93, produtos: 129.03, desconto: 0, frete: 8.9, precos: { DVTRI1: 59.41, Laranjamorodenavita: 69.62 } },
                unidadesDoPedido: { DVTRI1: 1, Laranjamorodenavita: 1 },
            }),
        });
        const data = { ...REENVIO, numeroPedido: 'SH423209DN', produtoReenviar: 'DVTRI1 - 1', itensOriginaisReenviados: [{ sku: 'DVTRI1', quantidade: 1 }] };

        await processResend({ brand: 'denavita', data, agora: AGORA });

        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ cd_origem: 'CD MG', valor: '63,51' });
        const [linha] = planilhas.mock.calls[0][0];
        expect(linha.valoresDaOperacao).toBeUndefined();
        expect(linha.linha).toContain(63.51);
    });

    it('o valor que não dá para calcular fica em branco (o backoffice preenche), na fila e na linha', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto() });
        // Mimo sem a lista estruturada (a Central, por enquanto): não dá para separar o original do mimo.
        const data = { ...REENVIO, itensOriginaisReenviados: undefined, comentarios: 'SKU 30001 incluído como mimo' };

        await processResend({ brand: 'apice', data, agora: AGORA });

        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso.valor).toBe('');
        // Sem o AC: só o responsável padrão da Ápice (2026-12-22).
        expect(planilhas.mock.calls[0][0][0].valoresDaOperacao).toEqual({ AF: 'Pendente', AG: 'Grok Bot' });
    });

    it('o Data Mart sem resposta não impede o registro: vale o que veio, com a nota na frente das observações', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(SEM_RESPOSTA) });

        const { status } = await processResend({ brand: 'apice', data: REENVIO, agora: AGORA });

        expect(status).toBe(200);
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '10157988', cd_origem: 'CD ES', valor: '35,36' });
        const [linha] = planilhas.mock.calls[0][0];
        // Sem o AC (o valor não foi calculado): só o responsável padrão da Ápice (2026-12-22).
        expect(linha.valoresDaOperacao).toEqual({ AF: 'Pendente', AG: 'Grok Bot' });
        expect(linha.linha).toContain('[CD/NF/VALOR NÃO CONFERIDOS: DATA MART SEM RESPOSTA] | Cliente pediu urgência');
    });

    it('a NF emitida que ainda não chegou ao Data Mart não recusa: vale a NF que veio, o CD RJ, e a nota diz por quê', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(NF_FORA_DO_DATA_MART) });

        const { body, status } = await processResend({ brand: 'apice', data: { ...REENVIO, numeroPedido: 'SH1832330AP', numeroNF: '183916' }, agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS_SHEETS_ONLY');
        const [caso] = enfileirar.mock.calls[0][0];
        // Sem a NF na tabela, o valor fica em branco para o backoffice, como quando a NF original não é achada.
        expect(caso).toMatchObject({ nf: '183916', cd_origem: 'CD RJ', valor: '' });
        expect(planilhas.mock.calls[0][0][0].linha).toContain('[NF NÃO CONFERIDA: AINDA FORA DO DATA MART] | Cliente pediu urgência');
    });

    it('só o pedido cancelado no Tiny: registra com a NF e o CD que vieram, e a nota diz por quê', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(SO_CANCELADO_NO_TINY) });

        const { status } = await processResend({ brand: 'apice', data: REENVIO, agora: AGORA });

        expect(status).toBe(200);
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '10157988', cd_origem: 'CD ES' });
        expect(planilhas.mock.calls[0][0][0].linha).toContain('[CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY] | Cliente pediu urgência');
    });

    it('as marcas do Cosmos e a Gobeaute não passam pela conferência', async () => {
        await processResend({ brand: 'lescent', data: { ...RESEND_DATA, automacao: '' }, agora: AGORA });
        await processResend({ brand: 'gobeaute', data: { ...REENVIO, numeroPedido: 'SH1001GB' }, agora: AGORA });

        expect(conferir).not.toHaveBeenCalled();
    });
});

describe('processRefund — a conferência do pedido no Data Mart e a chave Pix (ADR-018)', () => {
    it('o pedido sem NF de venda não é recusado (2026-12-17): vai à fila e à linha com a NF que veio e a nota', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto({ nf: { estado: 'ausente', numero: null } }) });

        const { body, status } = await processRefund('apice', { ...REEMBOLSO, invoiceNumber: '', notes: 'Cliente desistiu' }, { agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '', observacoes: '[SEM NF DE VENDA: PEDIDO NÃO FATURADO] | Cliente desistiu' });
        expect(problemaNoCaso(semOTextoEmClaro(caso))).toBeNull();
        // A planilha da Ápice tem a coluna "Observações": a nota vai à linha.
        expect(JSON.stringify(planilhas.mock.calls[0][0][0].linha)).toContain('[SEM NF DE VENDA: PEDIDO NÃO FATURADO] | Cliente desistiu');
    });

    it('a NF e o CD do Data Mart vão para a fila e para a linha', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto({ cd: { valor: 'CD RJ', conferido: true } }) });

        await processRefund('apice', REEMBOLSO, { agora: AGORA });

        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '10157987', cd_origem: 'CD RJ' });
        const esperado = prepararReembolso({ ...REEMBOLSO, invoiceNumber: '10157987', originWarehouse: 'CD RJ' }, '05/11/2026 15:00:00');
        expect(planilhas.mock.calls[0][0][0].linha).toEqual(buildRefundRow('apice', esperado));
    });

    it('o Data Mart sem resposta: vale o que veio, e a nota vai nas observações da Ápice', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(SEM_RESPOSTA) });

        await processRefund('apice', { ...REEMBOLSO, notes: 'Cliente sem retorno' }, { agora: AGORA });

        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '-', cd_origem: 'CD ES' });
        expect(planilhas.mock.calls[0][0][0].linha).toContain('[CD/NF NÃO CONFERIDOS: DATA MART SEM RESPOSTA] | Cliente sem retorno');
    });

    it('o caso SH1832330AP: a NF que ainda não chegou ao Data Mart não recusa; grava a NF digitada com a nota e o CD RJ', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(NF_FORA_DO_DATA_MART) });
        const pedido = { ...REEMBOLSO, ecommerceOrderId: 'SH1832330AP', invoiceNumber: '183916', notes: 'Cliente sem retorno' };

        const { body, status } = await processRefund('apice', pedido, { agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '183916', cd_origem: 'CD RJ' });
        const esperado = prepararReembolso(
            { ...pedido, originWarehouse: 'CD RJ', notes: '[NF NÃO CONFERIDA: AINDA FORA DO DATA MART] | Cliente sem retorno' },
            '05/11/2026 15:00:00',
        );
        expect(planilhas.mock.calls[0][0][0].linha).toEqual(buildRefundRow('apice', esperado));
    });

    it('só o pedido cancelado no Tiny: vale o que veio, e a nota diz por quê', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(SO_CANCELADO_NO_TINY) });

        const { status } = await processRefund('apice', { ...REEMBOLSO, notes: 'Cliente sem retorno' }, { agora: AGORA });

        expect(status).toBe(200);
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '-', cd_origem: 'CD ES' });
        expect(planilhas.mock.calls[0][0][0].linha).toContain('[CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY] | Cliente sem retorno');
    });

    // SH436043DN (Denavita, 2026-12-04): o forms registrava o reembolso do pedido pago e cancelado antes de faturar com a
    // NF "0"; a Maria liberou o mesmo aqui. O cancelado por fraude continua recusado.
    const CANCELADO_ANTES_DE_FATURAR: Partial<ContextoDoPedido> = {
        nf: { estado: 'ausente', numero: null }, canceladoAntesDeFaturar: { porFraude: false, chargeback: null },
    };

    it('pago e cancelado na Shopify antes de faturar: registra com a NF "0" na fila e na linha, com a nota', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto(CANCELADO_ANTES_DE_FATURAR) });

        const { body, status } = await processRefund('apice', { ...REEMBOLSO, invoiceNumber: '', notes: 'Cliente desistiu' }, { agora: AGORA });

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ nf: '0' });
        expect(planilhas.mock.calls[0][0][0].linha)
            .toContain('Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda (NF 0) | Cliente desistiu');
    });

    it('cancelado por fraude antes de faturar: 422, nada na fila nem na planilha', async () => {
        conferir.mockResolvedValue({ tipo: 'lido', contexto: contexto({ ...CANCELADO_ANTES_DE_FATURAR, canceladoAntesDeFaturar: { porFraude: true, chargeback: null } }) });

        const { body, status } = await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(status).toBe(422);
        expect(body.message).toContain('foi cancelado por fraude na Shopify antes de ser faturado');
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('a chave Pix com o tipo vai normalizada para a linha e para o caso (que a fila cifra)', async () => {
        await processRefund('apice', { ...REEMBOLSO, pixKey: '529.982.247-25', pixKeyType: 'cpf' }, { agora: AGORA });

        expect(planilhas.mock.calls[0][0][0].linha[COLUNA_DA_CHAVE_PIX.apice]).toBe('52998224725');
        expect(enfileirar.mock.calls[0][0][0].chave_pix).toBe('52998224725');
    });

    it('a chave Pix sem o tipo vai como veio para a linha e para o caso (que a fila cifra)', async () => {
        await processRefund('apice', { ...REEMBOLSO, pixKey: '529.982.247-25' }, { agora: AGORA });

        expect(planilhas.mock.calls[0][0][0].linha[COLUNA_DA_CHAVE_PIX.apice]).toBe('529.982.247-25');
        expect(enfileirar.mock.calls[0][0][0].chave_pix).toBe('529.982.247-25');
    });

    it('a chave Pix fora do formato do tipo não é mais recusada (16/11/2026): grava como veio', async () => {
        const { status } = await processRefund('apice', { ...REEMBOLSO, pixKey: '52998224726', pixKeyType: 'cpf' }, { agora: AGORA });

        expect(status).toBe(200);
        expect(planilhas.mock.calls[0][0][0].linha[COLUNA_DA_CHAVE_PIX.apice]).toBe('52998224726');
    });

    it('sem a chave: passa com CHAVE_PIX_OBRIGATORIA desligada, e é recusada com ela em on', async () => {
        const semChave = { ...REEMBOLSO, pixKey: '' };

        expect((await processRefund('apice', semChave, { agora: AGORA })).status).toBe(200);
        expect(planilhas.mock.calls[0][0][0].linha[COLUNA_DA_CHAVE_PIX.apice]).toBeNull();

        vi.stubEnv('CHAVE_PIX_OBRIGATORIA', 'on');
        const { body, status } = await processRefund('apice', semChave, { agora: AGORA });
        expect(status).toBe(422);
        expect(body.message).toBe('Informe a chave Pix da cliente: o reembolso desta marca é pago por Pix. Nada foi registrado.');
    });
});

describe('processRefund — o reembolso da tela sem execução (REGISTRAR_FALHA_DA_TELA, 2026-11-27)', () => {
    const TELA = { agora: AGORA, registrarFalha: true };
    const NAO_REALIZADO = { status_execucao: 'Cancelado', responsavel_execucao: 'CX Hub' };
    // A Ápice nunca registra sem execução (2026-12-07): os casos da trava são os da Yenzah.
    const YENZAH: RefundSubmissionData = { ...REEMBOLSO, brand: 'yenzah', ecommerceOrderId: 'SH1629891YE' };
    const naYenzah = (parcial: Partial<ContextoDoPedido>) => ({ tipo: 'lido', contexto: contexto({ marca: 'yenzah', ...parcial }) }) as const;
    const SEM_NF = naYenzah({ nf: { estado: 'ausente', numero: null } });
    // O pedido sem NF deixou de ser recusa em 2026-12-17: o 422 da conferência que sobrou é o do cancelado por fraude.
    const POR_FRAUDE = naYenzah({ nf: { estado: 'ausente', numero: null }, canceladoAntesDeFaturar: { porFraude: true, chargeback: null } });
    const ANTERIOR = { idSolicitacao: 'caso-1', criadoEm: new Date(AGORA.getTime() - 10 * 60_000) };

    it('422 do cancelado por fraude ⇒ o caso Cancelado, a linha com o status em "Status Reembolso", e a resposta de antes com o id', async () => {
        conferir.mockResolvedValue(POR_FRAUDE);

        const { body, status } = await processRefund('yenzah', YENZAH, TELA);

        expect(status).toBe(422);
        expect(body).toMatchObject({
            code: 'UNKNOWN_ERROR', reason: 'REGISTRADO_SEM_EXECUCAO', statusRegistrado: 'Reembolso não realizado (pedido cancelado por fraude)',
        });
        expect(body.message).toContain('foi cancelado por fraude na Shopify antes de ser faturado');
        expect(enfileirar).toHaveBeenCalledTimes(1);
        const [caso] = enfileirar.mock.calls[0][0];
        expect(problemaNoCaso(semOTextoEmClaro(caso))).toBeNull();
        expect(body.idSolicitacao).toBe(caso.id_solicitacao);
        expect(atualizar).toHaveBeenCalledWith(caso.id_solicitacao, NAO_REALIZADO, 1_900_000_000_000);
        const [[linha]] = planilhas.mock.calls[0];
        // A coluna de onde o financeiro paga. A planilha da Yenzah não tem observações: a nota não vai à linha.
        expect(linha.valoresPorCabecalho).toEqual({ 'Status Reembolso': 'Reembolso não realizado (pedido cancelado por fraude)' });
        expect(linha.sobrescrever).toBe(false);
    });

    it('o pedido sem NF, com a trava, é registrado como sucesso: Pendente, sem o status de "não realizado" (2026-12-17)', async () => {
        conferir.mockResolvedValue(SEM_NF);

        const { body, status } = await processRefund('yenzah', YENZAH, TELA);

        expect(status).toBe(200);
        expect(body.code).toBe('SUCCESS');
        expect(body).not.toHaveProperty('reason');
        expect(enfileirar.mock.calls[0][0][0]).toMatchObject({ observacoes: expect.stringMatching(/^\[SEM NF DE VENDA: PEDIDO NÃO FATURADO\]/) });
        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas.mock.calls[0][0][0]).not.toHaveProperty('valoresPorCabecalho');
    });

    it('na Ápice nada é registrado sem execução, mesmo com a trava: nem caso, nem linha, nem a nota (2026-12-07)', async () => {
        conferir.mockResolvedValue({
            tipo: 'lido',
            contexto: contexto({ nf: { estado: 'ausente', numero: null }, canceladoAntesDeFaturar: { porFraude: true, chargeback: null } }),
        });
        const porFraude = await processRefund('apice', REEMBOLSO, { ...TELA, tentativaAnterior: 'caso-1' });
        expect(porFraude.status).toBe(422);
        expect(porFraude.body).not.toHaveProperty('reason');

        conferir.mockResolvedValue({ tipo: 'nao_se_aplica' });
        buscar.mockRejectedValue(new Error('a fila não respondeu'));
        const foraDoAr = await processRefund('apice', REEMBOLSO, TELA);
        expect(foraDoAr.status).toBe(503);
        expect(foraDoAr.body).not.toHaveProperty('reason');

        vi.stubEnv('CHAVE_PIX_OBRIGATORIA', 'on');
        const semChave = await processRefund('apice', { ...REEMBOLSO, pixKey: '' }, TELA);
        expect(semChave.status).toBe(422);
        expect(semChave.body).not.toHaveProperty('reason');

        expect(tentativa).not.toHaveBeenCalled();
        expect(enfileirar).not.toHaveBeenCalled();
        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('422 do cancelado com chargeback ⇒ o status registrado diz que tem chargeback', async () => {
        conferir.mockResolvedValue(naYenzah({
            nf: { estado: 'ausente', numero: null },
            canceladoAntesDeFaturar: { porFraude: false, chargeback: 'Sem Autorização do Portador' },
        }));

        const { body, status } = await processRefund('yenzah', YENZAH, TELA);

        expect(status).toBe(422);
        expect(body.message).toContain('tem chargeback na operadora do cartão (Sem Autorização do Portador)');
        expect(body).toMatchObject({ reason: 'REGISTRADO_SEM_EXECUCAO', statusRegistrado: 'Reembolso não realizado (pedido com chargeback)' });
    });

    it('422 da chave Pix ⇒ registrado sem a chave que não vale', async () => {
        vi.stubEnv('CHAVE_PIX_OBRIGATORIA', 'on');

        const { body, status } = await processRefund('yenzah', { ...YENZAH, pixKey: '' }, TELA);

        expect(status).toBe(422);
        expect(body).toMatchObject({ reason: 'REGISTRADO_SEM_EXECUCAO', statusRegistrado: 'Reembolso não realizado (chave Pix inválida)' });
        expect(buscar).not.toHaveBeenCalled();
        expect(planilhas.mock.calls[0][0][0].linha[COLUNA_DA_CHAVE_PIX.yenzah]).toBeNull();
    });

    it('fila recusou ⇒ a linha vai assim mesmo, e a resposta diz para NÃO repetir', async () => {
        enfileirar.mockResolvedValue({ status: 'recusado', motivo: 'a fila respondeu HTTP 400' });

        const { body, status } = await processRefund('yenzah', YENZAH, TELA);

        expect(planilhas).toHaveBeenCalledTimes(1);
        expect(planilhas.mock.calls[0][1]).toMatchObject({ statusDaFila: 'recusado' });
        expect(status).toBe(504);
        expect(body.code).toBe('API_TIMEOUT');
        expect(body.message).toBe('O reembolso foi registrado na planilha, mas a fila do Metabase o recusou (a fila respondeu HTTP 400). '
            + 'NÃO repita a solicitação: avise o suporte.');
    });

    it('nova tentativa que dá certo ⇒ o mesmo caso (Pendente) e a mesma linha, com o status limpo', async () => {
        tentativa.mockResolvedValue(ANTERIOR);

        const { body } = await processRefund('yenzah', YENZAH, { ...TELA, tentativaAnterior: 'caso-1' });

        expect(tentativa).toHaveBeenCalledWith('caso-1', 'REEMBOLSO', 'yenzah', 'SH1629891YE');
        expect(body).toMatchObject({ code: 'SUCCESS', idSolicitacao: 'caso-1' });
        expect(enfileirar).not.toHaveBeenCalled();
        expect(atualizar).toHaveBeenCalledWith('caso-1', expect.objectContaining({ status_execucao: 'Pendente', responsavel_execucao: '', valor: 94.82 }), 1_900_000_000_000);
        expect(planilhas.mock.calls[0][0][0]).toMatchObject({
            idSolicitacao: 'caso-1',
            criadoEm: ANTERIOR.criadoEm,
            sobrescrever: true,
            valoresPorCabecalho: { 'Status Reembolso': '' },
        });
    });

    it('o reembolso do Bot nunca é registrado sem execução, mesmo com a trava', async () => {
        conferir.mockResolvedValue(POR_FRAUDE);

        const { body } = await processRefund('yenzah', { ...YENZAH, handledBy: 'Bot' }, TELA);

        expect(body).not.toHaveProperty('reason');
        expect(enfileirar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });
});

// 2026-12-22, decisão do usuário: na Ápice, o reenvio e o reembolso nascem Pendente com o "Grok Bot" (a automação da
// Ivna), na fila e na planilha, para ele os tratar logo depois do registro (`shared/lib/execucaoPadrao.ts`).
describe('o responsável padrão da Ápice: o caso nasce Pendente, com o "Grok Bot"', () => {
    const PADRAO = { status_execucao: 'Pendente', responsavel_execucao: 'Grok Bot' };
    const NA_LINHA = { AF: 'Pendente', AG: 'Grok Bot' };
    const REENVIO_APICE = { ...RESEND_DATA, numeroPedido: 'SH1731559AP', cdOrigem: 'CD ES', cosmosId: '' };

    it('reenvio: o caso vai à fila e, logo depois, a atualização com o mesmo id; a linha leva o Status e o Responsável Reenvio', async () => {
        const { body, status } = await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });

        expect(status).toBe(200);
        expect(body).toMatchObject({ code: 'SUCCESS_SHEETS_ONLY', sentToAPI: false });
        const [caso] = enfileirar.mock.calls[0][0];
        // Quem pediu continua sendo a agente: o "Grok Bot" é o responsável da execução.
        expect(caso).toMatchObject({ marca: 'apice', responsavel: 'RESP', automacao: false });
        expect(atualizar).toHaveBeenCalledTimes(1);
        const [id, execucao] = atualizar.mock.calls[0];
        expect(id).toBe(caso.id_solicitacao);
        expect(body.idSolicitacao).toBe(caso.id_solicitacao);
        expect(execucao).toEqual(PADRAO);
        expect(problemaNaAtualizacao(id, execucao)).toBeNull();
        // A criação antes da atualização: é a ordem em que o lote as leva à DAG.
        expect(enfileirar.mock.invocationCallOrder[0]).toBeLessThan(atualizar.mock.invocationCallOrder[0]);
        expect(planilhas.mock.calls[0][0][0]).toMatchObject({ fluxo: 'reenvio', marca: 'apice', valoresDaOperacao: NA_LINHA });
    });

    it('reembolso: o mesmo, no Reembolso Feito e no Responsável Reembolso', async () => {
        const { body } = await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(body).toMatchObject({ code: 'SUCCESS' });
        const [caso] = enfileirar.mock.calls[0][0];
        expect(caso).toMatchObject({ tipo: 'REEMBOLSO', responsavel: 'Ana', id_solicitacao: body.idSolicitacao });
        expect(atualizar.mock.calls).toEqual([[body.idSolicitacao, PADRAO, 1_900_000_000_000]]);
        expect(enfileirar.mock.invocationCallOrder[0]).toBeLessThan(atualizar.mock.invocationCallOrder[0]);
        expect(planilhas.mock.calls[0][0][0]).toMatchObject({ fluxo: 'reembolso', marca: 'apice', valoresDaOperacao: NA_LINHA });
    });

    it('o reembolso do Bot: só o reembolso ganha o responsável padrão, não o cancelamento que vai junto à fila', async () => {
        const { body } = await processRefund('apice', { ...REEMBOLSO, handledBy: 'Bot' }, { agora: AGORA });

        const casos = enfileirar.mock.calls[0][0];
        expect(casos.map((c) => c.tipo)).toEqual(['REEMBOLSO', 'CANCELAMENTO']);
        expect(casos[0].id_solicitacao).toBe(body.idSolicitacao);
        expect(atualizar.mock.calls.map(([id]) => id)).toEqual([body.idSolicitacao]);
    });

    it('com as planilhas desligadas, a fila recebe a atualização do mesmo jeito', async () => {
        vi.stubEnv('PLANILHAS', '');

        await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });
        await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(atualizar.mock.calls.map(([, execucao]) => execucao)).toEqual([PADRAO, PADRAO]);
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('a Yenzah e a Denavita seguem sem status nem responsável da execução', async () => {
        await processResend({ brand: 'yenzah', data: { ...REENVIO_APICE, numeroPedido: 'SH1629891YE' }, agora: AGORA });
        await processRefund('denavita', { ...REEMBOLSO, brand: 'denavita' }, { agora: AGORA });

        expect(enfileirar).toHaveBeenCalledTimes(2);
        expect(atualizar).not.toHaveBeenCalled();
        for (const [[linha]] of planilhas.mock.calls) expect(Object.values(linha.valoresDaOperacao ?? {})).not.toContain('Grok Bot');
    });

    it('RESPONSAVEL_PADRAO=off volta ao de antes sem deploy: nem a atualização, nem as duas células', async () => {
        vi.stubEnv('RESPONSAVEL_PADRAO', 'off');

        await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });
        await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(enfileirar).toHaveBeenCalledTimes(2);
        expect(atualizar).not.toHaveBeenCalled();
        for (const [[linha]] of planilhas.mock.calls) expect(linha.valoresDaOperacao ?? {}).not.toHaveProperty('AF');
    });

    it('a fila que não confirma o caso não recebe a atualização (ele pode não estar lá); a linha vai com as duas células', async () => {
        enfileirar.mockResolvedValue({ status: 'incerto', motivo: 'a fila não respondeu' });

        await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });
        await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas.mock.calls.map(([[linha]]) => linha.valoresDaOperacao)).toEqual([NA_LINHA, NA_LINHA]);
    });

    it('a fila que recusa o caso: nem atualização nem linha (o agente pode repetir)', async () => {
        enfileirar.mockResolvedValue({ status: 'recusado', motivo: 'fora do contrato' });

        await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });
        await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });

    it('a atualização que a fila não aceita vai ao log, e o registro segue com a linha', async () => {
        atualizar.mockResolvedValue({ status: 'incerto', motivo: 'a fila não respondeu' });

        const reenvio = await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA });
        const reembolso = await processRefund('apice', REEMBOLSO, { agora: AGORA });

        expect(reenvio.body.code).toBe('SUCCESS_SHEETS_ONLY');
        expect(reembolso.body.code).toBe('SUCCESS');
        const erros = vi.mocked(console.error).mock.calls.flat().join(' ');
        expect(erros).toContain('o caso entrou na fila sem a atualização da execução');
        expect(erros).toContain('o reembolso entrou na fila sem o responsável padrão (a fila não respondeu)');
        expect(planilhas).toHaveBeenCalledTimes(2);
    });

    it('o modo de teste não grava nada', async () => {
        const { body } = await processResend({ brand: 'apice', data: REENVIO_APICE, agora: AGORA, testMode: true });

        expect(body.code).toBe('SUCCESS_TEST_MODE');
        expect(enfileirar).not.toHaveBeenCalled();
        expect(atualizar).not.toHaveBeenCalled();
        expect(planilhas).not.toHaveBeenCalled();
    });
});
