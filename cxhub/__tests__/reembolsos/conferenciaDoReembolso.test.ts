import { describe, expect, it } from 'vitest';
import { aplicarConferenciaAoReembolso, chavePixDoReembolso } from '@modules/reembolsos/actions/conferenciaDoReembolso';
import type { ContextoDoPedido } from '@shared/lib/datamart/pedidoTipos';
import type { RefundSubmissionData } from '@modules/reembolsos/types';

/** O que a conferência no Data Mart muda no reembolso das marcas sem Cosmos, e a chave Pix (ADR-018). */

const DATA: RefundSubmissionData = {
    brand: 'apice',
    data_criacao: '27/10/2026',
    handledBy: 'Ana',
    sourceChannel: 'Chat Atendimento',
    supportTicketId: 'T-1',
    originWarehouse: 'CD ES',
    customerName: 'Cliente',
    invoiceNumber: '10157987',
    nfeAccessKey: '',
    batchNumber: null,
    ecommerceOrderId: 'SH1731559AP',
    policyException: false,
    refundAmount: 39.24,
    refundScope: '20688 - 1',
    refundReason: 'Avaria por Transportes',
    requiresReturn: false,
    carrierTicketId: null,
    carrierName: 'Anjun',
    orderStatus: 'Pedido não entregue (em trânsito)',
    isFullRefund: false,
    notes: 'Obs',
};

const CONTEXTO: ContextoDoPedido = {
    marca: 'apice',
    numero: '1731559',
    pedido: 'SH1731559AP',
    nf: { estado: 'achada', numero: '10157987', origem: 'datamart' },
    cd: { valor: 'CD RJ', conferido: true },
    statusSugerido: null,
    avisos: [],
    kits: [],
    baseDoValor: null,
    baseConferida: true,
    unidadesDoPedido: {},
};

