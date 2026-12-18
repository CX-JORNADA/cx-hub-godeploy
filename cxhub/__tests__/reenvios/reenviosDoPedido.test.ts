import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    LIMITE_DO_HISTORICO,
    mensagemDoPedido,
    solicitacoesDoPedido,
    sqlDoHistorico,
    type DepsDoPedido,
    type SolicitacoesDoPedido,
} from '@modules/reenvios/actions/reenviosDoPedido';
import { MetabaseError } from '@shared/lib/metabase/index';
import type { SolicitacaoListada } from '@shared/lib/solicitacoes/types';

/**
 * As solicitações do pedido (`GET /api/reenvio/existente`): o bloqueio é o mesmo do dedup do POST, o registro do CX Hub
 * e o histórico da gold vêm juntos, e só o histórico pode faltar. O tipo (reenvio ou reembolso, 2026-12-18) vai às três
 * leituras. Pedidos e nomes fictícios.
 */

function doRegistro(extra: Partial<SolicitacaoListada> = {}): SolicitacaoListada {
    return {
        idSolicitacao: 'caso-1',
        tipo: 'REENVIO',
        marca: 'apice',
        numeroPedido: 'SH1607929AP',
        dataSolicitacao: '2026-11-20T10:00:00',
        criadoEm: '2026-11-20T13:00:00.000Z',
        naPlanilha: null,
        situacaoNaFila: null,
        valor: null,
        motivo: 'Extravio',
        statusExecucao: null,
        responsavel: 'Ana',
        maisRecenteDoPedido: true,
        ...extra,
    };
}

function pagina(solicitacoes: SolicitacaoListada[], numero = 1, totalPaginas = 1) {
    return { solicitacoes, paginacao: { pagina: numero, porPagina: 20, total: solicitacoes.length, totalPaginas } };
}

function deps(extra: Partial<DepsDoPedido> = {}) {
    const d: DepsDoPedido = {
        solicitacaoRecente: vi.fn(async () => null),
        listarRegistro: vi.fn(async () => pagina([])),
        consultar: vi.fn(async () => [] as unknown[][]),
        ...extra,
    };
    return d;
}

