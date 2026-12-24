// Os dados do cliente do reenvio (bo_clientes): o único lugar deles, porque o Metabase não guarda dado pessoal. Chegam
// de três lados: o registro do reenvio da Ápice (o endereço da entrega, cxhub/shared/lib/enderecoDoReenvio.ts), a edição
// pelo backoffice (edicoes.ts) e a importação do backoffice-hub (importacao.ts).
//
// Decisão de 2026-12-24, junto com a leitura pelos robôs do reenvio da Ápice:
//   - cada coluna guarda a cifra (servidor/cifra.ts, a CIFRA_CASO_KEY). Sem a chave, nada se grava: nunca em claro. A linha
//     de antes, em claro, continua se lendo, e a próxima gravação a cifra;
//   - a linha sai GUARDA_DO_CLIENTE_DIAS depois da última gravação (a limpeza de hora em hora, conferencia.ts);
//   - só a chamada com um dos dois tokens lê ou edita (acesso.ts, veDados).

import { CAMPOS_CLIENTE, clienteVazio, type DadosCliente } from "../shared/campos";
import type { ClienteGuardado } from "../shared/tipos";
import { chaveDaCifra, cifrar, decifrar } from "../../servidor/cifra";
import { garantirEsquema, type Banco } from "./banco";
import { DIA, isoUtc } from "./tempo";

export const GUARDA_DO_CLIENTE_DIAS = 60;

const NOMES = CAMPOS_CLIENTE.map(c => c.campo);
const PREFIXO_DA_CIFRA = "v1.";

/** null quando não há linha, ou quando a cifra não se abre (o porquê vai ao log, sem o valor). */
export async function lerCliente(db: Banco, chave: string, segredo: string | null): Promise<ClienteGuardado | null> {
  const l = await db.um(`SELECT ${NOMES.join(", ")}, atualizado_em, autor FROM bo_clientes WHERE chave_unica = ?`, [chave]);
  if (!l) return null;
  const k = await chaveDaCifra(segredo);
  const dados = clienteVazio();
  try {
    for (const n of NOMES) {
      const v = String(l[n] ?? "");
      if (!v.startsWith(PREFIXO_DA_CIFRA)) dados[n] = v;
      else if (k) dados[n] = await decifrar(v, k);
      else throw new Error("o app está sem a CIFRA_CASO_KEY");
    }
  } catch (err) {
    console.error(`dados do cliente do caso ${chave}: não se leem (${(err as Error).message})`);
    return null;
  }
  return { ...dados, atualizadoEm: String(l.atualizado_em), autor: String(l.autor) };
}

/** Grava cifrado e diz se gravou. Com `soSeMaisNova`, a linha guardada mais nova (ou igual) fica. Lança sem a chave. */
export async function salvarCliente(
  db: Banco, segredo: string | null,
  o: { chave: string; dados: DadosCliente; atualizadoEm: string; autor: string; soSeMaisNova?: boolean },
): Promise<boolean> {
  const k = await chaveDaCifra(segredo);
  if (!k) throw new Error("sem a CIFRA_CASO_KEY, os dados do cliente não se guardam");
  const valores = await Promise.all(NOMES.map(n => (o.dados[n] ? cifrar(o.dados[n], k) : "")));
  return (await db.exec(
    `INSERT INTO bo_clientes (chave_unica, ${NOMES.join(", ")}, atualizado_em, autor) VALUES (?, ${NOMES.map(() => "?").join(", ")}, ?, ?)
     ON CONFLICT(chave_unica) DO UPDATE SET ${NOMES.map(n => `${n} = excluded.${n}`).join(", ")}, atualizado_em = excluded.atualizado_em, autor = excluded.autor
     ${o.soSeMaisNova ? "WHERE excluded.atualizado_em > bo_clientes.atualizado_em" : ""}`,
    [o.chave, ...valores, o.atualizadoEm, o.autor],
  )) > 0;
}

export const apagarClientesVencidos = (db: Banco, agora: number) =>
  db.exec("DELETE FROM bo_clientes WHERE atualizado_em < ?", [isoUtc(agora - GUARDA_DO_CLIENTE_DIAS * DIA)]);

/** A guarda do endereço que o worker.ts registra para o registro do reenvio (`usarGuardaDoEndereco`). Lança se não gravou. */
export function guardaDoEnderecoNoBanco(obterDb: () => Banco, obterSegredo: () => string | null) {
  return async (idSolicitacao: string, endereco: Partial<DadosCliente>, agora: number): Promise<void> => {
    const db = obterDb();
    await garantirEsquema(db);
    await salvarCliente(db, obterSegredo(), {
      // A chave da gold tem o id em minúsculas (raw.ts, chaveDoCaso).
      chave: `cxhub|${idSolicitacao.toLowerCase()}`,
      dados: { ...clienteVazio(), ...endereco }, atualizadoEm: isoUtc(agora), autor: "CX Hub",
    });
  };
}
