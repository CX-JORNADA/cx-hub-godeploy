// O reenvio que o Cosmos criou e o ERP recusou (decisão deste app em 2026-12-15). As regras e o porquê moram em
// cxhub/shared/lib/cosmos/erpDoReenvio.ts; aqui está a rodada do cron que mostra o desfecho no caso do CX Hub.
//
// Até aqui, o CX Hub dava o reenvio por feito quando o POST /resend respondia 2xx, e a gold o mostrava "Realizado
// (automação)" porque o dbt casa o -R-n do Cosmos sem olhar o ERP. O ERP só recebe o reenvio no job de 10 em 10 min do
// Cosmos, e é lá que ele trava (sem saldo no CD roteado, produto sem variante na Shopify, desconto negativo, telefone em
// branco). Ninguém via: em 15/12, 12 casos do CX Hub estavam assim, o mais velho havia 33 dias.
//
// A tabela erp_dos_reenvios guarda uma linha por caso de reenvio do CX Hub que o Cosmos criou (o caso com automação, ou
// o "a conferir" que achou o reenvio): o que o Cosmos mostrou (visto) e o que o caso já diz (aplicado). Depois de cada
// rodada do lote:
//   1. os casos novos dos últimos 7 dias (os que a fila ainda guarda) entram na tabela, 5 min depois de criados;
//   2. até 15, os de conferência mais antiga primeiro, cada um no máximo a cada 9 min, vão ao Cosmos:
//      - o reenvio travado no ERP: o caso vira não realizado, com Cancelado e o responsável "CX Hub" (a mesma marca do
//        "não realizado" da tela: só o Cancelado impede o dbt de casar o -R-n e mostrar Realizado), e o motivo vai ao
//        motivo_atraso, numa atualização à parte (se ela falhar, o status já está certo, e a rodada seguinte a refaz).
//        O motivo que muda (o sem saldo virou sem variante) é escrito de novo;
//      - o reenvio que o ERP aceitou (o Cosmos o destravou): o caso que estava não realizado volta a Pendente com
//        "Automação", como o "a conferir" resolvido, e o dbt o mostra Realizado. O motivo_atraso diz até quando travou;
//      - o reenvio ainda esperando o ERP: fica para a próxima rodada;
//      - o reenvio cancelado no Cosmos, ou nenhum reenvio 1 h depois do caso: a linha para de ser conferida.
//   3. o caso é conferido por até 30 dias (a janela de edição do backoffice), e a linha sai no dia seguinte.
// Com ERP_DO_COSMOS=simular (o padrão), o passo 2 só escreve no log o que faria; com off, a rodada não roda.
// Roda no waitUntil do cron do lote (worker.ts), depois da resposta, com teto de 25 s. Nunca lança.

import { getCosmosServiceToken } from "../cxhub/shared/lib/cosmos/server";
import {
  erpSeguiu,
  erpTravado,
  lerErroDoReenvio,
  modoDoErpDoCosmos,
  motivoAtrasoDoTravado,
  motivoDoErp,
  type ModoDoErpDoCosmos,
} from "../cxhub/shared/lib/cosmos/erpDoReenvio";
import { BRAND_TO_ORG_ID, temOrganizacaoNoCosmos } from "../cxhub/shared/lib/constants";
import { enfileirarAtualizacao, RESPONSAVEL_SEM_EXECUCAO } from "../cxhub/shared/lib/fila/index";
import { formatarDataSP } from "../cxhub/shared/lib/format";
import { reenviosDoPedidoNoCosmos, type ReenvioListado } from "../cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos";
import { type Banco, garantirEsquema } from "../servidor/banco";

const LOG = "[ERP do Cosmos]";
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O teto da rodada inteira, como o da conferência do Cosmos: o waitUntil do Workers vai até 30 s depois da resposta. */
export const TETO_DA_RODADA_MS = 25_000;
/** O ERP recebe o reenvio no job de 10 em 10 min do Cosmos: antes de 5 min, o caso nem entra. */
export const ENTRA_DEPOIS_DE_MS = 5 * MINUTO;
/** O cron roda a cada 10 min: 9 min deixa cada rodada conferir de novo o que a anterior conferiu. */
export const INTERVALO_ENTRE_CONFERENCIAS_MS = 9 * MINUTO;
/** A fila guarda o caso por 7 dias depois de gravado: o mais velho já não está nela. */
const ENTRADA_VALE_MS = 7 * DIA;
/** Até quando o caso é conferido: a janela de edição do backoffice. */
export const CONFERE_ATE_MS = 30 * DIA;
/** O reenvio sai segundos depois do caso; 1 h sem ele é que o caso não tem reenvio no Cosmos. */
const SEM_REENVIO_DEPOIS_DE_MS = HORA;
/**
 * A janela do reenvio do caso: o criado até 15 min depois dele, ou até 24 h antes (o caso que registrou o reenvio que o
 * pedido já tinha, sem criar outro).
 */
