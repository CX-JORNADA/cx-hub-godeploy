// O reenvio no Bling da Denavita e da Gobeaute (api/reenviosNoBling.ts, 2026-12-08): a reserva de cada pedido no env.DB,
// a rodada do cron que termina o pendente e as células da linha que ela reescreve. O Bling, a planilha, a Shopify e a
// entrega à fila são falsos; o env.DB é o SQLite em memória, com os casos gravados pela própria fila.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  celulasDoDesfechoNoBling,
  dependenciasDaRodadaNoBling,
  DESISTE_DEPOIS_DE_MS,
  EM_ANDAMENTO_ESQUECIDO_MS,
  guardaDoBlingNoBanco,
  INTERVALO_ENTRE_TENTATIVAS_MS,
  terminarReenviosNoBling,
  type DepsDaRodadaNoBling,
  type LinhaNaPlanilha,
  type PendenciaNoBling,
} from "../api/reenviosNoBling";
import { colunasDaAutomacao } from "../cxhub/modules/reenvios/actions/buildResendRow";
import {
  comentarioGeralDoPendente,
  NFD_SEM_CONFIRMACAO,
  NOTA_DO_PENDENTE_NO_BLING,
  type ConclusaoNoBling,
  type GuardaDoBling,
  type ReservaNoBling,
} from "../cxhub/modules/reenvios/actions/reenvioNoBling";
import { colunaDoCabecalho } from "../cxhub/shared/lib/sheets/cabecalhos";
import type { SheetCell } from "../cxhub/shared/lib/sheets/types";
import { banco } from "../servidor/banco";
import { atualizacao, bancoEmMemoria, caso, criarAmbiente, type Ambiente } from "./ambiente";

const HORA = 60 * 60_000;
const CRIADO_EM = "2026-11-04T12:00:00.000Z";
const T0 = Date.parse("2026-11-04T12:00:30.000Z");

function reserva(sobre: Partial<ReservaNoBling> = {}): ReservaNoBling {
  return {
    idSolicitacao: "caso-1",
    marca: "denavita",
    numeroPedido: "SH1234567DN",
    chavePedido: "SH1234567",
    criadoEm: Date.parse(CRIADO_EM),
    emNomeDe: "agente@exemplo.com",
    corpo: { skus: ["DN-COLAGENO-30"] },
    ...sobre,
  };
}

/** A NFD que a busca ou a emissão devolveu (autorizada). */
const NFD = { returnInvoiceId: 1, blingNfeId: "900", situacao: 5 };

const PENDENTE: ConclusaoNoBling = { situacao: "pendente", shopifyOrderId: "42", reenviosAntes: 0, motivo: "a NFD de devolução ainda não foi autorizada (Pendente)", pedidoNovo: null };

