// O reenvio no Bling da Denavita, da Gobeaute e da BN Cachos (decisão deste app em 2026-12-08): a guarda no env.DB e a rodada do cron
// que termina o que a chamada deixou pendente. A etapa em si mora em cxhub/modules/reenvios/actions/reenvioNoBling.ts.
//
// A guarda é uma linha por solicitação na tabela reenvios_no_bling:
//   em_andamento → a chamada (tela ou bot) está no Bling agora. A reserva é um INSERT condicional (o env.DB não tem
//                  transação: quem gravou é quem reservou), para duas solicitações do mesmo pedido não irem juntas;
//   pendente     → o reenvio ainda não saiu (o 202, ou o bling-resender sem resposta): o cron tenta de novo;
//   criado       → o reenvio saiu. Por 24 h, outra solicitação do pedido registra com ele, sem criar outro;
//   manual       → não vai sair pelo CX Hub: a operação faz à mão.
// A coluna `nfd_pedida_em` diz que a solicitação já pediu a NFD de devolução: ela é pedida uma vez só (decisão do usuário
// em 2026-12-09), e a rodada vai direto ao reenvio.
// A coluna `anotado` diz se a planilha e a fila já mostram o desfecho. Na chamada, quem os escreve é o processResend
// (anotado = 1). No cron, o desfecho é guardado primeiro (anotado = 0) e anotado depois: se a planilha ou a fila falharem,
// a rodada seguinte refaz só a anotação, sem voltar ao Bling.
//
// A rodada roda no waitUntil do cron do lote, depois da resposta, como a conferência do Cosmos, com teto de 25 s:
//   1. a chamada que caiu no meio (em_andamento há mais de 10 min) vira manual. Ela não registrou nada (o registro vem
//      depois do desfecho), e a nova tentativa da agente começa pela busca no Bling, que mostra o reenvio se o POST saiu;
//   2. as anotações que faltaram;
//   3. os pendentes, os de tentativa mais antiga primeiro, até 10, cada um no máximo a cada 9 min:
//      - para, sem escrever nada, se alguém já cuidou do caso: a fila mostra outra execução (Cancelado, Realizado, outro
//        responsável), ou a planilha tem o "Reenvio Feito" marcado ou o "Status do Reenvio" cancelado;
//      - para se o caso não está na fila (a chamada caiu antes de registrar): sem o caso, o reenvio sairia sem registro;
//      - desiste depois de 24 h: manual, com aviso no Slack;
//      - senão, `levarAoBling` sem esperar o 202 (a rodada seguinte tenta de novo).
// Nunca lança.

import { sendAlert } from "../cxhub/shared/lib/alerts/gchatAlert";
import type { AlertContext } from "../cxhub/shared/lib/alerts/types";
import { acessoAoBlingResender, type AcessoAoBlingResender, type CorpoDoReenvio, type NfdNoBling } from "../cxhub/shared/lib/bling/blingResender";
import { temPlanilha, type MarcaComPlanilha } from "../cxhub/shared/lib/constants";
import { enfileirarAtualizacao } from "../cxhub/shared/lib/fila/index";
import { formatarDataSP } from "../cxhub/shared/lib/format";
import { letraDaColuna } from "../cxhub/shared/lib/sheets/a1";
import { colunaDoCabecalho } from "../cxhub/shared/lib/sheets/cabecalhos";
import { acharLinhaDoCaso } from "../cxhub/shared/lib/sheets/casoNaPlanilha";
import { abaA1, atualizarCelulas, lerAba } from "../cxhub/shared/lib/sheets/server";
import { planilhasLigadas, resolverPlanilha } from "../cxhub/shared/lib/sheets/targets";
import type { SheetCell } from "../cxhub/shared/lib/sheets/types";
import { colunasDaAutomacao } from "../cxhub/modules/reenvios/actions/buildResendRow";
import {
  camposDaOperacaoNoBling,
  COMENTARIO_DO_PENDENTE_NO_BLING,
  ehMarcaNoBling,
  idDoPedidoNaShopify,
  letrasDaOperacaoNoBling,
  levarAoBling,
  NOTA_DO_PENDENTE_NO_BLING,
  reenvioNoBlingLigado,
  notaDoBling,
  type CampoDaOperacaoNoBling,
  type ConclusaoNoBling,
  type GuardaDoBling,
  type MarcaNoBling,
  type ResultadoDaReserva,
  type ResultadoNoBling,
  type ReservaNoBling,
} from "../cxhub/modules/reenvios/actions/reenvioNoBling";
import { type Banco, garantirEsquema } from "../servidor/banco";

