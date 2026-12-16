import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// A linha que falhou guardada para o cron do lote (deste app, 2026-12-16; não existe no CX Hub da Vercel). Aqui, só o
// lado do `gravarNasPlanilhas`: o que vai à guarda, o que vai ao log e quando sai o aviso. A guarda do env.DB e a rodada
// que grava de novo têm testes próprios em `testes/linhasPendentes.test.ts`.

vi.mock('@shared/lib/alerts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/alerts')>()),
    sendAlert: vi.fn(),
}));

import { sendAlert } from '@shared/lib/alerts';
import type { SupportedBrand } from '@shared/lib/constants';
import { formatarCarimboSP } from '@shared/lib/format';
import { gravarNasPlanilhas, type GravarDeps, type LinhaDaSolicitacao } from '@shared/lib/sheets/gravarLinha';
import { COLUNAS_DO_CASO, __resetCasoNaPlanilha } from '@shared/lib/sheets/casoNaPlanilha';
import { __resetGoogleTokenCache } from '@shared/lib/sheets/googleAuth';
import { usarGuardaDasLinhas, type GuardaDasLinhas, type LinhaPendente } from '@shared/lib/sheets/linhaPendente';
import type { FluxoPlanilha, SheetCell } from '@shared/lib/sheets';
import { buildResendRow } from '@modules/reenvios/actions/buildResendRow';
import { RESEND_DATA } from '../helpers/resend-fixtures';
import { stubGoogleEnv } from '../helpers/google-sheets-mock';
import { cabecalhoDoLayout, instalarGoogleFalso } from '../helpers/google-sheets-falso';

const alerta = vi.mocked(sendAlert);

const ID = '6f1c0e2a-1111-4222-8333-444455556666';
const CRIADO_EM = new Date('2026-12-16T18:00:00.000Z');
const CARIMBO = formatarCarimboSP(CRIADO_EM);
const LINHA = buildResendRow('kokeshi', RESEND_DATA, CARIMBO);
const CABECALHO = cabecalhoDoLayout('reenvio', 'kokeshi', LINHA.length);
const PEDIDO = '220183';
const CONTEXTO = { numeroPedido: PEDIDO, idAtendimento: 'T-1', statusDaFila: 'enfileirado' as const };
const ID_REEMBOLSO = 'aaaaaaaa-1111-4222-8333-000000000001';
const ID_CANCELAMENTO = 'aaaaaaaa-1111-4222-8333-000000000002';
const SEM_PERMISSAO = { status: 403, json: { error: { message: 'sem permissão' } } };

const prazoFolgado = () => Date.now() + 10_000;
const semEspera: GravarDeps = { esperar: vi.fn(async () => {}) };

function linhaNoLayout(fluxo: FluxoPlanilha, marca: SupportedBrand): SheetCell[] {
    const { carimbo, pedido } = COLUNAS_DO_CASO[fluxo][marca];
    const linha: SheetCell[] = Array.from({ length: 10 }, () => null);
    linha[carimbo] = CARIMBO;
    linha[pedido] = PEDIDO;
    linha[linha.findIndex((celula) => celula === null)] = 'Cliente Teste';
    return linha;
}

const reenvio = (): LinhaDaSolicitacao => ({
    fluxo: 'reenvio', marca: 'kokeshi', linha: LINHA, idSolicitacao: ID, pedido: RESEND_DATA.numeroPedido, criadoEm: CRIADO_EM,
});
const reembolso = (): LinhaDaSolicitacao => ({
    fluxo: 'reembolso', marca: 'barbours', linha: linhaNoLayout('reembolso', 'barbours'), idSolicitacao: ID_REEMBOLSO, pedido: PEDIDO, criadoEm: CRIADO_EM,
});
const cancelamento = (): LinhaDaSolicitacao => ({
    fluxo: 'cancelamento', marca: 'barbours', linha: linhaNoLayout('cancelamento', 'barbours'), idSolicitacao: ID_CANCELAMENTO, pedido: PEDIDO, criadoEm: CRIADO_EM,
});

/** Uma guarda em memória, que guarda o que recebeu (ou lança, para o env.DB fora). */
function guardaFalsa(o: { lanca?: boolean } = {}) {
    const guardadas: LinhaPendente[] = [];
    const guardar = vi.fn(async (linhas: LinhaPendente[]) => {
        if (o.lanca) throw new Error('D1_ERROR: falha simulada');
        guardadas.push(...linhas);
    });
    const guarda: GuardaDasLinhas = { guardar, situacao: vi.fn(async () => []) };
    usarGuardaDasLinhas(guarda);
    return { guardadas, guardar };
}

const errosDoLog = () => vi.mocked(console.error).mock.calls.map((c) => String(c[0]));