const JANELA_ANTES_MS = DIA + MINUTO;
const JANELA_DEPOIS_MS = 15 * MINUTO;
const POR_RODADA = 15;
/** O mínimo que precisa sobrar da rodada para conferir mais um caso (a listagem e o detalhe). */
const MINIMO_PARA_UM_CASO_MS = 4_000;
const TETO_DA_LISTAGEM_MS = 8_000;
const TETO_DO_DETALHE_MS = 5_000;

export interface DepsDoErpDoCosmos {
  db: Banco;
  agora: () => number;
  modo: () => ModoDoErpDoCosmos;
  tokenDoCosmos: (prazo: number) => Promise<string>;
  listar: typeof reenviosDoPedidoNoCosmos;
  lerErro: typeof lerErroDoReenvio;
  enfileirar: typeof enfileirarAtualizacao;
}

export function dependenciasDoErpDoCosmos(db: Banco): DepsDoErpDoCosmos {
  return {
    db,
    agora: () => Date.now(),
    modo: modoDoErpDoCosmos,
    tokenDoCosmos: prazo => getCosmosServiceToken(prazo),
    listar: reenviosDoPedidoNoCosmos,
    lerErro: lerErroDoReenvio,
    enfileirar: enfileirarAtualizacao,
  };
}

// ─── A tabela ───────────────────────────────────────────────────────────────────────────────────────

// visto: novo | esperando | travado | seguiu | cancelado | sem_reenvio. aplicado: o que o caso já diz (null, travado ou
// seguiu); só muda com ERP_DO_COSMOS=on. erro: o motivo_atraso já escrito (ou, em simular, o que seria).
const prontos = new WeakSet<object>();
async function garantirTabela(db: Banco): Promise<void> {
  if (prontos.has(db.bruto)) return;
  await db.exec(`CREATE TABLE IF NOT EXISTS erp_dos_reenvios (
    id_solicitacao TEXT PRIMARY KEY, marca TEXT NOT NULL, numero_pedido TEXT NOT NULL, criado_em_utc TEXT NOT NULL,
    reenvio TEXT, visto TEXT NOT NULL, aplicado TEXT, erro TEXT, conferido_em TEXT, mudou_em TEXT NOT NULL)`);
  await db.exec("CREATE INDEX IF NOT EXISTS ix_erp_dos_reenvios_vez ON erp_dos_reenvios(visto, conferido_em)");
  prontos.add(db.bruto);
}

const iso = (ms: number) => new Date(ms).toISOString();

/** A linha que não precisa mais de conferência: o ERP aceitou e o caso já diz isso, o cancelado, o sem reenvio. */
const FINAL = "(visto IN ('cancelado', 'sem_reenvio') OR (visto = 'seguiu' AND coalesce(aplicado, '') <> 'travado'))";

/**
 * Os casos de reenvio das marcas do Cosmos que o CX Hub mandou ao Cosmos: com a automação na criação, ou cuja execução
 * atual (a atualização mais recente com status, menos a recusada) é Pendente com "Automação" (o "a conferir" que achou o
 * reenvio). Entram uma vez; a conferência segue pela tabela, mesmo depois que a fila apaga o caso.
 */
export async function registrarCasosNovos(db: Banco, agora: number): Promise<number> {
  const marcas = Object.keys(BRAND_TO_ORG_ID).filter(temOrganizacaoNoCosmos);
  return db.exec(
    `INSERT INTO erp_dos_reenvios (id_solicitacao, marca, numero_pedido, criado_em_utc, visto, mudou_em)
     SELECT c.id_solicitacao, c.marca, c.numero_pedido, c.criado_em_utc, 'novo', ?
     FROM casos c
     WHERE c.tipo = 'REENVIO' AND c.situacao <> 'recusado' AND c.criado_em_utc >= ? AND c.criado_em_utc <= ?
       AND c.marca IN (SELECT value FROM json_each(?))
       AND (json_extract(c.dados, '$.automacao') = 1 OR EXISTS (
         SELECT 1 FROM atualizacoes a WHERE a.id_solicitacao = c.id_solicitacao AND a.situacao <> 'recusado'
           AND lower(trim(json_extract(a.campos, '$.status_execucao'))) = 'pendente'
           AND lower(trim(coalesce(json_extract(a.campos, '$.responsavel_execucao'), ''))) = 'automação'
           AND NOT EXISTS (
             SELECT 1 FROM atualizacoes b WHERE b.id_solicitacao = a.id_solicitacao AND b.situacao <> 'recusado'
               AND trim(coalesce(json_extract(b.campos, '$.status_execucao'), '')) <> ''
               AND b.atualizado_em_utc > a.atualizado_em_utc)))
     ON CONFLICT(id_solicitacao) DO NOTHING`,
    [iso(agora), iso(agora - ENTRADA_VALE_MS), iso(agora - ENTRA_DEPOIS_DE_MS), JSON.stringify(marcas)],
  );
}

