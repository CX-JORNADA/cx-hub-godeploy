// A espera de saldo do reenvio (decisão do usuário em 2026-12-15). As regras e os textos moram em
// cxhub/modules/reenvios/actions/esperaDeSaldo.ts; aqui estão a guarda no env.DB e a rodada do cron que tenta de novo.
//
// Quem pede com "esperaDeSaldo": true e esbarra no OUT_OF_STOCK do Cosmos tem o reenvio registrado esperando: o caso
// Pendente com "CX Hub" e o motivo_atraso "Esperando Cosmos liberar saldo: <SKU>", a linha com o mesmo status, e o
// corpo do POST /resend guardado na tabela espera_de_saldo. Estoque novo leva até 12 h para chegar ao Cosmos (o que o
// time do Cosmos disse em 15/12). Depois de cada rodada do lote, os que estão na vez (até 3):
//   1. o caso que mudou por fora (a agente o editou ou cancelou no backoffice, refez pela Central, a DAG o recusou)
//      sai da espera, sem tocar no caso;
//   2. o Cosmos é perguntado se o pedido já tem um reenvio criado desde o caso (a agente pode tê-lo feito à mão): com
//      ele, o caso vira Realizado com o -R-n achado, e nenhum outro é criado;
//   3. sem ele, o POST /resend com o corpo guardado:
//      - aceito: o caso vira Realizado, como o "a conferir" resolvido (Pendente com "Automação"; o dbt casa o -R-n);
//      - sem saldo de novo: a próxima tentativa é 6 h depois; na 3ª, o caso fica Pendente com "CX Hub" e o motivo
//        "Sem saldo no Cosmos depois de 3 tentativas", e a linha também, para as agentes verificarem;
//      - recusado por outro motivo: não realizado (Cancelado com "CX Hub", como na tela), com o motivo;
//      - sem resposta: a requisição pode ter chegado, então a vez volta em 30 min e começa pelo passo 2;
//   4. sem dar para perguntar ao Cosmos (passo 2), fica para a próxima rodada, sem gastar tentativa. Depois de 3 dias,
//      o caso fica Pendente com o motivo, para as agentes.
// A planilha vai antes da fila, como na conferência do "a conferir": se ela falhar, a rodada seguinte refaz (as duas
// escritas são repetíveis, e o passo 2 acha o reenvio que já foi criado). Só o que o CX Hub escreveu muda na linha: a
// célula de status que ainda diz "Esperando Cosmos liberar saldo" e a nota [CXHub] da espera. O reenvio que sai entra
// na conferência do ERP do Cosmos (api/erpDoCosmos.ts), que o mostra não realizado se travar lá.
// Com ESPERA_DE_SALDO=off, a rodada não roda (os casos ficam onde estão). Roda no waitUntil do cron do lote (worker.ts),
// depois da resposta, com teto de 25 s. Nunca lança.

import { getCosmosServiceToken } from "../cxhub/shared/lib/cosmos/server";
import { temOrganizacaoNoCosmos, type SupportedBrand } from "../cxhub/shared/lib/constants";
import { enfileirarAtualizacao, notaDoSemExecucao, RESPONSAVEL_SEM_EXECUCAO } from "../cxhub/shared/lib/fila/index";
import { formatarDataSP } from "../cxhub/shared/lib/format";
import type { CosmosResendBody } from "../cxhub/modules/reenvios/actions/cosmosResend";
import {
  esperaDeSaldoLigada,
  INTERVALO_DA_ESPERA_MS,
  skuDaFalta,
  STATUS_ESPERANDO_SALDO,
  STATUS_SEM_SALDO,
  TENTATIVAS_DA_ESPERA,
  type GuardaDaEspera,
  type ReenvioEmEspera,
} from "../cxhub/modules/reenvios/actions/esperaDeSaldo";
import { enviarAoCosmos } from "../cxhub/modules/reenvios/actions/processResend";
import { reenvioNoCosmosDesde } from "../cxhub/modules/reenvios/actions/reenvioRecenteNoCosmos";
import { reescreverLinhaNaPlanilha, type CasoNaLinha, type LinhaDeOrigem, type LinhaResolvida } from "./conferenciaDoCosmos";
import { acompanharNoErp } from "./erpDoCosmos";
import { type Banco, garantirEsquema } from "../servidor/banco";

