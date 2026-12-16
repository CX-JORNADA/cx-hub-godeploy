// A linha da planilha que não entrou na hora (2026-12-16, decisão do usuário). As regras e o porquê moram em
// cxhub/shared/lib/sheets/linhaPendente.ts; aqui estão a guarda no env.DB e a rodada do cron do lote que grava de novo.
//
// Quando a gravação da linha falha (quase sempre o 429 da cota de leitura do Google, que é por minuto), o
// gravarNasPlanilhas entrega a linha inteira à guarda: ela fica na tabela linhas_pendentes, cifrada com a CIFRA_CASO_KEY
// (tem nome, telefone, endereço e, no reembolso, a chave Pix). Depois de cada rodada do lote, as que estão na vez:
//   1. o caso cancelado depois da falha (o backoffice, a conferência do ERP) não ganha a linha: sai como "fora";
//   2. o mesmo gravarLinhaNaPlanilha da hora, que confere a planilha antes de anexar: a linha que alguém repôs à mão (ou
//      que a tentativa anterior gravou sem saber) é achada, e nada se duplica;
//   3. gravada (ou achada): "gravada", com o número da linha, e a cifra sai da tabela;
//   4. falhou: a próxima tentativa em 10, 20, 40, 80 min e, daí em diante, de 2 em 2 h. Passados 3 dias (o Portal de
//      Reembolso ignora carimbo mais velho), a rodada desiste: a linha vai inteira ao log ("linha não gravada"), como era
//      antes, e o aviso SHEET_WRITE_FAILED sai.
// A primeira tentativa espera 1 min: a cota que estourou é por minuto. A GET /api/planilha/linha lê esta tabela, para quem
// precisa saber se a linha entrou (o extravios-gobeaute, que avisa "Resolvido" no Slack).
// Com LINHAS_PENDENTES=off, ou com as planilhas desligadas, a rodada não roda. Roda no waitUntil do cron do lote
// (worker.ts), depois da resposta, com teto de 25 s. Nunca lança.

import {
  avisarAsFalhas,
  gravarLinhaNaPlanilha,
  linhaParaOLog,
  type ContextoDoRegistro,
  type LinhaDaSolicitacao,
} from "../cxhub/shared/lib/sheets/gravarLinha";
import {
  linhasPendentesLigadas,
  type EstadoDaLinha,
  type GuardaDasLinhas,
  type LinhaPendente,
  type SituacaoDaLinha,
} from "../cxhub/shared/lib/sheets/linhaPendente";
import { planilhasLigadas } from "../cxhub/shared/lib/sheets/targets";
import type { FluxoPlanilha } from "../cxhub/shared/lib/sheets/types";
import type { MarcaCxHub } from "../cxhub/shared/lib/constants";
import { type Banco, garantirEsquema, type Linha } from "../servidor/banco";
import { chaveDaCifra, cifrar, decifrar } from "../servidor/cifra";

const LOG = "[Linha pendente]";
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O teto da rodada inteira, como o das outras conferências: o waitUntil do Workers vai até 30 s depois da resposta. */
export const TETO_DA_RODADA_MS = 25_000;
const POR_RODADA = 6;
/** O mínimo que precisa sobrar da rodada para começar uma linha (a conferência, o append e as fórmulas). */
const MINIMO_PARA_UMA_LINHA_MS = 8_000;
const TETO_DE_UMA_LINHA_MS = 15_000;
/** Entre uma linha e a seguinte: a cota de leitura do Google é por minuto, e a rodada não a gasta de uma vez. */
const PAUSA_ENTRE_LINHAS_MS = 1_000;
/** A primeira tentativa da rodada: a cota que estourou na hora é por minuto. */
export const PRIMEIRA_TENTATIVA_MS = MINUTO;
/** O Portal de Reembolso ignora a linha com carimbo de mais de 3 dias: depois disso, a linha vai ao log para repor à mão. */
export const PRAZO_DA_LINHA_MS = 3 * DIA;
/** A linha que terminou fica um mês, para a rota e para conferir o que a rodada fez; a cifra sai no fim. */
const GUARDA_O_FIM_POR_MS = 30 * DIA;