describe('gravarNasPlanilhas com a guarda das linhas pendentes', () => {
    beforeEach(() => {
        __resetGoogleTokenCache();
        __resetCasoNaPlanilha();
        stubGoogleEnv();
        alerta.mockReset().mockResolvedValue(true);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        usarGuardaDasLinhas(null);
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('a linha que falhou vai à guarda inteira; o log leva só o motivo (sem a cliente), e o aviso fica para a rodada que desistir', async () => {
        const { guardadas } = guardaFalsa();
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reenvio()], CONTEXTO, prazoFolgado(), semEspera);

        expect(resultado).toEqual({ ok: false, motivo: expect.stringContaining('sem permissão'), linhasPendentes: true });
        expect(guardadas).toEqual([{ item: reenvio(), grupo: ID, contexto: CONTEXTO, motivo: expect.stringContaining('sem permissão') }]);
        const registro = errosDoLog().find((t) => t.includes('linha pendente'));
        expect(registro).toContain(ID);
        expect(registro).toContain('guardada para o cron do lote');
        expect(errosDoLog().join('\n')).not.toContain(JSON.stringify(LINHA));
        expect(errosDoLog().some((t) => t.includes('linha não gravada'))).toBe(false);
        expect(alerta).not.toHaveBeenCalled();
    });

    it('a linha gravada na hora não vai à guarda', async () => {
        const { guardar } = guardaFalsa();
        instalarGoogleFalso(CABECALHO);

        await expect(gravarNasPlanilhas([reenvio()], CONTEXTO, prazoFolgado(), semEspera)).resolves.toEqual({ ok: true });

        expect(guardar).not.toHaveBeenCalled();
    });

    it('a guarda que falha (env.DB fora, sem a chave) ⇒ o de antes: a linha inteira no log e o aviso na hora', async () => {
        guardaFalsa({ lanca: true });
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reenvio()], CONTEXTO, prazoFolgado(), semEspera);

        expect(resultado).toEqual({ ok: false, motivo: expect.stringContaining('sem permissão') });
        expect(errosDoLog().some((t) => t.includes('não foram guardadas para nova tentativa'))).toBe(true);
        expect(errosDoLog().find((t) => t.includes('linha não gravada'))).toContain(JSON.stringify(LINHA));
        expect(alerta).toHaveBeenCalledTimes(1);
        expect(alerta.mock.calls[0][0]).toMatchObject({ reason: 'SHEET_WRITE_FAILED', requestId: ID });
    });

    it('LINHAS_PENDENTES=off ⇒ a guarda nem é chamada, e vale o de antes', async () => {
        vi.stubEnv('LINHAS_PENDENTES', 'off');
        const { guardar } = guardaFalsa();
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reenvio()], CONTEXTO, prazoFolgado(), semEspera);

        expect(guardar).not.toHaveBeenCalled();
        expect(resultado).not.toHaveProperty('linhasPendentes');
        expect(errosDoLog().find((t) => t.includes('linha não gravada'))).toContain(JSON.stringify(LINHA));
        expect(alerta).toHaveBeenCalledTimes(1);
    });

    it('sem guarda registrada (a Vercel, os testes) ⇒ o de antes', async () => {
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reenvio()], CONTEXTO, prazoFolgado(), semEspera);

        expect(resultado).not.toHaveProperty('linhasPendentes');
        expect(alerta).toHaveBeenCalledTimes(1);
    });

    it('a fila que recusou o caso ⇒ a linha não é guardada (a resposta manda repetir, e ela viraria uma linha sem caso)', async () => {
        const { guardar } = guardaFalsa();
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reenvio()], { ...CONTEXTO, statusDaFila: 'recusado' }, prazoFolgado(), semEspera);

        expect(guardar).not.toHaveBeenCalled();
        expect(resultado).not.toHaveProperty('linhasPendentes');
        expect(alerta).toHaveBeenCalledTimes(1);
    });

    it('a fila incerta guarda (o caso pode estar na fila; a rodada confere antes de anexar)', async () => {
        const { guardadas } = guardaFalsa();
        instalarGoogleFalso(CABECALHO).appends.push(SEM_PERMISSAO);

        await gravarNasPlanilhas([reenvio()], { ...CONTEXTO, statusDaFila: 'incerto' }, prazoFolgado(), semEspera);

        expect(guardadas).toHaveLength(1);
        expect(guardadas[0].contexto.statusDaFila).toBe('incerto');
        expect(alerta).not.toHaveBeenCalled();
    });

    it('reembolso do bot com as duas linhas falhando: as duas vão à guarda com o grupo do id da resposta (o do reembolso)', async () => {
        const { guardadas } = guardaFalsa();
        const google = instalarGoogleFalso(cabecalhoDoLayout('reembolso', 'barbours'));
        google.appends.push(SEM_PERMISSAO, SEM_PERMISSAO);

        const resultado = await gravarNasPlanilhas([reembolso(), cancelamento()], CONTEXTO, prazoFolgado(), semEspera);

        expect(resultado).toMatchObject({ ok: false, linhasPendentes: true });
        expect(guardadas.map((l) => [l.item.fluxo, l.item.idSolicitacao, l.grupo])).toEqual([
            ['reembolso', ID_REEMBOLSO, ID_REEMBOLSO],
            ['cancelamento', ID_CANCELAMENTO, ID_REEMBOLSO],
        ]);
        expect(alerta).not.toHaveBeenCalled();
    });
});