const LOG = "[Espera de saldo]";
const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;

/** O teto da rodada inteira, como o das outras conferências: o waitUntil do Workers vai até 30 s depois da resposta. */
export const TETO_DA_RODADA_MS = 25_000;
const POR_RODADA = 3;
/** O mínimo que precisa sobrar da rodada para começar um caso (a busca no Cosmos e o POST). */
const MINIMO_PARA_UM_CASO_MS = 10_000;
/** O mínimo que precisa sobrar, depois da busca, para o POST: com menos, fica para a próxima rodada. */
const MINIMO_PARA_O_POST_MS = 5_000;
const TETO_DO_POST_MS = 20_000;
/** O POST sem resposta: a vez volta logo, e começa pela busca (o reenvio pode ter sido criado). */
export const DE_NOVO_SEM_RESPOSTA_MS = 30 * MINUTO;
/** Sem conseguir perguntar ao Cosmos por tanto tempo, o caso vai às agentes. */
export const PRAZO_DA_ESPERA_MS = 3 * DIA;
/** O reenvio do Cosmos é criado depois do caso; a folga cobre o relógio dos dois. */
const FOLGA_DO_RELOGIO_MS = MINUTO;
/** A linha que terminou fica um mês, para conferir o que a rodada fez; o corpo (com a cliente) sai no fim. */
const GUARDA_O_FIM_POR_MS = 30 * DIA;
const TETO_DO_MOTIVO_ATRASO = 300;

// estado: esperando | aplicar_realizado | aplicar_sem_saldo | aplicar_recusado (o desfecho decidido, que falta escrever:
// o aplicar_realizado nunca repete o POST) | realizado | sem_saldo | recusado | fora (o caso mudou por fora). corpo: o
// do POST /resend, apagado no fim. reenvio_em: quando o Cosmos aceitou a nova tentativa.
const prontos = new WeakSet<object>();
async function garantirTabela(db: Banco): Promise<void> {
  if (prontos.has(db.bruto)) return;
  await db.exec(`CREATE TABLE IF NOT EXISTS espera_de_saldo (
    id_solicitacao TEXT PRIMARY KEY, marca TEXT NOT NULL, numero_pedido TEXT NOT NULL, cosmos_id TEXT NOT NULL,
    criado_em_utc TEXT NOT NULL, corpo TEXT, sku TEXT NOT NULL, nota TEXT NOT NULL,
    tentativas INTEGER NOT NULL DEFAULT 0, proxima_em TEXT NOT NULL, estado TEXT NOT NULL, reenvio TEXT, reenvio_em TEXT,
    motivo TEXT, registrado_em TEXT NOT NULL, mudou_em TEXT NOT NULL)`);
  await db.exec("CREATE INDEX IF NOT EXISTS ix_espera_de_saldo_vez ON espera_de_saldo(estado, proxima_em)");
  prontos.add(db.bruto);
}

const iso = (ms: number) => new Date(ms).toISOString();
const ABERTOS = "('esperando', 'aplicar_realizado', 'aplicar_sem_saldo', 'aplicar_recusado')";

// ─── A guarda (o registro, pelo processResend) ──────────────────────────────────────────────────────

/** A guarda do env.DB que o worker.ts registra (`usarGuardaDaEspera`). A nova tentativa do mesmo caso recomeça a espera. */
export function guardaDaEsperaNoBanco(obterDb: () => Banco): GuardaDaEspera {
  return {
    async guardar(r: ReenvioEmEspera, agora: number) {
      const db = obterDb();
      await garantirTabela(db);
      await db.exec(
        `INSERT INTO espera_de_saldo (id_solicitacao, marca, numero_pedido, cosmos_id, criado_em_utc, corpo, sku, nota,
           tentativas, proxima_em, estado, registrado_em, mudou_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'esperando', ?, ?)
         ON CONFLICT(id_solicitacao) DO UPDATE SET marca = excluded.marca, numero_pedido = excluded.numero_pedido,
           cosmos_id = excluded.cosmos_id, criado_em_utc = excluded.criado_em_utc, corpo = excluded.corpo, sku = excluded.sku,
           nota = excluded.nota, tentativas = 0, proxima_em = excluded.proxima_em, estado = 'esperando', reenvio = NULL,
           reenvio_em = NULL, motivo = NULL, registrado_em = excluded.registrado_em, mudou_em = excluded.mudou_em`,
        [
          r.idSolicitacao, r.marca, r.numeroPedido, r.cosmosId, r.criadoEm.toISOString(), JSON.stringify(r.corpo), r.sku, r.nota,
          iso(agora + INTERVALO_DA_ESPERA_MS), iso(agora), iso(agora),
        ],
      );
    },
    async desistir(idSolicitacao: string) {
      const db = obterDb();
      await garantirTabela(db);
      await db.exec("DELETE FROM espera_de_saldo WHERE id_solicitacao = ? AND estado = 'esperando'", [idSolicitacao]);
    },
  };
}

