// O "a conferir" que o cron resolve (decisão deste app em 2026-12-07). Quando o POST /resend da tela fica sem resposta,
// o caso vai à fila Pendente com o responsável "CX Hub", e a linha, com o status "Reenvio a conferir no Cosmos". Até
// aqui, ninguém voltava a ele: a agente conferia o Cosmos à mão, ou a linha ficava parada. Agora, depois de cada rodada
// do lote, o Cosmos é perguntado:
//   - achou um reenvio do pedido criado desde o caso (e antes do caso seguinte do mesmo pedido, se houver: o reenvio de
//     um caso refeito em outra linha é dele, não deste): a linha vira "Realizado", com a automação, e o caso, Pendente
//     com "Automação" (o dbt casa o -R-n e o mostra Realizado), como na nova tentativa que deu certo;
//   - não achou, e já passou 1 h do envio: a linha vira "Reenvio não realizado (o Cosmos não criou o reenvio)", e o
//     caso, Cancelado com "CX Hub". Enviar de novo pela Central reaproveita o caso e a linha;
//   - o Cosmos não respondeu, ou não achou e ainda não passou 1 h: fica para a próxima rodada.
// A planilha vai antes da fila: se ela falhar, o caso continua "a conferir" e a rodada seguinte refaz tudo (as duas
// escritas são repetíveis). Só o que o CX Hub escreveu é trocado: a célula de status que ainda diz "a conferir" e a nota
// [CXHub] nos comentários. A linha que a agente já mexeu fica como está, e só o caso muda.
// O caso da espera de saldo (api/esperaDeSaldo.ts, 2026-12-15) também é Pendente com "CX Hub", e tem o cron dele: fica
// de fora pelo motivo_atraso, que começa com "Esperando Cosmos liberar saldo" ou "Sem saldo no Cosmos".
// Roda no waitUntil do cron do lote (worker.ts), depois da resposta: o cron não espera o Cosmos. Nunca lança.

import { getCosmosServiceToken } from "../cxhub/shared/lib/cosmos/server";
import { temOrganizacaoNoCosmos, temPlanilha, type SupportedBrand } from "../cxhub/shared/lib/constants";
import { enfileirarAtualizacao, execucaoDoSemExecucao, notaDoSemExecucao } from "../cxhub/shared/lib/fila/index";
import { acharLinhaDoCaso } from "../cxhub/shared/lib/sheets/casoNaPlanilha";
import { letraDaColuna } from "../cxhub/shared/lib/sheets/a1";
import { abaA1, atualizarCelulas, lerAba } from "../cxhub/shared/lib/sheets/server";
import { planilhasLigadas, resolverPlanilha } from "../cxhub/shared/lib/sheets/targets";
import type { SheetCell } from "../cxhub/shared/lib/sheets/types";
import { colunasDaAutomacao } from "../cxhub/modules/reenvios/actions/buildResendRow";
import { MOTIVOS_DA_ESPERA } from "../cxhub/modules/reenvios/actions/esperaDeSaldo";
import { A_CONFERIR_NO_COSMOS, ENVIE_DE_NOVO } from "../cxhub/modules/reenvios/actions/processResend";
import { reenvioNoCosmosDesde } from "../cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos";
import { type Banco, garantirEsquema } from "../servidor/banco";

const LOG = "[A conferir no Cosmos]";
const HORA = 60 * 60_000;
/** O teto da rodada inteira, como o do catálogo: o waitUntil do Workers vai até 30 s depois da resposta. */
export const TETO_DA_CONFERENCIA_MS = 25_000;
/** O Cosmos lento criou reenvios de 10 a 50 s depois do POST (19/11): 1 h sem o reenvio é "não criou". */
export const ESPERA_ANTES_DE_DESISTIR_MS = HORA;
/** A fila guarda o caso por 7 dias depois de gravado: o mais velho já não está nela. */
const JANELA_MS = 7 * 24 * HORA;
/**
 * Quantos casos por rodada, os mais antigos primeiro. shortcut: um caso que o Cosmos nunca responde fica na frente até
 * sair da fila (7 dias); se isso começar a segurar os outros, guardar a última tentativa de cada caso e ordenar por ela.
 */