/**
 * O caso da espera de saldo (api/esperaDeSaldo.ts) cujo reenvio saiu horas depois do caso: entra com o instante do
 * reenvio no lugar do criado_em (a janela do reenvioDoCaso vai até 15 min depois dele) e, quando se sabe, o nome do
 * reenvio. Já na tabela, fica como está.
 */
export async function acompanharNoErp(
  db: Banco,
  caso: { idSolicitacao: string; marca: string; numeroPedido: string; reenvioEm: number; reenvio: string | null },
  agora: number,
): Promise<void> {
  await garantirTabela(db);
  await db.exec(
    `INSERT INTO erp_dos_reenvios (id_solicitacao, marca, numero_pedido, criado_em_utc, reenvio, visto, mudou_em)
     VALUES (?, ?, ?, ?, ?, 'novo', ?) ON CONFLICT(id_solicitacao) DO NOTHING`,
    [caso.idSolicitacao, caso.marca, caso.numeroPedido, iso(caso.reenvioEm), caso.reenvio, iso(agora)],
  );
}

export interface CasoNoErp {
  idSolicitacao: string;
  marca: string;
  numeroPedido: string;
  criadoEm: number;
  reenvio: string | null;
  visto: string;
  aplicado: string | null;
  erro: string | null;
}

/** Os casos da vez: sem final, dos últimos 30 dias, não conferidos nos últimos 9 min, os de conferência mais antiga antes. */
export async function casosDaVez(db: Banco, agora: number): Promise<CasoNoErp[]> {
  const linhas = await db.query(
    `SELECT id_solicitacao, marca, numero_pedido, criado_em_utc, reenvio, visto, aplicado, erro FROM erp_dos_reenvios
     WHERE NOT ${FINAL} AND criado_em_utc >= ? AND (conferido_em IS NULL OR conferido_em <= ?)
     ORDER BY conferido_em IS NOT NULL, conferido_em, criado_em_utc LIMIT ?`,
    [iso(agora - CONFERE_ATE_MS), iso(agora - INTERVALO_ENTRE_CONFERENCIAS_MS), POR_RODADA],
  );
  return linhas.map(l => ({
    idSolicitacao: String(l.id_solicitacao),
    marca: String(l.marca),
    numeroPedido: String(l.numero_pedido),
    criadoEm: Date.parse(String(l.criado_em_utc)),
    reenvio: l.reenvio ? String(l.reenvio) : null,
    visto: String(l.visto),
    aplicado: l.aplicado ? String(l.aplicado) : null,
    erro: l.erro ? String(l.erro) : null,
  }));
}

/** O reenvio do caso: o já visto, pelo nome, ou o mais recente da janela do caso (cancelado inclusive). */
export function reenvioDoCaso(caso: CasoNoErp, reenvios: ReenvioListado[]): ReenvioListado | null {
  if (caso.reenvio) return reenvios.find(r => r.externalId === caso.reenvio) ?? null;
  return reenvios
    .map(r => ({ r, criado: Date.parse(r.criadoEm) }))
    .filter(({ criado }) => Number.isFinite(criado) && criado >= caso.criadoEm - JANELA_ANTES_MS && criado <= caso.criadoEm + JANELA_DEPOIS_MS)
    .sort((a, b) => b.criado - a.criado)[0]?.r ?? null;
}

// ─── A rodada ───────────────────────────────────────────────────────────────────────────────────────

export type ResumoDoErp =
  | { estado: "desligado" }
  | { estado: "nada" }
  | { estado: "sem_token"; casos: number; erro: string }
  | {
      estado: "conferido";
      modo: "on" | "simular";
      casos: number;
      travados: number;
      destravados: number;
      esperando: number;
      encerrados: number;
      semResposta: number;
      semVez: number;
      falhas: number;
    };

type Desfecho = "travado" | "destravado" | "esperando" | "encerrado" | "sem_resposta" | "falha";

