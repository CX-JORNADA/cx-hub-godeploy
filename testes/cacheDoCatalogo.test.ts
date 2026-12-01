// A cópia do catálogo no env.DB (api/cacheDoCatalogo.ts) e a leitura que a usa (catalogoServer): a guarda, a renovação
// de hora em hora pela rodada do cron e a cópia velha quando o Data Mart falha. O caminho pelo worker.fetch está em
// cacheDoCatalogoNoWorker.test.ts. O Metabase é um fetch falso; o env.DB, o SQLite em memória.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ESPERA_DEPOIS_DA_FALHA_MS,
  guardaNoBanco,
  MARCAS_DO_CATALOGO,
  RENOVAR_APOS_MS,
  renovarCatalogos,
} from "../api/cacheDoCatalogo";
import { ehMarcaDoCatalogo, type MarcaDoCatalogo } from "../cxhub/shared/lib/datamart/catalogo";
import {
  catalogoDaMarca,
  esquecerCatalogos,
  usarGuardaDoCatalogo,
  VALIDADE_DO_CATALOGO_MS,
  VALIDADE_MAXIMA_DO_CATALOGO_MS,
  VALIDADE_NA_MEMORIA_MS,
} from "../cxhub/shared/lib/datamart/catalogoServer";
import { MetabaseError } from "../cxhub/shared/lib/metabase/index";
import { banco } from "../servidor/banco";
import { MARCAS } from "../servidor/validacao";
import { bancoEmMemoria } from "./ambiente";
import { instalarFetch, item, METABASE, metabaseFalso } from "./catalogoFalso";

const T0 = Date.parse("2026-12-01T12:00:00Z");
const HORA = 60 * 60_000;

