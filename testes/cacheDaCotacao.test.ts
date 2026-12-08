// A memória da cotação do bot no env.DB (api/cacheDaCotacao.ts) e a cotação que a usa (cotacaoServer.cotarReenvio): o
// cadastro da conta por 6 h, o veredito de cada transportadora por 3 dias (o mesmo CEP em outro pedido não pergunta de
// novo) e o "sem resposta", que nunca é guardado. A Intelipost é uma busca falsa; o env.DB, o SQLite em memória.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardaDaCotacaoNoBanco } from "../api/cacheDaCotacao";
import {
  chaveDoVeredito,
  cotarReenvio,
  type DepsDaCotacao,
  type PedidoParaCotar,
  usarGuardaDaCotacao,
  VALIDADE_DO_CADASTRO_MS,
  VALIDADE_DO_VEREDITO_MS,
} from "../cxhub/shared/lib/intelipost/cotacaoServer";
import { banco } from "../servidor/banco";
import { bancoEmMemoria } from "./ambiente";

const T0 = Date.parse("2026-12-08T12:00:00Z");
const HORA = 60 * 60_000;
const GATEWAY = "https://gateway.exemplo.test/v1";
const INTELIPOST = `${GATEWAY}/intelipost/lescent`;
const CEP = "01310100";

/** Um cadastro fictício, na forma do `GET /info`: a DiasLog Standard (a original), a J&T e a Diálogo. */
const CADASTRO = [
  { id: 4682, name: "DiasLog Standard" },
  { id: 17867, name: "J&T Express" },
  { id: 528, name: "Diálogo" },
];

type Resposta = { status: number; corpo: unknown };
const atende = (id: number, preco: number, prazo: number): Resposta => ({
  status: 200,
  corpo: { content: { delivery_options: [{ delivery_method_id: id, provider_shipping_cost: preco, delivery_estimate_business_days: prazo }] } },
});
const NAO_ATENDE: Resposta = { status: 400, corpo: { messages: [{ key: "quote.no.delivery.options" }] } };
const FORA: Resposta = { status: 503, corpo: { error: "indisponivel" } };

/** A original não atende, a J&T atende (a troca) e a Diálogo não atende. */
const TROCA_PELA_JT = (id: number) => (id === 17867 ? atende(17867, 11, 6) : NAO_ATENDE);

function montar(responder: (id: number) => Resposta = TROCA_PELA_JT, info: () => Resposta = () => ({ status: 200, corpo: { content: { delivery_methods: CADASTRO } } })) {
  const db = banco(bancoEmMemoria());
  let agora = T0;
  const relogio = () => agora;
  usarGuardaDaCotacao(guardaDaCotacaoNoBanco(() => db, relogio));
  const chamadas = { infos: 0, perguntas: [] as number[] };
  const deps: DepsDaCotacao = {
    agora: relogio,
    // A fila do GoAccess espera pelo relógio: a espera falsa o faz andar, ou a 11ª pergunta nunca sairia.
    esperar: async ms => { agora += ms; },
    // Sem a remessa no Data Mart: a origem do CD ES e 1 kg.
    consultar: async () => [],
    busca: async (url, init) => {
      const json = (r: Resposta) => new Response(JSON.stringify(r.corpo), { status: r.status, headers: { "content-type": "application/json" } });
      if (url === `${INTELIPOST}/info`) {
        chamadas.infos++;
        return json(info());
      }
      if (url === `${INTELIPOST}/quote_by_product`) {
        const id = JSON.parse(String(init.body)).additional_information.delivery_method_ids[0] as number;
        chamadas.perguntas.push(id);
        return json(responder(id));
      }
      return json({ status: 404, corpo: {} });
    },
  };
  const pedido = (sobre: Partial<PedidoParaCotar> = {}): PedidoParaCotar => ({
    marca: "lescent",
    numeroPedido: "SH220183LC",
    original: { serviceName: "EXPRESSO_DIASLOG_STANDARD", nome: "DiasLog Standard" },
    destino: CEP,
    cd: "ES",
    itens: [{ sku: "SKU-A", quantidade: 2, preco: 75 }],
    prazo: agora + 60_000,
    ...sobre,
  });
  return {
    chamadas,
    cotar: (sobre: Partial<PedidoParaCotar> = {}) => cotarReenvio(pedido(sobre), () => true, deps),
    andar: (ms: number) => { agora += ms; },
    zerar: () => { chamadas.infos = 0; chamadas.perguntas.length = 0; },
  };
}