beforeEach(() => {
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('solicitacoesDoPedido', () => {
    it('junta o registro e o histórico, o mais recente primeiro, e o bloqueio vem do dedup', async () => {
        const d = deps({
            solicitacaoRecente: vi.fn(async () => ({
                idSolicitacao: 'caso-2', pedido: 'SH1607929AP', responsavel: 'Bia', solicitadoEm: '2026-11-24T13:02:00Z',
            })),
            listarRegistro: vi.fn(async () => pagina([
                doRegistro({ idSolicitacao: 'caso-2', dataSolicitacao: '2026-11-24T10:02:00', situacaoNaFila: 'pendente', responsavel: 'Bia' }),
                doRegistro({ idSolicitacao: 'caso-1', statusExecucao: 'Cancelado' }),
            ])),
            consultar: vi.fn(async () => [
                ['fonte_historico_reenvio|99', '1607929', '2026-03-02T09:15:00', 'Avaria', 'Realizado', 'Carla'],
            ]),
        });

        const r = await solicitacoesDoPedido('REENVIO', 'apice', 'SH1607929AP', d);

        expect(r.tipo).toBe('REENVIO');
        expect(r.bloqueiaNovo).toBe(true);
        expect(r.bloqueadoPor).toEqual({ idSolicitacao: 'caso-2', responsavel: 'Bia', solicitadoEm: '2026-11-24T13:02:00Z' });
        expect(r.historicoLido).toBe(true);
        expect(r.solicitacoes.map((x) => [x.fonte, x.id, x.situacaoNaFila])).toEqual([
            ['cxhub', 'caso-2', 'pendente'],
            ['cxhub', 'caso-1', null],
            ['historico', 'fonte_historico_reenvio|99', null],
        ]);
        expect(r.solicitacoes[2]).toEqual({
            fonte: 'historico', id: 'fonte_historico_reenvio|99', numeroPedido: '1607929', dataSolicitacao: '2026-03-02T09:15:00',
            motivo: 'Avaria', statusExecucao: 'Realizado', responsavel: 'Carla', situacaoNaFila: null,
        });
        expect(d.solicitacaoRecente).toHaveBeenCalledWith('REENVIO', 'apice', 'SH1607929AP');
        expect(d.listarRegistro).toHaveBeenCalledWith({ tipo: 'REENVIO', marca: 'apice', pedido: 'SH1607929AP' }, 1);
        expect(vi.mocked(d.consultar).mock.calls[0][0]).toContain("tipo = 'REENVIO'");
    });

    it('no reembolso, o tipo vai às três leituras: o dedup, o registro e o histórico', async () => {
        const d = deps({
            solicitacaoRecente: vi.fn(async () => ({
                idSolicitacao: 'reemb-2', pedido: 'SH716185LC', responsavel: 'Bia', solicitadoEm: '2026-12-18T12:00:00Z',
            })),
            listarRegistro: vi.fn(async () => pagina([
                doRegistro({ idSolicitacao: 'reemb-2', tipo: 'REEMBOLSO', marca: 'lescent', numeroPedido: 'SH716185LC',
                    dataSolicitacao: '2026-12-18T09:00:00', situacaoNaFila: 'pendente', responsavel: 'Bia' }),
                doRegistro({ idSolicitacao: 'reemb-1', tipo: 'REEMBOLSO', marca: 'lescent', numeroPedido: 'SH716185LC',
                    statusExecucao: 'Realizado' }),
            ])),
            consultar: vi.fn(async () => [
                ['fonte_lescent_reembolso|7', '716185', '2026-05-10T11:00:00', 'Desistência', 'Enviado financeiro', 'Carla'],
            ]),
        });

        const r = await solicitacoesDoPedido('REEMBOLSO', 'lescent', 'SH716185LC', d);

        expect(r).toMatchObject({ tipo: 'REEMBOLSO', bloqueiaNovo: true, bloqueadoPor: { idSolicitacao: 'reemb-2' }, historicoLido: true });
        expect(r.solicitacoes.map((x) => [x.fonte, x.id, x.statusExecucao])).toEqual([
            ['cxhub', 'reemb-2', null],
            ['cxhub', 'reemb-1', 'Realizado'],
            ['historico', 'fonte_lescent_reembolso|7', 'Enviado financeiro'],
        ]);
        expect(d.solicitacaoRecente).toHaveBeenCalledWith('REEMBOLSO', 'lescent', 'SH716185LC');
        expect(d.listarRegistro).toHaveBeenCalledWith({ tipo: 'REEMBOLSO', marca: 'lescent', pedido: 'SH716185LC' }, 1);
        const sql = vi.mocked(d.consultar).mock.calls[0][0];
        expect(sql).toContain("tipo = 'REEMBOLSO'");
        expect(sql).not.toContain("'REENVIO'");
    });

    it('o caso que a DAG recusou fica de fora, como no dedup: ele nunca virou reenvio', async () => {
        const d = deps({
            listarRegistro: vi.fn(async () => pagina([
                doRegistro({ idSolicitacao: 'recusado', situacaoNaFila: 'recusado' }),
                doRegistro({ idSolicitacao: 'no-lote', situacaoNaFila: 'enviado' }),
            ])),
        });

        const r = await solicitacoesDoPedido('REENVIO', 'apice', '1607929', d);

        expect(r.solicitacoes.map((x) => [x.id, x.situacaoNaFila])).toEqual([['no-lote', 'enviado']]);
        expect(r.bloqueiaNovo).toBe(false);
        expect(r.bloqueadoPor).toBeNull();
    });

    it('lê as páginas seguintes do registro até a última, e no máximo 5', async () => {
        const listar = vi.fn(async (_filtro: unknown, numero?: number) =>
            pagina([doRegistro({ idSolicitacao: `p${numero}` })], numero, 9));
        const r = await solicitacoesDoPedido('REENVIO', 'lescent', 'SH716185LC', deps({ listarRegistro: listar }));

        expect(listar.mock.calls.map(([, numero]) => numero)).toEqual([1, 2, 3, 4, 5]);
        expect(r.solicitacoes).toHaveLength(5);
    });

    it('a gold que não responde não derruba a resposta: historicoLido false e só o registro', async () => {
        const d = deps({
            listarRegistro: vi.fn(async () => pagina([doRegistro()])),
            consultar: vi.fn(async () => { throw new MetabaseError(0, 'timeout'); }),
        });

        const r = await solicitacoesDoPedido('REENVIO', 'apice', '1607929', d);

        expect(r.historicoLido).toBe(false);
        expect(r.solicitacoes.map((x) => x.id)).toEqual(['caso-1']);
        expect(mensagemDoPedido(r)).toContain('O histórico de antes do CX Hub (a gold) não respondeu');
    });

    it('o bloqueio ou o registro que falham sobem: sem eles a resposta não diz o que promete', async () => {
        const erro = new MetabaseError(500, 'falhou');
        await expect(solicitacoesDoPedido('REENVIO', 'apice', '1607929', deps({ solicitacaoRecente: vi.fn(async () => { throw erro; }) })))
            .rejects.toBe(erro);
        await expect(solicitacoesDoPedido('REEMBOLSO', 'apice', '1607929', deps({ listarRegistro: vi.fn(async () => { throw erro; }) })))
            .rejects.toBe(erro);
    });

    it('linha do histórico sem chave ou sem data fica de fora', async () => {
        const d = deps({
            consultar: vi.fn(async () => [
                [null, '1607929', '2026-03-02T09:15:00', null, null, null],
                ['fonte_x|1', '1607929', null, null, null, null],
                ['fonte_x|2', '1607929', '2026-03-01T08:00:00', ' ', '', null],
            ]),
        });

        const r = await solicitacoesDoPedido('REENVIO', 'apice', '1607929', d);

        expect(r.solicitacoes).toEqual([expect.objectContaining({ id: 'fonte_x|2', motivo: null, statusExecucao: null, responsavel: null })]);
    });
});

describe('sqlDoHistorico', () => {
    it('procura pelo tipo, pela sigla da marca e pelos dígitos do pedido, só fora do CX Hub, com limite', () => {
        const sql = sqlDoHistorico('REENVIO', 'denavita', '#SH1607929DN');

        expect(sql).toContain('from gold.fct_reenvio_reembolso_gobeaute');
        expect(sql).toContain("tipo = 'REENVIO'");
        // A Denavita é DV na base, embora o sufixo do pedido seja DN.
        expect(sql).toContain("sigla = 'DV'");
        expect(sql).toContain("chave_unica not like 'cxhub|%'");
        expect(sql).toContain("(regexp_replace(coalesce(numero_pedido, ''), '[^0-9]', '', 'g') = '1607929' and not (coalesce(numero_pedido, '') ~* 'GC[0-9]'))");
        expect(sql).toContain(`limit ${LIMITE_DO_HISTORICO}`);
        // Sem `?`: o JDBC do Metabase o leria como parâmetro.
        expect(sql).not.toContain('?');
    });

    it('no reembolso, só muda o tipo', () => {
        const reenvio = sqlDoHistorico('REENVIO', 'kokeshi', 'SH716185KS');
        const reembolso = sqlDoHistorico('REEMBOLSO', 'kokeshi', 'SH716185KS');

        expect(reembolso).toContain("tipo = 'REEMBOLSO'");
        expect(reembolso.replace("tipo = 'REEMBOLSO'", "tipo = 'REENVIO'")).toBe(reenvio);
    });
});

describe('mensagemDoPedido', () => {
    const base: SolicitacoesDoPedido = { tipo: 'REENVIO', bloqueiaNovo: false, bloqueadoPor: null, solicitacoes: [], historicoLido: true };
    const umaLinha = [{
        fonte: 'historico' as const, id: 'x', numeroPedido: '1', dataSolicitacao: '2026-03-01T08:00:00',
        motivo: null, statusExecucao: 'Realizado', responsavel: null, situacaoNaFila: null,
    }];
    const bloqueadoPor = { idSolicitacao: 'caso-2', responsavel: 'Bia', solicitadoEm: '2026-11-24T13:02:00Z' };

    it('sem nenhum reenvio', () => {
        expect(mensagemDoPedido(base)).toBe('Nenhum reenvio registrado para o pedido.');
    });

    it('com reenvios que não barram um novo', () => {
        expect(mensagemDoPedido({ ...base, solicitacoes: umaLinha })).toBe(
            'O pedido tem 1 reenvio registrado, e nenhum barra um novo: só barra o reenvio das últimas 24 h que não foi cancelado.');
        expect(mensagemDoPedido({ ...base, solicitacoes: [...umaLinha, { ...umaLinha[0], id: 'y' }] })).toBe(
            'O pedido tem 2 reenvios registrados, e nenhum barra um novo: só barra o reenvio das últimas 24 h que não foi cancelado.');
    });

    it('com o bloqueio: quem e quando, em hora de São Paulo; sem responsável, só quando', () => {
        expect(mensagemDoPedido({ ...base, bloqueiaNovo: true, bloqueadoPor })).toBe(
            'Um reenvio novo seria barrado: já existe um reenvio para o pedido feito por Bia em 24/11/2026 10:02:00.');
        expect(mensagemDoPedido({ ...base, bloqueiaNovo: true, bloqueadoPor: { ...bloqueadoPor, responsavel: null } })).toBe(
            'Um reenvio novo seria barrado: já existe um reenvio para o pedido em 24/11/2026 10:02:00.');
    });

    it('no reembolso, as mesmas frases falam do reembolso', () => {
        const reembolso: SolicitacoesDoPedido = { ...base, tipo: 'REEMBOLSO' };
        expect(mensagemDoPedido(reembolso)).toBe('Nenhum reembolso registrado para o pedido.');
        expect(mensagemDoPedido({ ...reembolso, solicitacoes: [...umaLinha, { ...umaLinha[0], id: 'y' }] })).toBe(
            'O pedido tem 2 reembolsos registrados, e nenhum barra um novo: só barra o reembolso das últimas 24 h que não foi cancelado.');
        expect(mensagemDoPedido({ ...reembolso, bloqueiaNovo: true, bloqueadoPor })).toBe(
            'Um reembolso novo seria barrado: já existe um reembolso para o pedido feito por Bia em 24/11/2026 10:02:00.');
        expect(mensagemDoPedido({ ...reembolso, historicoLido: false })).toBe('Nenhum reembolso registrado para o pedido. '
            + 'O histórico de antes do CX Hub (a gold) não respondeu: a lista tem só o registro do CX Hub.');
    });
});
