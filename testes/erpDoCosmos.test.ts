// O reenvio travado no ERP do Cosmos (api/erpDoCosmos.ts e cxhub/shared/lib/cosmos/erpDoReenvio.ts, 2026-12-15): quais
// casos entram, o que cada resposta do Cosmos faz com o caso nos três modos, e as regras puras do motivo. O Cosmos e a
// entrega à fila são falsos; o env.DB é o SQLite em memória, com os casos gravados pela própria fila.

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  conferirErpDoCosmos,
  reenvioDoCaso,
  type CasoNoErp,
  type DepsDoErpDoCosmos,
} from "../api/erpDoCosmos";
import {
  lerErroDoReenvio,
  mensagemDoReenvioSemSaldo,
  modoDoErpDoCosmos,
  motivoAtrasoDoTravado,
  motivoDoErp,
  semDadoPessoal,
  type ModoDoErpDoCosmos,
} from "../cxhub/shared/lib/cosmos/erpDoReenvio";
import type { ReenvioListado } from "../cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos";
import type { Banco } from "../servidor/banco";
import { atualizacao, caso, criarAmbiente, type Ambiente } from "./ambiente";

const MINUTO = 60_000;
// 11/12/2026 19:10 em SP: a hora do SH1909662KS-R-1.
const CRIADO_EM = "2026-12-11T22:10:00.000Z";
const AGORA = Date.parse(CRIADO_EM) + 30 * MINUTO;
const NAO_REALIZADO = { status_execucao: "Cancelado", responsavel_execucao: "CX Hub" };
const REALIZADO = { status_execucao: "Pendente", responsavel_execucao: "Automação" };
const SEM_SALDO = "SKU sem saldo: KS03020 (CD-ES)";
// O sem saldo começa como o da espera de saldo (2026-12-15): o Metabase mostra que o reenvio espera.
const MOTIVO_SEM_SALDO = "Esperando Cosmos liberar saldo: o reenvio SH1909662KS-R-1 travou no ERP do Cosmos (sem saldo no CD: "
  + "KS03020 (CD-ES)), e o Cosmos tenta de novo a cada 3 h";

function reenvio(sobre: Partial<ReenvioListado> = {}): ReenvioListado {
  return { id: 77, externalId: "SH1909662KS-R-1", criadoEm: "2026-12-11T19:10:20-03:00", cancelado: false, erpStatus: "integration_error", ...sobre };
}

async function gravar(a: Ambiente, sobre: Record<string, unknown> = {}, ...execucoes: Array<{ em: string; campos: Record<string, unknown> }>) {
  const c = caso({ tipo: "REENVIO", marca: "kokeshi", numero_pedido: "SH1909662KS", criado_em: CRIADO_EM, automacao: true, ...sobre });
  expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
  for (const e of execucoes) {
    const u = atualizacao(c.id_solicitacao, { atualizado_em: e.em, campos: e.campos });
    expect((await a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [u] })).status).toBe(200);
  }
  return c.id_solicitacao;
}

/** As dependências da rodada, com o Cosmos e a fila falsos (por padrão: o R-1 travado sem saldo, e a fila aceitando). */
interface Falsos {
  db: Banco;
  agora: () => number;
  modo: () => ModoDoErpDoCosmos;
  tokenDoCosmos: Mock<DepsDoErpDoCosmos["tokenDoCosmos"]>;
  listar: Mock<DepsDoErpDoCosmos["listar"]>;
  lerErro: Mock<DepsDoErpDoCosmos["lerErro"]>;
  enfileirar: Mock<DepsDoErpDoCosmos["enfileirar"]>;
}

const listar = (impl: DepsDoErpDoCosmos["listar"]) => vi.fn<DepsDoErpDoCosmos["listar"]>(impl);
const lerErro = (impl: DepsDoErpDoCosmos["lerErro"]) => vi.fn<DepsDoErpDoCosmos["lerErro"]>(impl);
const enfileirar = (impl: DepsDoErpDoCosmos["enfileirar"]) => vi.fn<DepsDoErpDoCosmos["enfileirar"]>(impl);

function deps(a: Ambiente, sobre: Partial<Falsos> = {}): Falsos {
  return {
    db: a.deps.db,
    agora: () => AGORA,
    modo: () => "on",
    tokenDoCosmos: vi.fn<DepsDoErpDoCosmos["tokenDoCosmos"]>(async () => "token-de-servico"),
    listar: listar(async () => ({ ok: true, reenvios: [reenvio()] })),
    lerErro: lerErro(async () => ({ ok: true, erpStatus: "integration_error", invoiceError: SEM_SALDO })),
    enfileirar: enfileirar(async () => ({ status: "enfileirado" })),
    ...sobre,
  };
}

