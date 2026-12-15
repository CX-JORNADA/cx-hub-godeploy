// A espera de saldo do reenvio (api/esperaDeSaldo.ts, 2026-12-15): a guarda, a vez de cada caso, as 3 tentativas, o
// reenvio achado ou aceito, o caso que mudou por fora e a conferência do "a conferir" que deixa a espera de fora. O
// Cosmos, a planilha e a entrega à fila são falsos; o env.DB é o SQLite em memória, com os casos gravados pela fila.

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { casosACConferir } from "../api/conferenciaDoCosmos";
import {
  DE_NOVO_SEM_RESPOSTA_MS,
  guardaDaEsperaNoBanco,
  PRAZO_DA_ESPERA_MS,
  rodarEsperaDeSaldo,
  type DepsDaEspera,
} from "../api/esperaDeSaldo";
import {
  INTERVALO_DA_ESPERA_MS,
  STATUS_ESPERANDO_SALDO,
  STATUS_SEM_SALDO,
  execucaoDaEspera,
  notaDaEspera,
} from "../cxhub/modules/reenvios/actions/esperaDeSaldo";
import type { CosmosResendBody } from "../cxhub/modules/reenvios/actions/cosmosResend";
import type { Banco } from "../servidor/banco";
import { atualizacao, caso, criarAmbiente, type Ambiente } from "./ambiente";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const CRIADO_EM = "2026-12-15T18:00:00.000Z";
const REGISTRO = Date.parse(CRIADO_EM) + MINUTO;
const SKU = "KS03020 (CD-ES)";
const NOTA = notaDaEspera(SKU);
const CORPO: CosmosResendBody = {
  order: {
    reason: "Avaria", carrier_id: 1, products: [{ id: 70, quantity: 1, unit_price: "49.90" }],
    shipping_address: {
      name: "NOME", phone: "11999990000", street: "Rua A", number: "1", complement: "", neighborhood: "Centro",
      city: "São Paulo", state: "SP", postal_code: "01001000", service_name: "SEDEX",
    },
    shipping_cost: "0.00", discount_amount: "0.00",
  },
};
const SEM_SALDO = { tipo: "recusado" as const, httpStatus: 422, falha: { code: "OUT_OF_STOCK" as const, message: "sem saldo", sku: SKU } };

async function gravarCasoEsperando(a: Ambiente, sobre: Record<string, unknown> = {}): Promise<string> {
  const c = caso({ tipo: "REENVIO", marca: "kokeshi", numero_pedido: "SH1909662KS", criado_em: CRIADO_EM, automacao: false, ...sobre });
  expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
  await gravarAtualizacao(a, c.id_solicitacao, "2026-12-15T18:00:30.000Z", { ...execucaoDaEspera(SKU) });
  await guardaDaEsperaNoBanco(() => a.deps.db).guardar({
    idSolicitacao: c.id_solicitacao, marca: "kokeshi", numeroPedido: "SH1909662KS", cosmosId: "42",
    criadoEm: new Date(CRIADO_EM), corpo: CORPO, sku: SKU, nota: NOTA,
  }, REGISTRO);
  return c.id_solicitacao;
}

async function gravarAtualizacao(a: Ambiente, id: string, em: string, campos: Record<string, unknown>) {
  const u = atualizacao(id, { atualizado_em: em, campos });
  expect((await a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [u] })).status).toBe(200);
}

interface Falsos {
  db: Banco;
  agora: () => number;
  ligada: () => boolean;
  tokenDoCosmos: Mock<DepsDaEspera["tokenDoCosmos"]>;
  procurar: Mock<DepsDaEspera["procurar"]>;
  enviar: Mock<DepsDaEspera["enviar"]>;
  reescreverLinha: Mock<DepsDaEspera["reescreverLinha"]>;
  enfileirar: Mock<DepsDaEspera["enfileirar"]>;
  acompanhar: Mock<DepsDaEspera["acompanhar"]>;
}

