// A linha da planilha que não entrou na hora (api/linhasPendentes.ts, 2026-12-16): a guarda cifrada no env.DB, a rodada
// do cron do lote que grava de novo (a vez, a espera, os 3 dias, o caso cancelado depois, o teto) e a rota
// GET /api/planilha/linha. O Google é o gravarLinhaNaPlanilha falso: o que ele faz com a planilha tem testes próprios
// (cxhub/__tests__/shared/gravarLinha.test.ts), e o lado do gravarNasPlanilhas está em linhaPendente.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  esperaDepois,
  guardaDasLinhasNoBanco,
  PRAZO_DA_LINHA_MS,
  PRIMEIRA_TENTATIVA_MS,
  rodarLinhasPendentes,
  type DepsDasLinhas,
} from "../api/linhasPendentes";
import { tratarNaApi } from "../api/roteador";
import type { LinhaDaSolicitacao } from "../cxhub/shared/lib/sheets/gravarLinha";
import { usarGuardaDasLinhas, type LinhaPendente } from "../cxhub/shared/lib/sheets/linhaPendente";
import type { SheetCell } from "../cxhub/shared/lib/sheets/types";
import { chaveDaCifra } from "../servidor/cifra";
import { atualizacao, caso, criarAmbiente, URL_APP, type Ambiente } from "./ambiente";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;

// Chaves fictícias, só deste teste.
const CHAVE = btoa(String.fromCharCode(...Uint8Array.from({ length: 32 }, (_, i) => i * 5 + 1)));
const OUTRA = btoa(String.fromCharCode(...Uint8Array.from({ length: 32 }, (_, i) => 200 - i)));
const chave = (s = CHAVE) => chaveDaCifra(s);

const CRIADO_EM = new Date("2026-11-04T12:59:30.000Z");
const PIX = "cliente.ficticia@exemplo.com";
// Uma linha fictícia: o carimbo, o pedido, a cliente e, na coluna 5, a chave Pix (sensível: nunca vai ao log).
const LINHA: SheetCell[] = ["04/11/2026 09:59:30", "SH1000001KS", "Cliente Fictícia", "(11) 90000-0000", "Rua Exemplo, 1", PIX];
const ID = "a1b2c3d4-0000-4000-8000-000000000001";
const ID_R = "a1b2c3d4-0000-4000-8000-0000000000aa";
const ID_C = "a1b2c3d4-0000-4000-8000-0000000000cc";
const CONTEXTO = { numeroPedido: "SH1000001KS", idAtendimento: "T-1", statusDaFila: "enfileirado" as const };

const item = (sobre: Partial<LinhaDaSolicitacao> = {}): LinhaDaSolicitacao => ({
  fluxo: "reembolso", marca: "kokeshi", linha: LINHA, idSolicitacao: ID, pedido: "SH1000001KS", criadoEm: CRIADO_EM,
  colunasSensiveis: [5], ...sobre,
});
const pendente = (sobre: Partial<LinhaDaSolicitacao> = {}, grupo = sobre.idSolicitacao ?? ID): LinhaPendente => ({
  item: item(sobre), grupo, contexto: CONTEXTO, motivo: "HTTP 429 cota de leitura",
});

type FnGravar = (...args: Parameters<DepsDasLinhas["gravar"]>) => ReturnType<DepsDasLinhas["gravar"]>;
type Gravar = Mock<FnGravar>;
const falso = (impl: FnGravar): Gravar => vi.fn<FnGravar>(impl);

/** O gravarLinhaNaPlanilha falso: grava e diz o número da linha (o 9º argumento é o `aoAchar`). */
const gravouNaLinha = (numero: number | null, status: "gravado" | "ja_existia" = "gravado"): Gravar =>
  falso(async (...args) => {
    args[8]?.(numero);
    return { status };
  });
const falhou = (motivo = "HTTP 429 cota de leitura"): Gravar => falso(async () => ({ status: "falhou", motivo }));

let a: Ambiente;
let gravar: Gravar;
let avisar: Mock<DepsDasLinhas["avisar"]>;

const guarda = (obterChave: () => Promise<CryptoKey | null> = () => chave()) => guardaDasLinhasNoBanco(() => a.deps.db, obterChave);
const guardar = (linhas: LinhaPendente[]) => guarda().guardar(linhas, a.relogio.agora());
const rodar = (sobre: Partial<DepsDasLinhas> = {}) =>
  rodarLinhasPendentes({
    db: a.deps.db, agora: () => a.relogio.agora(), ligada: () => true, chave: () => chave(), gravar, avisar,
    esperar: async () => {}, ...sobre,
  });