/** O mesmo d, com o relógio adiantado (a rodada seguinte do cron). */
const depois = <T extends { agora: () => number }>(d: T, ms: number): T => ({ ...d, agora: () => AGORA + ms });

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("os casos que a rodada confere", () => {
  it("o reenvio das marcas do Cosmos que o CX Hub mandou (automação, ou o \"a conferir\" achado), dos últimos 7 dias, 5 min depois de criado", async () => {
    const a = await criarAmbiente();
    await gravar(a, { numero_pedido: "SH1000001KS" });
    await gravar(a, { numero_pedido: "SH1000002KS", automacao: false });
    // O "a conferir" que o cron achou no Cosmos: a execução atual é Pendente com "Automação".
    await gravar(a, { numero_pedido: "SH1000003KS", automacao: false },
      { em: "2026-12-11T22:10:20.000Z", campos: { status_execucao: "Pendente", responsavel_execucao: "CX Hub" } },
      { em: "2026-12-11T22:20:00.000Z", campos: REALIZADO });
    // O "a conferir" que deu não realizado depois do Pendente com "Automação" não conta.
    await gravar(a, { numero_pedido: "SH1000004KS", automacao: false },
      { em: "2026-12-11T22:15:00.000Z", campos: REALIZADO },
      { em: "2026-12-11T22:25:00.000Z", campos: NAO_REALIZADO });
    await gravar(a, { numero_pedido: "SH1000005KS", tipo: "REEMBOLSO" });
    await gravar(a, { numero_pedido: "SH1000006AP", marca: "apice" });
    await gravar(a, { numero_pedido: "SH1000007KS", criado_em: new Date(AGORA - 2 * MINUTO).toISOString() });
    await gravar(a, { numero_pedido: "SH1000008KS", criado_em: new Date(AGORA - 8 * 24 * 60 * MINUTO).toISOString() });
    const d = deps(a, { listar: listar(async () => ({ ok: true, reenvios: [] })) });

    const resumo = await conferirErpDoCosmos(d);

    expect(resumo).toMatchObject({ estado: "conferido", modo: "on", casos: 2 });
    expect(d.listar.mock.calls.map(c => c[1]).sort()).toEqual(["SH1000001KS", "SH1000003KS"]);
    expect(d.listar.mock.calls[0]).toEqual(["kokeshi", expect.any(String), "token-de-servico", 8_000]);
  });

  it("sem caso, nem pede o token do Cosmos", async () => {
    const a = await criarAmbiente();
    const d = deps(a);

    expect(await conferirErpDoCosmos(d)).toEqual({ estado: "nada" });
    expect(d.tokenDoCosmos).not.toHaveBeenCalled();
  });

  it("off: a rodada nem roda", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a, { modo: () => "off" });

    expect(await conferirErpDoCosmos(d)).toEqual({ estado: "desligado" });
    expect(d.listar).not.toHaveBeenCalled();
  });

  it("o token que falha deixa tudo para a próxima rodada", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a, { tokenDoCosmos: vi.fn<DepsDoErpDoCosmos["tokenDoCosmos"]>(async () => { throw new Error("login recusado"); }) });

    expect(await conferirErpDoCosmos(d)).toEqual({ estado: "sem_token", casos: 1, erro: "login recusado" });
    expect(d.listar).not.toHaveBeenCalled();
  });
});