/** Por padrão: na hora da 1ª tentativa, o Cosmos sem o reenvio e ainda sem saldo, a planilha e a fila aceitando. */
function deps(a: Ambiente, sobre: Partial<Falsos> = {}): Falsos {
  return {
    db: a.deps.db,
    agora: () => REGISTRO + INTERVALO_DA_ESPERA_MS,
    ligada: () => true,
    tokenDoCosmos: vi.fn<DepsDaEspera["tokenDoCosmos"]>(async () => "token-de-servico"),
    procurar: vi.fn<DepsDaEspera["procurar"]>(async () => ({ tipo: "nenhum" })),
    enviar: vi.fn<DepsDaEspera["enviar"]>(async () => SEM_SALDO),
    reescreverLinha: vi.fn<DepsDaEspera["reescreverLinha"]>(async () => "reescrita"),
    enfileirar: vi.fn<DepsDaEspera["enfileirar"]>(async () => ({ status: "enfileirado" })),
    acompanhar: vi.fn<DepsDaEspera["acompanhar"]>(async () => {}),
    ...sobre,
  };
}

const em = <T extends { agora: () => number }>(d: T, ms: number): T => ({ ...d, agora: () => ms });

async function linhaDaEspera(a: Ambiente, id: string) {
  return a.deps.db.um("SELECT * FROM espera_de_saldo WHERE id_solicitacao = ?", [id]);
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a guarda e a vez", () => {
  it("guarda o corpo e a 1ª tentativa fica para 6 h depois; antes disso, a rodada não faz nada", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);

    const linha = await linhaDaEspera(a, id);
    expect(linha).toMatchObject({ estado: "esperando", tentativas: 0, sku: SKU, nota: NOTA, cosmos_id: "42" });
    expect(JSON.parse(String(linha?.corpo))).toEqual(CORPO);
    expect(linha?.proxima_em).toBe(new Date(REGISTRO + INTERVALO_DA_ESPERA_MS).toISOString());

    const d = em(deps(a), REGISTRO + INTERVALO_DA_ESPERA_MS - MINUTO);
    expect(await rodarEsperaDeSaldo(d)).toEqual({ estado: "nada" });
    expect(d.procurar).not.toHaveBeenCalled();
  });

  it("desistir (a fila recusou o caso) apaga a espera", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);

    await guardaDaEsperaNoBanco(() => a.deps.db).desistir(id);

    expect(await linhaDaEspera(a, id)).toBeUndefined();
  });

  it("com ESPERA_DE_SALDO=off, a rodada não roda", async () => {
    const a = await criarAmbiente();
    await gravarCasoEsperando(a);

    expect(await rodarEsperaDeSaldo(deps(a, { ligada: () => false }))).toEqual({ estado: "desligado" });
  });
});

