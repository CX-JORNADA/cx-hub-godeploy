import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Como em `processResend.test.ts`: o dedup, a entrega à fila, a planilha e a consulta do reenvio que o pedido já tem
// são substituídos. A troca do SKU tem testes próprios (`skuAtual.test.ts`): aqui, só o que o processResend faz com ela.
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
vi.mock('@modules/reenvios/actions/skuAtual', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@modules/reenvios/actions/skuAtual')>()),
    trocasDeSkuDoPedido: vi.fn(),
}));

import {
    enfileirarAtualizacao,
    enfileirarCasos,
    prazoDaFila,
    solicitacaoRecenteNoRegistro,
    tentativaSemExecucao,
} from '@shared/lib/fila';
import { gravarNasPlanilhas } from '@shared/lib/sheets/gravarLinha';
import { processResend, type ProcessResendInput } from '@modules/reenvios/actions/processResend';
import { buildCosmosResendBody } from '@modules/reenvios/actions/cosmosResend';
import {
    STATUS_ESPERANDO_SALDO,
    notaDaEspera,
    usarGuardaDaEspera,
    type GuardaDaEspera,
} from '@modules/reenvios/actions/esperaDeSaldo';
import { reenvioRecenteNoCosmos } from '@modules/reenvios/actions/reenvioRecenteNoCosmos';
import { trocasDeSkuDoPedido } from '@modules/reenvios/actions/skuAtual';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { stubRegistroEnv } from '../helpers/registro-env';

const buscar = vi.mocked(solicitacaoRecenteNoRegistro);
const enfileirar = vi.mocked(enfileirarCasos);
const atualizar = vi.mocked(enfileirarAtualizacao);
const planilhas = vi.mocked(gravarNasPlanilhas);
const recente = vi.mocked(reenvioRecenteNoCosmos);
const tentativa = vi.mocked(tentativaSemExecucao);
const trocas = vi.mocked(trocasDeSkuDoPedido);

const AGORA = new Date(Date.UTC(2026, 11, 15, 18, 0, 0));
const PRAZO_PADRAO = 1_900_000_000_000;
const COSMOS_URL = 'https://cosmos.test/api/v3';
const SEM_SALDO = { error: 'SKU sem saldo: KS03020 (CD-ES)' };
const SKU = 'KS03020 (CD-ES)';

const BASE: ProcessResendInput = {
    brand: 'kokeshi', data: RESEND_DATA, token: 'cosmos-token', agora: AGORA, idSolicitacao: 'req-1', esperaDeSaldo: true,
};

let cosmos: ReturnType<typeof vi.spyOn>;
let guarda: { guardar: ReturnType<typeof vi.fn>; desistir: ReturnType<typeof vi.fn> };

function cosmosResponde(status: number, corpo?: unknown) {
    cosmos.mockImplementation(async () => new Response(corpo === undefined ? null : JSON.stringify(corpo), { status }));
}

