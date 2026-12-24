// POST /api/backoffice/interno/clientes: os dados do cliente que o app backoffice-hub guardou no env.DB dele (a tabela
// clientes) até a tela de lá passar a chamar este backend (fila única, 2026-12-03). O GoDeploy não deixa um app ler o
// env.DB de outro, então é o cron de lá que manda as linhas para cá, em páginas, uma vez.
//
// Só a chamada da tela do backoffice-hub (x-backoffice-hub-token): os dados são pessoais. Repetir é seguro: a linha só
// substitui a daqui quando é mais nova (atualizado_em), então uma edição feita aqui depois não volta atrás. A linha
// inválida é recusada sozinha, com o motivo, e as outras seguem. O motivo nunca leva o valor, só o nome do campo.

import { CAMPOS_CLIENTE, normalizarCliente } from "../shared/campos";
import type { Contexto } from "./contexto";
import { erro, json, lerObjeto } from "./http";

export const MAX_CLIENTES_POR_CHAMADA = 100;
const LIMITE_CORPO = 256 * 1024;
const PREFIXO_CXHUB = "cxhub|";
// O isoUtc dos dois apps ("2026-11-20T12:34:56.789Z"): ordena como texto, e é assim que "mais nova" se decide.
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Recusa = { posicao: number; chave: string | null; erro: string };

function problemaDaLinha(linha: Record<string, unknown>): string | null {
  const chave = linha.chave_unica;
  if (typeof chave !== "string" || !chave.startsWith(PREFIXO_CXHUB) || chave.length > 100) return "chave_unica: precisa ser cxhub|<id>.";
  if (typeof linha.atualizado_em !== "string" || !ISO_UTC.test(linha.atualizado_em)) return "atualizado_em: precisa ser ISO em UTC.";
  if (typeof linha.autor !== "string" || !EMAIL.test(linha.autor.trim()) || linha.autor.length > 254) return "autor: precisa ser um e-mail.";
  return null;
}

export async function importarClientes(c: Contexto): Promise<Response> {
  if (!c.pelaTela) return erro(403, "FORBIDDEN", "Só a tela do backoffice-hub importa dados do cliente (x-backoffice-hub-token).");
  const corpo = await lerObjeto(c.req, LIMITE_CORPO);
  if (corpo instanceof Response) return corpo;
  const lista = corpo.clientes;
  if (!Array.isArray(lista) || !lista.length || lista.length > MAX_CLIENTES_POR_CHAMADA)
    return erro(400, "INVALID_REQUEST", `clientes: uma lista de 1 a ${MAX_CLIENTES_POR_CHAMADA} linhas.`);

  const nomes = CAMPOS_CLIENTE.map(d => d.campo);
  const sql = `INSERT INTO bo_clientes (chave_unica, ${nomes.join(", ")}, atualizado_em, autor) VALUES (?, ${nomes.map(() => "?").join(", ")}, ?, ?)
     ON CONFLICT(chave_unica) DO UPDATE SET ${nomes.map(n => `${n} = excluded.${n}`).join(", ")}, atualizado_em = excluded.atualizado_em, autor = excluded.autor
     WHERE excluded.atualizado_em > bo_clientes.atualizado_em`;
  let gravados = 0;
  let mantidos = 0;
  const recusados: Recusa[] = [];
  for (const [posicao, bruto] of lista.entries()) {
    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
      recusados.push({ posicao, chave: null, erro: "A linha precisa ser um objeto." });
      continue;
    }
    const { chave_unica, atualizado_em, autor, ...dados } = bruto as Record<string, unknown>;
    const problema = problemaDaLinha({ chave_unica, atualizado_em, autor });
    const chave = typeof chave_unica === "string" ? chave_unica.slice(0, 100) : null;
    if (problema) {
      recusados.push({ posicao, chave, erro: problema });
      continue;
    }
    const nc = normalizarCliente(dados);
    if (!nc.ok) {
      recusados.push({ posicao, chave, erro: nc.erro });
      continue;
    }
    const escritas = await c.db.exec(sql, [chave_unica, ...nomes.map(n => nc.dados[n]), atualizado_em, String(autor).trim().toLowerCase()]);
    if (escritas > 0) gravados++;
    else mantidos++;
  }
  console.log(`importação dos clientes: ${lista.length} recebida(s), ${gravados} gravada(s), ${mantidos} mantida(s) (a daqui é mais nova), ${recusados.length} recusada(s)`);
  return json({ code: "OK", recebidos: lista.length, gravados, mantidos, recusados });
}
