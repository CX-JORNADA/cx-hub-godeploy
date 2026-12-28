// A cotação do bot com a Intelipost e o site ao mesmo tempo (cotacaoServer.cotarReenvio, 2026-12-28):
// a ordem das perguntas, a segunda rodada, o prazo, a memória do site e o limite do GoAccess. O relógio é o falso do
// vitest, e cada resposta leva o tempo que o teste diz: nada sai pela rede.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ritmoDoGoAccess } from "../cxhub/shared/lib/cotacao/cotacaoDaIntelipost";
import { type CotacaoDoReenvio, cotarReenvio, type PedidoParaCotar, usarGuardaDaCotacao } from "../cxhub/shared/lib/cotacao/cotacaoServer";

const JT = 17867;
const ANJUN = 18105;
const LOGAN = 19145;

type Resposta = { status?: number; corpo: unknown; ms?: number; retryAfter?: string };
const q = (service_code: string, service: string, price = 6.9, days = 3) => ({ service_code, name: "Normal", service, price, days, quote_id: 1 });
const op = (id: number, custo: number) => ({ delivery_method_id: id, provider_shipping_cost: custo, delivery_estimate_business_days: 6 });
const cota = (id: number, custo: number, ms?: number): Resposta => ({ corpo: { content: { delivery_options: [op(id, custo)] } }, ms });
const NAO_ATENDE: Resposta = { status: 400, corpo: { messages: [{ key: "quote.no.delivery.options" }] } };
const SITE_COM_DUAS: Resposta = { corpo: { quotes: [q("NORMAL_ANJUN_EXPRESS", "Anjun Express"), q("EXPRESSO_LOGAN_EXPRESS", "Logan Express", 0, 1)] } };