describe("as tentativas", () => {
  it("ainda sem saldo: a tentativa conta, a próxima é 6 h depois, e nada muda no caso nem na linha", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const d = deps(a);

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ estado: "conferido", casos: 1, esperando: 1 });

    expect(d.procurar).toHaveBeenCalledWith("kokeshi", "SH1909662KS", "token-de-servico", Date.parse(CRIADO_EM) - MINUTO, expect.any(Number));
    expect(d.enviar).toHaveBeenCalledWith("kokeshi", "42", CORPO, "token-de-servico", expect.any(Number), id);
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(d.reescreverLinha).not.toHaveBeenCalled();
    expect(await linhaDaEspera(a, id)).toMatchObject({
      estado: "esperando", tentativas: 1, proxima_em: new Date(REGISTRO + 2 * INTERVALO_DA_ESPERA_MS).toISOString(),
    });
  });

  it("na 3ª sem saldo: o caso fica Pendente com \"CX Hub\" e o motivo, a linha também, e o corpo sai da tabela", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const d = deps(a);

    await rodarEsperaDeSaldo(em(d, REGISTRO + INTERVALO_DA_ESPERA_MS));
    await rodarEsperaDeSaldo(em(d, REGISTRO + 2 * INTERVALO_DA_ESPERA_MS));
    expect(await rodarEsperaDeSaldo(em(d, REGISTRO + 3 * INTERVALO_DA_ESPERA_MS))).toMatchObject({ semSaldo: 1 });

    expect(d.enviar).toHaveBeenCalledTimes(3);
    const detalhe = `o SKU ${SKU} segue sem saldo`;
    expect(d.reescreverLinha).toHaveBeenCalledWith(
      { marca: "kokeshi", numeroPedido: "SH1909662KS", criadoEm: Date.parse(CRIADO_EM) },
      { status: STATUS_SEM_SALDO, realizado: false, nota: `[CXHub] ${STATUS_SEM_SALDO}: ${detalhe}. Confira o estoque e faça o reenvio à mão, ou cancele o caso.` },
      expect.any(Number),
      { status: STATUS_ESPERANDO_SALDO, nota: NOTA },
    );
    expect(d.enfileirar).toHaveBeenCalledWith(id, {
      status_execucao: "Pendente", responsavel_execucao: "CX Hub", motivo_atraso: `${STATUS_SEM_SALDO}: ${detalhe}`,
    }, expect.any(Number));
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "sem_saldo", tentativas: 3, corpo: null });
  });

  it("o Cosmos aceitou: Realizado (Pendente com \"Automação\"), a linha Realizado, e o reenvio entra na conferência do ERP", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const agora = REGISTRO + INTERVALO_DA_ESPERA_MS;
    const d = deps(a, { enviar: vi.fn<DepsDaEspera["enviar"]>(async () => ({ tipo: "criado" })) });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ realizados: 1 });

    expect(d.reescreverLinha.mock.calls[0][1]).toEqual({
      status: "Realizado", realizado: true, nota: `[CXHub] Reenvio criado no Cosmos pelo CX Hub em 15/12/2026, depois de esperar saldo (${SKU}).`,
    });
    expect(d.acompanhar).toHaveBeenCalledWith(a.deps.db, { idSolicitacao: id, marca: "kokeshi", numeroPedido: "SH1909662KS", reenvioEm: agora, reenvio: null }, agora);
    expect(d.enfileirar).toHaveBeenCalledWith(id, {
      status_execucao: "Pendente", responsavel_execucao: "Automação",
      motivo_atraso: `Reenvio criado pelo CX Hub em 15/12/2026, depois de esperar saldo no Cosmos (${SKU})`,
    }, expect.any(Number));
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "realizado", corpo: null });
  });

  it("o reenvio já existe (feito à mão): Realizado com ele, sem POST", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const d = deps(a, {
      procurar: vi.fn<DepsDaEspera["procurar"]>(async () => ({ tipo: "existe", externalId: "SH1909662KS-R-2", criadoEm: "2026-12-15T20:00:00.000Z", fonte: "cosmos" })),
    });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ realizados: 1 });

    expect(d.enviar).not.toHaveBeenCalled();
    expect(d.acompanhar.mock.calls[0][1]).toMatchObject({ reenvio: "SH1909662KS-R-2", reenvioEm: Date.parse("2026-12-15T20:00:00.000Z") });
    expect(d.enfileirar.mock.calls[0][1]).toMatchObject({ status_execucao: "Pendente", responsavel_execucao: "Automação" });
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "realizado", reenvio: "SH1909662KS-R-2" });
  });

  it("aceito, mas a planilha falhou: a rodada seguinte só termina, sem outro POST", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const agora = REGISTRO + INTERVALO_DA_ESPERA_MS;
    const d = deps(a, {
      enviar: vi.fn<DepsDaEspera["enviar"]>(async () => ({ tipo: "criado" })),
      reescreverLinha: vi.fn<DepsDaEspera["reescreverLinha"]>(async () => { throw new Error("Google 503"); }),
    });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ falhas: 1 });
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "aplicar_realizado" });
    expect(d.enfileirar).not.toHaveBeenCalled();

    d.reescreverLinha.mockResolvedValue("reescrita");
    expect(await rodarEsperaDeSaldo(em(d, agora + 10 * MINUTO))).toMatchObject({ realizados: 1 });
    expect(d.enviar).toHaveBeenCalledTimes(1);
    expect(d.procurar).toHaveBeenCalledTimes(1);
    expect(d.acompanhar.mock.calls[0][1]).toMatchObject({ reenvioEm: agora });
  });

  it("outra recusa do Cosmos: não realizado (Cancelado com \"CX Hub\"), com o motivo", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const d = deps(a, {
      enviar: vi.fn<DepsDaEspera["enviar"]>(async () => ({
        tipo: "recusado", httpStatus: 422, falha: { code: "API_ERROR", message: "O Cosmos recusou o reenvio: Pedido cancelado" },
      })),
    });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ recusados: 1 });

    expect(d.reescreverLinha.mock.calls[0][1]).toMatchObject({ status: "Reenvio não realizado (o Cosmos recusou a nova tentativa)", realizado: false });
    expect(d.enfileirar).toHaveBeenCalledWith(id, {
      status_execucao: "Cancelado", responsavel_execucao: "CX Hub",
      motivo_atraso: "Reenvio não realizado depois da espera de saldo: O Cosmos recusou o reenvio: Pedido cancelado (HTTP 422)",
    }, expect.any(Number));
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "recusado", corpo: null });
  });

  it("o POST sem resposta: a vez volta em 30 min e não gasta tentativa", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const agora = REGISTRO + INTERVALO_DA_ESPERA_MS;
    const d = deps(a, { enviar: vi.fn<DepsDaEspera["enviar"]>(async () => ({ tipo: "sem_resposta" })) });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ semResposta: 1 });

    expect(await linhaDaEspera(a, id)).toMatchObject({
      estado: "esperando", tentativas: 0, proxima_em: new Date(agora + DE_NOVO_SEM_RESPOSTA_MS).toISOString(),
    });
  });

  it("sem conferir no Cosmos: fica para a próxima rodada; depois de 3 dias, vai às agentes", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    const d = deps(a, { procurar: vi.fn<DepsDaEspera["procurar"]>(async () => ({ tipo: "indefinido", motivo: "HTTP 503" })) });

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ semResposta: 1 });
    expect(d.enviar).not.toHaveBeenCalled();
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "esperando", tentativas: 0 });

    expect(await rodarEsperaDeSaldo(em(d, REGISTRO + PRAZO_DA_ESPERA_MS + HORA))).toMatchObject({ semSaldo: 1 });
    expect(d.enfileirar.mock.calls[0][1]).toMatchObject({
      status_execucao: "Pendente", motivo_atraso: `${STATUS_SEM_SALDO}: o CX Hub não conseguiu tentar de novo (HTTP 503)`,
    });
  });
});