/** Depois da tentativa `n` (1, 2, 3…) que falhou: 10, 20, 40, 80 min e, daí em diante, 2 h. */
export function esperaDepois(tentativas: number): number {
  return Math.min(10 * MINUTO * 2 ** Math.max(0, tentativas - 1), 2 * HORA);
}

const iso = (ms: number) => new Date(ms).toISOString();

// estado: pendente | gravada | desistiu | fora. linha: a cifra de { item, contexto }, apagada no fim. grupo: o id da
// resposta que levou a linha (a rota acha as duas linhas do reembolso do bot por ele).
const prontos = new WeakSet<object>();
async function garantirTabela(db: Banco): Promise<void> {
  if (prontos.has(db.bruto)) return;
  await db.exec(`CREATE TABLE IF NOT EXISTS linhas_pendentes (
    id_solicitacao TEXT NOT NULL, fluxo TEXT NOT NULL, grupo TEXT NOT NULL, marca TEXT NOT NULL, numero_pedido TEXT NOT NULL,
    linha TEXT, tentativas INTEGER NOT NULL DEFAULT 0, proxima_em TEXT NOT NULL, estado TEXT NOT NULL, motivo TEXT,
    numero_da_linha INTEGER, registrado_em TEXT NOT NULL, mudou_em TEXT NOT NULL, gravada_em TEXT, fila TEXT NOT NULL,
    PRIMARY KEY (id_solicitacao, fluxo))`);
  await db.exec("CREATE INDEX IF NOT EXISTS ix_linhas_pendentes_vez ON linhas_pendentes(estado, proxima_em)");
  await db.exec("CREATE INDEX IF NOT EXISTS ix_linhas_pendentes_grupo ON linhas_pendentes(grupo)");
  prontos.add(db.bruto);
}

const chaveDoAmbiente = () => chaveDaCifra(process.env.CIFRA_CASO_KEY);

// ─── A guarda (o gravarNasPlanilhas e a rota) ──────────────────────────────────────────────────────

/**
 * A guarda do env.DB que o worker.ts registra (`usarGuardaDasLinhas`). Sem a chave da cifra, lança: a linha (com a
 * cliente) nunca fica em claro no env.DB, e o gravarNasPlanilhas a manda inteira ao log, como antes. A nova falha do
 * mesmo caso (a nova tentativa da tela, que reescreve a linha) recomeça a espera com a linha nova.
 */
export function guardaDasLinhasNoBanco(
  obterDb: () => Banco,
  obterChave: () => Promise<CryptoKey | null> = chaveDoAmbiente,
): GuardaDasLinhas {
  return {
    async guardar(linhas: LinhaPendente[], agora: number) {
      const chave = await obterChave();
      if (!chave) throw new Error("sem a CIFRA_CASO_KEY: a linha não fica no env.DB em claro");
      const db = obterDb();
      await garantirTabela(db);
      for (const l of linhas) {
        const cifra = await cifrar(JSON.stringify({ item: l.item, contexto: l.contexto }), chave);
        await db.exec(
          `INSERT INTO linhas_pendentes (id_solicitacao, fluxo, grupo, marca, numero_pedido, linha, tentativas, proxima_em, estado,
             motivo, registrado_em, mudou_em, fila)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'pendente', ?, ?, ?, ?)
           ON CONFLICT(id_solicitacao, fluxo) DO UPDATE SET grupo = excluded.grupo, marca = excluded.marca,
             numero_pedido = excluded.numero_pedido, linha = excluded.linha, tentativas = 0, proxima_em = excluded.proxima_em,
             estado = 'pendente', motivo = excluded.motivo, numero_da_linha = NULL, registrado_em = excluded.registrado_em,
             mudou_em = excluded.mudou_em, gravada_em = NULL, fila = excluded.fila`,
          [
            l.item.idSolicitacao, l.item.fluxo, l.grupo, l.item.marca, l.item.pedido, cifra, iso(agora + PRIMEIRA_TENTATIVA_MS),
            l.motivo.slice(0, 300), iso(agora), iso(agora), l.contexto.statusDaFila === "enfileirado" ? "enfileirado" : "incerto",
          ],
        );
      }
    },
    async situacao(idSolicitacao: string) {
      const db = obterDb();
      await garantirTabela(db);
      const linhas = await db.query(
        `SELECT id_solicitacao, fluxo, marca, numero_pedido, estado, tentativas, registrado_em, proxima_em, gravada_em,
           numero_da_linha, motivo, fila
         FROM linhas_pendentes WHERE id_solicitacao = ? OR grupo = ? ORDER BY registrado_em DESC, fluxo`,
        [idSolicitacao, idSolicitacao],
      );
      return linhas.map(paraSituacao);
    },
  };
}