const POR_RODADA = 10;
/** O reenvio do Cosmos é criado depois do caso; a folga cobre o relógio dos dois. */
const FOLGA_DO_RELOGIO_MS = 60_000;

export interface CasoACConferir {
  idSolicitacao: string;
  marca: SupportedBrand;
  numeroPedido: string;
  /** O `criado_em` do caso: o carimbo da linha e o início da busca no Cosmos. */
  criadoEm: number;
  /** Quando o caso foi marcado "a conferir" (o envio sem resposta) */
  marcadoEm: number;
  /** O `criado_em` do caso seguinte do mesmo pedido, se houver: o reenvio criado depois é dele. */
  proximoEm: number | null;
}

/** O que o CX Hub escreveu na linha e a reescrita troca: o texto da célula de status e a nota nos comentários. */
export interface LinhaDeOrigem {
  status: string;
  nota: string;
}

const DO_A_CONFERIR: LinhaDeOrigem = { status: A_CONFERIR_NO_COSMOS.status, nota: notaDoSemExecucao(A_CONFERIR_NO_COSMOS) };

/** A linha do caso na planilha: a marca, o pedido e o `criado_em` (o carimbo). */
export interface CasoNaLinha {
  marca: SupportedBrand;
  numeroPedido: string;
  criadoEm: number;
}

/** A atualização da fila que é da espera de saldo, pelo começo do motivo_atraso (os textos não têm aspas). */
export function sqlForaDaEspera(campos: string): string {
  return MOTIVOS_DA_ESPERA
    .map(m => `coalesce(json_extract(${campos}, '$.motivo_atraso'), '') NOT LIKE '${m}%'`)
    .join(" AND ");
}

/** O que a linha passa a dizer. */
export interface LinhaResolvida {
  status: string;
  nota: string;
  /** Também a automação e o código da NFD, como na linha do reenvio que deu certo */
  realizado: boolean;
}

export interface DepsDaConferencia {
  db: Banco;
  agora: () => number;
  tokenDoCosmos: (prazo: number) => Promise<string>;
  procurar: typeof reenvioNoCosmosDesde;
  /** `sem_linha`: a linha do caso não está na planilha (apagada, ou a marca sem planilha). Erro do Google sobe. */
  reescreverLinha: (caso: CasoACConferir, linha: LinhaResolvida, prazo: number) => Promise<"reescrita" | "sem_linha">;
  enfileirar: typeof enfileirarAtualizacao;
}

export function dependenciasDaConferencia(db: Banco): DepsDaConferencia {
  return {
    db,
    agora: () => Date.now(),
    tokenDoCosmos: prazo => getCosmosServiceToken(prazo),
    procurar: reenvioNoCosmosDesde,
    reescreverLinha: reescreverLinhaNaPlanilha,
    enfileirar: enfileirarAtualizacao,
  };
}

/**
 * Os casos de reenvio da fila cuja execução atual (a atualização mais recente com status, menos a recusada, como o
 * `execucaoNaFila`) é Pendente com o responsável "CX Hub": o "a conferir". Com cada um, o caso seguinte do mesmo pedido
 * (os mesmos dígitos e o mesmo lado, GC ou não, como no `mesmoPedido`).
 */
