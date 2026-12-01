// Apoio dos testes da cópia do catálogo: o Metabase, o Cosmos e a rota dados falsos, num fetch só.

import { vi } from "vitest";
import type { CatalogoItem } from "../cxhub/shared/lib/datamart/catalogo";

export const METABASE = "https://metabase.exemplo";
export const COSMOS = "https://cosmos.exemplo";
export const ROTA_DADOS = "https://rota-dados.exemplo";

export const item = (sku: string, nome = `Produto ${sku}`): CatalogoItem => ({ id: 1, sku, name: nome, price: "10.00", is_kit: false, ativo: true });

/** As três consultas do catálogo com uma linha cada; `derrubar` faz todas falharem como a réplica sem folga de disco. */
export function metabaseFalso() {
  const consultas: string[] = [];
  let fora = false;
  const responder = (sql: string) => {
    if (fora) return Response.json({ status: "failed", error: "canceling statement due to statement timeout" }, { status: 202 });
    const rows = sql.includes("vw_tiny_cadastro_produtos")
      ? [["20001", "Shampoo", true]]
      : sql.includes("tiny_pedidos_ap_cosmetics")
        ? [["20001"]]
        : [[sql.includes("'apice'") ? "20001" : "YE01120", "Shampoo v1", true, null, 49.9]];
    return Response.json({ status: "completed", data: { rows } }, { status: 202 });
  };
  return { consultas, responder, derrubar: () => { fora = true; } };
}

export type MetabaseFalso = ReturnType<typeof metabaseFalso>;

/** O fetch falso: o Metabase anota cada SQL; o Cosmos aceita o token; a rota dados anota a origem pedida. */
export function instalarFetch(mb: MetabaseFalso, rotaDados: string[] = []) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
    const pedido = entrada instanceof Request ? entrada : null;
    const url = new URL(pedido ? pedido.url : String(entrada));
    if (url.origin === METABASE) {
      const corpo = pedido ? await pedido.text() : String(init?.body);
      const sql = JSON.parse(corpo).native.query as string;
      mb.consultas.push(sql);
      return mb.responder(sql);
    }
    if (url.origin === COSMOS) return Response.json([]);
    if (url.origin === ROTA_DADOS) {
      const origem = url.searchParams.get("origin") ?? "";
      rotaDados.push(origem);
      return Response.json({ marcas: ["lescent"], "responsáveis": ["Ana"], motivos: [`motivo ${origem}`] });
    }
    throw new TypeError(`fetch inesperado: ${url.href}`);
  });
}
