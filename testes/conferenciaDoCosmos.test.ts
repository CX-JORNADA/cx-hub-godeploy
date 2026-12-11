// O "a conferir" que o cron resolve no Cosmos (api/conferenciaDoCosmos.ts, 2026-12-07): quais casos a fila devolve, o que
// cada resposta do Cosmos faz com a linha e com o caso, e quais células da linha mudam. O Cosmos, a planilha e a entrega
// à fila são falsos; o env.DB é o SQLite em memória, com os casos gravados pela própria fila.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  casosACConferir,
  celulasResolvidas,
  conferirACConferir,
  dependenciasDaConferencia,
  ESPERA_ANTES_DE_DESISTIR_MS,
  type DepsDaConferencia,
} from "../api/conferenciaDoCosmos";
import { buildResendRow, colunasDaAutomacao } from "../cxhub/modules/reenvios/actions/buildResendRow";
import { A_CONFERIR_NO_COSMOS } from "../cxhub/modules/reenvios/actions/processResend";
import type { ResendSubmissionData } from "../cxhub/modules/reenvios/types";
import { notaDoSemExecucao } from "../cxhub/shared/lib/fila/index";
import { atualizacao, caso, criarAmbiente, type Ambiente } from "./ambiente";

const CRIADO_EM = "2026-11-04T12:00:00.000Z";
const MARCADO_EM = "2026-11-04T12:00:20.000Z";
const AGORA = Date.parse(MARCADO_EM) + 10 * 60_000;
const A_CONFERIR = { status_execucao: "Pendente", responsavel_execucao: "CX Hub" };

async function gravar(a: Ambiente, sobre: Record<string, unknown>, ...execucoes: Array<{ em: string; campos: Record<string, unknown> }>) {
  const c = caso({ tipo: "REENVIO", marca: "kokeshi", numero_pedido: "SH1753209KS", criado_em: CRIADO_EM, ...sobre });
  expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
  for (const e of execucoes) {
    const u = atualizacao(c.id_solicitacao, { atualizado_em: e.em, campos: e.campos });
    expect((await a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [u] })).status).toBe(200);
  }
  return c.id_solicitacao;
}

function deps(a: Ambiente, sobre: Partial<DepsDaConferencia> = {}): DepsDaConferencia {
  return {
    db: a.deps.db,
    agora: () => AGORA,
    tokenDoCosmos: vi.fn(async () => "token-de-servico"),
    procurar: vi.fn(async () => ({ tipo: "nenhum" as const })),
    reescreverLinha: vi.fn(async () => "reescrita" as const),
    enfileirar: vi.fn(async () => ({ status: "enfileirado" as const })),
    ...sobre,
  };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("os casos a conferir", () => {
  it("só o reenvio cuja execução atual é Pendente com o CX Hub, de uma marca com Cosmos, dos últimos 7 dias", async () => {
    const a = await criarAmbiente();
    const aConferir = await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    await gravar(a, {}, { em: MARCADO_EM, campos: { status_execucao: "Cancelado", responsavel_execucao: "CX Hub" } });
    // Refeito pela Central depois: a execução atual é a da nova tentativa.
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR }, { em: "2026-11-04T12:30:00.000Z", campos: { status_execucao: "Pendente", responsavel_execucao: "Automação" } });
    // Uma atualização sem status (uma edição) não muda a execução.
    const editado = await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR }, { em: "2026-11-04T12:40:00.000Z", campos: { cod_nfd: "123" } });
    await gravar(a, { tipo: "REEMBOLSO" }, { em: MARCADO_EM, campos: A_CONFERIR });
    await gravar(a, { marca: "apice", numero_pedido: "SH1840791AP" }, { em: MARCADO_EM, campos: A_CONFERIR });
    await gravar(a, { criado_em: "2026-10-20T12:00:00.000Z" }, { em: "2026-10-20T12:00:20.000Z", campos: A_CONFERIR });

    const casos = await casosACConferir(a.deps.db, AGORA);

    expect(casos.map(c => c.idSolicitacao).sort()).toEqual([aConferir, editado].sort());
    expect(casos[0]).toMatchObject({ marca: "kokeshi", numeroPedido: "SH1753209KS", criadoEm: Date.parse(CRIADO_EM), marcadoEm: Date.parse(MARCADO_EM) });
  });

  it("com o caso seguinte do mesmo pedido (o SH1751637KS refeito em outra linha), o reenvio só conta até ele", async () => {
    const a = await criarAmbiente();
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    // O mesmo pedido refeito no dia seguinte; o GC de mesmos dígitos e o de outra marca não contam.
    await gravar(a, { criado_em: "2026-11-05T15:00:00.000Z" });
    await gravar(a, { criado_em: "2026-11-04T13:00:00.000Z", numero_pedido: "GC1753209KS" });
    await gravar(a, { criado_em: "2026-11-04T13:00:00.000Z", marca: "lescent", numero_pedido: "SH1753209LC" });
    const d = deps(a);

    const [c] = await casosACConferir(a.deps.db, AGORA);
    await conferirACConferir(d);

    expect(c.proximoEm).toBe(Date.parse("2026-11-05T15:00:00.000Z"));
    expect(d.procurar).toHaveBeenCalledWith("kokeshi", "SH1753209KS", "token-de-servico", expect.any(Number), expect.any(Number), {
      ate: Date.parse("2026-11-05T15:00:00.000Z"),
    });
  });
});