function paraSituacao(l: Linha): SituacaoDaLinha {
  const estado = String(l.estado) as EstadoDaLinha;
  return {
    idSolicitacao: String(l.id_solicitacao),
    fluxo: String(l.fluxo) as FluxoPlanilha,
    marca: String(l.marca) as MarcaCxHub,
    numeroPedido: String(l.numero_pedido),
    estado,
    tentativas: Number(l.tentativas) || 0,
    guardadaEm: String(l.registrado_em),
    proximaTentativaEm: estado === "pendente" ? String(l.proxima_em) : null,
    gravadaEm: l.gravada_em ? String(l.gravada_em) : null,
    numeroDaLinha: l.numero_da_linha === null || l.numero_da_linha === undefined ? null : Number(l.numero_da_linha),
    motivo: l.motivo ? String(l.motivo) : null,
    fila: l.fila === "enfileirado" ? "enfileirado" : "incerto",
  };
}

// ─── A rodada ───────────────────────────────────────────────────────────────────────────────────────

export interface DepsDasLinhas {
  db: Banco;
  agora: () => number;
  ligada: () => boolean;
  chave: () => Promise<CryptoKey | null>;
  gravar: typeof gravarLinhaNaPlanilha;
  avisar: typeof avisarAsFalhas;
  esperar: (ms: number) => Promise<void>;
}

export function dependenciasDasLinhas(db: Banco): DepsDasLinhas {
  return {
    db,
    agora: () => Date.now(),
    ligada: () => linhasPendentesLigadas() && planilhasLigadas(),
    chave: chaveDoAmbiente,
    gravar: gravarLinhaNaPlanilha,
    avisar: avisarAsFalhas,
    esperar: ms => new Promise(resolve => setTimeout(resolve, ms)),
  };
}

interface Registro {
  id: string;
  fluxo: FluxoPlanilha;
  marca: string;
  numeroPedido: string;
  cifra: string | null;
  tentativas: number;
  registradoEm: number;
}

interface LinhaGuardada {
  item: LinhaDaSolicitacao;
  contexto: ContextoDoRegistro;
}

export type ResumoDasLinhas =
  | { estado: "desligado" }
  | { estado: "nada" }
  | { estado: "sem_chave"; linhas: number }
  | { estado: "rodou"; linhas: number; gravadas: number; deNovo: number; desistiu: number; fora: number; semVez: number };

type Desfecho = "gravada" | "de_novo" | "desistiu" | "fora";

export async function rodarLinhasPendentes(d: DepsDasLinhas): Promise<ResumoDasLinhas> {
  if (!d.ligada()) return { estado: "desligado" };
  const inicio = d.agora();
  const fim = inicio + TETO_DA_RODADA_MS;
  // As tabelas da fila: o caso cancelado depois da falha sai pela atualização dele (`canceladoDepois`).
  await garantirEsquema(d.db);
  await garantirTabela(d.db);
  await d.db.exec("DELETE FROM linhas_pendentes WHERE estado <> 'pendente' AND mudou_em < ?", [iso(inicio - GUARDA_O_FIM_POR_MS)]);
  const itens = (await d.db.query(
    `SELECT id_solicitacao, fluxo, marca, numero_pedido, linha, tentativas, registrado_em
     FROM linhas_pendentes WHERE estado = 'pendente' AND proxima_em <= ? ORDER BY proxima_em LIMIT ?`,
    [iso(inicio), POR_RODADA],
  )).map(lerRegistro);
  if (!itens.length) return { estado: "nada" };
  const chave = await d.chave();
  if (!chave) return { estado: "sem_chave", linhas: itens.length };

  const resumo = { estado: "rodou" as const, linhas: itens.length, gravadas: 0, deNovo: 0, desistiu: 0, fora: 0, semVez: 0 };
  const conta: Record<Desfecho, "gravadas" | "deNovo" | "desistiu" | "fora"> = { gravada: "gravadas", de_novo: "deNovo", desistiu: "desistiu", fora: "fora" };
  for (let i = 0; i < itens.length; i++) {
    if (fim - d.agora() < MINIMO_PARA_UMA_LINHA_MS) {
      resumo.semVez += itens.length - i;
      break;
    }
    if (i > 0) await d.esperar(PAUSA_ENTRE_LINHAS_MS);
    resumo[conta[await tratarUma(d, itens[i], chave, fim)]]++;
  }
  return resumo;
}