// ─── A rodada ───────────────────────────────────────────────────────────────────────────────────────

export interface ItemDaEspera {
  idSolicitacao: string;
  marca: string;
  numeroPedido: string;
  cosmosId: string;
  criadoEm: number;
  corpo: CosmosResendBody | null;
  sku: string;
  nota: string;
  tentativas: number;
  estado: string;
  motivo: string | null;
  registradoEm: number;
  reenvioEm: number | null;
}

export interface DepsDaEspera {
  db: Banco;
  agora: () => number;
  ligada: () => boolean;
  tokenDoCosmos: (prazo: number) => Promise<string>;
  procurar: typeof reenvioNoCosmosDesde;
  enviar: typeof enviarAoCosmos;
  /** `sem_linha`: a linha do caso não está na planilha (apagada, ou as planilhas desligadas). Erro do Google sobe. */
  reescreverLinha: (caso: CasoNaLinha, linha: LinhaResolvida, prazo: number, de: LinhaDeOrigem) => Promise<"reescrita" | "sem_linha">;
  enfileirar: typeof enfileirarAtualizacao;
  acompanhar: typeof acompanharNoErp;
}

export function dependenciasDaEspera(db: Banco): DepsDaEspera {
  return {
    db,
    agora: () => Date.now(),
    ligada: esperaDeSaldoLigada,
    tokenDoCosmos: prazo => getCosmosServiceToken(prazo),
    procurar: reenvioNoCosmosDesde,
    enviar: enviarAoCosmos,
    reescreverLinha: reescreverLinhaNaPlanilha,
    enfileirar: enfileirarAtualizacao,
    acompanhar: acompanharNoErp,
  };
}

/** Os da vez: abertos e com a hora chegada, os mais atrasados primeiro. */
export async function itensDaVez(db: Banco, agora: number): Promise<ItemDaEspera[]> {
  const linhas = await db.query(
    `SELECT id_solicitacao, marca, numero_pedido, cosmos_id, criado_em_utc, corpo, sku, nota, tentativas, estado, motivo, registrado_em,
       reenvio_em
     FROM espera_de_saldo WHERE estado IN ${ABERTOS} AND proxima_em <= ? ORDER BY proxima_em LIMIT ?`,
    [iso(agora), POR_RODADA],
  );
  return linhas.map(l => ({
    idSolicitacao: String(l.id_solicitacao),
    marca: String(l.marca),
    numeroPedido: String(l.numero_pedido),
    cosmosId: String(l.cosmos_id),
    criadoEm: Date.parse(String(l.criado_em_utc)),
    corpo: lerCorpo(l.corpo),
    sku: String(l.sku),
    nota: String(l.nota),
    tentativas: Number(l.tentativas) || 0,
    estado: String(l.estado),
    motivo: l.motivo ? String(l.motivo) : null,
    registradoEm: Date.parse(String(l.registrado_em)),
    reenvioEm: l.reenvio_em ? Date.parse(String(l.reenvio_em)) : null,
  }));
}

function lerCorpo(valor: unknown): CosmosResendBody | null {
  if (typeof valor !== "string" || !valor) return null;
  try {
    const corpo = JSON.parse(valor) as CosmosResendBody;
    return corpo && typeof corpo === "object" && corpo.order ? corpo : null;
  } catch {
    return null;
  }
}

/**
 * O caso ainda espera: a execução atual na fila (a atualização mais recente com status, menos a recusada) é a da espera,
 * e a fila não recusou o caso. A agente que mexeu no caso (o backoffice, a nova tentativa pela Central) o tira da espera.
 */