export async function casosACConferir(db: Banco, agora: number): Promise<CasoACConferir[]> {
  const gc = (t: string) => `upper(substr(trim(${t}.numero_pedido), 1, 2)) = 'GC'`;
  const linhas = await db.query(
    `SELECT c.id_solicitacao, c.marca, c.numero_pedido, c.criado_em_utc, a.atualizado_em_utc,
       (SELECT min(n.criado_em_utc) FROM casos n WHERE n.tipo = c.tipo AND n.marca = c.marca
          AND n.pedido_digitos = c.pedido_digitos AND (${gc("n")}) = (${gc("c")}) AND n.situacao <> 'recusado'
          AND n.criado_em_utc > c.criado_em_utc) AS proximo_em
     FROM casos c JOIN atualizacoes a ON a.id_solicitacao = c.id_solicitacao
     WHERE c.tipo = 'REENVIO' AND c.situacao <> 'recusado' AND c.criado_em_utc >= ? AND a.situacao <> 'recusado'
       AND lower(trim(json_extract(a.campos, '$.status_execucao'))) = 'pendente'
       AND lower(trim(coalesce(json_extract(a.campos, '$.responsavel_execucao'), ''))) = 'cx hub'
       AND ${sqlForaDaEspera("a.campos")}
       AND NOT EXISTS (
         SELECT 1 FROM atualizacoes b WHERE b.id_solicitacao = a.id_solicitacao AND b.situacao <> 'recusado'
           AND trim(coalesce(json_extract(b.campos, '$.status_execucao'), '')) <> ''
           AND b.atualizado_em_utc > a.atualizado_em_utc)
     ORDER BY a.atualizado_em_utc LIMIT ?`,
    [new Date(agora - JANELA_MS).toISOString(), POR_RODADA],
  );
  return linhas.flatMap(l => {
    const marca = String(l.marca);
    if (!temOrganizacaoNoCosmos(marca)) return [];
    return [{
      idSolicitacao: String(l.id_solicitacao),
      marca,
      numeroPedido: String(l.numero_pedido),
      criadoEm: Date.parse(String(l.criado_em_utc)),
      marcadoEm: Date.parse(String(l.atualizado_em_utc)),
      proximoEm: l.proximo_em ? Date.parse(String(l.proximo_em)) : null,
    }];
  });
}

export type ResumoDaConferencia =
  | { estado: "nada" }
  | { estado: "sem_token"; casos: number; erro: string }
  | { estado: "conferido"; casos: number; realizados: number; naoRealizados: number; esperando: number; semResposta: number; falhas: number };

export async function conferirACConferir(d: DepsDaConferencia): Promise<ResumoDaConferencia> {
  const prazo = d.agora() + TETO_DA_CONFERENCIA_MS;
  await garantirEsquema(d.db);
  const casos = await casosACConferir(d.db, d.agora());
  if (!casos.length) return { estado: "nada" };
  let token: string;
  try {
    token = await d.tokenDoCosmos(prazo);
  } catch (erro) {
    return { estado: "sem_token", casos: casos.length, erro: descrever(erro) };
  }
  const resumo = { estado: "conferido" as const, casos: casos.length, realizados: 0, naoRealizados: 0, esperando: 0, semResposta: 0, falhas: 0 };
  for (const caso of casos) {
    // A conta dos que ficaram sem vez entra em "semResposta": a próxima rodada os pega primeiro.
    const visto = await d.procurar(caso.marca, caso.numeroPedido, token, caso.criadoEm - FOLGA_DO_RELOGIO_MS, prazo, {
      ...(caso.proximoEm !== null ? { ate: caso.proximoEm } : {}),
    });
    if (visto.tipo === "indefinido") {
      resumo.semResposta++;
      continue;
    }
    if (visto.tipo === "nenhum" && d.agora() - caso.marcadoEm < ESPERA_ANTES_DE_DESISTIR_MS) {
      resumo.esperando++;
      continue;
    }
    const realizado = visto.tipo === "existe";
    const linha: LinhaResolvida = realizado
      ? { status: "Realizado", nota: `[CXHub] Reenvio confirmado no Cosmos: ${visto.externalId}, criado depois do envio sem resposta.`, realizado }
      : {
          status: "Reenvio não realizado (o Cosmos não criou o reenvio)",
          nota: notaDoSemExecucao({ desfecho: "nao_realizado", status: "Reenvio não realizado (o Cosmos não criou o reenvio)", proximoPasso: ENVIE_DE_NOVO }),
          realizado,
        };
    try {
      await d.reescreverLinha(caso, linha, prazo);
    } catch (erro) {
      console.warn(`${LOG} ${caso.idSolicitacao}: a linha não foi reescrita (${descrever(erro)}); fica para a próxima rodada`);
      resumo.falhas++;
      continue;
    }
    // O mesmo que a nova tentativa grava: Pendente com "Automação" quando o Cosmos tem o reenvio, ou o "não realizado".
    const fila = await d.enfileirar(
      caso.idSolicitacao,
      realizado ? { status_execucao: "Pendente", responsavel_execucao: "Automação" } : execucaoDoSemExecucao("nao_realizado"),
      prazo,
    );
    if (fila.status !== "enfileirado") {
      console.warn(`${LOG} ${caso.idSolicitacao}: a fila não guardou a atualização (${fila.motivo}); fica para a próxima rodada`);
      resumo.falhas++;
      continue;
    }
    console.log(`${LOG} ${caso.idSolicitacao} (${caso.marca} ${caso.numeroPedido}): ${visto.tipo === "existe" ? `realizado (${visto.externalId})` : "não realizado"}`);
    if (realizado) resumo.realizados++;
    else resumo.naoRealizados++;
  }
  return resumo;
}