export async function conferirErpDoCosmos(d: DepsDoErpDoCosmos): Promise<ResumoDoErp> {
  const modo = d.modo();
  if (modo === "off") return { estado: "desligado" };
  const inicio = d.agora();
  const prazo = inicio + TETO_DA_RODADA_MS;
  await garantirEsquema(d.db);
  await garantirTabela(d.db);
  await registrarCasosNovos(d.db, inicio);
  await d.db.exec("DELETE FROM erp_dos_reenvios WHERE criado_em_utc < ?", [iso(inicio - CONFERE_ATE_MS - DIA)]);
  const casos = await casosDaVez(d.db, inicio);
  if (!casos.length) return { estado: "nada" };
  let token: string;
  try {
    token = await d.tokenDoCosmos(prazo);
  } catch (erro) {
    return { estado: "sem_token", casos: casos.length, erro: descrever(erro) };
  }
  const resumo = { estado: "conferido" as const, modo, casos: casos.length, travados: 0, destravados: 0, esperando: 0, encerrados: 0, semResposta: 0, semVez: 0, falhas: 0 };
  const conta: Record<Desfecho, "travados" | "destravados" | "esperando" | "encerrados" | "semResposta" | "falhas"> = {
    travado: "travados", destravado: "destravados", esperando: "esperando", encerrado: "encerrados", sem_resposta: "semResposta", falha: "falhas",
  };
  for (const caso of casos) {
    if (prazo - d.agora() < MINIMO_PARA_UM_CASO_MS) {
      resumo.semVez++;
      continue;
    }
    resumo[conta[await conferirUm(d, modo, caso, token, prazo)]]++;
  }
  return resumo;
}

async function conferirUm(d: DepsDoErpDoCosmos, modo: "on" | "simular", caso: CasoNoErp, token: string, prazo: number): Promise<Desfecho> {
  const marca = caso.marca;
  if (!temOrganizacaoNoCosmos(marca)) return guardar(d, caso, { visto: "sem_reenvio" }, "encerrado");
  const lista = await d.listar(marca, caso.numeroPedido, token, Math.min(TETO_DA_LISTAGEM_MS, prazo - d.agora()));
  if (!lista.ok) {
    console.warn(`${LOG} ${caso.idSolicitacao}: sem conferir (${lista.motivo}); fica para a próxima rodada`);
    return guardar(d, caso, {}, "sem_resposta");
  }
  const reenvio = reenvioDoCaso(caso, lista.reenvios);
  if (!reenvio) {
    // O caso sem reenvio no Cosmos (o "a conferir" que não achou tem a conferência dele): depois de 1 h, para.
    const fim = d.agora() - caso.criadoEm > SEM_REENVIO_DEPOIS_DE_MS;
    return guardar(d, caso, { visto: fim ? "sem_reenvio" : "esperando" }, fim ? "encerrado" : "esperando");
  }
  const nome = reenvio.externalId;
  if (reenvio.cancelado) return guardar(d, caso, { visto: "cancelado", reenvio: nome }, "encerrado");

  if (erpTravado(reenvio.erpStatus)) {
    if (reenvio.id === null) return guardar(d, caso, { reenvio: nome }, "sem_resposta");
    const lido = await d.lerErro(marca, reenvio.id, token, Math.min(TETO_DO_DETALHE_MS, prazo - d.agora()));
    if (!lido.ok) {
      console.warn(`${LOG} ${caso.idSolicitacao}: o ${nome} está travado, mas o motivo não veio (${lido.motivo}); fica para a próxima rodada`);
      return guardar(d, caso, { reenvio: nome }, "sem_resposta");
    }
    // O detalhe pode já mostrar o ERP aceito (o retry de 3 h passou entre as duas leituras).
    if (!erpTravado(lido.erpStatus ?? reenvio.erpStatus)) return guardar(d, caso, { reenvio: nome }, "esperando");
    const motivo = motivoDoErp(lido.invoiceError, lido.erpStatus ?? reenvio.erpStatus);
    const texto = motivoAtrasoDoTravado(nome, motivo);
    if (modo === "simular") {
      if (caso.visto !== "travado" || caso.erro !== texto) {
        console.warn(`${LOG} ${caso.idSolicitacao} (${caso.marca} ${caso.numeroPedido}): simular — viraria não realizado: ${texto}`);
      }
      return guardar(d, caso, { visto: "travado", reenvio: nome, erro: texto }, "travado");
    }
    if (caso.aplicado !== "travado") {
      const status = await d.enfileirar(caso.idSolicitacao, { status_execucao: "Cancelado", responsavel_execucao: RESPONSAVEL_SEM_EXECUCAO }, prazo);
      if (status.status !== "enfileirado") {
        console.warn(`${LOG} ${caso.idSolicitacao}: a fila não guardou o não realizado (${status.motivo}); fica para a próxima rodada`);
        return guardar(d, caso, { visto: "travado", reenvio: nome }, "falha");
      }
      console.log(`${LOG} ${caso.idSolicitacao} (${caso.marca} ${caso.numeroPedido}): ${texto} → não realizado`);
    }
    if (caso.aplicado === "travado" && caso.erro === texto) return guardar(d, caso, { visto: "travado", reenvio: nome }, "esperando");
    const doMotivo = await d.enfileirar(caso.idSolicitacao, { motivo_atraso: texto }, prazo);
    if (doMotivo.status !== "enfileirado") {
      console.warn(`${LOG} ${caso.idSolicitacao}: a fila não guardou o motivo (${doMotivo.motivo}); a próxima rodada tenta de novo`);
    }
    const erro = doMotivo.status === "enfileirado" ? texto : null;
    return guardar(d, caso, { visto: "travado", reenvio: nome, aplicado: "travado", erro }, caso.aplicado === "travado" ? "esperando" : "travado");
  }

  if (erpSeguiu(reenvio.erpStatus)) {
    if (caso.aplicado !== "travado") return guardar(d, caso, { visto: "seguiu", reenvio: nome }, "encerrado");
    if (modo === "simular") return guardar(d, caso, { visto: "seguiu", reenvio: nome }, "destravado");
    // O mesmo que o "a conferir" resolvido grava: Pendente com "Automação", e o dbt casa o -R-n e mostra Realizado.
    const status = await d.enfileirar(caso.idSolicitacao, { status_execucao: "Pendente", responsavel_execucao: "Automação" }, prazo);
    if (status.status !== "enfileirado") {
      console.warn(`${LOG} ${caso.idSolicitacao}: a fila não guardou o destravado (${status.motivo}); fica para a próxima rodada`);
      return guardar(d, caso, { visto: "seguiu", reenvio: nome }, "falha");
    }
    const ate = `Reenvio ${nome} ficou travado no ERP do Cosmos até ${formatarDataSP(new Date(d.agora()))}`;
    const doMotivo = await d.enfileirar(caso.idSolicitacao, { motivo_atraso: ate }, prazo);
    if (doMotivo.status !== "enfileirado") console.warn(`${LOG} ${caso.idSolicitacao}: a fila não guardou o motivo do destravado (${doMotivo.motivo})`);
    console.log(`${LOG} ${caso.idSolicitacao} (${caso.marca} ${caso.numeroPedido}): o ${nome} foi destravado no Cosmos → Realizado`);
    return guardar(d, caso, { visto: "seguiu", reenvio: nome, aplicado: "seguiu", erro: ate }, "destravado");
  }

  return guardar(d, caso, { visto: "esperando", reenvio: nome }, "esperando");
}