beforeEach(() => {
  vi.stubEnv("INTELIPOST_GATEWAY_URL", GATEWAY);
  vi.stubEnv("INTELIPOST_GATEWAY_KEY", "chave-ficticia-da-cotacao");
  vi.stubEnv("INTELIPOST_COTACAO_KEY", "");
});
afterEach(() => {
  usarGuardaDaCotacao(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("a guarda no env.DB", () => {
  it("guarda e lê de volta o cadastro; conta sem cadastro ⇒ null; a nova leitura substitui a velha", async () => {
    const db = banco(bancoEmMemoria());
    const g = guardaDaCotacaoNoBanco(() => db);
    expect(await g.lerCadastro("lescent")).toBeNull();
    await g.guardarCadastro("lescent", { metodos: [{ id: 2, nome: "Correios Sedex" }], lidoEm: T0 });
    await g.guardarCadastro("lescent", { metodos: [{ id: 528, nome: "Diálogo" }], lidoEm: T0 + HORA });
    expect(await g.lerCadastro("lescent")).toEqual({ metodos: [{ id: 528, nome: "Diálogo" }], lidoEm: T0 + HORA });
    expect(await g.lerCadastro("beautyhub")).toBeNull();
  });

  it("o cadastro ilegível ou vazio vale como ausente", async () => {
    const db = banco(bancoEmMemoria());
    const g = guardaDaCotacaoNoBanco(() => db);
    await g.guardarCadastro("lescent", { metodos: [], lidoEm: T0 });
    expect(await g.lerCadastro("lescent")).toBeNull();
    await db.exec("UPDATE cache_cotacao_cadastro SET metodos = 'não é json'");
    expect(await g.lerCadastro("lescent")).toBeNull();
  });

  it("lê só os vereditos das chaves pedidas, a partir de `desde`; a gravação nova vence", async () => {
    const db = banco(bancoEmMemoria());
    const g = guardaDaCotacaoNoBanco(() => db, () => T0);
    const a = chaveDoVeredito("lescent", "29170740", CEP, 17867);
    const b = chaveDoVeredito("lescent", "29170740", CEP, 528);
    const c = chaveDoVeredito("lescent", "29170740", "22041001", 17867);
    await g.guardarVereditos([
      [a, { resultado: "atende", prazoDias: 6, preco: 11, em: T0 - HORA }],
      [b, { resultado: "nao_atende", prazoDias: null, preco: null, em: T0 - 4 * 24 * HORA }],
      [c, { resultado: "atende", prazoDias: 3, preco: 9.5, em: T0 }],
    ]);
    const lidos = await g.lerVereditos([a, b], T0 - VALIDADE_DO_VEREDITO_MS);
    expect([...lidos.keys()]).toEqual([a]);
    expect(lidos.get(a)).toEqual({ resultado: "atende", prazoDias: 6, preco: 11, em: T0 - HORA });
    expect((await g.lerVereditos([], T0)).size).toBe(0);

    await g.guardarVereditos([[a, { resultado: "nao_atende", prazoDias: null, preco: null, em: T0 }]]);
    expect((await g.lerVereditos([a], T0 - HORA)).get(a)).toMatchObject({ resultado: "nao_atende", preco: null });
  });

  it("a poda apaga o veredito de mais de 3 dias, no máximo uma vez por hora", async () => {
    const db = banco(bancoEmMemoria());
    let agora = T0;
    const g = guardaDaCotacaoNoBanco(() => db, () => agora);
    const velho = chaveDoVeredito("lescent", "29170740", CEP, 528);
    const novo = chaveDoVeredito("lescent", "29170740", CEP, 17867);
    const quantos = async () => Number((await db.um("SELECT count(*) AS n FROM cache_cotacao_veredito"))?.n);

    await g.guardarVereditos([[velho, { resultado: "nao_atende", prazoDias: null, preco: null, em: T0 - VALIDADE_DO_VEREDITO_MS - 1 }]]);
    expect(await quantos()).toBe(0);

    agora += 10 * 60_000;
    await g.guardarVereditos([[velho, { resultado: "nao_atende", prazoDias: null, preco: null, em: T0 - VALIDADE_DO_VEREDITO_MS - 1 }]]);
    await g.guardarVereditos([[novo, { resultado: "atende", prazoDias: 6, preco: 11, em: agora }]]);
    expect(await quantos()).toBe(2);

    agora = T0 + HORA;
    await g.guardarVereditos([[novo, { resultado: "atende", prazoDias: 6, preco: 11, em: agora }]]);
    expect(await quantos()).toBe(1);
  });
});

describe("a cotação com a memória", () => {
  it("o mesmo CEP em outro pedido, dentro de 3 dias, não pergunta de novo, e decide igual", async () => {
    const m = montar();
    const primeira = await m.cotar();
    expect(primeira.decisao).toMatchObject({ tipo: "troca", nova: { id: 17867 } });
    expect(primeira.cadastro).toBe("intelipost");
    expect(m.chamadas).toEqual({ infos: 1, perguntas: [4682, 17867, 528] });

    m.zerar();
    m.andar(VALIDADE_DO_VEREDITO_MS - 1);
    const outra = await m.cotar({ numeroPedido: "SH220999LC", destino: "01310-100" });
    expect(outra.decisao).toEqual(primeira.decisao);
    expect(outra.vereditos.every(v => v.daMemoria)).toBe(true);
    // O cadastro (6 h) venceu antes dos vereditos (3 dias): a /info é lida de novo, as perguntas não.
    expect(m.chamadas).toEqual({ infos: 1, perguntas: [] });
  });

  it("dentro de 6 h, nem o cadastro é lido de novo", async () => {
    const m = montar();
    await m.cotar();
    m.zerar();
    m.andar(VALIDADE_DO_CADASTRO_MS - 1);
    const segunda = await m.cotar();
    expect(segunda.cadastro).toBe("memoria");
    expect(m.chamadas).toEqual({ infos: 0, perguntas: [] });
  });

  it("depois de 3 dias, pergunta de novo a cada transportadora", async () => {
    const m = montar();
    await m.cotar();
    m.zerar();
    m.andar(VALIDADE_DO_VEREDITO_MS + 1);
    const depois = await m.cotar();
    expect(depois.vereditos.some(v => v.daMemoria)).toBe(false);
    expect(m.chamadas.perguntas).toEqual([4682, 17867, 528]);
  });

  it("outro CEP não aproveita a memória", async () => {
    const m = montar();
    await m.cotar();
    m.zerar();
    await m.cotar({ destino: "22041-001" });
    expect(m.chamadas.perguntas).toEqual([4682, 17867, 528]);
  });

  it("\"sem resposta\" nunca é guardado: a próxima cotação pergunta de novo só a transportadora que falhou", async () => {
    let original: Resposta = FORA;
    const m = montar(id => (id === 4682 ? original : TROCA_PELA_JT(id)));
    const primeira = await m.cotar();
    expect(primeira.decisao.tipo).toBe("sem_resposta");
    // A falha passageira tem uma nova tentativa: a original foi perguntada duas vezes.
    expect(m.chamadas.perguntas.filter(id => id === 4682)).toHaveLength(2);

    m.zerar();
    original = NAO_ATENDE;
    const segunda = await m.cotar();
    expect(m.chamadas.perguntas).toEqual([4682]);
    expect(segunda.decisao).toMatchObject({ tipo: "troca", nova: { id: 17867 } });
  });

  it("a Intelipost sem resposta na /info: vale o cadastro guardado, mesmo velho, e a nota vai à linha do log", async () => {
    let info: Resposta = { status: 200, corpo: { content: { delivery_methods: CADASTRO } } };
    const m = montar(TROCA_PELA_JT, () => info);
    await m.cotar();
    m.zerar();
    m.andar(VALIDADE_DO_CADASTRO_MS + 1);
    info = FORA;
    const velha = await m.cotar();
    expect(velha.cadastro).toBe("memoria_velha");
    expect(velha.decisao).toMatchObject({ tipo: "troca", nova: { id: 17867 } });
    expect(velha.notas.join(" ")).toContain("vale o guardado");
  });

  it("sem cadastro guardado e sem a /info: sem resposta, e nada é perguntado", async () => {
    const m = montar(TROCA_PELA_JT, () => FORA);
    const c = await m.cotar();
    expect(c.decisao.tipo).toBe("sem_resposta");
    expect(c.cadastro).toBe("nenhum");
    expect(m.chamadas.perguntas).toEqual([]);
  });

  it("a guarda fora do ar vale como sem memória: a cotação pergunta tudo e decide", async () => {
    const m = montar();
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    usarGuardaDaCotacao({
      lerCadastro: async () => { throw new Error("env.DB fora"); },
      guardarCadastro: async () => { throw new Error("env.DB fora"); },
      lerVereditos: async () => { throw new Error("env.DB fora"); },
      guardarVereditos: async () => { throw new Error("env.DB fora"); },
    });
    const c = await m.cotar();
    expect(c.decisao).toMatchObject({ tipo: "troca", nova: { id: 17867 } });
    expect(m.chamadas).toEqual({ infos: 1, perguntas: [4682, 17867, 528] });
    expect(erro).toHaveBeenCalled();
    expect(erro.mock.calls.flat().join(" ")).not.toContain(CEP);
  });
});