describe('aplicarConferenciaAoReembolso', () => {
    it('sem conferência nada muda; nada conferido põe a nota de CD e NF', () => {
        expect(aplicarConferenciaAoReembolso('apice', DATA, { tipo: 'nao_se_aplica' })).toEqual({
            tipo: 'aplicado', data: DATA, nfDivergente: null, naoConferidos: [], semNf: false,
        });
        const r = aplicarConferenciaAoReembolso('apice', { ...DATA, notes: null }, { tipo: 'nao_conferido', motivo: 'x' });
        expect(r).toEqual({
            tipo: 'aplicado',
            data: { ...DATA, notes: '[CD/NF NÃO CONFERIDOS: DATA MART SEM RESPOSTA]' },
            nfDivergente: null,
            naoConferidos: ['cd', 'nf'],
            semNf: false,
        });
    });

    it('pedido sem NF não é recusado (2026-12-17): vale a NF que veio, o CD do Data Mart e a nota do pedido sem NF', () => {
        const ausente: ContextoDoPedido = {
            ...CONTEXTO, marca: 'denavita', pedido: 'SH423209DN', nf: { estado: 'ausente', numero: null }, cd: { valor: 'CD MG', conferido: true },
        };
        expect(aplicarConferenciaAoReembolso('denavita', DATA, { tipo: 'lido', contexto: ausente })).toEqual({
            tipo: 'aplicado',
            data: { ...DATA, originWarehouse: 'CD MG', notes: '[SEM NF DE VENDA: PEDIDO NÃO FATURADO] | Obs' },
            nfDivergente: null,
            naoConferidos: [],
            semNf: true,
        });
        // Sem NF que veio, segue vazia; sem observações, a nota vai sozinha.
        const vazia = aplicarConferenciaAoReembolso('denavita', { ...DATA, invoiceNumber: '', notes: null }, { tipo: 'lido', contexto: ausente });
        expect(vazia).toMatchObject({ tipo: 'aplicado', data: { invoiceNumber: '', notes: '[SEM NF DE VENDA: PEDIDO NÃO FATURADO]' } });
    });

    // SH436043DN (Denavita, 2026-12-04): pago no cartão e cancelado na Shopify 3 h depois da compra, sem remessa. O forms
    // registrava o reembolso com a NF "0"; o servidor recusava por falta de NF. A Maria liberou a NF "0", que continua
    // valendo depois de 2026-12-17 (o pedido sem NF não cancelado passou a ser registrado com a nota, sem o "0").
    const CANCELADO_DENAVITA: ContextoDoPedido = {
        ...CONTEXTO, marca: 'denavita', numero: '436043', pedido: 'SH436043DN', nf: { estado: 'ausente', numero: null },
        cd: { valor: 'CD MG', conferido: true }, canceladoAntesDeFaturar: { porFraude: false, chargeback: null },
    };

    it('pago e cancelado na Shopify antes de faturar: registra com a NF "0", o CD do Data Mart e a nota do motivo', () => {
        const r = aplicarConferenciaAoReembolso('denavita', { ...DATA, invoiceNumber: '' }, { tipo: 'lido', contexto: CANCELADO_DENAVITA });
        expect(r).toEqual({
            tipo: 'aplicado',
            data: {
                ...DATA, invoiceNumber: '0', originWarehouse: 'CD MG',
                notes: 'Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda (NF 0) | Obs',
            },
            nfDivergente: null,
            naoConferidos: [],
            // O cancelado antes de faturar tem a nota dele, e não a do pedido sem NF.
            semNf: false,
        });
    });

    it('cancelado antes de faturar: a NF que veio não vale, nem a digitada', () => {
        const r = aplicarConferenciaAoReembolso('denavita', { ...DATA, invoiceNumber: '777', notes: null }, { tipo: 'lido', contexto: CANCELADO_DENAVITA });
        expect(r).toMatchObject({
            tipo: 'aplicado',
            data: { invoiceNumber: '0', notes: 'Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda (NF 0)' },
            nfDivergente: null,
        });
    });

    it('cancelado por fraude antes de faturar: recusa, nada é gravado', () => {
        const r = aplicarConferenciaAoReembolso('denavita', DATA, {
            tipo: 'lido', contexto: { ...CANCELADO_DENAVITA, canceladoAntesDeFaturar: { porFraude: true, chargeback: null } },
        });
        expect(r).toEqual({
            tipo: 'recusado',
            motivo: 'cancelado_por_fraude',
            mensagem: 'O pedido SH436043DN foi cancelado por fraude na Shopify antes de ser faturado: o reembolso não é registrado '
                + 'por aqui. Nada foi registrado.',
        });
    });

    // O chargeback (gold.cb_unificado_detalhe, a tabela do dossiê) devolve o dinheiro pela contestação: o "0" pagaria duas vezes.
    it('cancelado antes de faturar e com chargeback: recusa, nada é gravado, e diz o motivo do chargeback', () => {
        const r = aplicarConferenciaAoReembolso('denavita', DATA, {
            tipo: 'lido',
            contexto: { ...CANCELADO_DENAVITA, canceladoAntesDeFaturar: { porFraude: false, chargeback: 'Sem Autorização do Portador do Cartão' } },
        });
        expect(r).toEqual({
            tipo: 'recusado',
            motivo: 'com_chargeback',
            mensagem: 'O pedido SH436043DN foi cancelado antes de ser faturado e tem chargeback na operadora do cartão (Sem Autorização '
                + 'do Portador do Cartão): o dinheiro volta à cliente pela contestação, e o reembolso não é registrado por aqui. Nada foi registrado.',
        });
    });

    it('Ápice cancelada no Tiny e na Shopify, sem remessa: NF "0", e o CD sem conferência segue com a nota dele', () => {
        const r = aplicarConferenciaAoReembolso('apice', DATA, {
            tipo: 'lido',
            contexto: {
                ...CONTEXTO,
                nf: { estado: 'desconhecida', numero: null, motivo: 'pedido_cancelado_no_tiny' },
                cd: { valor: null, conferido: false, motivo: 'pedido_cancelado_no_tiny' },
                canceladoAntesDeFaturar: { porFraude: false, chargeback: null },
            },
        });
        expect(r).toMatchObject({ tipo: 'aplicado', data: { invoiceNumber: '0', originWarehouse: 'CD ES' }, naoConferidos: ['cd'] });
        const notas = r.tipo === 'aplicado' ? r.data.notes ?? '' : '';
        expect(notas.startsWith('Pedido pago e cancelado na Shopify antes do faturamento: sem NF de venda (NF 0) | [CD')).toBe(true);
        expect(notas.endsWith('| Obs')).toBe(true);
    });

    it('a NF e o CD do Data Mart entram no lugar dos que vieram; a NF que diverge vem para o log', () => {
        const r = aplicarConferenciaAoReembolso('apice', { ...DATA, invoiceNumber: '999' }, { tipo: 'lido', contexto: CONTEXTO });
        expect(r).toEqual({
            tipo: 'aplicado',
            data: { ...DATA, invoiceNumber: '10157987', originWarehouse: 'CD RJ' },
            nfDivergente: { digitada: '999', doDataMart: '10157987' },
            naoConferidos: [],
            semNf: false,
        });
    });

    it('o que não foi lido fica como veio, com a nota na frente das observações', () => {
        const r = aplicarConferenciaAoReembolso('apice', DATA, {
            tipo: 'lido',
            contexto: {
                ...CONTEXTO,
                nf: { estado: 'desconhecida', numero: null, motivo: 'sem_resposta' },
                cd: { valor: null, conferido: false, motivo: 'sem_resposta' },
            },
        });
        expect(r).toMatchObject({
            tipo: 'aplicado',
            data: { invoiceNumber: '10157987', originWarehouse: 'CD ES', notes: '[CD/NF NÃO CONFERIDOS: DATA MART SEM RESPOSTA] | Obs' },
            naoConferidos: ['nf', 'cd'],
        });
    });

    it('a NF emitida que ainda não chegou ao Data Mart não recusa: vale a NF que veio, o CD do Data Mart, e a nota diz por quê', () => {
        const r = aplicarConferenciaAoReembolso('apice', { ...DATA, invoiceNumber: '183916' }, {
            tipo: 'lido', contexto: { ...CONTEXTO, pedido: 'SH1832330AP', nf: { estado: 'desconhecida', numero: null, motivo: 'nf_fora_do_data_mart' } },
        });
        expect(r).toEqual({
            tipo: 'aplicado',
            data: { ...DATA, invoiceNumber: '183916', originWarehouse: 'CD RJ', notes: '[NF NÃO CONFERIDA: AINDA FORA DO DATA MART] | Obs' },
            nfDivergente: null,
            naoConferidos: ['nf'],
            semNf: false,
        });
    });

    it('só o pedido cancelado no Tiny: vale a NF e o CD que vieram, e a nota diz por quê', () => {
        const r = aplicarConferenciaAoReembolso('apice', DATA, {
            tipo: 'lido',
            contexto: {
                ...CONTEXTO,
                nf: { estado: 'desconhecida', numero: null, motivo: 'pedido_cancelado_no_tiny' },
                cd: { valor: null, conferido: false, motivo: 'pedido_cancelado_no_tiny' },
            },
        });
        expect(r).toMatchObject({
            tipo: 'aplicado',
            data: { invoiceNumber: '10157987', originWarehouse: 'CD ES', notes: '[CD/NF NÃO CONFERIDOS: PEDIDO CANCELADO NO TINY] | Obs' },
            naoConferidos: ['nf', 'cd'],
        });
    });

    it('a nota vai sozinha quando não há observações', () => {
        const r = aplicarConferenciaAoReembolso('apice', { ...DATA, notes: null }, {
            tipo: 'lido', contexto: { ...CONTEXTO, nf: { estado: 'desconhecida', numero: null, motivo: 'nf_fora_do_data_mart' } },
        });
        expect(r.tipo === 'aplicado' && r.data.notes).toBe('[NF NÃO CONFERIDA: AINDA FORA DO DATA MART]');
    });
});