describe("o reenvio travado no ERP (ERP_DO_COSMOS=on)", () => {
  it("o caso vira não realizado (Cancelado com \"CX Hub\") e o motivo vai ao motivo_atraso, numa atualização à parte", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a);

    const resumo = await conferirErpDoCosmos(d);

    expect(resumo).toMatchObject({ estado: "conferido", casos: 1, travados: 1 });
    expect(d.lerErro).toHaveBeenCalledWith("kokeshi", 77, "token-de-servico", 5_000);
    expect(d.enfileirar.mock.calls.map(c => [c[0], c[1]])).toEqual([
      [id, NAO_REALIZADO],
      [id, { motivo_atraso: MOTIVO_SEM_SALDO }],
    ]);
  });

  it("na rodada seguinte, o mesmo motivo não escreve nada; o motivo que muda é escrito de novo, sem o status", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a);
    await conferirErpDoCosmos(d);
    d.enfileirar.mockClear();

    // Antes de 9 min, o caso nem é conferido.
    await conferirErpDoCosmos(depois(d, 5 * MINUTO));
    expect(d.listar).toHaveBeenCalledTimes(1);

    expect(await conferirErpDoCosmos(depois(d, 10 * MINUTO))).toMatchObject({ esperando: 1, travados: 0 });
    expect(d.enfileirar).not.toHaveBeenCalled();

    // O retry de 3 h do Cosmos passou o saldo, e o reenvio travou no produto sem variante.
    d.lerErro.mockResolvedValue({ ok: true, erpStatus: "integration_error", invoiceError: "Produto(s) sem variante correspondente na loja Shopify: KS03020" });
    await conferirErpDoCosmos(depois(d, 20 * MINUTO));
    expect(d.enfileirar.mock.calls.map(c => [c[0], c[1]])).toEqual([[id, {
      motivo_atraso: "Reenvio SH1909662KS-R-1 travado no ERP do Cosmos (produto sem cadastro na Shopify do Cosmos: KS03020): "
        + "Produto(s) sem variante correspondente na loja Shopify: KS03020",
    }]]);
  });

  it("destravado no Cosmos: o caso volta a Pendente com \"Automação\" (o dbt mostra Realizado), e para de ser conferido", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a);
    await conferirErpDoCosmos(d);
    d.enfileirar.mockClear();
    d.listar.mockResolvedValue({ ok: true, reenvios: [reenvio({ erpStatus: "integrated" })] });

    // 14/12/2026 10:00 em SP
    const ate = Date.parse("2026-12-14T13:00:00.000Z") - AGORA;
    expect(await conferirErpDoCosmos(depois(d, ate))).toMatchObject({ destravados: 1 });
    expect(d.enfileirar.mock.calls.map(c => [c[0], c[1]])).toEqual([
      [id, REALIZADO],
      [id, { motivo_atraso: "Reenvio SH1909662KS-R-1 ficou travado no ERP do Cosmos até 14/12/2026" }],
    ]);

    d.listar.mockClear();
    expect(await conferirErpDoCosmos(depois(d, ate + 20 * MINUTO))).toEqual({ estado: "nada" });
    expect(d.listar).not.toHaveBeenCalled();
  });

  it("a fila que recusa o não realizado deixa o caso para a próxima rodada, que tenta de novo", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a, { enfileirar: enfileirar(async () => ({ status: "recusado", motivo: "a fila respondeu HTTP 400" })) });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ falhas: 1 });
    expect(d.enfileirar).toHaveBeenCalledTimes(1);

    d.enfileirar.mockResolvedValue({ status: "enfileirado" });
    await conferirErpDoCosmos(depois(d, 10 * MINUTO));
    expect(d.enfileirar.mock.calls.slice(1).map(c => [c[0], c[1]])).toEqual([[id, NAO_REALIZADO], [id, { motivo_atraso: MOTIVO_SEM_SALDO }]]);
  });

  it("o motivo que a fila recusa é escrito de novo na rodada seguinte, sem repetir o status", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a);
    d.enfileirar.mockResolvedValueOnce({ status: "enfileirado" }).mockResolvedValueOnce({ status: "recusado", motivo: "fila fora" });
    await conferirErpDoCosmos(d);
    d.enfileirar.mockClear();

    await conferirErpDoCosmos(depois(d, 10 * MINUTO));
    expect(d.enfileirar.mock.calls.map(c => [c[0], c[1]])).toEqual([[id, { motivo_atraso: MOTIVO_SEM_SALDO }]]);
  });

  it("o motivo que não vem (o detalhe sem resposta) não escreve nada: o caso espera a próxima rodada", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a, { lerErro: lerErro(async () => ({ ok: false, motivo: "o Cosmos respondeu HTTP 502" })) });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ semResposta: 1 });
    expect(d.enfileirar).not.toHaveBeenCalled();
  });
});