beforeEach(() => {
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

// ─── A guarda ────────────────────────────────────────────────────────────────────────────────────

describe("a reserva do pedido", () => {
  function guarda(): { g: GuardaDoBling; linha: (id: string) => Promise<Record<string, unknown> | undefined> } {
    const db = banco(bancoEmMemoria());
    return { g: guardaDoBlingNoBanco(() => db), linha: id => db.um("SELECT * FROM reenvios_no_bling WHERE id_solicitacao = ?", [id]) };
  }

  it("a primeira reserva; a segunda do mesmo pedido espera (no Bling agora, pendente) e registra com o criado", async () => {
    const { g } = guarda();
    expect(await g.reservar(reserva(), T0)).toEqual({ tipo: "reservado" });
    expect(await g.reservar(reserva({ idSolicitacao: "caso-2" }), T0 + 1_000)).toEqual({ tipo: "ocupado", situacao: "em_andamento", pedidoNovo: null });

    await g.concluir("caso-1", PENDENTE, T0 + 2_000);
    expect(await g.reservar(reserva({ idSolicitacao: "caso-2" }), T0 + 3_000)).toEqual({ tipo: "ocupado", situacao: "pendente", pedidoNovo: null });

    await g.concluir("caso-1", { ...PENDENTE, situacao: "criado", motivo: null, pedidoNovo: "#1021-R-1" }, T0 + 4_000);
    expect(await g.reservar(reserva({ idSolicitacao: "caso-2" }), T0 + 5_000)).toEqual({ tipo: "ocupado", situacao: "criado", pedidoNovo: "#1021-R-1" });
    // Depois das 24 h, o reenvio criado não segura mais o pedido.
    expect(await g.reservar(reserva({ idSolicitacao: "caso-3" }), T0 + 4_000 + 24 * HORA + 1)).toEqual({ tipo: "reservado" });
  });

  it("não seguram: a chamada que caiu (10 min), o manual, outra marca e o GC de mesmos dígitos", async () => {
    const { g } = guarda();
    await g.reservar(reserva(), T0);
    expect(await g.reservar(reserva({ idSolicitacao: "caso-2", marca: "gobeaute" }), T0)).toEqual({ tipo: "reservado" });
    expect(await g.reservar(reserva({ idSolicitacao: "caso-3", chavePedido: "GC1234567" }), T0)).toEqual({ tipo: "reservado" });
    expect(await g.reservar(reserva({ idSolicitacao: "caso-4" }), T0 + EM_ANDAMENTO_ESQUECIDO_MS + 1)).toEqual({ tipo: "reservado" });
    await g.concluir("caso-4", { ...PENDENTE, situacao: "manual", motivo: "SKU recusado" }, T0 + EM_ANDAMENTO_ESQUECIDO_MS + 2);
    expect(await g.reservar(reserva({ idSolicitacao: "caso-5" }), T0 + EM_ANDAMENTO_ESQUECIDO_MS + 3)).toEqual({ tipo: "reservado" });
  });

  it("a mesma solicitação de novo não reserva duas vezes", async () => {
    const { g } = guarda();
    await g.reservar(reserva(), T0);
    await g.concluir("caso-1", { ...PENDENTE, situacao: "manual", motivo: "x" }, T0);
    expect((await g.reservar(reserva(), T0 + 1)).tipo).toBe("ocupado");
  });

  it("a contagem de antes, uma vez guardada, nunca muda; concluir o que não existe falha", async () => {
    const { g, linha } = guarda();
    await g.reservar(reserva(), T0);
    await g.anotarReenviosAntes("caso-1", "42", 0, T0 + 1);
    await g.concluir("caso-1", { ...PENDENTE, reenviosAntes: 3 }, T0 + 2);
    expect(await linha("caso-1")).toMatchObject({ reenvios_antes: 0, shopify_order_id: "42", situacao: "pendente", pendente_desde: new Date(T0 + 2).toISOString() });
    await expect(g.concluir("nao-existe", PENDENTE, T0)).rejects.toThrow("a reserva da solicitação não está no env.DB");
  });

  it("a NFD pedida fica guardada e nunca muda; sem a linha, falha (e a NFD não é pedida)", async () => {
    const { g, linha } = guarda();
    await g.reservar(reserva(), T0);
    expect(await linha("caso-1")).toMatchObject({ nfd_pedida_em: null });
    await g.anotarNfdPedida("caso-1", T0 + 1);
    await g.anotarNfdPedida("caso-1", T0 + 5);
    expect(await linha("caso-1")).toMatchObject({ nfd_pedida_em: new Date(T0 + 1).toISOString() });
    await expect(g.anotarNfdPedida("nao-existe", T0)).rejects.toThrow("a reserva da solicitação não está no env.DB");
  });

  it("a tabela de antes ganha a coluna, e as linhas que já existiam contam como NFD pedida", async () => {
    const db = banco(bancoEmMemoria());
    // A tabela como a v38 a criou: sem a coluna da NFD pedida, com um pendente do fluxo de antes.
    await db.exec(`CREATE TABLE reenvios_no_bling (
      id_solicitacao TEXT PRIMARY KEY, marca TEXT NOT NULL, numero_pedido TEXT NOT NULL, chave_pedido TEXT NOT NULL,
      criado_em_utc TEXT NOT NULL, em_nome_de TEXT NOT NULL, corpo TEXT NOT NULL, shopify_order_id TEXT,
      reenvios_antes INTEGER, situacao TEXT NOT NULL, anotado INTEGER NOT NULL DEFAULT 1, motivo TEXT, pedido_novo TEXT,
      reservado_em TEXT NOT NULL, pendente_desde TEXT, tentativas INTEGER NOT NULL DEFAULT 0, ultima_tentativa TEXT,
      mudou_em TEXT NOT NULL)`);
    await db.exec(
      `INSERT INTO reenvios_no_bling (id_solicitacao, marca, numero_pedido, chave_pedido, criado_em_utc, em_nome_de, corpo,
         situacao, reservado_em, mudou_em) VALUES ('antigo', 'denavita', 'SH7654321DN', 'SH7654321', ?, 'a@exemplo.com', '{}', 'pendente', ?, ?)`,
      [CRIADO_EM, CRIADO_EM, CRIADO_EM],
    );
    const g = guardaDoBlingNoBanco(() => db);

    expect(await g.reservar(reserva(), T0)).toEqual({ tipo: "reservado" });

    expect(await db.um("SELECT nfd_pedida_em FROM reenvios_no_bling WHERE id_solicitacao = 'antigo'")).toEqual({ nfd_pedida_em: CRIADO_EM });
    expect(await db.um("SELECT nfd_pedida_em FROM reenvios_no_bling WHERE id_solicitacao = 'caso-1'")).toEqual({ nfd_pedida_em: null });
  });
});

// ─── A rodada ────────────────────────────────────────────────────────────────────────────────────

const OPERACAO = (cabecalho: string) => {
  const letra = colunaDoCabecalho("reenvio", "denavita", cabecalho) as string;
  let n = 0;
  for (const c of letra) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};
const OBSERVACOES = colunasDaAutomacao("denavita").comentarios[0];

function linhaDaPlanilha(sobre: Record<number, SheetCell> = {}): LinhaNaPlanilha {
  const valores: SheetCell[] = Array.from({ length: 45 }, () => "");
  valores[OBSERVACOES] = `${NOTA_DO_PENDENTE_NO_BLING} | Cliente pediu urgência`;
  valores[OPERACAO("Comentários Gerais")] = comentarioGeralDoPendente("04/11/2026");
  for (const [i, v] of Object.entries(sobre)) valores[Number(i)] = v;
  return { marca: "denavita", spreadsheetId: "planilha-denavita", aba: "Respostas", numero: 57, valores };
}

interface Cenario {
  a: Ambiente;
  g: GuardaDoBling;
  d: DepsDaRodadaNoBling & { [k in "levar" | "idNaShopify" | "lerLinha" | "escreverLinha" | "enfileirar" | "avisar"]: ReturnType<typeof vi.fn> };
  relogio: { ms: number };
  linha: (id: string) => Promise<Record<string, unknown> | undefined>;
}

async function cenario(): Promise<Cenario> {
  const a = await criarAmbiente();
  const relogio = { ms: T0 + INTERVALO_ENTRE_TENTATIVAS_MS + 1 };
  const d = {
    db: a.deps.db,
    agora: () => relogio.ms,
    ligado: () => true,
    acesso: () => ({ ok: true as const, base: "https://bling-resender.exemplo", chave: "k" }),
    levar: vi.fn(async () => ({ tipo: "criado" as const, pedidoNovo: "#1021-R-1", nfd: NFD, reenviosAntes: 0 })),
    idNaShopify: vi.fn(async () => ({ tipo: "achado" as const, id: "42" })),
    lerLinha: vi.fn(async () => linhaDaPlanilha()),
    escreverLinha: vi.fn(async () => {}),
    enfileirar: vi.fn(async () => ({ status: "enfileirado" as const })),
    avisar: vi.fn(async () => true),
  };
  return {
    a, d, relogio,
    g: guardaDoBlingNoBanco(() => a.deps.db),
    linha: id => a.deps.db.um("SELECT * FROM reenvios_no_bling WHERE id_solicitacao = ?", [id]),
  };
}

/** O caso na fila (com a execução que o CX Hub pôs) e a pendência que a chamada deixou. */
async function pendente(c: Cenario, sobre: { semCaso?: boolean; execucao?: Record<string, unknown>; reserva?: Partial<ReservaNoBling>; conclusao?: Partial<ConclusaoNoBling> } = {}) {
  const novo = caso({ tipo: "REENVIO", marca: "denavita", numero_pedido: "SH1234567DN", criado_em: CRIADO_EM });
  if (!sobre.semCaso) {
    expect((await c.a.fila("POST", "/api/v1/casos", { casos: [novo] })).status).toBe(200);
    const execucao = atualizacao(novo.id_solicitacao, { atualizado_em: CRIADO_EM, campos: sobre.execucao ?? { status_execucao: "Pendente", responsavel_execucao: "Automação" } });
    expect((await c.a.fila("POST", "/api/v1/atualizacoes", { atualizacoes: [execucao] })).status).toBe(200);
  }
  await c.g.reservar(reserva({ idSolicitacao: novo.id_solicitacao, ...sobre.reserva }), T0);
  await c.g.concluir(novo.id_solicitacao, { ...PENDENTE, ...sobre.conclusao }, T0);
  return novo.id_solicitacao;
}

describe("a rodada do cron", () => {
  it("o pendente que sai: a linha marcada e trocada a nota, o caso Realizado, a guarda criada e anotada", async () => {
    const c = await cenario();
    const id = await pendente(c);

    const resumo = await terminarReenviosNoBling(c.d);

    expect(resumo).toMatchObject({ criados: 1, pendentes: 0, falhas: 0 });
    expect(c.d.levar).toHaveBeenCalledWith(
      expect.objectContaining({ marca: "denavita", emNomeDe: "agente@exemplo.com" }),
      { shopifyOrderId: "42", corpo: { skus: ["DN-COLAGENO-30"] }, reenviosAntes: 0, nfdPedida: false },
      expect.objectContaining({ esperarNfdMs: 0 }),
    );
    const [, celulas] = c.d.escreverLinha.mock.calls[0];
    expect(celulas.digitadas).toEqual(expect.arrayContaining([
      { coluna: OPERACAO("Reenvio Feito"), valor: "TRUE" },
      { coluna: OPERACAO("Executor"), valor: "Automação" },
      { coluna: OPERACAO("Data NFD"), valor: "04/11/2026" },
    ]));
    expect(celulas.texto).toEqual(expect.arrayContaining([
      { coluna: OBSERVACOES, valor: "[CXHub] Reenvio #1021-R-1 criado no Bling pelo CX Hub, com a NFD de devolução. | Cliente pediu urgência" },
      { coluna: OPERACAO("Comentários Gerais"), valor: "04/11/2026 CX Hub: reenvio #1021-R-1 criado no Bling" },
    ]));
    expect(c.d.enfileirar).toHaveBeenCalledWith(id, { status_execucao: "Realizado", data_execucao: "04/11/2026", responsavel_execucao: "Automação" }, expect.any(Number));
    expect(await c.linha(id)).toMatchObject({ situacao: "criado", anotado: 1, pedido_novo: "#1021-R-1", tentativas: 2 });
  });

  it("a NFD é pedida uma vez só: a rodada guarda o pedido, e a seguinte vai com ela já pedida", async () => {
    const c = await cenario();
    const id = await pendente(c);
    // O bling-resender falso: a rodada pede a NFD (a guarda anota antes do POST) e o reenvio fica sem resposta.
    c.d.levar.mockImplementation(async (_c: unknown, _e: unknown, opcoes: { aoPedirNfd?: () => Promise<void> }) => {
      await opcoes.aoPedirNfd?.();
      return { tipo: "pendente" as const, motivo: "o reenvio ficou sem resposta (HTTP 504)", reenviosAntes: 0 };
    });

    await terminarReenviosNoBling(c.d);
    expect(c.d.levar.mock.calls[0][1]).toMatchObject({ nfdPedida: false });
    expect(await c.linha(id)).toMatchObject({ situacao: "pendente", nfd_pedida_em: new Date(c.relogio.ms).toISOString() });

    c.relogio.ms += INTERVALO_ENTRE_TENTATIVAS_MS;
    await terminarReenviosNoBling(c.d);
    expect(c.d.levar.mock.calls[1][1]).toMatchObject({ nfdPedida: true });
  });

  it("o reenvio criado sem a NFD na resposta: a linha não afirma a NFD nem a data dela", async () => {
    const c = await cenario();
    await pendente(c);
    c.d.levar.mockResolvedValue({ tipo: "criado", pedidoNovo: "#1021-R-1", nfd: null, reenviosAntes: 0 });

    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ criados: 1 });

    const [, celulas] = c.d.escreverLinha.mock.calls[0];
    expect(celulas.digitadas.map((x: { coluna: number }) => x.coluna)).not.toContain(OPERACAO("Data NFD"));
    expect(celulas.texto).toContainEqual({
      coluna: OBSERVACOES,
      valor: `[CXHub] Reenvio #1021-R-1 criado no Bling pelo CX Hub (${NFD_SEM_CONFIRMACAO}). | Cliente pediu urgência`,
    });
  });

  it("ainda pendente: troca o motivo e só volta depois de 9 min", async () => {
    const c = await cenario();
    const id = await pendente(c);
    c.d.levar.mockResolvedValue({ tipo: "pendente", motivo: "o reenvio ficou sem resposta (HTTP 504)", reenviosAntes: 0 });

    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ pendentes: 1 });
    expect(await c.linha(id)).toMatchObject({ situacao: "pendente", motivo: "o reenvio ficou sem resposta (HTTP 504)", anotado: 1 });

    c.relogio.ms += 60_000;
    await terminarReenviosNoBling(c.d);
    expect(c.d.levar).toHaveBeenCalledTimes(1);
    c.relogio.ms += INTERVALO_ENTRE_TENTATIVAS_MS;
    await terminarReenviosNoBling(c.d);
    expect(c.d.levar).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["o caso tem outra execução na fila", { execucao: { status_execucao: "Cancelado", responsavel_execucao: "Ana" } }, null],
    ["o caso não está na fila", { semCaso: true }, null],
    ["a planilha tem o Reenvio Feito marcado", {}, { [OPERACAO("Reenvio Feito")]: true }],
    ["a planilha diz cancelado no Status do Reenvio", {}, { [OPERACAO("Status do Reenvio")]: "Cancelado pela cliente" }],
  ])("para sem escrever nada quando %s", async (_, sobre, celulas) => {
    const c = await cenario();
    const id = await pendente(c, sobre);
    if (celulas) c.d.lerLinha.mockResolvedValue(linhaDaPlanilha(celulas));

    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ parados: 1 });

    expect(c.d.levar).not.toHaveBeenCalled();
    expect(c.d.escreverLinha).not.toHaveBeenCalled();
    expect(c.d.enfileirar).not.toHaveBeenCalled();
    expect(await c.linha(id)).toMatchObject({ situacao: "manual", anotado: 1 });
  });

  it("depois de 24 h, devolve à operação: aviso, a nota trocada e o caso sem o \"Automação\"", async () => {
    const c = await cenario();
    const id = await pendente(c);
    c.relogio.ms = T0 + DESISTE_DEPOIS_DE_MS;

    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ desistidos: 1, manuais: 1 });

    expect(c.d.levar).not.toHaveBeenCalled();
    expect(c.d.avisar).toHaveBeenCalledWith(expect.objectContaining({ reason: "BLING_UNAVAILABLE", requestId: id, agruparPor: "denavita" }));
    const [, celulas] = c.d.escreverLinha.mock.calls[0];
    expect(celulas.digitadas).toEqual([]);
    expect(celulas.texto).toContainEqual({
      coluna: OBSERVACOES,
      valor: expect.stringContaining("[CXHub] Reenvio não criado no Bling (passaram 24 h e o reenvio não saiu"),
    });
    expect(c.d.enfileirar).toHaveBeenCalledWith(id, { status_execucao: "Pendente", responsavel_execucao: "" }, expect.any(Number));
    expect(await c.linha(id)).toMatchObject({ situacao: "manual", anotado: 1 });
  });

  it("a planilha que falha: o desfecho fica guardado, e a rodada seguinte só anota, sem voltar ao Bling", async () => {
    const c = await cenario();
    const id = await pendente(c);
    c.d.escreverLinha.mockRejectedValueOnce(new Error("Google 503"));

    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ criados: 1, falhas: 1 });
    expect(await c.linha(id)).toMatchObject({ situacao: "criado", anotado: 0 });
    expect(c.d.enfileirar).not.toHaveBeenCalled();

    c.relogio.ms += 10 * 60_000;
    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ anotados: 1 });
    expect(c.d.levar).toHaveBeenCalledTimes(1);
    expect(c.d.enfileirar).toHaveBeenCalledWith(id, expect.objectContaining({ status_execucao: "Realizado" }), expect.any(Number));
    expect(await c.linha(id)).toMatchObject({ anotado: 1 });
  });

  it("desligado, o pendente espera; sem o id da Shopify, lê e guarda; a chamada que caiu vira manual", async () => {
    const c = await cenario();
    const id = await pendente(c, { conclusao: { shopifyOrderId: null } });
    c.d.ligado = () => false;
    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ pendentes: 1 });
    expect(c.d.levar).not.toHaveBeenCalled();
    expect(await c.linha(id)).toMatchObject({ situacao: "pendente", motivo: "o REENVIO_NO_BLING está desligado" });

    c.d.ligado = () => true;
    c.relogio.ms += INTERVALO_ENTRE_TENTATIVAS_MS;
    await terminarReenviosNoBling(c.d);
    expect(c.d.idNaShopify).toHaveBeenCalledWith("denavita", "SH1234567DN", expect.any(Number));
    expect(await c.linha(id)).toMatchObject({ shopify_order_id: "42", situacao: "criado" });

    await c.g.reservar(reserva({ idSolicitacao: "caiu", chavePedido: "SH999" }), c.relogio.ms);
    c.relogio.ms += EM_ANDAMENTO_ESQUECIDO_MS;
    expect(await terminarReenviosNoBling(c.d)).toMatchObject({ esquecidos: 1 });
    expect(await c.linha("caiu")).toMatchObject({ situacao: "manual", anotado: 1 });
  });
});