function lerRegistro(l: Linha): Registro {
  return {
    id: String(l.id_solicitacao),
    fluxo: String(l.fluxo) as FluxoPlanilha,
    marca: String(l.marca),
    numeroPedido: String(l.numero_pedido),
    cifra: l.linha ? String(l.linha) : null,
    tentativas: Number(l.tentativas) || 0,
    registradoEm: Date.parse(String(l.registrado_em)),
  };
}

/** A linha decifrada, com o `criadoEm` de volta a `Date` (o JSON o guardou como texto). Lança se o formato não bate. */
function lerGuardada(texto: string): LinhaGuardada {
  const bruto = JSON.parse(texto) as { item?: Record<string, unknown>; contexto?: ContextoDoRegistro };
  const item = bruto.item;
  if (!item || !Array.isArray(item.linha) || typeof item.idSolicitacao !== "string" || typeof item.pedido !== "string") {
    throw new Error("a linha guardada está fora do formato");
  }
  const criadoEm = new Date(String(item.criadoEm));
  if (Number.isNaN(criadoEm.getTime())) throw new Error("a linha guardada não tem o carimbo");
  return { item: { ...(item as unknown as LinhaDaSolicitacao), criadoEm }, contexto: bruto.contexto ?? { statusDaFila: "incerto" } };
}

/**
 * O caso foi cancelado depois da falha (uma atualização Cancelado que a fila recebeu depois de a linha ser guardada): a
 * linha não vai, porque mostraria um caso vivo. O Cancelado da hora (o "não realizado" da tela) chegou antes e não conta.
 */
async function canceladoDepois(db: Banco, r: Registro): Promise<boolean> {
  const linha = await db.um(
    `SELECT 1 AS sim FROM atualizacoes
     WHERE id_solicitacao = ? AND situacao <> 'recusado' AND enfileirado_em > ?
       AND lower(trim(coalesce(json_extract(campos, '$.status_execucao'), ''))) = 'cancelado'
     LIMIT 1`,
    [r.id, iso(r.registradoEm)],
  );
  return Boolean(linha);
}