describe("a rodada", () => {
  it("sem caso a conferir ⇒ nada, sem nem pedir o token do Cosmos", async () => {
    const a = await criarAmbiente();
    const d = deps(a);

    expect(await conferirACConferir(d)).toEqual({ estado: "nada" });
    expect(d.tokenDoCosmos).not.toHaveBeenCalled();
  });

  it("o Cosmos tem o reenvio ⇒ a linha vira Realizado e o caso, Pendente com Automação (a planilha antes da fila)", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a, {
      procurar: vi.fn(async () => ({ tipo: "existe" as const, externalId: "SH1753209KS-R-1", criadoEm: "2026-11-04T09:00:45-03:00", fonte: "cosmos" as const })),
    });

    const resumo = await conferirACConferir(d);

    expect(resumo).toMatchObject({ estado: "conferido", casos: 1, realizados: 1 });
    // Desde o caso (com a folga do relógio), com o token de serviço.
    expect(d.procurar).toHaveBeenCalledWith("kokeshi", "SH1753209KS", "token-de-servico", Date.parse(CRIADO_EM) - 60_000, expect.any(Number), {});
    expect(d.reescreverLinha).toHaveBeenCalledWith(expect.objectContaining({ idSolicitacao: id }), {
      status: "Realizado",
      nota: "[CXHub] Reenvio confirmado no Cosmos: SH1753209KS-R-1, criado depois do envio sem resposta.",
      realizado: true,
    }, expect.any(Number));
    expect(d.enfileirar).toHaveBeenCalledWith(id, { status_execucao: "Pendente", responsavel_execucao: "Automação" }, expect.any(Number));
    const [linha] = vi.mocked(d.reescreverLinha).mock.invocationCallOrder;
    const [fila] = vi.mocked(d.enfileirar).mock.invocationCallOrder;
    expect(linha).toBeLessThan(fila);
  });

  it("o Cosmos sem o reenvio há menos de 1 h ⇒ espera a próxima rodada", async () => {
    const a = await criarAmbiente();
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a);

    expect(await conferirACConferir(d)).toMatchObject({ esperando: 1 });
    expect(d.reescreverLinha).not.toHaveBeenCalled();
    expect(d.enfileirar).not.toHaveBeenCalled();
  });

  it("o Cosmos sem o reenvio 1 h depois do envio ⇒ não realizado: a linha diz e o caso vai Cancelado com o CX Hub", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a, { agora: () => Date.parse(MARCADO_EM) + ESPERA_ANTES_DE_DESISTIR_MS });

    expect(await conferirACConferir(d)).toMatchObject({ naoRealizados: 1 });
    expect(d.reescreverLinha).toHaveBeenCalledWith(expect.anything(), {
      status: "Reenvio não realizado (o Cosmos não criou o reenvio)",
      nota: "[CXHub] Reenvio não realizado (o Cosmos não criou o reenvio): nenhum reenvio foi criado. Envie de novo pela Central.",
      realizado: false,
    }, expect.any(Number));
    expect(d.enfileirar).toHaveBeenCalledWith(id, { status_execucao: "Cancelado", responsavel_execucao: "CX Hub" }, expect.any(Number));
  });

  it("o Cosmos sem resposta ⇒ nada muda", async () => {
    const a = await criarAmbiente();
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a, { procurar: vi.fn(async () => ({ tipo: "indefinido" as const, motivo: "o Cosmos respondeu HTTP 503" })) });

    expect(await conferirACConferir(d)).toMatchObject({ semResposta: 1 });
    expect(d.reescreverLinha).not.toHaveBeenCalled();
    expect(d.enfileirar).not.toHaveBeenCalled();
  });

  it("a planilha falhou ⇒ a fila não recebe nada, e o caso continua a conferir para a próxima rodada", async () => {
    const a = await criarAmbiente();
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a, {
      agora: () => Date.parse(MARCADO_EM) + ESPERA_ANTES_DE_DESISTIR_MS,
      reescreverLinha: vi.fn(async () => { throw new Error("o Google respondeu 503"); }),
    });

    expect(await conferirACConferir(d)).toMatchObject({ falhas: 1, naoRealizados: 0 });
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(await casosACConferir(a.deps.db, AGORA)).toHaveLength(1);
  });

  it("sem o token do Cosmos ⇒ sem_token, e nada muda", async () => {
    const a = await criarAmbiente();
    await gravar(a, {}, { em: MARCADO_EM, campos: A_CONFERIR });
    const d = deps(a, { tokenDoCosmos: vi.fn(async () => { throw new Error("Cosmos signin failed: HTTP 401"); }) });

    expect(await conferirACConferir(d)).toEqual({ estado: "sem_token", casos: 1, erro: "Cosmos signin failed: HTTP 401" });
    expect(d.procurar).not.toHaveBeenCalled();
  });
});

