// A cópia do catálogo das marcas sem Cosmos (Ápice, Yenzah, Denavita) no env.DB, e a renovação dela na rodada do cron da
// rota dados. Por quê (01/12/2026): com a réplica do Data Mart sem folga de disco, as vendas no varejo da Ápice levaram
// 27 s; a tela esperava 15 s e recebia 502 em quase toda chamada, e a cópia em memória não segurava, porque cada isolate
// do Worker tem a sua e começa vazio. Com a cópia aqui, a tela lê o env.DB, e quem vai ao Data Mart é o cron.
//
// A regra da leitura (memória → env.DB → Data Mart → cópia velha) mora em cxhub/shared/lib/datamart/catalogoServer.ts;
// aqui ficam a guarda e a renovação:
// - a rodada roda em segundo plano (ctx.waitUntil), depois da resposta do cron da rota dados: o cron não espera o Data
//   Mart, e os tetos (TETOS_DO_CRON) cabem nos ~30 s que o Worker dá ao waitUntil;
// - renova a marca cuja cópia passou de RENOVAR_APOS_MS (1 h): o Tiny e o cadastro mudam uma vez por dia no Data Mart;
// - a marca que falhou só tenta de novo depois de ESPERA_DEPOIS_DA_FALHA_MS (15 min), para não somar uma consulta pesada
//   a cada 5 min numa réplica que já está sem folga;
// - uma marca que falha não impede as outras, e a cópia dela fica como estava. O catálogo vazio também não substitui a
//   cópia: é mais provável a tabela estar sendo refeita do que a marca ter ficado sem produto.

import type { CatalogoItem, MarcaDoCatalogo } from "../cxhub/shared/lib/datamart/catalogo";
import {
  type CatalogoGuardado,
  type GuardaDoCatalogo,
  lerCatalogoNoDataMart,
  type TetosDaLeitura,
} from "../cxhub/shared/lib/datamart/catalogoServer";
import type { Banco } from "../servidor/banco";
import { isoUtc } from "../servidor/tempo";

export const MARCAS_DO_CATALOGO: readonly MarcaDoCatalogo[] = ["apice", "yenzah", "denavita"];
export const RENOVAR_APOS_MS = 60 * 60_000;
export const ESPERA_DEPOIS_DA_FALHA_MS = 15 * 60_000;
export const TETOS_DO_CRON: TetosDaLeitura = { padraoMs: 20_000, vendasNoVarejoMs: 25_000 };

// A tabela mora no mesmo env.DB da fila, com nome próprio. Criada uma vez por banco no isolate.
const prontos = new WeakSet<object>();
async function garantirTabela(db: Banco) {
  if (prontos.has(db.bruto)) return;
  await db.exec("CREATE TABLE IF NOT EXISTS cache_catalogo (marca TEXT PRIMARY KEY, produtos TEXT, lido_em TEXT, tentou_em TEXT)");
  prontos.add(db.bruto);
}

type Linha = { produtos: CatalogoItem[] | null; lidoEm: number | null; tentouEm: number | null };

const instante = (valor: unknown): number | null => {
  if (valor === null || valor === undefined) return null;
  const ms = Date.parse(String(valor));
  return Number.isNaN(ms) ? null : ms;
};

async function lerLinha(db: Banco, marca: MarcaDoCatalogo): Promise<Linha | null> {
  const l = await db.um("SELECT produtos, lido_em, tentou_em FROM cache_catalogo WHERE marca = ?", [marca]);
  if (!l) return null;
  let produtos: CatalogoItem[] | null = null;
  if (l.produtos !== null && l.produtos !== undefined) {
    try {
      const lido: unknown = JSON.parse(String(l.produtos));
      if (Array.isArray(lido)) produtos = lido as CatalogoItem[];
    } catch {
      // A cópia ilegível vale como ausente: a próxima leitura boa a substitui.
    }
  }
  return { produtos, lidoEm: instante(l.lido_em), tentouEm: instante(l.tentou_em) };
}

async function gravarCopia(db: Banco, marca: MarcaDoCatalogo, guardado: CatalogoGuardado) {
  await db.exec(
    "INSERT INTO cache_catalogo (marca, produtos, lido_em) VALUES (?, ?, ?) ON CONFLICT(marca) DO UPDATE SET produtos = excluded.produtos, lido_em = excluded.lido_em",
    [marca, JSON.stringify(guardado.produtos), isoUtc(guardado.lidoEm)],
  );
}

