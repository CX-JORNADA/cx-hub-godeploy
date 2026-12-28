// A memória da cotação do bot no env.DB (api/cacheDaCotacao.ts) e a cotação que a usa (cotacaoServer.cotarReenvio): a
// resposta do site por marca e CEP, por 3 dias (o mesmo CEP em outro pedido não pergunta de novo), o "sem resposta", que
// nunca é guardado, e a nova tentativa na falha passageira. O site é uma busca falsa; o env.DB, o SQLite em memória.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardaDaCotacaoNoBanco } from "../api/cacheDaCotacao";
import { API_COTACAO_SITE, type OpcaoDoSite } from "../cxhub/shared/lib/cotacao/cotacao";
import {
  chaveDaCotacao,
  cotarReenvio,
  type DepsDaCotacao,
  type PedidoParaCotar,
  usarGuardaDaCotacao,
  VALIDADE_DA_COTACAO_MS,
} from "../cxhub/shared/lib/cotacao/cotacaoServer";
import { banco } from "../servidor/banco";
import { bancoEmMemoria } from "./ambiente";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const HORA = 60 * 60_000;
const CHAVE = "chave-ficticia-da-cotacao";
const CEP = "01310100";

type Resposta = { status: number; corpo: unknown; retryAfter?: string };
const quotes = (...q: unknown[]): Resposta => ({ status: 200, corpo: { quotes: q } });
const q = (service_code: string, service: string, price: number, days: number) => ({ service_code, name: "Normal", service, price, days, quote_id: 1 });
/** A original (DiasLog Standard) fora da resposta: a J&T é a troca. */
const TROCA_PELA_JT = quotes(q("NORMAL_J&T", "J&T", 6.9, 3), q("NORMAL_ANJUN_EXPRESS", "Anjun Express", 12.9, 2));
const FORA: Resposta = { status: 503, corpo: { error: "indisponivel" } };

const JT: OpcaoDoSite = { servico: "J&T", nome: "J&T", modalidade: "Normal", preco: 6.9, prazoDias: 3 };

function montar(responder: () => Resposta = () => TROCA_PELA_JT) {
  const db = banco(bancoEmMemoria());
  let agora = T0;
  const relogio = () => agora;
  usarGuardaDaCotacao(guardaDaCotacaoNoBanco(() => db, relogio));
  const chamadas: Array<{ url: string; chave: string | null; corpo: Record<string, unknown> }> = [];
  const deps: DepsDaCotacao = {
    agora: relogio,
    // A pausa do 429 espera pelo relógio: a espera falsa o faz andar.
    esperar: async ms => { agora += ms; },
    // Sem a remessa no Data Mart: 1 kg.
    consultar: async () => [],
    busca: async (url, init) => {
      chamadas.push({ url, chave: new Headers(init.headers).get("x-api-key"), corpo: JSON.parse(String(init.body)) });
      const r = responder();
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (r.retryAfter) headers["retry-after"] = r.retryAfter;
      return new Response(JSON.stringify(r.corpo), { status: r.status, headers });
    },
  };
  const pedido = (sobre: Partial<PedidoParaCotar> = {}): PedidoParaCotar => ({
    marca: "lescent",
    numeroPedido: "SH220183LC",
    original: { serviceName: "EXPRESSO_DIASLOG_STANDARD", nome: "DiasLog Standard" },
    destino: CEP,
    itens: [{ sku: "SKU-A", quantidade: 2, preco: 75 }],
    prazo: agora + 25_000,
    ...sobre,
  });
  return {
    db,
    chamadas,
    cotar: (sobre: Partial<PedidoParaCotar> = {}) => cotarReenvio(pedido(sobre), () => true, deps),
    andar: (ms: number) => { agora += ms; },
    agora: relogio,
  };
}