async function tratarUma(d: DepsDasLinhas, r: Registro, chave: CryptoKey, fimDaRodada: number): Promise<Desfecho> {
  const rotulo = `${r.id} (${r.fluxo}/${r.marca} ${r.numeroPedido})`;
  let guardada: LinhaGuardada;
  try {
    guardada = lerGuardada(await decifrar(r.cifra ?? "", chave));
  } catch (erro) {
    console.error(`${LOG} ${rotulo}: a linha guardada não pôde ser lida (${descrever(erro)}); a rodada desistiu dela`);
    return fechar(d, r, "desistiu", { tentativas: r.tentativas, motivo: "a linha guardada não pôde ser lida" });
  }
  if (await canceladoDepois(d.db, r)) {
    console.log(`${LOG} ${rotulo}: o caso foi cancelado depois da falha; a linha não vai à planilha`);
    return fechar(d, r, "fora", { tentativas: r.tentativas, motivo: "o caso foi cancelado depois da falha" });
  }

  const { item, contexto } = guardada;
  const achada: { numero: number | null } = { numero: null };
  const prazo = Math.min(fimDaRodada, d.agora() + TETO_DE_UMA_LINHA_MS);
  const resultado = await d.gravar(
    item.fluxo, item.marca, item.linha, item, prazo, { esperar: d.esperar }, item.valoresDaOperacao ?? {}, item,
    numero => { achada.numero = numero; },
  );
  const tentativas = r.tentativas + 1;

  if (resultado.status !== "falhou") {
    if (resultado.status === "sem_formulas") {
      // Como na hora: a linha está lá, sem o prazo e o SLA; o suporte completa.
      const motivo = resultado.motivo ?? "as fórmulas da operação não entraram";
      console.error(`[Planilha] linha sem as fórmulas da operação (${item.fluxo}/${item.marca}, id ${item.idSolicitacao}): ${motivo}`);
      await d.avisar([{ item, semFormulas: true, motivo }], contexto);
    }
    const onde = achada.numero ? ` na linha ${achada.numero}` : "";
    const como = resultado.status === "ja_existia" ? "já estava na planilha" : "gravada";
    console.log(`${LOG} ${rotulo}: ${como}${onde} (tentativa ${tentativas})`);
    return fechar(d, r, "gravada", {
      tentativas, numero: achada.numero, gravadaEm: d.agora(),
      motivo: resultado.status === "sem_formulas" ? `sem as fórmulas: ${resultado.motivo ?? ""}`.slice(0, 300) : null,
    });
  }

  const motivo = (resultado.motivo ?? "motivo desconhecido").slice(0, 300);
  const proxima = d.agora() + esperaDepois(tentativas);
  if (proxima > r.registradoEm + PRAZO_DA_LINHA_MS) {
    // O de antes desta versão: a linha inteira no log, para repor à mão, e o aviso.
    console.error(`[Planilha] linha não gravada (${item.fluxo}/${item.marca}, id ${item.idSolicitacao}): ${motivo} — a rodada `
      + `desistiu depois de ${tentativas} tentativa(s) em 3 dias | linha ${JSON.stringify(linhaParaOLog(item))}`);
    const vezes = `${tentativas} ${tentativas === 1 ? "vez" : "vezes"}`;
    await d.avisar([{ item, semFormulas: false, motivo: `${motivo} (o CX Hub tentou ${vezes} em 3 dias)` }], contexto);
    return fechar(d, r, "desistiu", { tentativas, motivo });
  }
  await d.db.exec(
    "UPDATE linhas_pendentes SET tentativas = ?, proxima_em = ?, motivo = ?, mudou_em = ? WHERE id_solicitacao = ? AND fluxo = ?",
    [tentativas, iso(proxima), motivo, iso(d.agora()), r.id, r.fluxo],
  );
  console.warn(`${LOG} ${rotulo}: a tentativa ${tentativas} falhou (${motivo}); a próxima em ${Math.round((proxima - d.agora()) / MINUTO)} min`);
  return "de_novo";
}

/** O fim: a cifra (com a cliente) sai da tabela. */
async function fechar(
  d: DepsDasLinhas,
  r: Registro,
  estado: "gravada" | "desistiu" | "fora",
  o: { tentativas: number; motivo: string | null; numero?: number | null; gravadaEm?: number },
): Promise<Desfecho> {
  await d.db.exec(
    `UPDATE linhas_pendentes SET estado = ?, linha = NULL, tentativas = ?, motivo = ?, numero_da_linha = ?, gravada_em = ?, mudou_em = ?
     WHERE id_solicitacao = ? AND fluxo = ?`,
    [estado, o.tentativas, o.motivo, o.numero ?? null, o.gravadaEm === undefined ? null : iso(o.gravadaEm), iso(d.agora()), r.id, r.fluxo],
  );
  return estado;
}

/** A rodada no waitUntil do cron: nunca lança, e deixa o resumo no log. */
export async function rodadaDasLinhasPendentes(d: DepsDasLinhas): Promise<void> {
  try {
    const resumo = await rodarLinhasPendentes(d);
    if (resumo.estado !== "nada" && resumo.estado !== "desligado") console.log(`${LOG} ${JSON.stringify(resumo)}`);
  } catch (erro) {
    console.error(`${LOG} a rodada falhou:`, erro);
  }
}

function descrever(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