/**
 * A guarda que o catalogoServer usa (usarGuardaDoCatalogo). O env.DB vem de uma função porque só existe depois que a
 * requisição chega. Erro do banco sobe: o catalogoServer o trata como "sem cópia" e segue para o Data Mart.
 */
export function guardaNoBanco(obterDb: () => Banco): GuardaDoCatalogo {
  return {
    async ler(marca) {
      const db = obterDb();
      await garantirTabela(db);
      const l = await lerLinha(db, marca);
      return l?.produtos && l.lidoEm !== null ? { produtos: l.produtos, lidoEm: l.lidoEm } : null;
    },
    async guardar(marca, guardado) {
      const db = obterDb();
      await garantirTabela(db);
      await gravarCopia(db, marca, guardado);
    },
  };
}

export type RenovacaoDoCatalogo =
  | { estado: "em_dia"; idade_min: number }
  | { estado: "esperando"; falhou_ha_min: number }
  | { estado: "renovado"; itens: number; ms: number }
  | { estado: "falhou"; ms: number; erro: string };

const minutos = (ms: number) => Math.round(ms / 60_000);
const mensagem = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

async function renovarUma(
  db: Banco,
  marca: MarcaDoCatalogo,
  agora: () => number,
  ler: (marca: MarcaDoCatalogo) => Promise<CatalogoItem[]>,
): Promise<RenovacaoDoCatalogo> {
  const inicio = agora();
  const l = await lerLinha(db, marca);
  if (l?.produtos && l.lidoEm !== null && inicio - l.lidoEm < RENOVAR_APOS_MS) {
    return { estado: "em_dia", idade_min: minutos(inicio - l.lidoEm) };
  }
  // A última tentativa não deu cópia nova: a tentativa é anotada antes de ler, e a cópia boa, depois (lido_em ≥ tentou_em).
  const tentouEm = l?.tentouEm ?? null;
  const lidoEm = l?.lidoEm ?? null;
  if (tentouEm !== null && (lidoEm === null || tentouEm > lidoEm) && inicio - tentouEm < ESPERA_DEPOIS_DA_FALHA_MS) {
    return { estado: "esperando", falhou_ha_min: minutos(inicio - tentouEm) };
  }

  await db.exec(
    "INSERT INTO cache_catalogo (marca, tentou_em) VALUES (?, ?) ON CONFLICT(marca) DO UPDATE SET tentou_em = excluded.tentou_em",
    [marca, isoUtc(inicio)],
  );
  let produtos: CatalogoItem[];
  try {
    produtos = await ler(marca);
  } catch (erro) {
    return { estado: "falhou", ms: agora() - inicio, erro: mensagem(erro) };
  }
  if (produtos.length === 0 && l?.produtos?.length) {
    return { estado: "falhou", ms: agora() - inicio, erro: "o Data Mart devolveu o catálogo vazio; a cópia anterior ficou" };
  }
  await gravarCopia(db, marca, { produtos, lidoEm: agora() });
  return { estado: "renovado", itens: produtos.length, ms: agora() - inicio };
}

/** Renova as marcas em paralelo (só a Ápice tem consulta pesada). Uma que falha não impede as outras. */
export async function renovarCatalogos(
  db: Banco,
  agora: () => number,
  ler: (marca: MarcaDoCatalogo) => Promise<CatalogoItem[]>,
): Promise<Record<string, RenovacaoDoCatalogo>> {
  await garantirTabela(db);
  const resultados = await Promise.all(
    MARCAS_DO_CATALOGO.map(async (marca) => {
      const inicio = agora();
      const r = await renovarUma(db, marca, agora, ler).catch(
        (erro): RenovacaoDoCatalogo => ({ estado: "falhou", ms: agora() - inicio, erro: `env.DB: ${mensagem(erro)}` }),
      );
      return [marca, r] as const;
    }),
  );
  return Object.fromEntries(resultados);
}

/** A rodada que o worker põe no waitUntil do cron da rota dados. Nunca lança: o resultado vai ao log. */
export async function rodadaDosCatalogos(db: Banco, agora: () => number): Promise<void> {
  try {
    const marcas = await renovarCatalogos(db, agora, (marca) => lerCatalogoNoDataMart(marca, TETOS_DO_CRON));
    console.log(`cache do catálogo: ${JSON.stringify(marcas)}`);
  } catch (erro) {
    console.error(`[cache do catálogo] o env.DB não respondeu: ${mensagem(erro)}`);
  }
}