/** A rodada no waitUntil do cron: nunca lança, e deixa o resumo no log. */
export async function rodadaDaConferenciaDoCosmos(d: DepsDaConferencia): Promise<void> {
  try {
    const resumo = await conferirACConferir(d);
    if (resumo.estado !== "nada") console.log(`${LOG} ${JSON.stringify(resumo)}`);
  } catch (erro) {
    console.error(`${LOG} a rodada falhou:`, erro);
  }
}

/** Reescreve na linha do caso só o que o CX Hub escreveu (ver o topo). A espera de saldo a usa com a origem dela. */
export async function reescreverLinhaNaPlanilha(
  caso: CasoNaLinha,
  linha: LinhaResolvida,
  prazo: number,
  de: LinhaDeOrigem = DO_A_CONFERIR,
): Promise<"reescrita" | "sem_linha"> {
  // Planilhas desligadas (o padrão desde 2026-12-11): o desfecho vai só à fila.
  if (!planilhasLigadas() || !temPlanilha(caso.marca)) return "sem_linha";
  const destino = resolverPlanilha("reenvio", caso.marca);
  const numero = await acharLinhaDoCaso("reenvio", caso.marca, { pedido: caso.numeroPedido, criadoEm: new Date(caso.criadoEm) }, prazo);
  if (numero === null) return "sem_linha";
  const [valores = []] = await lerAba(destino.spreadsheetId, destino.aba, prazo, { intervalo: `${numero}:${numero}` });
  const celulas = celulasResolvidas(colunasDaAutomacao(caso.marca), valores, linha, de)
    .map(({ coluna, valor }) => ({ intervalo: `${abaA1(destino.aba)}!${letraDaColuna(coluna)}${numero}`, valor }));
  if (celulas.length) await atualizarCelulas(destino.spreadsheetId, celulas, prazo);
  return "reescrita";
}

/**
 * As células que mudam: o status que ainda diz o da origem ("a conferir", ou o da espera de saldo), com a automação se
 * realizado, e a nota da origem nos comentários.
 */
export function celulasResolvidas(
  colunas: ReturnType<typeof colunasDaAutomacao>,
  valores: SheetCell[],
  linha: LinhaResolvida,
  de: LinhaDeOrigem = DO_A_CONFERIR,
): { coluna: number; valor: string }[] {
  const celulas: { coluna: number; valor: string }[] = [];
  const texto = (coluna: number) => String(valores[coluna] ?? "").trim();
  if (colunas.status !== null && texto(colunas.status) === de.status) {
    celulas.push({ coluna: colunas.status, valor: linha.status });
    if (linha.realizado) {
      if (colunas.automacao !== null) celulas.push({ coluna: colunas.automacao, valor: "Automação" });
      if (colunas.codNfd !== null) celulas.push({ coluna: colunas.codNfd, valor: "Pendente" });
    }
  }
  const notaAntiga = de.nota;
  for (const coluna of colunas.comentarios) {
    const atual = String(valores[coluna] ?? "");
    if (atual.includes(notaAntiga)) celulas.push({ coluna, valor: atual.replace(notaAntiga, linha.nota) });
  }
  return celulas;
}

function descrever(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