const naTabela = (id = ID) => a.deps.db.um("SELECT * FROM linhas_pendentes WHERE id_solicitacao = ?", [id]);
const situacao = async (id = ID) => (await guarda().situacao(id))[0];
const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(async () => {
  a = await criarAmbiente();
  gravar = gravouNaLinha(34858);
  avisar = vi.fn<DepsDasLinhas["avisar"]>(async () => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  usarGuardaDasLinhas(null);
  vi.restoreAllMocks();
});

describe("a guarda no env.DB", () => {
  it("guarda a linha cifrada (nada da cliente em claro), pendente e com a vez 1 min depois", async () => {
    await guardar([pendente()]);

    const linha = await naTabela();
    expect(linha).toMatchObject({
      id_solicitacao: ID, fluxo: "reembolso", grupo: ID, marca: "kokeshi", numero_pedido: "SH1000001KS", estado: "pendente",
      tentativas: 0, proxima_em: iso(a.relogio.agora() + PRIMEIRA_TENTATIVA_MS), registrado_em: iso(a.relogio.agora()),
    });
    expect(String(linha?.linha)).toMatch(/^v1\./);
    const tudo = JSON.stringify(linha);
    for (const pessoal of ["Cliente Fictícia", "90000-0000", "Rua Exemplo", PIX]) expect(tudo).not.toContain(pessoal);
  });

  it("sem a chave, lança: a linha nunca fica em claro no env.DB (e o gravarNasPlanilhas a manda ao log, como antes)", async () => {
    await expect(guarda(async () => null).guardar([pendente()], a.relogio.agora())).rejects.toThrow(/CIFRA_CASO_KEY/);

    expect(await guarda().situacao(ID)).toEqual([]);
  });

  it("a situação acha cada linha pelo id dela e as duas do reembolso do bot pelo id da resposta (o grupo)", async () => {
    await guardar([
      pendente({ idSolicitacao: ID_R, fluxo: "reembolso" }, ID_R),
      pendente({ idSolicitacao: ID_C, fluxo: "cancelamento" }, ID_R),
    ]);

    expect((await guarda().situacao(ID_R)).map(s => [s.fluxo, s.idSolicitacao])).toEqual([["cancelamento", ID_C], ["reembolso", ID_R]]);
    expect((await guarda().situacao(ID_C)).map(s => s.idSolicitacao)).toEqual([ID_C]);
    expect(await guarda().situacao("outro-id")).toEqual([]);
    // Nada da linha na situação: só o que identifica o caso e o estado.
    expect(JSON.stringify(await guarda().situacao(ID_R))).not.toContain("Cliente");
  });

  it("a nova falha do mesmo caso (a nova tentativa da tela) recomeça a espera com a linha nova", async () => {
    gravar = falhou();
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);
    await rodar();
    expect(await situacao()).toMatchObject({ tentativas: 1 });

    a.relogio.avancar(MINUTO);
    await guardar([pendente()]);

    expect(await situacao()).toMatchObject({ estado: "pendente", tentativas: 0, proximaTentativaEm: iso(a.relogio.agora() + PRIMEIRA_TENTATIVA_MS) });
  });
});

