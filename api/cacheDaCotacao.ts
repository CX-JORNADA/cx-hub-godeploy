// A memória da cotação do bot na Intelipost (08/12/2026) no env.DB: o cadastro de transportadoras de cada conta e o
// veredito de cada transportadora por conta, origem, CEP e transportadora. A regra de quando cada um vale mora em
// cxhub/shared/lib/intelipost/cotacaoServer.ts (o cadastro, 6 h; o veredito, 3 dias); aqui ficam as tabelas.
//
// Por que no env.DB e não na memória do isolate: cada isolate do Worker começa vazio, e o que importa é a próxima
// tentativa do mesmo pedido (depois de um 424, o Typebot ou a rotina dos Insucessos repetem) e o próximo pedido do mesmo
// CEP (pedido do usuário em 07/12/2026: "vai salvando as respostas durante 3 dias").
// - O veredito guarda o CEP inteiro na chave, como a fila já guarda o endereço: sem nome, pedido nem cliente junto.
// - A poda apaga o veredito com mais de 3 dias, no máximo uma vez por hora por isolate, na hora de gravar.

import type { MetodoDoCadastro } from "../cxhub/shared/lib/intelipost/cotacao";
import {
  type CadastroGuardado,
  type GuardaDaCotacao,
  VALIDADE_DO_VEREDITO_MS,
  type VereditoGuardado,
} from "../cxhub/shared/lib/intelipost/cotacaoServer";
import type { Banco } from "../servidor/banco";
import { isoUtc } from "../servidor/tempo";

const PODA_A_CADA_MS = 60 * 60_000;

// As tabelas moram no mesmo env.DB da fila, com nome próprio. Criadas uma vez por banco no isolate.
const prontos = new WeakSet<object>();
const ultimaPoda = new WeakMap<object, number>();

async function garantirTabelas(db: Banco) {
  if (prontos.has(db.bruto)) return;
  await db.exec("CREATE TABLE IF NOT EXISTS cache_cotacao_cadastro (conta TEXT PRIMARY KEY, metodos TEXT NOT NULL, lido_em TEXT NOT NULL)");
  await db.exec(
    "CREATE TABLE IF NOT EXISTS cache_cotacao_veredito (chave TEXT PRIMARY KEY, resultado TEXT NOT NULL, prazo_dias REAL, preco REAL, em TEXT NOT NULL)",
  );
  await db.exec("CREATE INDEX IF NOT EXISTS ix_cache_cotacao_veredito_em ON cache_cotacao_veredito(em)");
  prontos.add(db.bruto);
}

const instante = (valor: unknown): number | null => {
  if (valor === null || valor === undefined) return null;
  const ms = Date.parse(String(valor));
  return Number.isNaN(ms) ? null : ms;
};

const numeroOuNulo = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * A guarda que o cotacaoServer usa (usarGuardaDaCotacao). O env.DB vem de uma função porque só existe depois que a
 * requisição chega. Erro do banco sobe: o cotacaoServer o trata como "sem memória" e pergunta à Intelipost.
 */
export function guardaDaCotacaoNoBanco(obterDb: () => Banco, agora: () => number = Date.now): GuardaDaCotacao {
  return {
    async lerCadastro(conta): Promise<CadastroGuardado | null> {
      const db = obterDb();
      await garantirTabelas(db);
      const l = await db.um("SELECT metodos, lido_em FROM cache_cotacao_cadastro WHERE conta = ?", [conta]);
      const lidoEm = instante(l?.lido_em);
      if (!l || lidoEm === null) return null;
      try {
        const metodos = JSON.parse(String(l.metodos)) as MetodoDoCadastro[];
        return Array.isArray(metodos) && metodos.length ? { metodos, lidoEm } : null;
      } catch {
        // A cópia ilegível vale como ausente: a próxima leitura boa a substitui.
        return null;
      }
    },
    async guardarCadastro(conta, cadastro) {
      const db = obterDb();
      await garantirTabelas(db);
      await db.exec(
        "INSERT INTO cache_cotacao_cadastro (conta, metodos, lido_em) VALUES (?, ?, ?) ON CONFLICT(conta) DO UPDATE SET metodos = excluded.metodos, lido_em = excluded.lido_em",
        [conta, JSON.stringify(cadastro.metodos), isoUtc(cadastro.lidoEm)],
      );
    },
    async lerVereditos(chaves, desde) {
      const lidos = new Map<string, VereditoGuardado>();
      if (!chaves.length) return lidos;
      const db = obterDb();
      await garantirTabelas(db);
      const linhas = await db.query(
        "SELECT chave, resultado, prazo_dias, preco, em FROM cache_cotacao_veredito WHERE chave IN (SELECT value FROM json_each(?)) AND em >= ?",
        [JSON.stringify(chaves), isoUtc(desde)],
      );
      for (const l of linhas) {
        const em = instante(l.em);
        if (em === null || (l.resultado !== "atende" && l.resultado !== "nao_atende")) continue;
        lidos.set(String(l.chave), { resultado: l.resultado, prazoDias: numeroOuNulo(l.prazo_dias), preco: numeroOuNulo(l.preco), em });
      }
      return lidos;
    },
    async guardarVereditos(lista) {
      if (!lista.length) return;
      const db = obterDb();
      await garantirTabelas(db);
      // Uma instrução para a lista inteira (json_each), como a fila. O WHERE true separa o SELECT do ON CONFLICT.
      await db.exec(
        `INSERT INTO cache_cotacao_veredito (chave, resultado, prazo_dias, preco, em)
SELECT json_extract(value, '$.chave'), json_extract(value, '$.resultado'), json_extract(value, '$.prazoDias'), json_extract(value, '$.preco'), json_extract(value, '$.em')
FROM json_each(?) WHERE true
ON CONFLICT(chave) DO UPDATE SET resultado = excluded.resultado, prazo_dias = excluded.prazo_dias, preco = excluded.preco, em = excluded.em`,
        [JSON.stringify(lista.map(([chave, v]) => ({ chave, resultado: v.resultado, prazoDias: v.prazoDias, preco: v.preco, em: isoUtc(v.em) })))],
      );
      const t = agora();
      if (t - (ultimaPoda.get(db.bruto) ?? 0) >= PODA_A_CADA_MS) {
        ultimaPoda.set(db.bruto, t);
        await db.exec("DELETE FROM cache_cotacao_veredito WHERE em < ?", [isoUtc(t - VALIDADE_DO_VEREDITO_MS)]);
      }
    },
  };
}