export async function aindaEspera(db: Banco, idSolicitacao: string): Promise<boolean> {
  const linha = await db.um(
    `SELECT json_extract(a.campos, '$.status_execucao') AS status, json_extract(a.campos, '$.responsavel_execucao') AS responsavel,
       json_extract(a.campos, '$.motivo_atraso') AS motivo
     FROM atualizacoes a JOIN casos c ON c.id_solicitacao = a.id_solicitacao
     WHERE a.id_solicitacao = ? AND a.situacao <> 'recusado' AND c.situacao <> 'recusado'
       AND trim(coalesce(json_extract(a.campos, '$.status_execucao'), '')) <> ''
     ORDER BY a.atualizado_em_utc DESC LIMIT 1`,
    [idSolicitacao],
  );
  if (!linha) return false;
  return String(linha.status ?? "").trim().toLowerCase() === "pendente"
    && String(linha.responsavel ?? "").trim().toLowerCase() === RESPONSAVEL_SEM_EXECUCAO.toLowerCase()
    && String(linha.motivo ?? "").startsWith(STATUS_ESPERANDO_SALDO);
}

export type ResumoDaEspera =
  | { estado: "desligado" }
  | { estado: "nada" }
  | { estado: "sem_token"; casos: number; erro: string }
  | {
      estado: "conferido";
      casos: number;
      realizados: number;
      esperando: number;
      semSaldo: number;
      recusados: number;
      fora: number;
      semResposta: number;
      semVez: number;
      falhas: number;
    };

type Desfecho = "realizado" | "esperando" | "sem_saldo" | "recusado" | "fora" | "sem_resposta" | "sem_vez" | "falha";

export async function rodarEsperaDeSaldo(d: DepsDaEspera): Promise<ResumoDaEspera> {
  if (!d.ligada()) return { estado: "desligado" };
  const inicio = d.agora();
  const prazo = inicio + TETO_DA_RODADA_MS;
  await garantirEsquema(d.db);
  await garantirTabela(d.db);
  await d.db.exec(`DELETE FROM espera_de_saldo WHERE estado NOT IN ${ABERTOS} AND mudou_em < ?`, [iso(inicio - GUARDA_O_FIM_POR_MS)]);
  const itens = await itensDaVez(d.db, inicio);
  if (!itens.length) return { estado: "nada" };
  let token: string;
  try {
    token = await d.tokenDoCosmos(prazo);
  } catch (erro) {
    return { estado: "sem_token", casos: itens.length, erro: descrever(erro) };
  }
  const resumo = { estado: "conferido" as const, casos: itens.length, realizados: 0, esperando: 0, semSaldo: 0, recusados: 0, fora: 0, semResposta: 0, semVez: 0, falhas: 0 };
  const conta: Record<Desfecho, Exclude<keyof typeof resumo, "estado" | "casos">> = {
    realizado: "realizados", esperando: "esperando", sem_saldo: "semSaldo", recusado: "recusados", fora: "fora",
    sem_resposta: "semResposta", sem_vez: "semVez", falha: "falhas",
  };
  for (const item of itens) {
    if (prazo - d.agora() < MINIMO_PARA_UM_CASO_MS) {
      resumo.semVez++;
      continue;
    }
    resumo[conta[await tratarUm(d, item, token, prazo)]]++;
  }
  return resumo;
}