describe("a rodada", () => {
  it("desligada (LINHAS_PENDENTES=off ou as planilhas desligadas) não toca nada", async () => {
    await guardar([pendente()]);
    a.relogio.avancar(HORA);

    expect(await rodar({ ligada: () => false })).toEqual({ estado: "desligado" });
    expect(gravar).not.toHaveBeenCalled();
  });

  it("a primeira tentativa espera 1 min (a cota que estourou é por minuto)", async () => {
    await guardar([pendente()]);

    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS - 1_000);
    expect(await rodar()).toEqual({ estado: "nada" });
    a.relogio.avancar(1_000);
    expect(await rodar()).toMatchObject({ estado: "rodou", gravadas: 1 });
  });

  it("grava com o mesmo gravarLinhaNaPlanilha da hora (a linha, o carimbo e o caso de antes); o número da linha fica, e a cifra sai", async () => {
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toEqual({ estado: "rodou", linhas: 1, gravadas: 1, deNovo: 0, desistiu: 0, fora: 0, semVez: 0 });

    const [fluxo, marca, linha, casoDaLinha] = gravar.mock.calls[0];
    expect([fluxo, marca, linha]).toEqual(["reembolso", "kokeshi", LINHA]);
    expect(casoDaLinha).toMatchObject({ idSolicitacao: ID, pedido: "SH1000001KS" });
    // O carimbo volta a ser Date: é por ele que a conferência acha a linha que alguém repôs à mão.
    expect(casoDaLinha.criadoEm).toEqual(CRIADO_EM);
    expect(await situacao()).toMatchObject({
      estado: "gravada", tentativas: 1, numeroDaLinha: 34858, gravadaEm: iso(a.relogio.agora()), proximaTentativaEm: null,
    });
    expect((await naTabela())?.linha).toBeNull();
    expect(avisar).not.toHaveBeenCalled();
  });

  it("a linha que já estava na planilha (reposta à mão) também fecha como gravada, sem duplicar", async () => {
    gravar = gravouNaLinha(16171, "ja_existia");
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toMatchObject({ gravadas: 1 });
    expect(await situacao()).toMatchObject({ estado: "gravada", numeroDaLinha: 16171 });
  });

  it("falhou de novo: a próxima em 10, 20, 40 min…, e antes disso a linha não é a vez", async () => {
    gravar = falhou();
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toMatchObject({ deNovo: 1 });
    expect(await situacao()).toMatchObject({ estado: "pendente", tentativas: 1, proximaTentativaEm: iso(a.relogio.agora() + 10 * MINUTO) });

    a.relogio.avancar(9 * MINUTO);
    expect(await rodar()).toEqual({ estado: "nada" });
    a.relogio.avancar(MINUTO);
    await rodar();
    expect(await situacao()).toMatchObject({ tentativas: 2, proximaTentativaEm: iso(a.relogio.agora() + 20 * MINUTO) });
    expect((await naTabela())?.linha).toMatch(/^v1\./);
    expect(avisar).not.toHaveBeenCalled();
  });

  it("a espera dobra até 2 h e fica nisso", () => {
    expect([1, 2, 3, 4, 5, 6, 30].map(n => esperaDepois(n) / MINUTO)).toEqual([10, 20, 40, 80, 120, 120, 120]);
  });

  it("passados 3 dias, desiste: a linha vai ao log (sem a chave Pix), o aviso SHEET_WRITE_FAILED sai, e a cifra sai da tabela", async () => {
    gravar = falhou();
    await guardar([pendente()]);
    a.relogio.avancar(PRAZO_DA_LINHA_MS);

    expect(await rodar()).toMatchObject({ desistiu: 1 });

    expect(await situacao()).toMatchObject({ estado: "desistiu", tentativas: 1 });
    expect((await naTabela())?.linha).toBeNull();
    const registro = vi.mocked(console.error).mock.calls.map(c => String(c[0])).find(t => t.includes("linha não gravada"));
    expect(registro).toContain(ID);
    expect(registro).toContain("Cliente Fictícia");
    expect(registro).toContain("[omitido]");
    expect(registro).not.toContain(PIX);
    expect(avisar).toHaveBeenCalledTimes(1);
    const [falhas, contexto] = avisar.mock.calls[0];
    expect(falhas).toEqual([{ item: expect.objectContaining({ idSolicitacao: ID }), semFormulas: false, motivo: expect.stringContaining("tentou 1 vez em 3 dias") }]);
    expect(contexto).toEqual(CONTEXTO);
  });

  it("o caso cancelado depois da falha sai como fora, sem ir à planilha (mostraria um caso vivo)", async () => {
    const c = caso({ tipo: "REEMBOLSO", marca: "kokeshi" });
    expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
    await guardar([pendente({ idSolicitacao: c.id_solicitacao })]);
    a.relogio.avancar(30_000);
    expect((await a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [atualizacao(c.id_solicitacao)] })).status).toBe(200);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toMatchObject({ fora: 1 });
    expect(gravar).not.toHaveBeenCalled();
    expect(await situacao(c.id_solicitacao)).toMatchObject({ estado: "fora" });
    expect((await naTabela(c.id_solicitacao))?.linha).toBeNull();
  });

  it("o Cancelado que chegou antes da falha (o \"não realizado\" da tela, que vai na linha) não tira a linha", async () => {
    const c = caso({ tipo: "REEMBOLSO", marca: "kokeshi" });
    expect((await a.fila("POST", "/api/v1/casos", { casos: [c] })).status).toBe(200);
    expect((await a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [atualizacao(c.id_solicitacao)] })).status).toBe(200);
    a.relogio.avancar(1_000);
    await guardar([pendente({ idSolicitacao: c.id_solicitacao })]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toMatchObject({ gravadas: 1 });
  });

  it("sem as fórmulas da operação: a linha está lá (gravada), e o aviso das fórmulas sai, como na hora", async () => {
    gravar = falso(async () => ({ status: "sem_formulas", motivo: "o molde não respondeu" }));
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar()).toMatchObject({ gravadas: 1 });
    expect(await situacao()).toMatchObject({ estado: "gravada", motivo: expect.stringContaining("sem as fórmulas") });
    expect(avisar).toHaveBeenCalledWith([expect.objectContaining({ semFormulas: true })], CONTEXTO);
  });

  it("a cifra que não se lê (a chave trocada) desiste da linha sem gravar", async () => {
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar({ chave: () => chave(OUTRA) })).toMatchObject({ desistiu: 1 });
    expect(gravar).not.toHaveBeenCalled();
    expect(await situacao()).toMatchObject({ estado: "desistiu", motivo: "a linha guardada não pôde ser lida" });
  });

  it("sem a chave na rodada, não toca nada (a linha espera a chave voltar)", async () => {
    await guardar([pendente()]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);

    expect(await rodar({ chave: async () => null })).toEqual({ estado: "sem_chave", linhas: 1 });
    expect(await situacao()).toMatchObject({ estado: "pendente", tentativas: 0 });
  });

  it("o teto da rodada: sem 8 s sobrando, a linha seguinte fica para a próxima rodada", async () => {
    await guardar([1, 2, 3].map(n => pendente({ idSolicitacao: `${ID.slice(0, -1)}${n}` })));
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);
    // Cada gravação leva 10 s: a 1ª começa em 0 s, a 2ª em 10 s, e em 20 s sobram 5 s dos 25.
    gravar = falso(async () => {
      a.relogio.avancar(10_000);
      return { status: "gravado" };
    });

    expect(await rodar()).toMatchObject({ linhas: 3, gravadas: 2, semVez: 1 });
  });
});