/** As fontes falsas. `chamadas`: quem foi perguntado ("site", "conta" ou o id), quando começou e quando terminou. */
function fontes(site: () => Resposta, intelipost: (id: number | null, vez: number) => Resposta) {
  const inicio = Date.now();
  const chamadas: Array<{ quem: "site" | "conta" | number; de: number; ate?: number }> = [];
  const vezes = new Map<unknown, number>();
  const busca = (url: string, init: RequestInit): Promise<Response> => {
    const corpo = JSON.parse(String(init.body));
    const id: number | null = corpo.additional_information?.delivery_method_ids?.[0] ?? null;
    const quem = url.includes("/intelipost/") ? id ?? "conta" : "site";
    const c: (typeof chamadas)[number] = { quem, de: Date.now() - inicio };
    chamadas.push(c);
    vezes.set(quem, (vezes.get(quem) ?? 0) + 1);
    const r = quem === "site" ? site() : intelipost(id, vezes.get(quem)!);
    return new Promise((ok, falha) => {
      init.signal?.addEventListener("abort", () => falha(new DOMException("tempo", "AbortError")));
      setTimeout(() => {
        c.ate = Date.now() - inicio;
        ok(new Response(JSON.stringify(r.corpo), { status: r.status ?? 200, headers: r.retryAfter ? { "retry-after": r.retryAfter } : {} }));
      }, r.ms ?? 100);
    });
  };
  const cotar = async (sobre: Partial<PedidoParaCotar> = {}): Promise<CotacaoDoReenvio> => {
    const p = cotarReenvio({
      marca: "barbours", numeroPedido: "SH3030850BB", original: { serviceName: "EXPRESSO_J&T", nome: "J&T Express" },
      destino: "29230-000", itens: [{ sku: "SKU-A", quantidade: 1, preco: 50 }], prazo: Date.now() + 25_000, ...sobre,
    }, () => true, { busca, consultar: async () => [] });
    await vi.runAllTimersAsync();
    return p;
  };
  return { chamadas, cotar, perguntadas: () => chamadas.map(c => c.quem) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T12:00:00Z") });
  ritmoDoGoAccess.inicios.length = 0;
  ritmoDoGoAccess.pausaAte = 0;
  vi.stubEnv("COTACAO_GOBEAUTE_API_KEY", "chave-ficticia-do-site");
  vi.stubEnv("INTELIPOST_GATEWAY_URL", "https://api.exemplo.test/v1");
  vi.stubEnv("INTELIPOST_GATEWAY_KEY", "chave-ficticia-da-intelipost");
});
afterEach(() => {
  usarGuardaDaCotacao(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("as duas fontes ao mesmo tempo", () => {
  it("o site, a pergunta pelo id e a da conta começam antes de qualquer uma terminar", async () => {
    const f = fontes(() => ({ corpo: { quotes: [] }, ms: 3_000 }), id => (id === JT ? cota(JT, 11.32, 2_000) : { ...NAO_ATENDE, ms: 1_000 }));
    const c = await f.cotar();
    expect(f.perguntadas().sort()).toEqual([JT, "conta", "site"].sort());
    expect(Math.max(...f.chamadas.map(x => x.de))).toBeLessThan(Math.min(...f.chamadas.map(x => x.ate!)));
    expect(c).toMatchObject({ decisao: { tipo: "original_atende", fonte: "intelipost" }, ms: 3_000 });
  });

  it("a segunda rodada só pergunta as que vieram só no site, depois das duas", async () => {
    const f = fontes(() => ({ ...SITE_COM_DUAS, ms: 500 }), id => (id === JT ? NAO_ATENDE : id === null ? cota(LOGAN, 20) : cota(id, 8)));
    const c = await f.cotar();
    expect(f.perguntadas().slice(3)).toEqual([ANJUN]);
    expect(f.chamadas[3].de).toBeGreaterThanOrEqual(500);
    expect(c.decisao).toMatchObject({ tipo: "troca", nova: { servico: "ANJUN_EXPRESS", custo: 8, custoPeloId: true } });
  });

  it("as desativadas nunca são perguntadas: a Loggi pedida só pergunta pela conta", async () => {
    const f = fontes(() => ({ corpo: { quotes: [] } }), () => cota(JT, 11));
    const c = await f.cotar({ original: { serviceName: "EXPRESSO_LOGGI_STANDARD", nome: "Loggi" } });
    expect(f.perguntadas()).toEqual(["site", "conta"]);
    expect(c.decisao).toMatchObject({ tipo: "troca", porque: "desativada", nova: { servico: "J&T" } });
  });

  it("a marca sem a chave do site ainda decide pela Intelipost, e sem a da Intelipost, pelo site", async () => {
    vi.stubEnv("COTACAO_GOBEAUTE_API_KEY", "");
    const soIntelipost = fontes(() => SITE_COM_DUAS, id => (id === JT ? cota(JT, 11) : NAO_ATENDE));
    expect(await soIntelipost.cotar()).toMatchObject({ fonte: "intelipost", fontes: { intelipost: "ok", site: "falhou" }, decisao: { tipo: "original_atende" } });
    expect(soIntelipost.perguntadas()).not.toContain("site");

    vi.stubEnv("COTACAO_GOBEAUTE_API_KEY", "chave-ficticia-do-site");
    vi.stubEnv("INTELIPOST_GATEWAY_KEY", "");
    const soSite = fontes(() => SITE_COM_DUAS, () => NAO_ATENDE);
    expect(await soSite.cotar()).toMatchObject({ fontes: { intelipost: "falhou", site: "ok" }, falhaDaIntelipost: "sem a INTELIPOST_GATEWAY_KEY", decisao: { tipo: "troca" } });
    expect(soSite.perguntadas()).toEqual(["site"]);
  });
});

describe("o prazo", () => {
  it("a Intelipost que não responde não segura a cotação além do prazo, e vale o site", async () => {
    const f = fontes(() => SITE_COM_DUAS, () => ({ corpo: null, ms: 60_000 }));
    const c = await f.cotar({ prazo: Date.now() + 10_000 });
    expect(c.ms).toBeLessThanOrEqual(10_000);
    expect(c).toMatchObject({ fontes: { intelipost: "falhou", site: "ok" }, decisao: { tipo: "troca", nova: { servico: "LOGAN_EXPRESS" } } });
  });

  it("o custo que não coube no prazo: a opção fica sem custo, no fim", async () => {
    const f = fontes(() => ({ ...SITE_COM_DUAS, ms: 4_000 }), id => (id === null ? cota(20892, 30) : id === JT ? NAO_ATENDE : cota(id, 1, 60_000)));
    const c = await f.cotar({ prazo: Date.now() + 6_000 });
    expect(c.ms).toBeLessThanOrEqual(6_000);
    expect(c.opcoes.map(o => [o.servico, o.custo])).toEqual([["MAGALOG", 30], ["LOGAN_EXPRESS", null], ["ANJUN_EXPRESS", null]]);
    expect(c.decisao).toMatchObject({ tipo: "troca", nova: { servico: "MAGALOG" } });
    expect(c.notas.join(" ")).toContain("Anjun Express sem custo pelo id (sem resposta em");
  });
});

describe("a memória do site", () => {
  it("o site vem da memória, e a Intelipost é perguntada assim mesmo", async () => {
    usarGuardaDaCotacao({
      ler: async () => ({ opcoes: [{ servico: "ANJUN_EXPRESS", nome: "Anjun Express", modalidade: "Normal", preco: 9.9, prazoDias: 2 }], em: Date.now() }),
      guardar: async () => {},
    });
    const f = fontes(() => SITE_COM_DUAS, id => (id === ANJUN ? cota(ANJUN, 8) : NAO_ATENDE));
    const c = await f.cotar();
    expect(f.perguntadas()).toEqual([JT, "conta", ANJUN]);
    expect(c).toMatchObject({ fonte: "memoria", fontes: { intelipost: "ok", site: "memoria" }, decisao: { nova: { custo: 8, custoPeloId: true } } });
  });
});

describe("o GoAccess", () => {
  it("no máximo 10 consultas a cada 10 s, somando as cotações do isolate", async () => {
    const f = fontes(() => ({ corpo: { quotes: [] } }), id => (id === JT ? cota(JT, 11) : NAO_ATENDE));
    const todas = await Promise.all(Array.from({ length: 8 }, () => f.cotar()));
    const inicios = f.chamadas.filter(x => x.quem !== "site").map(x => x.de);
    expect(inicios).toHaveLength(16);
    for (const t of inicios) expect(inicios.filter(x => x >= t && x < t + 10_000).length).toBeLessThanOrEqual(10);
    expect(todas.every(c => c.decisao.tipo === "original_atende")).toBe(true);
  });

  it("o 429 espera o Retry-After e pergunta de novo", async () => {
    const f = fontes(() => ({ corpo: { quotes: [] } }), (id, vez) => (id !== JT ? NAO_ATENDE : vez === 1 ? { status: 429, corpo: null, retryAfter: "2" } : cota(JT, 11)));
    const c = await f.cotar();
    const daJt = f.chamadas.filter(x => x.quem === JT);
    expect(daJt).toHaveLength(2);
    expect(daJt[1].de - daJt[0].ate!).toBeGreaterThanOrEqual(2_000);
    expect(c.fontes.intelipost).toBe("ok");
  });

  it("o 429 até o fim do prazo é falha: vale o site, no prazo", async () => {
    const f = fontes(() => SITE_COM_DUAS, () => ({ status: 429, corpo: null, retryAfter: "3" }));
    const c = await f.cotar();
    expect(c.ms).toBeLessThanOrEqual(25_000);
    expect(c).toMatchObject({ fontes: { intelipost: "falhou" }, falhaDaIntelipost: "HTTP 429", decisao: { tipo: "troca" } });
  });

  it("o 403 não tem nova tentativa nem segunda rodada", async () => {
    const f = fontes(() => SITE_COM_DUAS, () => ({ status: 403, corpo: { error: "write_not_allowed" } }));
    const c = await f.cotar();
    expect(f.perguntadas().filter(x => x !== "site")).toEqual([JT, "conta"]);
    expect(c.falhaDaIntelipost).toBe("HTTP 403 write_not_allowed");
  });

  it("o 5xx tem uma nova tentativa", async () => {
    const f = fontes(() => ({ corpo: { quotes: [] } }), (id, vez) => (id !== JT ? NAO_ATENDE : vez === 1 ? { status: 503, corpo: null } : cota(JT, 11)));
    expect((await f.cotar()).decisao.tipo).toBe("original_atende");
  });
});