beforeEach(() => {
  esquecerCatalogos();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  usarGuardaDoCatalogo(null);
  esquecerCatalogos();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("as marcas do catálogo", () => {
  it("são exatamente as que o catalogoServer aceita", () => {
    for (const marca of MARCAS) expect(MARCAS_DO_CATALOGO.includes(marca as MarcaDoCatalogo)).toBe(ehMarcaDoCatalogo(marca));
  });
});

describe("a guarda no env.DB", () => {
  it("guarda e lê de volta; marca sem cópia ⇒ null", async () => {
    const db = banco(bancoEmMemoria());
    const guarda = guardaNoBanco(() => db);
    expect(await guarda.ler("apice")).toBeNull();
    await guarda.guardar("apice", { produtos: [item("20001")], lidoEm: T0 });
    expect(await guarda.ler("apice")).toEqual({ produtos: [item("20001")], lidoEm: T0 });
    expect(await guarda.ler("yenzah")).toBeNull();
  });

  it("a linha que só tem a tentativa do cron (sem cópia ainda) vale como sem cópia", async () => {
    const db = banco(bancoEmMemoria());
    await renovarCatalogos(db, () => T0, async () => { throw new Error("fora"); });
    expect(await guardaNoBanco(() => db).ler("denavita")).toBeNull();
  });
});

describe("a renovação pela rodada do cron", () => {
  const montar = () => {
    const db = banco(bancoEmMemoria());
    let agora = T0;
    const ler = vi.fn(async (marca: MarcaDoCatalogo) => [item(`${marca}-${agora}`)]);
    return { db, ler, rodar: () => renovarCatalogos(db, () => agora, ler), andar: (ms: number) => { agora += ms; } };
  };

  it("renova as três; antes de 1 h a cópia está em dia e o Data Mart não é lido; depois de 1 h, renova", async () => {
    const { db, ler, rodar, andar } = montar();
    const r1 = await rodar();
    expect(Object.values(r1).map(r => r.estado)).toEqual(["renovado", "renovado", "renovado"]);
    andar(RENOVAR_APOS_MS - 1);
    expect((await rodar()).apice).toMatchObject({ estado: "em_dia" });
    expect(ler).toHaveBeenCalledTimes(3);
    andar(1);
    expect((await rodar()).apice).toMatchObject({ estado: "renovado", itens: 1 });
    expect(await guardaNoBanco(() => db).ler("apice")).toEqual({ produtos: [item(`apice-${T0 + RENOVAR_APOS_MS}`)], lidoEm: T0 + RENOVAR_APOS_MS });
  });

  it("a marca que falha fica com a cópia anterior, não impede as outras e só tenta de novo depois de 15 min", async () => {
    const { db, ler, rodar, andar } = montar();
    await rodar();
    andar(RENOVAR_APOS_MS);
    ler.mockImplementation(async marca => {
      if (marca === "apice") throw new MetabaseError(0, "Metabase não respondeu em 25s");
      return [item(`${marca}-nova`)];
    });
    const r = await rodar();
    expect(r.apice).toMatchObject({ estado: "falhou", erro: "Metabase não respondeu em 25s" });
    expect(r.yenzah).toMatchObject({ estado: "renovado" });
    expect(await guardaNoBanco(() => db).ler("apice")).toEqual({ produtos: [item(`apice-${T0}`)], lidoEm: T0 });

    ler.mockClear();
    andar(ESPERA_DEPOIS_DA_FALHA_MS - 1);
    expect((await rodar()).apice).toMatchObject({ estado: "esperando" });
    expect(ler).not.toHaveBeenCalledWith("apice");
    andar(1);
    ler.mockImplementation(async marca => [item(`${marca}-voltou`)]);
    expect((await rodar()).apice).toMatchObject({ estado: "renovado" });
  });

  it("o catálogo vazio não substitui a cópia (a tabela pode estar sendo refeita)", async () => {
    const { db, ler, rodar, andar } = montar();
    await rodar();
    andar(RENOVAR_APOS_MS);
    ler.mockResolvedValue([]);
    expect((await rodar()).yenzah).toMatchObject({ estado: "falhou", erro: expect.stringContaining("vazio") });
    expect((await guardaNoBanco(() => db).ler("yenzah"))?.produtos).toHaveLength(1);
  });
});

describe("a leitura da tela com a guarda (catalogoDaMarca)", () => {
  const montar = () => {
    vi.stubEnv("METABASE_URL", METABASE);
    vi.stubEnv("METABASE_API_KEY", "chave");
    vi.stubEnv("METABASE_DATABASE_ID", "43");
    const db = banco(bancoEmMemoria());
    const guarda = guardaNoBanco(() => db);
    usarGuardaDoCatalogo(guarda);
    const mb = metabaseFalso();
    instalarFetch(mb);
    return { guarda, mb };
  };

  it("com a cópia do cron em dia, a tela não vai ao Data Mart, nem num isolate novo (memória vazia)", async () => {
    const { guarda, mb } = montar();
    await guarda.guardar("apice", { produtos: [item("20001")], lidoEm: T0 });
    expect(await catalogoDaMarca("apice", T0 + HORA)).toEqual([item("20001")]);
    esquecerCatalogos();
    expect(await catalogoDaMarca("apice", T0 + 2 * HORA)).toEqual([item("20001")]);
    expect(mb.consultas).toHaveLength(0);
  });

  it("a memória do isolate enxerga a renovação do cron depois de 5 min", async () => {
    const { guarda } = montar();
    await guarda.guardar("yenzah", { produtos: [item("v1")], lidoEm: T0 });
    expect(await catalogoDaMarca("yenzah", T0)).toEqual([item("v1")]);
    await guarda.guardar("yenzah", { produtos: [item("v2")], lidoEm: T0 + 60_000 });
    expect(await catalogoDaMarca("yenzah", T0 + VALIDADE_NA_MEMORIA_MS - 1)).toEqual([item("v1")]);
    expect(await catalogoDaMarca("yenzah", T0 + VALIDADE_NA_MEMORIA_MS)).toEqual([item("v2")]);
  });

  it("sem cópia: lê ao vivo e guarda no env.DB para os outros isolates", async () => {
    const { guarda, mb } = montar();
    const lido = await catalogoDaMarca("yenzah", T0);
    expect(lido).toHaveLength(1);
    expect(mb.consultas).toHaveLength(1);
    expect(await guarda.ler("yenzah")).toEqual({ produtos: lido, lidoEm: T0 });
  });

  it("cópia com mais de 6 h: lê ao vivo e renova a cópia", async () => {
    const { guarda, mb } = montar();
    await guarda.guardar("yenzah", { produtos: [item("velho")], lidoEm: T0 });
    const lido = await catalogoDaMarca("yenzah", T0 + VALIDADE_DO_CATALOGO_MS);
    expect(lido[0].name).toBe("Shampoo v1");
    expect(mb.consultas).toHaveLength(1);
    expect((await guarda.ler("yenzah"))?.lidoEm).toBe(T0 + VALIDADE_DO_CATALOGO_MS);
  });

  it("Data Mart fora: serve a cópia velha (até 7 dias) com aviso; mais velha que isso, o erro sobe", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { guarda, mb } = montar();
    mb.derrubar();
    await guarda.guardar("apice", { produtos: [item("20001")], lidoEm: T0 });
    expect(await catalogoDaMarca("apice", T0 + VALIDADE_DO_CATALOGO_MS)).toEqual([item("20001")]);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("servindo a cópia de 6 h"));
    esquecerCatalogos();
    await expect(catalogoDaMarca("apice", T0 + VALIDADE_MAXIMA_DO_CATALOGO_MS)).rejects.toBeInstanceOf(MetabaseError);
  });

  it("sem cópia e o Data Mart fora: o erro sobe e nada é guardado", async () => {
    const { guarda, mb } = montar();
    mb.derrubar();
    await expect(catalogoDaMarca("denavita", T0)).rejects.toBeInstanceOf(MetabaseError);
    expect(await guarda.ler("denavita")).toBeNull();
  });

  it("o env.DB fora não derruba o catálogo: vai ao Data Mart", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const { mb } = montar();
    usarGuardaDoCatalogo(guardaNoBanco(() => { throw new Error("env.DB fora"); }));
    expect(await catalogoDaMarca("denavita", T0)).toHaveLength(1);
    expect(mb.consultas).toHaveLength(1);
    expect(erro).toHaveBeenCalledWith(expect.stringContaining("env.DB fora"));
  });
});
