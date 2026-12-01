// O dedup com o Data Mart fora (decisão de 2026-12-01): a raw falha com MetabaseError e vale só a fila, com a janela
// 30 min maior. A gestão do reembolso continua recusando. Pedidos fictícios.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  casoNoRegistro,
  reembolsoMaisRecenteNoRegistro,
  solicitacaoRecenteNoRegistro,
  type EstadoDeps,
} from "../cxhub/shared/lib/fila/estado";
import { tentativaSemExecucao } from "../cxhub/shared/lib/fila/semExecucao";
import type { AtualizacaoNaFila, CasoNaFila } from "../cxhub/shared/lib/fila/types";
import { MetabaseError } from "../cxhub/shared/lib/metabase/index";

const AGORA = Date.parse("2026-12-01T18:00:00Z");
const PEDIDO = "SH220183LC";

const naFila = (sobre: Partial<CasoNaFila> = {}): CasoNaFila => ({
  idSolicitacao: "fila-1",
  tipo: "REEMBOLSO",
  marca: "lescent",
  numeroPedido: PEDIDO,
  criadoEm: "2026-12-01T17:00:00.000Z",
  responsavel: "Ana",
  situacao: "gravado",
  ...sobre,
});

const atualizacao = (sobre: Partial<AtualizacaoNaFila> = {}): AtualizacaoNaFila => ({
  idAtualizacao: "a-1",
  idSolicitacao: "fila-1",
  atualizadoEm: "2026-12-01T17:05:00.000Z",
  campos: { status_execucao: "Cancelado", responsavel_execucao: "Bia" },
  situacao: "gravado",
  ...sobre,
});

const foraDoAr = () => new MetabaseError(0, "Metabase não respondeu em 5s");

function deps(sobre: Partial<EstadoDeps> = {}): EstadoDeps {
  return {
    solicitacaoRecenteNaRaw: vi.fn(async () => { throw foraDoAr(); }),
    reembolsoMaisRecenteNaRaw: vi.fn(async () => { throw foraDoAr(); }),
    casoPorIdNaRaw: vi.fn(async () => { throw foraDoAr(); }),
    casosDoPedidoNaFila: vi.fn(async () => []),
    casoNaFila: vi.fn(async () => null),
    atualizacoesNaFila: vi.fn(async () => []),
    agora: () => AGORA,
    ...sobre,
  };
}

let aviso: ReturnType<typeof vi.spyOn>;
let erro: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
  erro = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("dedup com o Data Mart fora", () => {
  it("o caso da fila barra, e o log diz que valeu só a fila", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: vi.fn(async () => [naFila()]),
    }))).resolves.toMatchObject({ idSolicitacao: "fila-1", responsavel: "Ana" });
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("dedup de REEMBOLSO lescent: a raw não respondeu"));
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("vale só a fila"));
  });

  it("sem nada na fila, libera o pedido", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps())).resolves.toBeNull();
  });

  it("um cancelamento na fila libera o pedido", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: vi.fn(async () => [naFila()]),
      atualizacoesNaFila: vi.fn(async () => [atualizacao()]),
    }))).resolves.toBeNull();
  });

  it("a janela da fila cresce 30 min só com a raw fora", async () => {
    const ha24h20 = vi.fn(async () => [naFila({ criadoEm: "2026-11-30T17:40:00.000Z" })]);
    // Com a raw de pé, as 24 h da fila valem como sempre (o caso, já na raw, é ela que acha).
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: ha24h20,
      solicitacaoRecenteNaRaw: vi.fn(async () => null),
    }))).resolves.toBeNull();
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({ casosDoPedidoNaFila: ha24h20 })))
      .resolves.toMatchObject({ idSolicitacao: "fila-1" });
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: vi.fn(async () => [naFila({ criadoEm: "2026-11-30T17:20:00.000Z" })]),
    }))).resolves.toBeNull();
  });

  it("o recusado pela DAG continua não contando", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: vi.fn(async () => [naFila({ situacao: "recusado" })]),
    }))).resolves.toBeNull();
  });

  it("a falha que não passa sozinha (chave, SQL) também cai na fila, mas vai ao log como erro", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      solicitacaoRecenteNaRaw: vi.fn(async () => { throw new MetabaseError(401, "Metabase HTTP 401: chave recusada"); }),
      casosDoPedidoNaFila: vi.fn(async () => [naFila()]),
    }))).resolves.toMatchObject({ idSolicitacao: "fila-1" });
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("Metabase HTTP 401"));
    expect(aviso).not.toHaveBeenCalled();
  });

  it("erro que não é do Metabase sobe", async () => {
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      solicitacaoRecenteNaRaw: vi.fn(async () => { throw new TypeError("linha sem coluna"); }),
    }))).rejects.toThrow("linha sem coluna");
  });

  it("a fila fora continua recusando, com ou sem a raw", async () => {
    const filaFora = vi.fn(async () => { throw new Error("fila fora"); });
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({ casosDoPedidoNaFila: filaFora })))
      .rejects.toThrow("fila fora");
    await expect(solicitacaoRecenteNoRegistro("REEMBOLSO", "lescent", PEDIDO, deps({
      casosDoPedidoNaFila: filaFora,
      solicitacaoRecenteNaRaw: vi.fn(async () => null),
    }))).rejects.toThrow("fila fora");
  });
});

describe("a nova tentativa de um caso sem execução, com o Data Mart fora", () => {
  const semExecucao = (): Partial<EstadoDeps> => ({
    casoNaFila: vi.fn(async () => naFila({ idSolicitacao: "tent-1" })),
    atualizacoesNaFila: vi.fn(async () => [
      atualizacao({ idSolicitacao: "tent-1", campos: { status_execucao: "Cancelado", responsavel_execucao: "CX Hub" } }),
    ]),
  });

  it("a fila valida a tentativa: o caso e a atualização que o marca estão nela", async () => {
    await expect(tentativaSemExecucao("tent-1", "REEMBOLSO", "lescent", PEDIDO, deps(semExecucao()))).resolves.toEqual({
      idSolicitacao: "tent-1",
      criadoEm: new Date("2026-12-01T17:00:00.000Z"),
    });
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("caso tent-1: a raw não respondeu"));
  });

  it("o caso que a fila não tem segue como solicitação nova", async () => {
    await expect(tentativaSemExecucao("tent-1", "REEMBOLSO", "lescent", PEDIDO, deps())).resolves.toBeNull();
  });
});

describe("a gestão do reembolso não usa a fila sozinha", () => {
  it("casoNoRegistro sem a opção e reembolsoMaisRecenteNoRegistro deixam o erro do Metabase subir", async () => {
    const d = deps({ casoNaFila: vi.fn(async () => naFila()), casosDoPedidoNaFila: vi.fn(async () => [naFila()]) });
    await expect(casoNoRegistro("fila-1", d)).rejects.toBeInstanceOf(MetabaseError);
    await expect(reembolsoMaisRecenteNoRegistro("lescent", PEDIDO, d)).rejects.toBeInstanceOf(MetabaseError);
  });
});