async function tratarUm(d: DepsDaEspera, item: ItemDaEspera, token: string, prazo: number): Promise<Desfecho> {
  const marca = item.marca;
  if (!temOrganizacaoNoCosmos(marca) || !item.corpo) return fechar(d, item, "fora");
  if (!(await aindaEspera(d.db, item.idSolicitacao))) {
    console.log(`${LOG} ${item.idSolicitacao} (${marca} ${item.numeroPedido}): o caso mudou por fora — sai da espera`);
    return fechar(d, item, "fora");
  }
  if (item.estado === "aplicar_realizado") {
    return aplicarRealizado(d, item, marca, { reenvio: null, reenvioEm: item.reenvioEm ?? d.agora(), achado: false }, prazo);
  }
  if (item.estado === "aplicar_sem_saldo") return aplicarSemSaldo(d, item, item.motivo ?? item.sku, prazo);
  if (item.estado === "aplicar_recusado") return aplicarRecusado(d, item, item.motivo ?? "o Cosmos recusou a nova tentativa", prazo);

  // 1. O reenvio que já existe (a agente pode tê-lo feito à mão): nenhum outro é criado.
  const visto = await d.procurar(marca, item.numeroPedido, token, item.criadoEm - FOLGA_DO_RELOGIO_MS, prazo);
  if (visto.tipo === "existe") {
    const criado = Date.parse(visto.criadoEm);
    return aplicarRealizado(d, item, marca, { reenvio: visto.externalId, reenvioEm: Number.isFinite(criado) ? criado : d.agora(), achado: true }, prazo);
  }
  if (visto.tipo === "indefinido") {
    if (d.agora() - item.registradoEm > PRAZO_DA_ESPERA_MS) {
      return decidir(d, item, "aplicar_sem_saldo", `o CX Hub não conseguiu tentar de novo (${visto.motivo})`, prazo);
    }
    console.warn(`${LOG} ${item.idSolicitacao}: sem conferir no Cosmos (${visto.motivo}); fica para a próxima rodada`);
    return "sem_resposta";
  }

  // 2. A nova tentativa.
  const janela = Math.min(TETO_DO_POST_MS, prazo - d.agora());
  if (janela < MINIMO_PARA_O_POST_MS) return "sem_vez";
  const envio = await d.enviar(marca, item.cosmosId, item.corpo, token, janela, item.idSolicitacao);
  if (envio.tipo === "criado") {
    // Gravado antes da planilha e da fila: se elas falharem, a rodada seguinte só as termina, sem outro POST.
    const reenvioEm = d.agora();
    await atualizar(d, item, { estado: "aplicar_realizado", reenvioEm, proximaEm: reenvioEm });
    return aplicarRealizado(d, { ...item, estado: "aplicar_realizado", reenvioEm }, marca, { reenvio: null, reenvioEm, achado: false }, prazo);
  }
  if (envio.tipo === "sem_resposta") {
    await atualizar(d, item, { proximaEm: d.agora() + DE_NOVO_SEM_RESPOSTA_MS });
    return "sem_resposta";
  }
  if (envio.falha.code === "OUT_OF_STOCK") {
    const tentativas = item.tentativas + 1;
    const sku = skuDaFalta(envio.falha.sku ?? item.sku);
    if (tentativas >= TENTATIVAS_DA_ESPERA) {
      await atualizar(d, item, { tentativas });
      return decidir(d, { ...item, tentativas }, "aplicar_sem_saldo", `o SKU ${sku} segue sem saldo`, prazo);
    }
    console.log(`${LOG} ${item.idSolicitacao} (${marca} ${item.numeroPedido}): ainda sem saldo (${sku}), tentativa ${tentativas} de ${TENTATIVAS_DA_ESPERA}`);
    await atualizar(d, item, { tentativas, proximaEm: d.agora() + INTERVALO_DA_ESPERA_MS, motivo: sku });
    return "esperando";
  }
  return decidir(d, item, "aplicar_recusado", `${envio.falha.message} (HTTP ${envio.httpStatus})`, prazo);
}

/** O desfecho decidido fica gravado antes de ser escrito: se a planilha ou a fila falharem, a rodada seguinte o termina. */
async function decidir(d: DepsDaEspera, item: ItemDaEspera, estado: "aplicar_sem_saldo" | "aplicar_recusado", motivo: string, prazo: number): Promise<Desfecho> {
  await atualizar(d, item, { estado, motivo, proximaEm: d.agora() });
  const decidido = { ...item, estado, motivo };
  return estado === "aplicar_sem_saldo" ? aplicarSemSaldo(d, decidido, motivo, prazo) : aplicarRecusado(d, decidido, motivo, prazo);
}

const origem = (item: ItemDaEspera): LinhaDeOrigem => ({ status: STATUS_ESPERANDO_SALDO, nota: item.nota });
const naLinha = (item: ItemDaEspera, marca: SupportedBrand): CasoNaLinha => ({ marca, numeroPedido: item.numeroPedido, criadoEm: item.criadoEm });