describe("os outros desfechos", () => {
  it("o ERP aceitou sem travar: nada muda no caso, e ele para de ser conferido", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a);
    d.listar.mockResolvedValue({ ok: true, reenvios: [reenvio({ erpStatus: "invoiced" })] });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ encerrados: 1 });
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(await conferirErpDoCosmos(depois(d, 20 * MINUTO))).toEqual({ estado: "nada" });
  });

  it("ainda esperando o ERP (waiting): fica para a próxima rodada, sem escrever", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a);
    d.listar.mockResolvedValue({ ok: true, reenvios: [reenvio({ erpStatus: "waiting" })] });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ esperando: 1 });
    expect(d.lerErro).not.toHaveBeenCalled();
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(await conferirErpDoCosmos(depois(d, 10 * MINUTO))).toMatchObject({ casos: 1 });
  });

  it("o reenvio cancelado no Cosmos encerra a conferência", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a);
    d.listar.mockResolvedValue({ ok: true, reenvios: [reenvio({ cancelado: true })] });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ encerrados: 1 });
    expect(d.enfileirar).not.toHaveBeenCalled();
  });

  it("sem reenvio na janela: espera até 1 h depois do caso, e então encerra", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a);
    d.listar.mockResolvedValue({ ok: true, reenvios: [] });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ esperando: 1 });
    expect(await conferirErpDoCosmos(depois(d, 40 * MINUTO))).toMatchObject({ encerrados: 1 });
    expect(await conferirErpDoCosmos(depois(d, 60 * MINUTO))).toEqual({ estado: "nada" });
  });

  it("o Cosmos que não responde não escreve nada, e o caso volta na vez seguinte", async () => {
    const a = await criarAmbiente();
    await gravar(a);
    const d = deps(a, { listar: listar(async () => ({ ok: false, motivo: "o Cosmos não respondeu em 8000 ms" })) });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ semResposta: 1 });
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(await conferirErpDoCosmos(depois(d, 10 * MINUTO))).toMatchObject({ casos: 1, semResposta: 1 });
  });
});

describe("simular (o padrão)", () => {
  it("só escreve no log o que faria, uma vez por motivo", async () => {
    const a = await criarAmbiente();
    const id = await gravar(a);
    const d = deps(a, { modo: () => "simular" });

    expect(await conferirErpDoCosmos(d)).toMatchObject({ estado: "conferido", modo: "simular", travados: 1 });
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(`[ERP do Cosmos] ${id} (kokeshi SH1909662KS): simular — viraria não realizado: ${MOTIVO_SEM_SALDO}`);

    vi.mocked(console.warn).mockClear();
    await conferirErpDoCosmos(depois(d, 10 * MINUTO));
    expect(console.warn).not.toHaveBeenCalled();
    expect(d.enfileirar).not.toHaveBeenCalled();
  });

  it("a chave: on e off valem; qualquer outra coisa, ou nada, é simular", () => {
    expect(modoDoErpDoCosmos()).toBe("simular");
    vi.stubEnv("ERP_DO_COSMOS", " ON ");
    expect(modoDoErpDoCosmos()).toBe("on");
    vi.stubEnv("ERP_DO_COSMOS", "off");
    expect(modoDoErpDoCosmos()).toBe("off");
    vi.stubEnv("ERP_DO_COSMOS", "ligado");
    expect(modoDoErpDoCosmos()).toBe("simular");
  });
});

describe("o reenvio do caso (a janela)", () => {
  const CASO: CasoNoErp = {
    idSolicitacao: "caso-1", marca: "kokeshi", numeroPedido: "SH1909662KS", criadoEm: Date.parse(CRIADO_EM),
    reenvio: null, visto: "novo", aplicado: null, erro: null,
  };

  it("o mais recente criado até 15 min depois do caso, ou até 24 h antes (o que o pedido já tinha)", () => {
    const antes = reenvio({ externalId: "SH1909662KS-R-1", criadoEm: "2026-12-11T00:00:00-03:00" });
    const doCaso = reenvio({ externalId: "SH1909662KS-R-2", criadoEm: "2026-12-11T19:10:20-03:00" });
    const deOutroCaso = reenvio({ externalId: "SH1909662KS-R-3", criadoEm: "2026-12-11T21:00:00-03:00" });

    expect(reenvioDoCaso(CASO, [antes, doCaso, deOutroCaso])?.externalId).toBe("SH1909662KS-R-2");
    expect(reenvioDoCaso(CASO, [antes, deOutroCaso])?.externalId).toBe("SH1909662KS-R-1");
    expect(reenvioDoCaso(CASO, [deOutroCaso])).toBeNull();
  });

  it("depois de visto, vale o mesmo reenvio, pelo nome", () => {
    const visto = reenvio({ externalId: "SH1909662KS-R-1", criadoEm: "2026-12-01T00:00:00-03:00" });
    expect(reenvioDoCaso({ ...CASO, reenvio: "SH1909662KS-R-1" }, [visto])).toBe(visto);
  });
});