beforeEach(() => {
  vi.stubEnv("COTACAO_GOBEAUTE_API_KEY", CHAVE);
  // Aqui só o site responde; as duas juntas estão em cotacaoDasDuasFontes.test.ts.
  vi.stubEnv("INTELIPOST_GATEWAY_URL", "");
  vi.stubEnv("INTELIPOST_GATEWAY_KEY", "");
});
afterEach(() => {
  usarGuardaDaCotacao(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("a guarda no env.DB", () => {
  it("guarda e lê de volta a resposta; a nova substitui a velha; a de antes de `desde` não volta", async () => {
    const db = banco(bancoEmMemoria());
    const g = guardaDaCotacaoNoBanco(() => db, () => T0);
    const chave = chaveDaCotacao("lescent", CEP);
    expect(await g.ler(chave, T0 - HORA)).toBeNull();
    await g.guardar(chave, { opcoes: [JT], em: T0 - 2 * HORA });
    expect(await g.ler(chave, T0 - HORA)).toBeNull();
    expect(await g.ler(chave, T0 - 3 * HORA)).toEqual({ opcoes: [JT], em: T0 - 2 * HORA });
    await g.guardar(chave, { opcoes: [{ ...JT, semQuoteId: true }], em: T0 });
    expect(await g.ler(chave, T0 - HORA)).toEqual({ opcoes: [{ ...JT, semQuoteId: true }], em: T0 });
    expect(await g.ler(chaveDaCotacao("lescent", "22041001"), 0)).toBeNull();
  });

  it("a resposta sem nenhuma opção é guardada; a cópia ilegível vale como ausente", async () => {
    const db = banco(bancoEmMemoria());
    const g = guardaDaCotacaoNoBanco(() => db, () => T0);
    const chave = chaveDaCotacao("lescent", CEP);
    await g.guardar(chave, { opcoes: [], em: T0 });
    expect(await g.ler(chave, T0 - HORA)).toEqual({ opcoes: [], em: T0 });
    await db.exec("UPDATE cache_cotacao_site SET opcoes = 'não é json'");
    expect(await g.ler(chave, T0 - HORA)).toBeNull();
    await db.exec(`UPDATE cache_cotacao_site SET opcoes = '[{"nome":"sem serviço"}]'`);
    expect(await g.ler(chave, T0 - HORA)).toBeNull();
  });

  it("a poda apaga a resposta de mais de 3 dias, no máximo uma vez por hora", async () => {
    const db = banco(bancoEmMemoria());
    let agora = T0;
    const g = guardaDaCotacaoNoBanco(() => db, () => agora);
    const quantos = async () => Number((await db.um("SELECT count(*) AS n FROM cache_cotacao_site"))?.n);

    await g.guardar("lescent|velho", { opcoes: [], em: T0 - VALIDADE_DA_COTACAO_MS - 1 });
    expect(await quantos()).toBe(0);

    agora += 10 * 60_000;
    await g.guardar("lescent|velho", { opcoes: [], em: T0 - VALIDADE_DA_COTACAO_MS - 1 });
    await g.guardar("lescent|novo", { opcoes: [JT], em: agora });
    expect(await quantos()).toBe(2);

    agora = T0 + HORA;
    await g.guardar("lescent|novo", { opcoes: [JT], em: agora });
    expect(await quantos()).toBe(1);
  });

  it("as tabelas da Intelipost (até a v41) saem na primeira leitura", async () => {
    const db = banco(bancoEmMemoria());
    await db.exec("CREATE TABLE cache_cotacao_cadastro (conta TEXT PRIMARY KEY, metodos TEXT NOT NULL, lido_em TEXT NOT NULL)");
    await db.exec("CREATE TABLE cache_cotacao_veredito (chave TEXT PRIMARY KEY, resultado TEXT NOT NULL, prazo_dias REAL, preco REAL, em TEXT NOT NULL)");
    await guardaDaCotacaoNoBanco(() => db).ler("lescent|x", 0);
    const tabelas = (await db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cache_cotacao%'")).map(l => l.name);
    expect(tabelas).toEqual(["cache_cotacao_site"]);
  });
});

describe("a pergunta ao site", () => {
  it("POST na marca, com a chave no x-api-key e o corpo do CEP e dos SKUs", async () => {
    const m = montar();
    const c = await m.cotar();
    expect(c.fonte).toBe("site");
    expect(c.pesoEstimado).toBe(true);
    expect(m.chamadas).toHaveLength(1);
    expect(m.chamadas[0]).toMatchObject({
      url: `${API_COTACAO_SITE}/lescent`,
      chave: CHAVE,
      corpo: { zipcode: "01310-100", skus: [{ sku: "SKU-A", quantity: 2, weight: 0.5, price: 75 }], cart: { promocode: null } },
    });
    expect(c.decisao).toMatchObject({ tipo: "troca", nova: { servico: "J&T" } });
  });

  it("a falha passageira (5xx, rede, tempo) tem uma nova tentativa; a chave recusada não", async () => {
    const fora = montar(() => FORA);
    expect((await fora.cotar()).decisao).toEqual({ tipo: "sem_resposta", motivo: "a cotação do site não respondeu (indisponivel), e a Intelipost também não (sem a INTELIPOST_GATEWAY_KEY)" });
    expect(fora.chamadas).toHaveLength(2);

    const recusada = montar(() => ({ status: 401, corpo: { message: "invalid api key" } }));
    expect((await recusada.cotar()).decisao).toEqual({ tipo: "sem_resposta", motivo: "a cotação do site não respondeu (invalid api key), e a Intelipost também não (sem a INTELIPOST_GATEWAY_KEY)" });
    expect(recusada.chamadas).toHaveLength(1);
  });

  it("o 429 espera o Retry-After (até 3 s) e pergunta de novo", async () => {
    const respostas: Resposta[] = [{ status: 429, corpo: null, retryAfter: "2" }, TROCA_PELA_JT];
    const m = montar(() => respostas.shift()!);
    const inicio = m.agora();
    const c = await m.cotar();
    expect(c.decisao.tipo).toBe("troca");
    expect(m.chamadas).toHaveLength(2);
    expect(m.agora() - inicio).toBe(2_000);
  });

  it("a original dos Correios fica sem perguntar; sem a chave, ou sem CEP de 8 dígitos, sem resposta sem perguntar", async () => {
    const m = montar();
    const sedex = await m.cotar({ original: { serviceName: "EXPRESSO_CORREIOS_SEDEX", nome: "Sedex" } });
    expect(sedex).toMatchObject({ fonte: "correios", decisao: { tipo: "original_atende", correios: true } });

    expect((await m.cotar({ destino: "0131" })).decisao).toEqual({ tipo: "sem_resposta", motivo: "CEP de entrega sem 8 dígitos" });
    vi.stubEnv("COTACAO_GOBEAUTE_API_KEY", "");
    expect((await m.cotar()).decisao).toEqual({ tipo: "sem_resposta", motivo: "sem a COTACAO_GOBEAUTE_API_KEY, e a Intelipost também não (sem a INTELIPOST_GATEWAY_KEY)" });
    expect(m.chamadas).toHaveLength(0);
  });
});

describe("a cotação com a memória", () => {
  it("o mesmo CEP em outro pedido, dentro de 3 dias, não pergunta de novo, e decide igual", async () => {
    const m = montar();
    const primeira = await m.cotar();
    expect(primeira.decisao).toMatchObject({ tipo: "troca", nova: { servico: "J&T" } });

    m.andar(VALIDADE_DA_COTACAO_MS - 1);
    const outra = await m.cotar({ numeroPedido: "SH220999LC", destino: "01310-100" });
    expect(outra.decisao).toEqual(primeira.decisao);
    expect(outra).toMatchObject({ fonte: "memoria", pesoEstimado: false });
    expect(m.chamadas).toHaveLength(1);
  });

  it("depois de 3 dias, outro CEP ou outra marca: pergunta de novo", async () => {
    const m = montar();
    await m.cotar();
    await m.cotar({ destino: "22041-001" });
    await m.cotar({ marca: "rituaria" });
    expect(m.chamadas.map(c => c.url)).toEqual([`${API_COTACAO_SITE}/lescent`, `${API_COTACAO_SITE}/lescent`, `${API_COTACAO_SITE}/rituaria`]);
    m.andar(VALIDADE_DA_COTACAO_MS + 1);
    expect((await m.cotar()).fonte).toBe("site");
    expect(m.chamadas).toHaveLength(4);
  });

  // 2026-12-24: a vazia guardada enquanto a Logan estava desativada barraria o reenvio por mais 3 dias.
  it("nenhuma opção na memória não vale: a próxima cotação pergunta de novo", async () => {
    let resposta = quotes();
    const m = montar(() => resposta);
    expect((await m.cotar()).decisao.tipo).toBe("nenhuma_atende");
    resposta = quotes(q("NORMAL_LOGAN_EXPRESS", "Logan Express", 5.9, 2));
    expect(await m.cotar()).toMatchObject({ fonte: "site", decisao: { tipo: "troca", nova: { servico: "LOGAN_EXPRESS" } } });
    expect(m.chamadas).toHaveLength(2);
  });

  // 2026-12-14: um serviço entra na lista dos desativados com respostas dele guardadas de até 3 dias antes. A leitura do
  // site já o tira; a resposta guardada tem de perdê-lo também, ou ele seria a troca e a porta do Cosmos barraria o reenvio.
  it("a Loggi guardada antes de ser desativada nunca é a troca: sai das opções e da decisão", async () => {
    const m = montar();
    const LOGGI: OpcaoDoSite = { servico: "LOGGI_STANDARD", nome: "Loggi", modalidade: "Normal", preco: 4.9, prazoDias: 2 };
    await guardaDaCotacaoNoBanco(() => m.db, m.agora).guardar(chaveDaCotacao("lescent", CEP), { opcoes: [LOGGI, JT], em: m.agora() });

    const c = await m.cotar();
    expect(c).toMatchObject({ fonte: "memoria", decisao: { tipo: "troca", nova: { servico: "J&T" } } });
    expect(c.opcoes).toEqual([JT]);
    expect(m.chamadas).toHaveLength(0);
  });

  it("\"sem resposta\" nunca é guardado: a próxima cotação pergunta de novo", async () => {
    let resposta: Resposta = FORA;
    const m = montar(() => resposta);
    expect((await m.cotar()).decisao.tipo).toBe("sem_resposta");
    resposta = TROCA_PELA_JT;
    const segunda = await m.cotar();
    expect(segunda).toMatchObject({ fonte: "site", decisao: { tipo: "troca" } });
    expect(m.chamadas).toHaveLength(3);
  });

  it("a guarda fora do ar vale como sem memória: a cotação pergunta e decide, sem o CEP no log", async () => {
    const m = montar();
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    usarGuardaDaCotacao({
      ler: async () => { throw new Error("env.DB fora"); },
      guardar: async () => { throw new Error("env.DB fora"); },
    });
    const c = await m.cotar();
    expect(c.decisao).toMatchObject({ tipo: "troca", nova: { servico: "J&T" } });
    expect(c.notas.join(" ")).toContain("memória sem resposta");
    expect(m.chamadas).toHaveLength(1);
    expect(erro).toHaveBeenCalled();
    expect(erro.mock.calls.flat().join(" ")).not.toContain(CEP);
  });
});