const LOG = "[Reenvio no Bling]";
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O teto da rodada inteira, como o da conferência do Cosmos: o waitUntil do Workers vai até 30 s depois da resposta. */
export const TETO_DA_RODADA_MS = 25_000;
/** A chamada mais longa (o bot) cabe em 150 s: em_andamento há 10 min é a chamada que caiu. */
export const EM_ANDAMENTO_ESQUECIDO_MS = 10 * MINUTO;
/** O cron roda a cada 10 min: 9 min deixa cada rodada tentar de novo o que a anterior tentou. */
export const INTERVALO_ENTRE_TENTATIVAS_MS = 9 * MINUTO;
/** Depois disso, o pendente vai para a operação (decisão do usuário em 2026-12-08). */
export const DESISTE_DEPOIS_DE_MS = DIA;
/** Por quanto tempo o reenvio criado vale para outra solicitação do mesmo pedido (a janela do dedup). */
export const CRIADO_VALE_MS = DIA;
/** A anotação que não sai em 7 dias fica para trás: a fila já não tem o caso. */
const ANOTACAO_VALE_MS = 7 * DIA;
/** A linha terminada fica 30 dias, para conferência, e sai. */
const GUARDA_VALE_MS = 30 * DIA;
const POR_RODADA = 10;
/** O mínimo que precisa sobrar da rodada para começar mais um pendente. */
const MINIMO_PARA_UM_PENDENTE_MS = 5_000;

// ─── A tabela ───────────────────────────────────────────────────────────────────────────────────────

// Mora no mesmo env.DB da fila, com nome próprio. Criada uma vez por banco no isolate.
const prontos = new WeakSet<object>();
async function garantirTabela(db: Banco): Promise<void> {
  if (prontos.has(db.bruto)) return;
  await db.exec(`CREATE TABLE IF NOT EXISTS reenvios_no_bling (
    id_solicitacao TEXT PRIMARY KEY, marca TEXT NOT NULL, numero_pedido TEXT NOT NULL, chave_pedido TEXT NOT NULL,
    criado_em_utc TEXT NOT NULL, em_nome_de TEXT NOT NULL, corpo TEXT NOT NULL, shopify_order_id TEXT,
    reenvios_antes INTEGER, situacao TEXT NOT NULL, anotado INTEGER NOT NULL DEFAULT 1, motivo TEXT, pedido_novo TEXT,
    reservado_em TEXT NOT NULL, pendente_desde TEXT, tentativas INTEGER NOT NULL DEFAULT 0, ultima_tentativa TEXT,
    mudou_em TEXT NOT NULL, nfd_pedida_em TEXT)`);
  await db.exec("CREATE INDEX IF NOT EXISTS ix_reenvios_no_bling_pedido ON reenvios_no_bling(marca, chave_pedido, situacao)");
  await db.exec("CREATE INDEX IF NOT EXISTS ix_reenvios_no_bling_situacao ON reenvios_no_bling(situacao, ultima_tentativa)");
  await acrescentarNfdPedida(db);
  prontos.add(db.bruto);
}

/**
 * A coluna `nfd_pedida_em` (2026-12-09) na tabela criada antes dela. Só quem a acrescenta marca as linhas que já
 * existiam: todas passaram pelo fluxo de antes, que pedia a NFD a cada tentativa, e o bling-resender pode ter criado notas
 * que a busca dele não mostra. Com a marca, a rodada não pede nenhuma outra. Com a coluna já lá, o ALTER falha e nada muda.
 */