describe("o motivo do ERP (os erros dos 58 reenvios de 15/12)", () => {
  it.each([
    ["SKU sem saldo: KS04031 (CD-ES)", "sem saldo no CD: KS04031 (CD-ES)"],
    ["Produto(s) sem variante correspondente na loja Shopify: KS02005", "produto sem cadastro na Shopify do Cosmos: KS02005"],
    ["Order creation failed: Discount code Percentage must be greater than or equal to 0, Order Total discounts must be greater than or equal to 0", "desconto negativo"],
    ["Order creation failed: Customer phone number can't be blank, Customer phone number is invalid", "telefone da cliente em branco ou inválido"],
    ["Order creation failed: Empty order_create response", "a Shopify do Cosmos não respondeu"],
    ["Protheus recusou: transportadora inválida (C5_TRANSP 000035 não existe no cadastro SA4)", "recusado pelo Protheus"],
    ["Algo novo", "erro no ERP do Cosmos"],
  ])("%s ⇒ %s", (erro, curto) => {
    const motivo = motivoDoErp(erro, "integration_error");
    expect(motivo.curto).toBe(curto);
    // Só a falta de saldo tira o pedido da planilha e da fila (2026-12-15).
    expect(motivo.semSaldo).toBe(curto.startsWith("sem saldo"));
  });

  it("sem texto: no_balance é sem saldo; o resto, erro no ERP", () => {
    expect(motivoDoErp(null, "no_balance")).toEqual({ curto: "sem saldo no CD", texto: "", semSaldo: true });
    expect(motivoDoErp(undefined, "integration_error")).toEqual({ curto: "erro no ERP do Cosmos", texto: "", semSaldo: false });
  });

  it("a mensagem do travado sem saldo diz que nada foi registrado e que o Cosmos tenta de novo", () => {
    const texto = mensagemDoReenvioSemSaldo("SH1909662KS-R-2", motivoDoErp("SKU sem saldo: KS03020 (CD-ES)", "integration_error"));
    expect(texto).toContain("travado no ERP (sem saldo no CD: KS03020 (CD-ES))");
    expect(texto).toContain("nada foi registrado");
    expect(texto).toContain("a cada 3 h");
  });

  it("o texto do Cosmos perde o dado de cliente (e-mail, telefone, CPF, CEP) e guarda o SKU e o pedido", () => {
    expect(semDadoPessoal("Phone +55 (85) 99876-5432 inválido para maria@exemplo.com.br, CPF 123.456.789-09, CEP 60160-230"))
      .toBe("Phone [número] inválido para [e-mail], CPF [número], CEP [número]");
    expect(semDadoPessoal("SKU sem saldo: KS03020 (CD-ES) no SH1909662KS-R-1, C5_TRANSP 000035"))
      .toBe("SKU sem saldo: KS03020 (CD-ES) no SH1909662KS-R-1, C5_TRANSP 000035");
  });

  it("o motivo_atraso tem teto de 300 caracteres", () => {
    const motivo = motivoDoErp(`Order creation failed: ${"x".repeat(600)}`, "integration_error");
    expect(motivo.texto).toHaveLength(240);
    expect(motivoAtrasoDoTravado("SH1909662KS-R-1", motivo)).toHaveLength(300);
  });
});

describe("lerErroDoReenvio (o detalhe do pedido no Cosmos)", () => {
  const COSMOS_URL = "https://cosmos.test/api/v3";
  beforeEach(() => vi.stubEnv("COSMOS_API_URL", COSMOS_URL));

  it("o erp_status e o invoice_error, pelo GET do pedido na org da marca, com o token", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 77, erp_status: "integration_error", invoice_error: SEM_SALDO, customer: { name: "x" } })));

    const r = await lerErroDoReenvio("barbours", 77, "tok", 5_000, f as unknown as typeof fetch);

    expect(r).toEqual({ ok: true, erpStatus: "integration_error", invoiceError: SEM_SALDO });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/cosmos\.test\/api\/v3\/organizations\/\d+\/orders\/77$/);
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok" });
  });

  it("o HTTP de erro, o corpo estranho e a falta de prazo ⇒ ok: false, sem lançar", async () => {
    const f404 = vi.fn(async () => new Response("{}", { status: 404 }));
    const fTexto = vi.fn(async () => new Response("não é json"));

    expect(await lerErroDoReenvio("kokeshi", 77, "tok", 5_000, f404 as unknown as typeof fetch)).toEqual({ ok: false, motivo: "o Cosmos respondeu HTTP 404" });
    expect(await lerErroDoReenvio("kokeshi", 77, "tok", 5_000, fTexto as unknown as typeof fetch)).toEqual({ ok: false, motivo: "o Cosmos respondeu num formato inesperado" });
    expect(await lerErroDoReenvio("kokeshi", 77, "tok", 0, fTexto as unknown as typeof fetch)).toEqual({ ok: false, motivo: "sem prazo para a consulta" });
  });
});