describe('processResend: a espera de saldo, a entrega completa e o SKU atual (2026-12-15)', () => {
    beforeEach(() => {
        buscar.mockReset().mockResolvedValue(null);
        enfileirar.mockReset().mockResolvedValue({ status: 'enfileirado' });
        atualizar.mockReset().mockResolvedValue({ status: 'enfileirado' });
        vi.mocked(prazoDaFila).mockReset().mockReturnValue(PRAZO_PADRAO);
        planilhas.mockReset().mockResolvedValue({ ok: true });
        recente.mockReset().mockResolvedValue({ tipo: 'nenhum' });
        tentativa.mockReset().mockResolvedValue(null);
        trocas.mockReset().mockResolvedValue([]);
        cosmos = vi.spyOn(global, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ id: 99 }), { status: 201 }));
        guarda = { guardar: vi.fn().mockResolvedValue(undefined), desistir: vi.fn().mockResolvedValue(undefined) };
        usarGuardaDaEspera(guarda as unknown as GuardaDaEspera);
        stubRegistroEnv();
        vi.stubEnv('COSMOS_API_URL', COSMOS_URL);
        vi.stubEnv('COSMOS_RESEND_SIMULADO', '');
        vi.stubEnv('ESPERA_DE_SALDO', '');
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        usarGuardaDaEspera(null);
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    describe('a espera de saldo', () => {
        it('sem saldo com o campo ⇒ WAITING_STOCK: guarda o corpo, caso Pendente com "CX Hub" e o motivo, linha esperando', async () => {
            cosmosResponde(422, SEM_SALDO);

            const { body, status } = await processResend(BASE);

            expect(status).toBe(200);
            expect(body).toEqual({
                code: 'WAITING_STOCK',
                message: `O SKU ${SKU} está sem saldo no Cosmos agora. O reenvio foi registrado como "${STATUS_ESPERANDO_SALDO}", e o CX `
                    + 'Hub tenta de novo sozinho 3 vezes em até 18 h (estoque novo leva até 12 h para chegar ao Cosmos). Não repita a solicitação.',
                sentToAPI: false,
                idSolicitacao: 'req-1',
                statusRegistrado: STATUS_ESPERANDO_SALDO,
            });
            expect(cosmos).toHaveBeenCalledTimes(1);
            expect(guarda.guardar).toHaveBeenCalledWith({
                idSolicitacao: 'req-1',
                marca: 'kokeshi',
                numeroPedido: '#SHOPIFY220183',
                cosmosId: '42',
                criadoEm: AGORA,
                corpo: buildCosmosResendBody(RESEND_DATA),
                sku: SKU,
                nota: notaDaEspera(SKU),
            }, AGORA.getTime());
            const [caso] = enfileirar.mock.calls[0][0];
            expect(caso.automacao).toBe(false);
            expect(caso.id_solicitacao).toBe('req-1');
            expect(atualizar).toHaveBeenCalledWith('req-1', {
                status_execucao: 'Pendente',
                responsavel_execucao: 'CX Hub',
                motivo_atraso: `${STATUS_ESPERANDO_SALDO}: ${SKU}`,
            }, PRAZO_PADRAO);
            const linha = planilhas.mock.calls[0][0][0];
            expect(linha.sobrescrever).toBe(false);
            expect(linha.linha).toContain(STATUS_ESPERANDO_SALDO);
            expect(linha.linha.some((celula) => String(celula).includes(notaDaEspera(SKU)))).toBe(true);
        });

        it('a nova tentativa da tela reescreve o mesmo caso e a mesma linha', async () => {
            tentativa.mockResolvedValue({ idSolicitacao: 'caso-1', criadoEm: new Date('2026-12-15T12:00:00Z') });
            cosmosResponde(422, SEM_SALDO);

            const { body } = await processResend({ ...BASE, registrarFalha: true, tentativaAnterior: 'caso-1' });

            expect(body).toMatchObject({ code: 'WAITING_STOCK', idSolicitacao: 'caso-1' });
            expect(guarda.guardar.mock.calls[0][0]).toMatchObject({ idSolicitacao: 'caso-1', criadoEm: new Date('2026-12-15T12:00:00Z') });
            expect(enfileirar).not.toHaveBeenCalled();
            expect(atualizar.mock.calls[0][0]).toBe('caso-1');
            expect(atualizar.mock.calls[0][1]).toMatchObject({ status_execucao: 'Pendente', responsavel_execucao: 'CX Hub' });
            expect(planilhas.mock.calls[0][0][0].sobrescrever).toBe(true);
        });

        it('sem o campo ⇒ o OUT_OF_STOCK sem registro de antes', async () => {
            cosmosResponde(422, SEM_SALDO);

            const { body } = await processResend({ ...BASE, esperaDeSaldo: undefined });

            expect(body).toMatchObject({ code: 'OUT_OF_STOCK', sentToAPI: false });
            expect(guarda.guardar).not.toHaveBeenCalled();
            expect(enfileirar).not.toHaveBeenCalled();
            expect(planilhas).not.toHaveBeenCalled();
        });

        it('com ESPERA_DE_SALDO=off ⇒ o campo é ignorado', async () => {
            vi.stubEnv('ESPERA_DE_SALDO', 'off');
            cosmosResponde(422, SEM_SALDO);

            expect((await processResend(BASE)).body.code).toBe('OUT_OF_STOCK');
            expect(guarda.guardar).not.toHaveBeenCalled();
        });

        it('sem a guarda do env.DB ⇒ OUT_OF_STOCK: um caso esperando sem o cron nunca sairia do lugar', async () => {
            usarGuardaDaEspera(null);
            cosmosResponde(422, SEM_SALDO);

            expect((await processResend(BASE)).body.code).toBe('OUT_OF_STOCK');
            expect(enfileirar).not.toHaveBeenCalled();
        });

        it('a guarda que falha ⇒ OUT_OF_STOCK, sem fila nem planilha', async () => {
            guarda.guardar.mockRejectedValue(new Error('D1 fora'));
            cosmosResponde(422, SEM_SALDO);

            expect((await processResend(BASE)).body.code).toBe('OUT_OF_STOCK');
            expect(enfileirar).not.toHaveBeenCalled();
            expect(planilhas).not.toHaveBeenCalled();
        });

        it('a fila que recusa ⇒ desiste da espera e responde OUT_OF_STOCK, sem planilha', async () => {
            enfileirar.mockResolvedValue({ status: 'recusado', motivo: 'a fila respondeu HTTP 400' });
            cosmosResponde(422, SEM_SALDO);

            expect((await processResend(BASE)).body.code).toBe('OUT_OF_STOCK');
            expect(guarda.desistir).toHaveBeenCalledWith('req-1');
            expect(planilhas).not.toHaveBeenCalled();
        });

        it('o reenvio já travado sem saldo ⇒ WAITING_STOCK sem POST e sem registro (o Cosmos o tenta de novo)', async () => {
            recente.mockResolvedValue({
                tipo: 'travado',
                externalId: 'SH220183KS-R-1',
                criadoEm: '2026-12-11T19:10:00-03:00',
                motivo: { curto: 'sem saldo no CD: KS03020 (CD-ES)', texto: 'SKU sem saldo: KS03020 (CD-ES)', semSaldo: true },
            });

            const { body } = await processResend(BASE);

            expect(body.code).toBe('WAITING_STOCK');
            expect(body).not.toHaveProperty('idSolicitacao');
            expect(body.message).toContain('SH220183KS-R-1');
            expect(cosmos).not.toHaveBeenCalled();
            expect(guarda.guardar).not.toHaveBeenCalled();
            expect(enfileirar).not.toHaveBeenCalled();
        });

        it('outra recusa do Cosmos não espera: API_ERROR de sempre', async () => {
            cosmosResponde(422, { error: 'Transportadora inválida' });

            expect((await processResend(BASE)).body.code).toBe('API_ERROR');
            expect(guarda.guardar).not.toHaveBeenCalled();
        });

        it('no modo de teste, nada espera nem chama o Cosmos', async () => {
            cosmosResponde(422, SEM_SALDO);

            expect((await processResend({ ...BASE, testMode: true })).body.code).toBe('SUCCESS_TEST_MODE');
            expect(cosmos).not.toHaveBeenCalled();
            expect(guarda.guardar).not.toHaveBeenCalled();
        });
    });

    describe('a entrega completa antes do POST', () => {
        it('sem telefone ⇒ API_ERROR sem chamar o Cosmos (o ERP recusaria o reenvio)', async () => {
            const { body } = await processResend({ ...BASE, data: { ...RESEND_DATA, telefoneCliente: '' } });

            expect(body).toEqual({
                code: 'API_ERROR',
                message: 'Falta o telefone da cliente (com DDD): o Cosmos criaria o reenvio, mas o ERP dele o recusaria sem isso '
                    + '(ficaria travado, sem NF). Preencha e envie de novo. Nenhum reenvio foi criado.',
                sentToAPI: false,
            });
            expect(cosmos).not.toHaveBeenCalled();
            expect(enfileirar).not.toHaveBeenCalled();
        });

        it('sem CEP ⇒ API_ERROR sem chamar o Cosmos', async () => {
            const data = { ...RESEND_DATA, apiData: { ...RESEND_DATA.apiData!, shippingAddress: { ...RESEND_DATA.apiData!.shippingAddress, postal_code: '' } } };

            expect((await processResend({ ...BASE, data })).body.message).toContain('Falta o CEP de entrega');
            expect(cosmos).not.toHaveBeenCalled();
        });
    });

    describe('o SKU atual', () => {
        it('o produto do SKU antigo vai ao Cosmos como o do atual, e o caso leva a nota e o SKU novo', async () => {
            trocas.mockResolvedValue([{ de: 'PROD_REEN', para: 'KS03044', deIds: [7], paraId: 70 }]);

            const { body } = await processResend(BASE);

            expect(body.code).toBe('SUCCESS');
            const enviado = JSON.parse(String((cosmos.mock.calls[0][1] as RequestInit).body));
            expect(enviado.order.products).toEqual([{ id: 70, quantity: 2, unit_price: '49.90' }]);
            const [caso] = enfileirar.mock.calls[0][0];
            expect(JSON.stringify(caso)).toContain('KS03044');
            expect(JSON.stringify(caso)).toContain('SKU antigo trocado pelo atual');
            expect(trocas).toHaveBeenCalledWith('kokeshi', '#SHOPIFY220183', 'cosmos-token', expect.any(Number));
        });

        it('a troca que não é do reenvio (outro produto) não muda nada', async () => {
            trocas.mockResolvedValue([{ de: 'KS03009', para: 'KS03044', deIds: [8], paraId: 70 }]);

            await processResend(BASE);

            const enviado = JSON.parse(String((cosmos.mock.calls[0][1] as RequestInit).body));
            expect(enviado.order.products).toEqual([{ id: 7, quantity: 2, unit_price: '49.90' }]);
        });

        it('sem automação, nem procura', async () => {
            await processResend({ ...BASE, data: { ...RESEND_DATA, automacao: '' } });

            expect(trocas).not.toHaveBeenCalled();
        });
    });
});
