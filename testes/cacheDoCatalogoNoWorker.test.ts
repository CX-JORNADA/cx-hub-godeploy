// A cópia do catálogo pelo worker.fetch: a rodada em segundo plano depois do cron da rota dados e a tela lendo a cópia.
// Arquivo próprio porque a guarda do worker é instalada uma vez, quando o módulo carrega, e os testes de
// cacheDoCatalogo.test.ts trocam a guarda a cada caso.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { esquecerCatalogos } from "../cxhub/shared/lib/datamart/catalogoServer";
import worker from "../worker";
import { bancoEmMemoria, TOKEN, URL_APP } from "./ambiente";
import { COSMOS, instalarFetch, METABASE, metabaseFalso, ROTA_DADOS } from "./catalogoFalso";

beforeEach(() => {
  esquecerCatalogos();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("pelo worker.fetch", () => {
  const montar = () => {
    const env = {
      DB: bancoEmMemoria(),
      CXHUB_FILA_TOKENS: TOKEN,
      FORM_DATA_API_URL: ROTA_DADOS,
      FORM_DATA_API_TOKEN: "token-da-rota-dados",
      FORM_DATA_GODEPLOY_KEY: "gdk_de_teste",
      METABASE_URL: METABASE,
      METABASE_API_KEY: "chave",
      METABASE_DATABASE_ID: "43",
      COSMOS_API_URL: COSMOS,
    };
    const mb = metabaseFalso();
    const rotaDados: string[] = [];
    instalarFetch(mb, rotaDados);
    const emSegundoPlano: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { emSegundoPlano.push(p); } };
    const chamar = (caminho: string, init: RequestInit = {}) => worker.fetch(new Request(URL_APP + caminho, init), env as never, ctx);
    const terminarSegundoPlano = () => Promise.all(emSegundoPlano.splice(0));
    return { mb, rotaDados, chamar, terminarSegundoPlano };
  };

  it("o cron da rota dados renova também os catálogos, depois da resposta; a tela passa a ler a cópia", async () => {
    const { mb, rotaDados, chamar, terminarSegundoPlano } = montar();
    const r = await chamar("/api/interno/rota-dados", { method: "POST", headers: { "x-cxhub-fila-token": TOKEN } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ code: "OK", renovadas: 3 });
    expect(rotaDados).toEqual(["reenvio", "reembolso", "logistica"]);
    await terminarSegundoPlano();
    // A Ápice lê as três consultas; a Yenzah e a Denavita, uma cada.
    expect(mb.consultas).toHaveLength(5);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('cache do catálogo: {"apice":{"estado":"renovado"'));

    // Um isolate novo (memória vazia), com a réplica fora: a tela sai da cópia, sem ir ao Data Mart.
    esquecerCatalogos();
    mb.derrubar();
    const tela = await chamar("/api/datamart/products?brand=apice", { headers: { "x-cosmos-token": "token-do-login" } });
    expect(tela.status).toBe(200);
    expect((await tela.json()).products).toHaveLength(1);
    expect(mb.consultas).toHaveLength(5);
  });

  it("o cron recusado (sem token nem assinatura) não renova nada", async () => {
    const { mb, chamar, terminarSegundoPlano } = montar();
    expect((await chamar("/api/interno/rota-dados", { method: "POST" })).status).toBe(401);
    await terminarSegundoPlano();
    expect(mb.consultas).toHaveLength(0);
  });
});