async function aplicarRealizado(
  d: DepsDaEspera,
  item: ItemDaEspera,
  marca: SupportedBrand,
  r: { reenvio: string | null; reenvioEm: number; achado: boolean },
  prazo: number,
): Promise<Desfecho> {
  const hoje = formatarDataSP(new Date(d.agora()));
  const linha: LinhaResolvida = r.achado
    ? { status: "Realizado", realizado: true, nota: `[CXHub] Reenvio ${r.reenvio} achado no Cosmos durante a espera de saldo (feito fora do CX Hub); nenhum outro foi criado.` }
    : { status: "Realizado", realizado: true, nota: `[CXHub] Reenvio criado no Cosmos pelo CX Hub em ${hoje}, depois de esperar saldo (${item.sku}).` };
  const motivo = r.achado
    ? `Reenvio ${r.reenvio} achado no Cosmos em ${hoje}, durante a espera de saldo (nenhum outro foi criado)`
    : `Reenvio criado pelo CX Hub em ${hoje}, depois de esperar saldo no Cosmos (${item.sku})`;
  if (!(await escreverLinha(d, item, marca, linha, prazo))) return "falha";
  // Antes da fila: a conferência do ERP precisa do instante do reenvio, que sai horas depois do caso.
  await d.acompanhar(d.db, { idSolicitacao: item.idSolicitacao, marca, numeroPedido: item.numeroPedido, reenvioEm: r.reenvioEm, reenvio: r.reenvio }, d.agora())
    .catch(erro => console.warn(`${LOG} ${item.idSolicitacao}: o reenvio não entrou na conferência do ERP (${descrever(erro)})`));
  // O mesmo que o "a conferir" resolvido grava: Pendente com "Automação", e o dbt casa o -R-n e mostra Realizado.
  const fila = await d.enfileirar(item.idSolicitacao, { status_execucao: "Pendente", responsavel_execucao: "Automação", motivo_atraso: motivo.slice(0, TETO_DO_MOTIVO_ATRASO) }, prazo);
  if (fila.status !== "enfileirado") {
    // O reenvio existe: a rodada seguinte o acha no passo 1 e grava de novo.
    console.warn(`${LOG} ${item.idSolicitacao}: a fila não guardou o realizado (${fila.motivo}); fica para a próxima rodada`);
    await atualizar(d, item, { proximaEm: d.agora() });
    return "falha";
  }
  console.log(`${LOG} ${item.idSolicitacao} (${marca} ${item.numeroPedido}): ${r.achado ? `o ${r.reenvio} já estava no Cosmos` : "o Cosmos aceitou a nova tentativa"} → Realizado`);
  return fechar(d, item, "realizado", r.reenvio);
}

async function aplicarSemSaldo(d: DepsDaEspera, item: ItemDaEspera, detalhe: string, prazo: number): Promise<Desfecho> {
  if (!temOrganizacaoNoCosmos(item.marca)) return fechar(d, item, "fora");
  const linha: LinhaResolvida = {
    status: STATUS_SEM_SALDO,
    realizado: false,
    nota: `[CXHub] ${STATUS_SEM_SALDO}: ${detalhe}. Confira o estoque e faça o reenvio à mão, ou cancele o caso.`,
  };
  if (!(await escreverLinha(d, item, item.marca, linha, prazo))) return "falha";
  const fila = await d.enfileirar(item.idSolicitacao, {
    status_execucao: "Pendente",
    responsavel_execucao: RESPONSAVEL_SEM_EXECUCAO,
    motivo_atraso: `${STATUS_SEM_SALDO}: ${detalhe}`.slice(0, TETO_DO_MOTIVO_ATRASO),
  }, prazo);
  if (fila.status !== "enfileirado") {
    console.warn(`${LOG} ${item.idSolicitacao}: a fila não guardou o sem saldo (${fila.motivo}); fica para a próxima rodada`);
    return "falha";
  }
  console.warn(`${LOG} ${item.idSolicitacao} (${item.marca} ${item.numeroPedido}): ${STATUS_SEM_SALDO} (${detalhe}) → as agentes verificam`);
  return fechar(d, item, "sem_saldo");
}