describe("GET /api/planilha/linha", () => {
  const perguntar = async (id: string) => {
    const r = await tratarNaApi(new Request(`${URL_APP}/api/planilha/linha?idSolicitacao=${encodeURIComponent(id)}`));
    return { status: r.status, json: await r.json() };
  };

  it("id fora do formato ⇒ 400", async () => {
    usarGuardaDasLinhas(guarda());
    expect(await perguntar("não é id")).toMatchObject({ status: 400, json: { code: "INVALID_REQUEST" } });
  });

  it("sem a guarda (fora do Worker) ⇒ 503", async () => {
    expect(await perguntar(ID)).toMatchObject({ status: 503, json: { code: "UNAVAILABLE" } });
  });

  it("nenhuma linha guardada ⇒ sem_registro (entrou na hora)", async () => {
    usarGuardaDasLinhas(guarda());
    expect(await perguntar(ID)).toMatchObject({ status: 200, json: { code: "SUCCESS", estado: "sem_registro", linhas: [] } });
  });

  it("pendente ⇒ diz quando a próxima tentativa sai; gravada ⇒ diz a hora (Brasília) e a linha", async () => {
    usarGuardaDasLinhas(guarda());
    await guardar([pendente()]);

    const antes = await perguntar(ID);
    expect(antes).toMatchObject({ status: 200, json: { estado: "pendente", idSolicitacao: ID } });
    expect(antes.json.message).toContain("tenta de novo a partir de 04/11/2026 10:01");

    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);
    await rodar();
    const depois = await perguntar(ID);
    expect(depois.json).toMatchObject({
      code: "SUCCESS", estado: "gravada",
      linhas: [{
        idSolicitacao: ID, fluxo: "reembolso", marca: "kokeshi", numeroPedido: "SH1000001KS", estado: "gravada", numeroDaLinha: 34858,
        fila: "enfileirado",
      }],
    });
    expect(depois.json.message).toBe("A linha entrou na planilha em 04/11/2026 10:01, na nova tentativa do CX Hub (reembolso, linha 34858).");
    expect(JSON.stringify(depois.json)).not.toContain("Cliente");
  });

  it("a fila incerta na hora da falha vem na linha (quem pergunta não dá o caso por resolvido só pela planilha)", async () => {
    usarGuardaDasLinhas(guarda());
    await guardar([{ ...pendente(), contexto: { ...CONTEXTO, statusDaFila: "incerto" } }]);

    expect((await perguntar(ID)).json.linhas).toEqual([expect.objectContaining({ fila: "incerto" })]);
  });

  it("o reembolso do bot com uma linha ainda pendente fica pendente, mesmo com a outra gravada", async () => {
    usarGuardaDasLinhas(guarda());
    await guardar([
      pendente({ idSolicitacao: ID_R, fluxo: "reembolso" }, ID_R),
      pendente({ idSolicitacao: ID_C, fluxo: "cancelamento" }, ID_R),
    ]);
    a.relogio.avancar(PRIMEIRA_TENTATIVA_MS);
    gravar = falso(async (...args) => (args[0] === "reembolso" ? { status: "gravado" } : { status: "falhou", motivo: "HTTP 429" }));
    await rodar();

    expect((await perguntar(ID_R)).json.estado).toBe("pendente");
  });
});