describe("as células da linha", () => {
  const NOTA = notaDoSemExecucao(A_CONFERIR_NO_COSMOS);
  /** A linha "a conferir" da Barbours, como o registro sem execução a grava (os comentários saem duas vezes). */
  const linhaACConferir = () => buildResendRow("barbours", {
    numeroPedido: "SH2858486BB", status: A_CONFERIR_NO_COSMOS.status, comentarios: `Caixa amassada | ${NOTA}`,
  } as ResendSubmissionData, "04/11/2026 09:00:00");
  const colunas = colunasDaAutomacao("barbours");

  it("as colunas saem do layout da marca", () => {
    expect(colunas.comentarios).toHaveLength(2);
    for (const marca of ["lescent", "kokeshi", "bysamia", "aua", "barbours", "rituaria"] as const) {
      const c = colunasDaAutomacao(marca);
      expect(c.status, marca).not.toBeNull();
      expect(c.automacao, marca).not.toBeNull();
      expect(c.comentarios.length, marca).toBeGreaterThan(0);
    }
  });

  it("realizado: o status, a automação, o código da NFD e a nota nos dois comentários, sem tocar no que a agente escreveu", () => {
    const celulas = celulasResolvidas(colunas, linhaACConferir(), { status: "Realizado", nota: "[CXHub] confirmado", realizado: true });

    expect(celulas).toEqual(expect.arrayContaining([
      { coluna: colunas.status, valor: "Realizado" },
      { coluna: colunas.automacao, valor: "Automação" },
      { coluna: colunas.codNfd, valor: "Pendente" },
      ...colunas.comentarios.map(coluna => ({ coluna, valor: "Caixa amassada | [CXHub] confirmado" })),
    ]));
    expect(celulas).toHaveLength(5);
  });

  it("não realizado: só o status e a nota", () => {
    const celulas = celulasResolvidas(colunas, linhaACConferir(), { status: "Reenvio não realizado (x)", nota: "[CXHub] não", realizado: false });

    expect(celulas.map(c => c.coluna).sort()).toEqual([colunas.status, ...colunas.comentarios].sort());
  });

  it("a linha que a agente já mexeu fica como está", () => {
    const linha = linhaACConferir();
    linha[colunas.status!] = "Realizado";
    for (const coluna of colunas.comentarios) linha[coluna] = "Conferi no Cosmos, saiu o R-1";

    expect(celulasResolvidas(colunas, linha, { status: "Reenvio não realizado (x)", nota: "[CXHub] não", realizado: false })).toEqual([]);
  });
});

describe("as planilhas desligadas (o padrão desde 2026-12-11)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("a linha nunca é lida nem reescrita: sem_linha, sem chamar o Google (o desfecho vai só à fila)", async () => {
    // Tudo configurado, menos o interruptor: se ele não valesse, haveria chamada ao Google.
    vi.stubEnv("PLANILHAS", "");
    vi.stubEnv("SHEETS_ENV", "prod");
    vi.stubEnv("GOOGLE_PLANILHAS_EMAIL", "cxhub@projeto-teste.iam.gserviceaccount.com");
    vi.stubEnv("GOOGLE_PLANILHAS_TOKEN", "chave-de-teste");
    const rede = vi.spyOn(globalThis, "fetch");
    const agora = Date.now();

    const resultado = await dependenciasDaConferencia({} as never).reescreverLinha(
      { idSolicitacao: "x", marca: "barbours", numeroPedido: "SH1BB", criadoEm: agora, marcadoEm: agora, proximoEm: null },
      { status: "Realizado", nota: "[CXHub] ok", realizado: true },
      agora + 10_000,
    );

    expect(resultado).toBe("sem_linha");
    expect(rede).not.toHaveBeenCalled();
  });
});