describe("o caso que mudou por fora", () => {
  it("cancelado no backoffice: sai da espera, sem perguntar ao Cosmos nem mexer no caso", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    await gravarAtualizacao(a, id, "2026-12-15T19:00:00.000Z", { status_execucao: "Cancelado", responsavel_execucao: "Ana" });
    const d = deps(a);

    expect(await rodarEsperaDeSaldo(d)).toMatchObject({ fora: 1 });

    expect(d.procurar).not.toHaveBeenCalled();
    expect(d.enfileirar).not.toHaveBeenCalled();
    expect(await linhaDaEspera(a, id)).toMatchObject({ estado: "fora", corpo: null });
  });

  it("uma edição sem status (o cod_nfd) não tira da espera", async () => {
    const a = await criarAmbiente();
    const id = await gravarCasoEsperando(a);
    await gravarAtualizacao(a, id, "2026-12-15T19:00:00.000Z", { cod_nfd: "123" });

    expect(await rodarEsperaDeSaldo(deps(a))).toMatchObject({ esperando: 1 });
    expect(await linhaDaEspera(a, id)).toMatchObject({ tentativas: 1 });
  });
});

describe("a conferência do \"a conferir\"", () => {
  it("deixa de fora o caso da espera (Pendente com \"CX Hub\" e o motivo dela), e pega o \"a conferir\" de verdade", async () => {
    const a = await criarAmbiente();
    const esperando = await gravarCasoEsperando(a);
    const c = caso({ tipo: "REENVIO", marca: "kokeshi", numero_pedido: "SH1909663KS", criado_em: CRIADO_EM, automacao: false });
    expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
    await gravarAtualizacao(a, c.id_solicitacao, "2026-12-15T18:00:30.000Z", { status_execucao: "Pendente", responsavel_execucao: "CX Hub" });

    const casos = await casosACConferir(a.deps.db, REGISTRO);

    expect(casos.map(x => x.idSolicitacao)).toEqual([c.id_solicitacao]);
    expect(casos.map(x => x.idSolicitacao)).not.toContain(esperando);
  });
});