describe("as células do desfecho", () => {
  it("o que alguém digitou fica; repetir não escreve de novo", () => {
    const linha = linhaDaPlanilha({ [OPERACAO("Executor")]: "Bia", [OPERACAO("Responsável Reenvio")]: "Bia" });
    const r = { tipo: "criado" as const, pedidoNovo: "#1021-R-1", nfd: null };

    const celulas = celulasDoDesfechoNoBling(linha, r, { hoje: "05/11/2026", nfd: "04/11/2026" });

    expect(celulas.digitadas.map(c => c.coluna)).not.toContain(OPERACAO("Executor"));
    expect(celulas.digitadas.map(c => c.coluna)).not.toContain(OPERACAO("Responsável Reenvio"));
    for (const c of [...celulas.digitadas, ...celulas.texto]) linha.valores[c.coluna] = c.coluna === OPERACAO("Reenvio Feito") ? true : c.valor;
    expect(celulasDoDesfechoNoBling(linha, r, { hoje: "05/11/2026", nfd: "04/11/2026" })).toEqual({ digitadas: [], texto: [] });
  });

  it("sem o comentário da pendência, o novo vai depois do que está", () => {
    const linha = linhaDaPlanilha({ [OPERACAO("Comentários Gerais")]: "04/11/2026 Bia: liguei para a cliente" });
    const { texto } = celulasDoDesfechoNoBling(linha, { tipo: "manual", motivo: "SKU recusado" }, { hoje: "05/11/2026", nfd: "04/11/2026" });
    expect(texto).toContainEqual({
      coluna: OPERACAO("Comentários Gerais"),
      valor: "04/11/2026 Bia: liguei para a cliente | 05/11/2026 CX Hub: reenvio não criado no Bling (SKU recusado). Faça à mão.",
    });
  });
});

describe("as planilhas desligadas (o padrão desde 2026-12-11)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("a linha da Denavita nunca é lida: null, sem chamar o Google (o desfecho vai só à fila)", async () => {
    // Tudo configurado, menos o interruptor: se ele não valesse, haveria chamada ao Google.
    vi.stubEnv("PLANILHAS", "");
    vi.stubEnv("SHEETS_ENV", "prod");
    vi.stubEnv("GOOGLE_PLANILHAS_EMAIL", "cxhub@projeto-teste.iam.gserviceaccount.com");
    vi.stubEnv("GOOGLE_PLANILHAS_TOKEN", "chave-de-teste");
    const rede = vi.spyOn(globalThis, "fetch");
    const pendencia = { idSolicitacao: "x", marca: "denavita", numeroPedido: "SH1DN", criadoEm: Date.now() } as PendenciaNoBling;

    const linha = await dependenciasDaRodadaNoBling({} as never).lerLinha(pendencia, Date.now() + 10_000);

    expect(linha).toBeNull();
    expect(rede).not.toHaveBeenCalled();
  });
});