async function aplicarRecusado(d: DepsDaEspera, item: ItemDaEspera, motivo: string, prazo: number): Promise<Desfecho> {
  if (!temOrganizacaoNoCosmos(item.marca)) return fechar(d, item, "fora");
  const status = "Reenvio não realizado (o Cosmos recusou a nova tentativa)";
  const linha: LinhaResolvida = {
    status,
    realizado: false,
    nota: notaDoSemExecucao({ desfecho: "nao_realizado", status, proximoPasso: `${motivo}. Nenhum reenvio foi criado.` }),
  };
  if (!(await escreverLinha(d, item, item.marca, linha, prazo))) return "falha";
  // O "não realizado" da tela: Cancelado com "CX Hub", o que libera o pedido para a agente pedir de novo.
  const fila = await d.enfileirar(item.idSolicitacao, {
    status_execucao: "Cancelado",
    responsavel_execucao: RESPONSAVEL_SEM_EXECUCAO,
    motivo_atraso: `Reenvio não realizado depois da espera de saldo: ${motivo}`.slice(0, TETO_DO_MOTIVO_ATRASO),
  }, prazo);
  if (fila.status !== "enfileirado") {
    console.warn(`${LOG} ${item.idSolicitacao}: a fila não guardou o não realizado (${fila.motivo}); fica para a próxima rodada`);
    return "falha";
  }
  console.warn(`${LOG} ${item.idSolicitacao} (${item.marca} ${item.numeroPedido}): o Cosmos recusou a nova tentativa → não realizado`);
  return fechar(d, item, "recusado");
}

/** A linha da planilha, antes da fila. `false`: o Google falhou, e a rodada seguinte refaz. */
async function escreverLinha(d: DepsDaEspera, item: ItemDaEspera, marca: SupportedBrand, linha: LinhaResolvida, prazo: number): Promise<boolean> {
  try {
    await d.reescreverLinha(naLinha(item, marca), linha, prazo, origem(item));
    return true;
  } catch (erro) {
    console.warn(`${LOG} ${item.idSolicitacao}: a linha não foi reescrita (${descrever(erro)}); fica para a próxima rodada`);
    await atualizar(d, item, { proximaEm: d.agora() });
    return false;
  }
}

async function atualizar(
  d: DepsDaEspera,
  item: ItemDaEspera,
  mudou: { tentativas?: number; proximaEm?: number; estado?: string; motivo?: string; reenvioEm?: number },
): Promise<void> {
  await d.db.exec(
    `UPDATE espera_de_saldo SET tentativas = ?, proxima_em = coalesce(?, proxima_em), estado = ?, motivo = ?,
       reenvio_em = coalesce(?, reenvio_em), mudou_em = ?
     WHERE id_solicitacao = ?`,
    [
      mudou.tentativas ?? item.tentativas,
      mudou.proximaEm === undefined ? null : iso(mudou.proximaEm),
      mudou.estado ?? item.estado,
      mudou.motivo ?? item.motivo,
      mudou.reenvioEm === undefined ? null : iso(mudou.reenvioEm),
      iso(d.agora()),
      item.idSolicitacao,
    ],
  );
}

/** O fim: o corpo (com a cliente) sai da tabela. */
async function fechar(d: DepsDaEspera, item: ItemDaEspera, estado: "realizado" | "sem_saldo" | "recusado" | "fora", reenvio: string | null = null): Promise<Desfecho> {
  await d.db.exec(
    "UPDATE espera_de_saldo SET estado = ?, corpo = NULL, reenvio = coalesce(?, reenvio), mudou_em = ? WHERE id_solicitacao = ?",
    [estado, reenvio, iso(d.agora()), item.idSolicitacao],
  );
  return estado;
}

/** A rodada no waitUntil do cron: nunca lança, e deixa o resumo no log. */
export async function rodadaDaEsperaDeSaldo(d: DepsDaEspera): Promise<void> {
  try {
    const resumo = await rodarEsperaDeSaldo(d);
    if (resumo.estado !== "nada" && resumo.estado !== "desligado") console.log(`${LOG} ${JSON.stringify(resumo)}`);
  } catch (erro) {
    console.error(`${LOG} a rodada falhou:`, erro);
  }
}

function descrever(erro: unknown): string {
  return (erro instanceof Error ? erro.message : String(erro)).slice(0, 200);
}