async function acrescentarNfdPedida(db: Banco): Promise<void> {
  try {
    await db.exec("ALTER TABLE reenvios_no_bling ADD COLUMN nfd_pedida_em TEXT");
  } catch (erro) {
    if (/duplicate column/i.test(erro instanceof Error ? erro.message : String(erro))) return;
    throw erro;
  }
  await db.exec("UPDATE reenvios_no_bling SET nfd_pedida_em = reservado_em WHERE nfd_pedida_em IS NULL");
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * A outra solicitação do mesmo pedido que impede a reserva: a que está no Bling agora (sem a que caiu), a pendente, ou a
 * que criou o reenvio há menos de 24 h. Os parâmetros vêm de `parametrosDoOcupa`.
 */
const OCUPA = `o.marca = ? AND o.chave_pedido = ? AND (o.situacao = 'pendente'
  OR (o.situacao = 'em_andamento' AND o.mudou_em > ?) OR (o.situacao = 'criado' AND o.mudou_em > ?))`;
const parametrosDoOcupa = (r: ReservaNoBling, agora: number) =>
  [r.marca, r.chavePedido, iso(agora - EM_ANDAMENTO_ESQUECIDO_MS), iso(agora - CRIADO_VALE_MS)];

/** A guarda que o `reenviarNoBling` usa (injetada pelo worker.ts). */
export function guardaDoBlingNoBanco(obterDb: () => Banco): GuardaDoBling {
  return {
    async reservar(r: ReservaNoBling, agora: number): Promise<ResultadoDaReserva> {
      const db = obterDb();
      await garantirTabela(db);
      const escritas = await db.exec(
        `INSERT INTO reenvios_no_bling (id_solicitacao, marca, numero_pedido, chave_pedido, criado_em_utc, em_nome_de, corpo,
           situacao, anotado, reservado_em, tentativas, ultima_tentativa, mudou_em)
         SELECT ?, ?, ?, ?, ?, ?, ?, 'em_andamento', 1, ?, 1, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM reenvios_no_bling o WHERE ${OCUPA})
         ON CONFLICT(id_solicitacao) DO NOTHING`,
        [r.idSolicitacao, r.marca, r.numeroPedido, r.chavePedido, iso(r.criadoEm), r.emNomeDe, JSON.stringify(r.corpo),
          iso(agora), iso(agora), iso(agora), ...parametrosDoOcupa(r, agora)],
      );
      if (escritas > 0) return { tipo: "reservado" };
      // Quem ocupa: o reenvio criado pesa mais (registra com ele). A linha com o mesmo id (a mesma solicitação de novo)
      // conta como em andamento, e também a que sumiu entre as duas instruções: na dúvida, nada vai ao Bling.
      const quem = await db.um(
        `SELECT o.situacao, o.pedido_novo FROM reenvios_no_bling o WHERE (${OCUPA}) OR o.id_solicitacao = ?
         ORDER BY CASE o.situacao WHEN 'criado' THEN 0 WHEN 'pendente' THEN 1 ELSE 2 END LIMIT 1`,
        [...parametrosDoOcupa(r, agora), r.idSolicitacao],
      );
      const situacao = String(quem?.situacao ?? "");
      if (situacao === "criado") return { tipo: "ocupado", situacao: "criado", pedidoNovo: textoOuNulo(quem?.pedido_novo) };
      return { tipo: "ocupado", situacao: situacao === "pendente" ? "pendente" : "em_andamento", pedidoNovo: null };
    },

    async anotarReenviosAntes(idSolicitacao: string, shopifyOrderId: string, reenvios: number, agora: number): Promise<void> {
      const db = obterDb();
      await garantirTabela(db);
      await anotarAntes(db, idSolicitacao, shopifyOrderId, reenvios, agora);
    },

    async anotarNfdPedida(idSolicitacao: string, agora: number): Promise<void> {
      const db = obterDb();
      await garantirTabela(db);
      await anotarNfd(db, idSolicitacao, agora);
    },

    async concluir(idSolicitacao: string, c: ConclusaoNoBling, agora: number): Promise<void> {
      const db = obterDb();
      await garantirTabela(db);
      // A contagem de antes nunca muda depois de guardada: é ela que diz se um POST sem resposta criou o reenvio.
      const escritas = await db.exec(
        `UPDATE reenvios_no_bling SET situacao = ?, shopify_order_id = coalesce(?, shopify_order_id),
           reenvios_antes = coalesce(reenvios_antes, ?), motivo = ?, pedido_novo = coalesce(?, pedido_novo),
           pendente_desde = CASE WHEN ? = 'pendente' THEN coalesce(pendente_desde, ?) ELSE pendente_desde END,
           mudou_em = ?
         WHERE id_solicitacao = ?`,
        [c.situacao, c.shopifyOrderId, c.reenviosAntes, c.motivo, c.pedidoNovo, c.situacao, iso(agora), iso(agora), idSolicitacao],
      );
      if (escritas === 0) throw new Error("a reserva da solicitação não está no env.DB");
    },
  };
}

async function anotarAntes(db: Banco, idSolicitacao: string, shopifyOrderId: string, reenvios: number, agora: number): Promise<void> {
  await db.exec(
    `UPDATE reenvios_no_bling SET reenvios_antes = coalesce(reenvios_antes, ?), shopify_order_id = coalesce(shopify_order_id, ?),
       mudou_em = CASE WHEN situacao = 'em_andamento' THEN ? ELSE mudou_em END
     WHERE id_solicitacao = ?`,
    [reenvios, shopifyOrderId, iso(agora), idSolicitacao],
  );
}

async function anotarNfd(db: Banco, idSolicitacao: string, agora: number): Promise<void> {
  const escritas = await db.exec(
    "UPDATE reenvios_no_bling SET nfd_pedida_em = coalesce(nfd_pedida_em, ?) WHERE id_solicitacao = ?",
    [iso(agora), idSolicitacao],
  );
  // Sem a linha, nada diz depois que a NFD foi pedida: melhor não pedir.
  if (escritas === 0) throw new Error("a reserva da solicitação não está no env.DB");
}

// ─── A linha da guarda, como a rodada a lê ──────────────────────────────────────────────────────────

export interface PendenciaNoBling {
  idSolicitacao: string;
  marca: MarcaNoBling;
  numeroPedido: string;
  /** O `criado_em` do caso: o carimbo da linha, por onde ela é achada na planilha */
  criadoEm: number;
  emNomeDe: string;
  corpo: CorpoDoReenvio;
  shopifyOrderId: string | null;
  reenviosAntes: number | null;
  /** A solicitação já pediu a NFD: a rodada não pede outra */
  nfdPedida: boolean;
  situacao: "pendente" | "criado" | "manual";
  motivo: string | null;
  pedidoNovo: string | null;
  pendenteDesde: number | null;
  /** Quando a situação mudou pela última vez: a data do desfecho, na anotação */
  mudouEm: number;
}

function textoOuNulo(valor: unknown): string | null {
  const texto = valor === null || valor === undefined ? "" : String(valor).trim();
  return texto || null;
}

function lerCorpo(valor: unknown): CorpoDoReenvio {
  try {
    const corpo = JSON.parse(String(valor ?? "{}")) as CorpoDoReenvio;
    return corpo && typeof corpo === "object" ? corpo : {};
  } catch {
    return {};
  }
}

function pendenciaDaLinha(l: Record<string, unknown>): PendenciaNoBling | null {
  const marca = String(l.marca ?? "");
  const situacao = String(l.situacao ?? "");
  if (!ehMarcaNoBling(marca) || (situacao !== "pendente" && situacao !== "criado" && situacao !== "manual")) return null;
  const numero = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  return {
    idSolicitacao: String(l.id_solicitacao),
    marca,
    numeroPedido: String(l.numero_pedido ?? ""),
    criadoEm: Date.parse(String(l.criado_em_utc)),
    emNomeDe: String(l.em_nome_de ?? ""),
    corpo: lerCorpo(l.corpo),
    shopifyOrderId: textoOuNulo(l.shopify_order_id),
    reenviosAntes: numero(l.reenvios_antes),
    nfdPedida: textoOuNulo(l.nfd_pedida_em) !== null,
    situacao,
    motivo: textoOuNulo(l.motivo),
    pedidoNovo: textoOuNulo(l.pedido_novo),
    pendenteDesde: l.pendente_desde ? Date.parse(String(l.pendente_desde)) : null,
    mudouEm: Date.parse(String(l.mudou_em)),
  };
}

// ─── A planilha (só a Denavita: a Gobeaute não tem) ─────────────────────────────────────────────────

export interface LinhaNaPlanilha {
  marca: MarcaComPlanilha;
  spreadsheetId: string;
  aba: string;
  /** O número da linha (1 = cabeçalho) */
  numero: number;
  valores: SheetCell[];
}

export interface Celula {
  /** Índice 0-based da coluna */
  coluna: number;
  valor: SheetCell;
}

/** `digitadas` vão como a operação digita (o checkbox e as datas); `texto`, como estão (os comentários). */
export interface CelulasDoDesfecho {
  digitadas: Celula[];
  texto: Celula[];
}

/** A letra do A1 → índice 0-based: `A` → 0, `AA` → 26. */
export function indiceDaLetra(letra: string): number {
  let n = 0;
  for (const c of letra.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

const vazia = (valor: SheetCell | undefined) => String(valor ?? "").trim() === "";

/** O checkbox marcado, lido sem formatação (`true`) ou digitado. */
export function marcado(valor: SheetCell | undefined): boolean {
  return valor === true || /^(true|verdadeiro|sim|x)$/i.test(String(valor ?? "").trim());
}

/** A operação já cuidou da linha: marcou o reenvio feito, ou cancelou. `null` quando não. */
export function operacaoJaCuidou(linha: LinhaNaPlanilha): string | null {
  const letraDoFeito = letrasDaOperacaoNoBling(linha.marca).feito;
  if (letraDoFeito && marcado(linha.valores[indiceDaLetra(letraDoFeito)])) return "a planilha tem o Reenvio Feito marcado";
  const letraDoStatus = colunaDoCabecalho("reenvio", linha.marca, "Status do Reenvio");
  const status = letraDoStatus ? String(linha.valores[indiceDaLetra(letraDoStatus)] ?? "").trim() : "";
  if (/cancel/i.test(status)) return `a planilha diz "${status}" no Status do Reenvio`;
  return null;
}

const PENDENTE_COM_DATA = new RegExp(`(\\d{2}/\\d{2}/\\d{4} )?${COMENTARIO_DO_PENDENTE_NO_BLING.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);

/**
 * O que a linha passa a dizer com o desfecho que o cron decidiu. Só o que o CX Hub escreveu é trocado: a nota da
 * pendência nas observações e o comentário dela no "Comentários Gerais" (sem ele, o novo vai depois do que já está).
 * Das colunas da operação, o checkbox é marcado, e o resto só entra na célula vazia: o que alguém digitou fica. Repetir
 * dá o mesmo (a rodada que falhou na fila reescreve a planilha).
 */
export function celulasDoDesfechoNoBling(
  linha: LinhaNaPlanilha,
  r: Extract<ResultadoNoBling, { tipo: "criado" | "manual" }>,
  datas: { hoje: string; nfd: string },
): CelulasDoDesfecho {
  const letras = letrasDaOperacaoNoBling(linha.marca);
  const campos = camposDaOperacaoNoBling(r, datas.hoje);
  if (campos.dataNfd !== undefined) campos.dataNfd = datas.nfd;
  const digitadas: Celula[] = [];
  const texto: Celula[] = [];

  for (const [campo, valor] of Object.entries(campos) as [CampoDaOperacaoNoBling, SheetCell][]) {
    const letra = letras[campo];
    if (!letra || campo === "comentariosGerais") continue;
    const coluna = indiceDaLetra(letra);
    if (campo === "feito" ? !marcado(linha.valores[coluna]) : vazia(linha.valores[coluna])) digitadas.push({ coluna, valor });
  }

  const novo = campos.comentariosGerais;
  if (novo && letras.comentariosGerais) {
    const coluna = indiceDaLetra(letras.comentariosGerais);
    const antes = String(linha.valores[coluna] ?? "");
    if (!antes.includes(String(novo))) {
      const trocado = PENDENTE_COM_DATA.test(antes) ? antes.replace(PENDENTE_COM_DATA, String(novo)) : null;
      texto.push({ coluna, valor: trocado ?? (antes.trim() ? `${antes} | ${novo}` : String(novo)) });
    }
  }

  const nota = notaDoBling(r);
  for (const coluna of colunasDaAutomacao(linha.marca).comentarios) {
    const antes = String(linha.valores[coluna] ?? "");
    if (nota && antes.includes(NOTA_DO_PENDENTE_NO_BLING)) texto.push({ coluna, valor: antes.replace(NOTA_DO_PENDENTE_NO_BLING, nota) });
  }
  return { digitadas, texto };
}

async function lerLinhaNaPlanilha(p: PendenciaNoBling, prazo: number): Promise<LinhaNaPlanilha | null> {
  const marca = p.marca;
  // Planilhas desligadas (o padrão desde 2026-12-11): sem linha a ler nem a anotar, o desfecho vai só à fila.
  if (!planilhasLigadas() || !temPlanilha(marca)) return null;
  const destino = resolverPlanilha("reenvio", marca);
  const numero = await acharLinhaDoCaso("reenvio", marca, { pedido: p.numeroPedido, criadoEm: new Date(p.criadoEm) }, prazo);
  if (numero === null) return null;
  const [valores = []] = await lerAba(destino.spreadsheetId, destino.aba, prazo, { intervalo: `${numero}:${numero}` });
  return { marca, spreadsheetId: destino.spreadsheetId, aba: destino.aba, numero, valores };
}

async function escreverLinhaNaPlanilha(linha: LinhaNaPlanilha, celulas: CelulasDoDesfecho, prazo: number): Promise<void> {
  const emA1 = (c: Celula) => ({ intervalo: `${abaA1(linha.aba)}!${letraDaColuna(c.coluna)}${linha.numero}`, valor: c.valor });
  // USER_ENTERED: "TRUE" marca o checkbox, e a data entra como data. Os comentários vão como estão.
  if (celulas.digitadas.length) await atualizarCelulas(linha.spreadsheetId, celulas.digitadas.map(emA1), prazo, { entrada: "USER_ENTERED" });
  if (celulas.texto.length) await atualizarCelulas(linha.spreadsheetId, celulas.texto.map(emA1), prazo);
}

// ─── A fila: o caso ainda é do CX Hub? ──────────────────────────────────────────────────────────────

export type CasoNaFila = { tipo: "nosso" } | { tipo: "sem_caso" } | { tipo: "outro"; execucao: string };

/**
 * O caso está na fila, e a execução atual (a atualização mais recente com status, menos a recusada, como o
 * `execucaoNaFila`) é a que o CX Hub pôs: Pendente com "Automação". Sem nenhuma, também (a execução não entrou com o caso,
 * e ninguém mexeu). Outra execução é alguém (o backoffice, a operação) que já cuidou do caso.
 */
export async function casoNaFila(db: Banco, idSolicitacao: string): Promise<CasoNaFila> {
  const caso = await db.um("SELECT situacao FROM casos WHERE id_solicitacao = ?", [idSolicitacao]);
  if (!caso || String(caso.situacao) === "recusado") return { tipo: "sem_caso" };
  const ultima = await db.um(
    `SELECT json_extract(campos, '$.status_execucao') AS status, json_extract(campos, '$.responsavel_execucao') AS responsavel
     FROM atualizacoes WHERE id_solicitacao = ? AND situacao <> 'recusado'
       AND trim(coalesce(json_extract(campos, '$.status_execucao'), '')) <> ''
     ORDER BY atualizado_em_utc DESC LIMIT 1`,
    [idSolicitacao],
  );
  if (!ultima) return { tipo: "nosso" };
  const status = String(ultima.status ?? "").trim();
  const responsavel = String(ultima.responsavel ?? "").trim();
  if (status.toLowerCase() === "pendente" && responsavel.toLowerCase() === "automação") return { tipo: "nosso" };
  return { tipo: "outro", execucao: `${status}${responsavel ? `, por ${responsavel}` : ""}` };
}

// ─── A rodada ───────────────────────────────────────────────────────────────────────────────────────

export interface DepsDaRodadaNoBling {
  db: Banco;
  agora: () => number;
  /** `REENVIO_NO_BLING`: desligado, o pendente espera (e a desistência das 24 h continua valendo) */
  ligado: () => boolean;
  acesso: () => AcessoAoBlingResender;
  levar: typeof levarAoBling;
  idNaShopify: typeof idDoPedidoNaShopify;
  /** `null`: a marca sem planilha, ou a linha que não está lá. Erro do Google sobe. */
  lerLinha: (p: PendenciaNoBling, prazo: number) => Promise<LinhaNaPlanilha | null>;
  escreverLinha: (linha: LinhaNaPlanilha, celulas: CelulasDoDesfecho, prazo: number) => Promise<void>;
  enfileirar: typeof enfileirarAtualizacao;
  avisar: (ctx: AlertContext) => Promise<unknown>;
}

export function dependenciasDaRodadaNoBling(db: Banco): DepsDaRodadaNoBling {
  return {
    db,
    agora: () => Date.now(),
    ligado: reenvioNoBlingLigado,
    acesso: acessoAoBlingResender,
    levar: levarAoBling,
    idNaShopify: idDoPedidoNaShopify,
    lerLinha: lerLinhaNaPlanilha,
    escreverLinha: escreverLinhaNaPlanilha,
    enfileirar: enfileirarAtualizacao,
    avisar: sendAlert,
  };
}

export interface ResumoDaRodadaNoBling {
  /** Chamadas que caíram no meio, viradas manual */
  esquecidos: number;
  anotados: number;
  criados: number;
  manuais: number;
  /** Continuam pendentes (a NFD sem autorização, o Bling sem resposta) */
  pendentes: number;
  /** Alguém já cuidou do caso, ou o caso não está na fila: o CX Hub parou sem escrever nada */
  parados: number;
  desistidos: number;
  /** A planilha ou a fila falharam: a rodada seguinte refaz */
  falhas: number;
  /** Ficaram sem vez nesta rodada (o teto) */
  semVez: number;
}

/** `nfd`: a NFD na resposta do Bling; sem ela (ou na anotação refeita), a linha não afirma NFD nenhuma. */
type Final = { situacao: "criado"; pedidoNovo: string | null; nfd?: NfdNoBling | null } | { situacao: "manual"; motivo: string };

export async function terminarReenviosNoBling(d: DepsDaRodadaNoBling): Promise<ResumoDaRodadaNoBling> {
  const inicio = d.agora();
  const prazo = inicio + TETO_DA_RODADA_MS;
  const resumo: ResumoDaRodadaNoBling = { esquecidos: 0, anotados: 0, criados: 0, manuais: 0, pendentes: 0, parados: 0, desistidos: 0, falhas: 0, semVez: 0 };
  await garantirEsquema(d.db);
  await garantirTabela(d.db);

  await d.db.exec(
    "DELETE FROM reenvios_no_bling WHERE situacao IN ('criado', 'manual') AND mudou_em <= ?",
    [iso(inicio - GUARDA_VALE_MS)],
  );

  // 1. A chamada que caiu no meio. A contagem sai da leitura: o rowsWritten do env.DB conta também os índices.
  const limiteDoEsquecido = iso(inicio - EM_ANDAMENTO_ESQUECIDO_MS);
  const esquecidos = await d.db.query(
    "SELECT id_solicitacao, marca, numero_pedido FROM reenvios_no_bling WHERE situacao = 'em_andamento' AND mudou_em <= ?",
    [limiteDoEsquecido],
  );
  if (esquecidos.length) {
    await d.db.exec(
      `UPDATE reenvios_no_bling SET situacao = 'manual', anotado = 1, mudou_em = ?,
         motivo = 'a chamada caiu antes de registrar; a nova tentativa confere no Bling antes de criar'
       WHERE situacao = 'em_andamento' AND mudou_em <= ?`,
      [iso(inicio), limiteDoEsquecido],
    );
    resumo.esquecidos = esquecidos.length;
    const quais = esquecidos.map(l => `${String(l.marca)} ${String(l.numero_pedido)} (${String(l.id_solicitacao)})`).join(", ");
    console.error(`${LOG} caíram no meio do Bling sem registrar: ${quais}. Confira no Bling se o reenvio saiu`);
  }

  // 2. As anotações que faltaram.
  const aAnotar = (await d.db.query(
    "SELECT * FROM reenvios_no_bling WHERE anotado = 0 AND situacao IN ('criado', 'manual') AND mudou_em > ? ORDER BY mudou_em LIMIT ?",
    [iso(inicio - ANOTACAO_VALE_MS), POR_RODADA],
  )).flatMap(l => pendenciaDaLinha(l) ?? []);
  for (const p of aAnotar) {
    if (prazo - d.agora() < MINIMO_PARA_UM_PENDENTE_MS) {
      resumo.semVez++;
      continue;
    }
    const final: Final = p.situacao === "criado" ? { situacao: "criado", pedidoNovo: p.pedidoNovo } : { situacao: "manual", motivo: p.motivo ?? "" };
    if (await anotar(d, p, final, null, prazo)) resumo.anotados++;
    else resumo.falhas++;
  }

  // 3. Os pendentes.
  const pendentes = (await d.db.query(
    `SELECT * FROM reenvios_no_bling WHERE situacao = 'pendente' AND (ultima_tentativa IS NULL OR ultima_tentativa <= ?)
     ORDER BY ultima_tentativa LIMIT ?`,
    [iso(inicio - INTERVALO_ENTRE_TENTATIVAS_MS), POR_RODADA],
  )).flatMap(l => pendenciaDaLinha(l) ?? []);
  const acesso = pendentes.length ? d.acesso() : null;
  for (const p of pendentes) {
    if (prazo - d.agora() < MINIMO_PARA_UM_PENDENTE_MS) {
      resumo.semVez++;
      continue;
    }
    try {
      await terminarUm(d, p, acesso as AcessoAoBlingResender, prazo, resumo);
    } catch (erro) {
      // Erro do env.DB ou do Google no meio: a pendência continua, e a rodada seguinte retoma pela busca no Bling.
      console.error(`${LOG} ${p.idSolicitacao}: a rodada falhou neste pendente:`, erro);
      resumo.falhas++;
    }
  }
  return resumo;
}

async function terminarUm(
  d: DepsDaRodadaNoBling,
  p: PendenciaNoBling,
  acesso: AcessoAoBlingResender,
  prazo: number,
  resumo: ResumoDaRodadaNoBling,
): Promise<void> {
  const agora = d.agora();
  // A vez deste pendente: outra rodada ao mesmo tempo (a chamada à mão do lote) não o pega.
  const minha = await d.db.exec(
    `UPDATE reenvios_no_bling SET ultima_tentativa = ?, tentativas = tentativas + 1
     WHERE id_solicitacao = ? AND situacao = 'pendente' AND (ultima_tentativa IS NULL OR ultima_tentativa <= ?)`,
    [iso(agora), p.idSolicitacao, iso(agora - INTERVALO_ENTRE_TENTATIVAS_MS)],
  );
  if (minha === 0) return;

  const parar = async (motivo: string) => {
    await guardar(d.db, p.idSolicitacao, { situacao: "manual", motivo, anotado: true }, d.agora());
    console.log(`${LOG} ${p.idSolicitacao} (${p.marca} ${p.numeroPedido}): parado, ${motivo}`);
    resumo.parados++;
  };

  const caso = await casoNaFila(d.db, p.idSolicitacao);
  if (caso.tipo === "sem_caso") return parar("o caso não está na fila (a solicitação não foi registrada)");
  if (caso.tipo === "outro") return parar(`o caso já tem outra execução na fila (${caso.execucao})`);
  const linha = await d.lerLinha(p, prazo);
  const cuidou = linha ? operacaoJaCuidou(linha) : null;
  if (cuidou) return parar(cuidou);

  if (agora - (p.pendenteDesde ?? p.criadoEm) >= DESISTE_DEPOIS_DE_MS) {
    const motivo = `passaram 24 h e o reenvio não saiu${p.motivo ? ` (${p.motivo})` : ""}`;
    await avisar(d, p, `O reenvio do pedido ${p.numeroPedido} não saiu no Bling em 24 h${p.motivo ? `: ${p.motivo}` : ""}. Foi para a operação fazer à mão.`);
    resumo.desistidos++;
    await decidir(d, p, { situacao: "manual", motivo }, linha, prazo, resumo);
    return;
  }

  if (!d.ligado() || !acesso.ok) {
    const motivo = acesso.ok ? "o REENVIO_NO_BLING está desligado" : `o bling-resender não está configurado (${acesso.motivo})`;
    await guardar(d.db, p.idSolicitacao, { situacao: "pendente", motivo, anotado: true }, d.agora());
    resumo.pendentes++;
    return;
  }

  let shopifyOrderId = p.shopifyOrderId;
  if (!shopifyOrderId) {
    const id = await d.idNaShopify(p.marca, p.numeroPedido, prazo);
    if (id.tipo === "nao_encontrado") return decidir(d, p, { situacao: "manual", motivo: "o pedido não foi achado na Shopify" }, linha, prazo, resumo);
    if (id.tipo === "falha") {
      await guardar(d.db, p.idSolicitacao, { situacao: "pendente", motivo: id.motivo, anotado: true }, d.agora());
      resumo.pendentes++;
      return;
    }
    shopifyOrderId = id.id;
    await d.db.exec("UPDATE reenvios_no_bling SET shopify_order_id = ? WHERE id_solicitacao = ?", [shopifyOrderId, p.idSolicitacao]);
  }

  const desfecho = await d.levar(
    { acesso, marca: p.marca, emNomeDe: p.emNomeDe, prazo },
    { shopifyOrderId, corpo: p.corpo, reenviosAntes: p.reenviosAntes, nfdPedida: p.nfdPedida },
    {
      esperarNfdMs: 0,
      aoLerReenvios: n => anotarAntes(d.db, p.idSolicitacao, shopifyOrderId as string, n, d.agora()),
      aoPedirNfd: () => anotarNfd(d.db, p.idSolicitacao, d.agora()),
    },
  );
  console.log(`${LOG} ${p.idSolicitacao} (${p.marca} ${p.numeroPedido}), no cron: ${desfecho.tipo}${desfecho.tipo === "criado" ? ` (${desfecho.pedidoNovo ?? "sem nome"})` : ` (${desfecho.motivo})`}`);
  if (desfecho.tipo === "pendente") {
    await guardar(d.db, p.idSolicitacao, { situacao: "pendente", motivo: desfecho.motivo, anotado: true }, d.agora());
    resumo.pendentes++;
    return;
  }
  if (desfecho.tipo === "manual" && desfecho.avisar) await avisar(d, p, `O reenvio do pedido ${p.numeroPedido} não foi criado no Bling: ${desfecho.motivo}.`);
  await decidir(
    d,
    p,
    desfecho.tipo === "criado" ? { situacao: "criado", pedidoNovo: desfecho.pedidoNovo, nfd: desfecho.nfd } : { situacao: "manual", motivo: desfecho.motivo },
    linha,
    prazo,
    resumo,
  );
}

/** Guarda o desfecho final (antes de anotar: a anotação que falhar é refeita sem voltar ao Bling) e anota. */
async function decidir(
  d: DepsDaRodadaNoBling,
  p: PendenciaNoBling,
  final: Final,
  linha: LinhaNaPlanilha | null,
  prazo: number,
  resumo: ResumoDaRodadaNoBling,
): Promise<void> {
  const agora = d.agora();
  await guardar(
    d.db,
    p.idSolicitacao,
    final.situacao === "criado"
      ? { situacao: "criado", motivo: null, pedidoNovo: final.pedidoNovo, anotado: false }
      : { situacao: "manual", motivo: final.motivo, anotado: false },
    agora,
  );
  if (final.situacao === "criado") resumo.criados++;
  else resumo.manuais++;
  if (!(await anotar(d, { ...p, mudouEm: agora }, final, linha, prazo))) resumo.falhas++;
}

/**
 * Leva o desfecho à planilha (antes) e à fila (depois), como a conferência do Cosmos: se a planilha falhar, a fila não
 * muda, e a rodada seguinte refaz as duas (as duas escritas se repetem sem estrago). `true` quando as duas foram.
 */
async function anotar(d: DepsDaRodadaNoBling, p: PendenciaNoBling, final: Final, linhaLida: LinhaNaPlanilha | null, prazo: number): Promise<boolean> {
  const hoje = formatarDataSP(new Date(p.mudouEm));
  const r: Extract<ResultadoNoBling, { tipo: "criado" | "manual" }> = final.situacao === "criado"
    ? { tipo: "criado", pedidoNovo: final.pedidoNovo, nfd: final.nfd ?? null }
    : { tipo: "manual", motivo: final.motivo };
  try {
    const linha = linhaLida ?? (await d.lerLinha(p, prazo));
    if (linha) {
      const celulas = celulasDoDesfechoNoBling(linha, r, { hoje, nfd: formatarDataSP(new Date(p.pendenteDesde ?? p.criadoEm)) });
      if (celulas.digitadas.length || celulas.texto.length) await d.escreverLinha(linha, celulas, prazo);
    }
  } catch (erro) {
    console.warn(`${LOG} ${p.idSolicitacao}: a linha não foi reescrita (${descrever(erro)}); fica para a próxima rodada`);
    return false;
  }
  // O reenvio feito vai Realizado, com a data; o que vai para a operação perde o "Automação" de responsável.
  const fila = await d.enfileirar(
    p.idSolicitacao,
    final.situacao === "criado"
      ? { status_execucao: "Realizado", data_execucao: hoje, responsavel_execucao: "Automação" }
      : { status_execucao: "Pendente", responsavel_execucao: "" },
    prazo,
  );
  if (fila.status !== "enfileirado") {
    console.warn(`${LOG} ${p.idSolicitacao}: a fila não guardou a atualização (${fila.motivo}); fica para a próxima rodada`);
    return false;
  }
  await d.db.exec("UPDATE reenvios_no_bling SET anotado = 1 WHERE id_solicitacao = ?", [p.idSolicitacao]);
  return true;
}

type Guardado =
  | { situacao: "pendente"; motivo: string; anotado: true }
  | { situacao: "criado"; motivo: null; pedidoNovo: string | null; anotado: false }
  | { situacao: "manual"; motivo: string; anotado: boolean };

async function guardar(db: Banco, idSolicitacao: string, g: Guardado, agora: number): Promise<void> {
  // O mudou_em é o da situação: o pendente que só trocou de motivo continua com o dele.
  await db.exec(
    `UPDATE reenvios_no_bling SET motivo = ?, pedido_novo = coalesce(?, pedido_novo), anotado = ?,
       mudou_em = CASE WHEN situacao = ? THEN mudou_em ELSE ? END, situacao = ?
     WHERE id_solicitacao = ?`,
    [g.motivo, g.situacao === "criado" ? g.pedidoNovo : null, g.anotado, g.situacao, iso(agora), g.situacao, idSolicitacao],
  );
}

async function avisar(d: DepsDaRodadaNoBling, p: PendenciaNoBling, motivo: string): Promise<void> {
  try {
    await d.avisar({ reason: "BLING_UNAVAILABLE", motivo, requestId: p.idSolicitacao, brand: p.marca, numeroPedido: p.numeroPedido, agruparPor: p.marca });
  } catch (erro) {
    console.warn(`${LOG} o aviso não saiu:`, erro);
  }
}

/** A rodada no waitUntil do cron do lote: nunca lança, e deixa o resumo no log quando houve o que fazer. */
export async function rodadaDosReenviosNoBling(d: DepsDaRodadaNoBling): Promise<void> {
  try {
    const resumo = await terminarReenviosNoBling(d);
    if (Object.values(resumo).some(n => n > 0)) console.log(`${LOG} ${JSON.stringify(resumo)}`);
  } catch (erro) {
    console.error(`${LOG} a rodada falhou:`, erro);
  }
}

function descrever(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