describe('chavePixDoReembolso', () => {
    it('vazia: passa sem chave quando não é obrigatória, e é recusada quando é', () => {
        for (const pixKey of [undefined, null, '', '   ']) {
            expect(chavePixDoReembolso({ pixKey }, false)).toEqual({ ok: true, chave: null });
            expect(chavePixDoReembolso({ pixKey }, true)).toEqual({
                ok: false, erro: 'Informe a chave Pix da cliente: o reembolso desta marca é pago por Pix.',
            });
        }
    });

    it('com o tipo informado e a chave válida para ele: grava a normalizada', () => {
        expect(chavePixDoReembolso({ pixKey: '529.982.247-25', pixKeyType: 'cpf' }, true)).toEqual({ ok: true, chave: '52998224725' });
        expect(chavePixDoReembolso({ pixKey: '(11) 98765-4321', pixKeyType: 'celular' }, true)).toEqual({ ok: true, chave: '+5511987654321' });
        expect(chavePixDoReembolso({ pixKey: 'Cliente@Exemplo.com', pixKeyType: 'email' }, false)).toEqual({ ok: true, chave: 'cliente@exemplo.com' });
    });

    it('aceita qualquer texto, como veio (com trim): sem tipo, tipo desconhecido ou chave fora do formato', () => {
        // Antes (ADR-018) isto era normalizado por inferência ou recusado. Desde 16/11/2026 a Central manda o texto da
        // agente, sem tipo, e nada é recusado por formato.
        expect(chavePixDoReembolso({ pixKey: '  529.982.247-25 ' }, true)).toEqual({ ok: true, chave: '529.982.247-25' });
        expect(chavePixDoReembolso({ pixKey: 'Cliente@Exemplo.com' }, false)).toEqual({ ok: true, chave: 'Cliente@Exemplo.com' });
        expect(chavePixDoReembolso({ pixKey: 'a chave da Ana, cel final 99', pixKeyType: null }, false)).toEqual({ ok: true, chave: 'a chave da Ana, cel final 99' });
        expect(chavePixDoReembolso({ pixKey: '529.982.247-25', pixKeyType: 'tipo-que-nao-existe' }, true)).toEqual({ ok: true, chave: '529.982.247-25' });
        // CPF com dígito errado, mesmo com o tipo: grava como veio.
        expect(chavePixDoReembolso({ pixKey: '52998224726', pixKeyType: 'cpf' }, false)).toEqual({ ok: true, chave: '52998224726' });
        expect(chavePixDoReembolso({ pixKey: ' 123 ', pixKeyType: 'email' }, true)).toEqual({ ok: true, chave: '123' });
    });
});