/** Grava o que a conferência viu (e a hora dela, para a vez) e devolve o desfecho para o resumo. */
async function guardar(
  d: DepsDoErpDoCosmos,
  caso: CasoNoErp,
  mudou: { visto?: string; reenvio?: string; aplicado?: string; erro?: string | null },
  desfecho: Desfecho,
): Promise<Desfecho> {
  const agora = iso(d.agora());
  const visto = mudou.visto ?? caso.visto;
  await d.db.exec(
    `UPDATE erp_dos_reenvios SET visto = ?, reenvio = ?, aplicado = ?, erro = ?, conferido_em = ?,
       mudou_em = CASE WHEN visto <> ? OR coalesce(aplicado, '') <> coalesce(?, '') THEN ? ELSE mudou_em END
     WHERE id_solicitacao = ?`,
    [
      visto,
      mudou.reenvio ?? caso.reenvio,
      mudou.aplicado ?? caso.aplicado,
      mudou.erro === undefined ? caso.erro : mudou.erro,
      agora,
      visto,
      mudou.aplicado ?? caso.aplicado,
      agora,
      caso.idSolicitacao,
    ],
  );
  return desfecho;
}

/** A rodada no waitUntil do cron: nunca lança, e deixa o resumo no log. */
export async function rodadaDoErpDoCosmos(d: DepsDoErpDoCosmos): Promise<void> {
  try {
    const resumo = await conferirErpDoCosmos(d);
    if (resumo.estado !== "nada" && resumo.estado !== "desligado") console.log(`${LOG} ${JSON.stringify(resumo)}`);
  } catch (erro) {
    console.error(`${LOG} a rodada falhou:`, erro);
  }
}

function descrever(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
