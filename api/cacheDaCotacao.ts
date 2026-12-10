// A memória da cotação do bot no env.DB: a resposta da API de cotação do site da Gobeaute por marca e CEP (10/12/2026;
// de 08 a 10/12 era o cadastro e o veredito de cada transportadora na Intelipost). A regra de quando ela vale mora em
// cxhub/shared/lib/cotacao/cotacaoServer.ts (3 dias); aqui fica a tabela.
//
// Por que no env.DB e não na memória do isolate: cada isolate do Worker começa vazio, e o que importa é a próxima
// tentativa do mesmo pedido e o próximo pedido do mesmo CEP (pedido do usuário em 07/12/2026: "vai salvando as respostas
// durante 3 dias").
// - A chave guarda o CEP inteiro, como a fila já guarda o endereço: sem nome, pedido nem cliente junto.
// - A poda apaga a resposta com mais de 3 dias, no máximo uma vez por hora por isolate, na hora de gravar.
// - As tabelas da Intelipost (cache_cotacao_cadastro e cache_cotacao_veredito) saem na primeira leitura de cada isolate:
//   ninguém mais as lê, e a de vereditos guardava o CEP inteiro.

import type { OpcaoDoSite } from "../cxhub/shared/lib/cotacao/cotacao";
import { type CotacaoGuardada, type GuardaDaCotacao, VALIDADE_DA_COTACAO_MS } from "../cxhub/shared/lib/cotacao/cotacaoServer";
import type { Banco } from "../servidor/banco";
import { isoUtc } from "../servidor/tempo";

const PODA_A_CADA_MS = 60 * 60_000;

// A tabela mora no mesmo env.DB da fila, com nome próprio. Criada uma vez por banco no isolate.
const prontos = new WeakSet<object>();
const ultimaPoda = new WeakMap<object, number>();

async function garantirTabela(db: Banco) {
  if (prontos.has(db.bruto)) return;
  await db.exec("CREATE TABLE IF NOT EXISTS cache_cotacao_site (chave TEXT PRIMARY KEY, opcoes TEXT NOT NULL, em TEXT NOT NULL)");
  await db.exec("CREATE INDEX IF NOT EXISTS ix_cache_cotacao_site_em ON cache_cotacao_site(em)");
  await db.exec("DROP TABLE IF EXISTS cache_cotacao_veredito");
  await db.exec("DROP TABLE IF EXISTS cache_cotacao_cadastro");
  prontos.add(db.bruto);
}

const instante = (valor: unknown): number | null => {
  if (valor === null || valor === undefined) return null;
  const ms = Date.parse(String(valor));
  return Number.isNaN(ms) ? null : ms;
};

const numeroOuNulo = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** As opções guardadas, conferidas campo a campo; null quando a cópia está ilegível. */
function opcoesGuardadas(texto: unknown): OpcaoDoSite[] | null {
  try {
    const lista: unknown = JSON.parse(String(texto));
    if (!Array.isArray(lista)) return null;
    const opcoes: OpcaoDoSite[] = [];
    for (const item of lista) {
      const o = (item ?? {}) as Record<string, unknown>;
      if (typeof o.servico !== "string" || !o.servico || typeof o.nome !== "string") return null;
      opcoes.push({
        servico: o.servico,
        nome: o.nome,
        modalidade: typeof o.modalidade === "string" ? o.modalidade : "",
        prazoDias: numeroOuNulo(o.prazoDias),
        preco: numeroOuNulo(o.preco),
        ...(o.semQuoteId === true ? { semQuoteId: true as const } : {}),
      });
    }
    return opcoes;
  } catch {
    return null;
  }
}

/**
 * A guarda que o cotacaoServer usa (usarGuardaDaCotacao). O env.DB vem de uma função porque só existe depois que a
 * requisição chega. Erro do banco sobe: o cotacaoServer o trata como "sem memória" e pergunta ao site.
 */
export function guardaDaCotacaoNoBanco(obterDb: () => Banco, agora: () => number = Date.now): GuardaDaCotacao {
  return {
    async ler(chave, desde): Promise<CotacaoGuardada | null> {
      const db = obterDb();
      await garantirTabela(db);
      const l = await db.um("SELECT opcoes, em FROM cache_cotacao_site WHERE chave = ? AND em >= ?", [chave, isoUtc(desde)]);
      const em = instante(l?.em);
      if (!l || em === null) return null;
      // A cópia ilegível vale como ausente: a próxima resposta do site a substitui.
      const opcoes = opcoesGuardadas(l.opcoes);
      return opcoes ? { opcoes, em } : null;
    },
    async guardar(chave, cotacao) {
      const db = obterDb();
      await garantirTabela(db);
      await db.exec(
        "INSERT INTO cache_cotacao_site (chave, opcoes, em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET opcoes = excluded.opcoes, em = excluded.em",
        [chave, JSON.stringify(cotacao.opcoes), isoUtc(cotacao.em)],
      );
      const t = agora();
      if (t - (ultimaPoda.get(db.bruto) ?? 0) >= PODA_A_CADA_MS) {
        ultimaPoda.set(db.bruto, t);
        await db.exec("DELETE FROM cache_cotacao_site WHERE em < ?", [isoUtc(t - VALIDADE_DA_COTACAO_MS)]);
      }
    },
  };
}
