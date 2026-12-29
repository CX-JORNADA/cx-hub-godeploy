// As edições do drawer. Salvar NÃO escreve no Metabase: a edição entra na fila do app como uma atualização do caso
// (pendente, na tabela `atualizacoes`, a mesma das atualizações do CX Hub; quem a fez fica em `bo_autoria`), e o cron
// da fila a leva à DAG no próximo lote (servidor/lote.ts da raiz), depois do caso, se ele ainda estiver na fila. Até a
// raw que o Metabase lê mostrá-la, a lista e o drawer aplicam por cima da linha (gold + raw, servidor/gold.ts) a edição
// e as atualizações do CX Hub ainda na fila, com a tag "Aguardando Metabase". Os dados do cliente vão para a tabela
// `bo_clientes` (clientes.ts) e ficam lá: o Metabase não guarda dado pessoal.
//
// Adaptação do app cx-hub (fila única, backoffice/ORIGEM.md): no app de origem, a edição ia para uma fila e um lote
// próprios do backoffice.
//
// Só se edita caso do CX Hub (chave cxhub|<id_solicitacao>): a linha do histórico (planilhas e Supabase) não tem
// evento de criação na raw, e a DAG recusaria a atualização ("caso inexistente"). Quais campos se editam em cada caso,
// e por quem, é o `editabilidade` (a lista das regras está no CLAUDE.md).

import {
  CAMPO_POR_NOME, JANELA_EDICAO_DIAS, TIPOS, camposDeItens, camposDoTipo, mesmoCliente, mesmoValor,
  normalizarCampo, normalizarCliente, type DadosCliente, type Tipo,
} from "../shared/campos";
import {
  calcularReembolso, chaveDaSelecao, selecaoDoTexto, temQuantidade, textoDaSelecao,
  type CampoDeItens, type Mimo, type ProdutoDoCatalogo, type SelecaoDeItens,
} from "../shared/itens";
import {
  MARCA_DA_CIFRA, type CasoGold, type DetalheDoCaso, type EdicaoVisivel, type QuemEdita, type Sigilo,
  type SituacaoEdicao, type Solicitacao,
} from "../shared/tipos";
import { chaveDaCifra, decifrar } from "../../servidor/cifra";
import { problemaNaEscrita, quemEdita } from "./acesso";
import type { Banco, Linha } from "./banco";
import type { ConfigMetabase } from "./config";
import type { Contexto } from "./contexto";
import { catalogoDaMarca, CatalogoErro } from "./catalogo";
import { lerCliente, salvarCliente } from "./clientes";
import { casosDaFila, enfileirarEdicao, idDoCaso } from "./fila";
import { casoDaLinha, sqlDoCaso, sqlDoSigilo } from "./gold";
import { erro, json, lerObjeto } from "./http";
import { comoMetabaseErro, consultar } from "./metabase";
import { pedidoDoCaso, type PedidoNoDataMart } from "./pedido";
import { motivosDaOrigem, RotaDadosErro, type Origem } from "./rotaDados";
import { DIA, diaSP, horaSP, isoUtc } from "./tempo";

export const PREFIXO_CXHUB = "cxhub|";
const LIMITE_DO_CORPO = 16 * 1024;

export type EdicaoGuardada = {
  id: string;
  chave: string;
  campos: Record<string, string | number>;
  autor: string;
  atualizadoEm: string;
  situacao: SituacaoEdicao;
  erro: string | null;
  doBackoffice: boolean;
};

// O autor da atualização que o CX Hub mandou à fila (não tem linha em bo_autoria).
export const AUTOR_CXHUB = "CX Hub";

function daLinha(l: Linha): EdicaoGuardada {
  let campos: Record<string, string | number> = {};
  try {
    campos = JSON.parse(String(l.campos)) as Record<string, string | number>;
  } catch {
    // campos ilegíveis não deveriam existir (a fila só aceita objeto); a atualização fica sem efeito na tela
  }
  const doBackoffice = l.autor !== null && l.autor !== undefined;
  return {
    id: String(l.id_atualizacao),
    chave: `${PREFIXO_CXHUB}${String(l.id)}`,
    campos,
    autor: doBackoffice ? String(l.autor) : AUTOR_CXHUB,
    atualizadoEm: String(l.atualizado_em_utc),
    situacao: String(l.situacao) as SituacaoEdicao,
    erro: l.erro === null || l.erro === undefined ? null : String(l.erro),
    doBackoffice,
  };
}

// O que a fila ainda guarda para estas linhas e que o Metabase talvez não mostre, na ordem do lote (a da DAG):
//   - pendente e enviado, do backoffice e do CX Hub: ainda não chegaram à raw;
//   - gravado do backoffice, até a conferência vê-lo na raw (ou desistir em 6 h). O do CX Hub não é conferido: a
//     réplica atrasa minutos, e a linha mostra o valor novo logo depois;
//   - recusado do backoffice, para quem editou ver o motivo (7 dias, até a limpeza da fila, ou até ser dispensado).
// A chave da gold tem o id em minúsculas (raw.ts, chaveDoCaso); a fila, como o CX Hub o mandou.
export async function edicoesDasChaves(db: Banco, chaves: string[]): Promise<Map<string, EdicaoGuardada[]>> {
  const mapa = new Map<string, EdicaoGuardada[]>();
  const ids = chaves.filter(k => k.startsWith(PREFIXO_CXHUB)).map(k => k.slice(PREFIXO_CXHUB.length));
  if (!ids.length) return mapa;
  const linhas = await db.query(
    `SELECT a.id_atualizacao, lower(a.id_solicitacao) AS id, a.campos, a.atualizado_em_utc, a.situacao, a.erro, b.autor
     FROM atualizacoes a LEFT JOIN bo_autoria b ON b.id_atualizacao = a.id_atualizacao
     WHERE lower(a.id_solicitacao) IN (SELECT value FROM json_each(?))
       AND (a.situacao IN ('pendente', 'enviado')
         OR (b.id_atualizacao IS NOT NULL AND (a.situacao = 'recusado' OR (a.situacao = 'gravado' AND b.conferida IS NULL))))
     ORDER BY a.atualizado_em_utc, a.enfileirado_em, a.id_atualizacao`,
    [JSON.stringify(ids)],
  );
  for (const l of linhas) {
    const e = daLinha(l);
    mapa.set(e.chave, [...(mapa.get(e.chave) ?? []), e]);
  }
  return mapa;
}

export type Editabilidade = Pick<Solicitacao, "editavel" | "bloqueio" | "campos" | "cancelavel" | "comoAdmin">;

// O que se edita mesmo no caso finalizado, no antigo e no do Cosmos (decisão de 23/11/2026): a NFD chega quando a
// devolução volta ao CD, muitas vezes depois do fim da execução e dos 30 dias.
const SEMPRE: readonly string[] = ["cod_nfd"];

const rotulos = (campos: readonly string[]) => campos.map(c => CAMPO_POR_NOME.get(c)?.rotulo ?? c).join(", ");

// Quais campos quem está logado edita nesta linha, e se ela se cancela. A regra olha o caso como a tela o mostra (com
// as edições guardadas por cima: o caso marcado aqui como Cancelado já trava). Uma trava por caso, a primeira que vale:
//   - o reenvio que o Cosmos já registrou (decisão de 11/11/2026);
//   - o caso cancelado e o reembolso já efetuado (decisão de 11/11/2026);
//   - a solicitação com mais de 30 dias (decisão de 10/11/2026).
// Com a trava, o editor edita só o COD NFD; o admin passa por ela, e no reenvio do Cosmos muda também o status e a
// data de execução (decisão de 15/12/2026; até ali eram só do Cosmos). Mudá-los aqui não muda o Cosmos: com o -R-n
// lá, o dbt volta a mostrar o status e a data dele (só o Cancelado fica, como o da conferência do ERP, em
// api/erpDoCosmos.ts, que também pode reescrever o status depois).
// Sem trava, tudo se edita; no reenvio Realizado, só o admin muda o status (decisão de 23/11/2026). Cancelar
// ("Cancelar solicitação") vale até o status ficar final, mesmo depois dos 30 dias, e nunca no Cosmos.
// A integração (os robôs do reenvio da Ápice, decisão de 2026-12-28), só no reenvio da Ápice: sem a trava dos 30 dias,
// muda também o status do Realizado e grava o valor do reenvio. O Cancelado segue travado.
export function editabilidade(caso: CasoGold, agora: number, papel: QuemEdita = "editor"): Editabilidade {
  const nada = (bloqueio: string): Editabilidade => ({ editavel: false, bloqueio, campos: [], cancelavel: false, comoAdmin: null });
  const chave = typeof caso.chave_unica === "string" ? caso.chave_unica : "";
  if (caso.sistema_origem !== "CX Hub" || !chave.startsWith(PREFIXO_CXHUB))
    return nada("Linha do histórico (planilhas e Supabase, até 29/10/2026): a DAG só atualiza casos criados pelo CX Hub.");
  if (!TIPOS.includes(caso.tipo as Tipo)) return nada("Só reenvio e reembolso se editam aqui.");
  const tipo = caso.tipo as Tipo;
  const todos = camposDoTipo(tipo).map(d => d.campo);
  const status = String(caso.status_execucao ?? "").trim().toLowerCase();
  const cosmos = tipo === "REENVIO" && caso.reenvio_no_cosmos === true;
  const cancelavel = status !== "cancelado" && status !== "realizado" && !cosmos;
  // A data_solicitacao é hora de São Paulo sem fuso: compara como texto com o limite no mesmo formato.
  const limite = horaSP(agora - JANELA_EDICAO_DIAS * DIA);
  const daIntegracao = papel === "integracao" && tipo === "REENVIO" && caso.sigla === "AP";
  const trava = cosmos ? "O Cosmos já registrou este reenvio (o CX Hub o criou pela automação)"
    : status === "cancelado" ? "Solicitação cancelada (status Cancelado)"
    : tipo === "REEMBOLSO" && status === "realizado" ? "Reembolso já efetuado (status Realizado)"
    : daIntegracao ? null
    : typeof caso.data_solicitacao !== "string" || caso.data_solicitacao < limite ? `Solicitação com mais de ${JANELA_EDICAO_DIAS} dias`
    : null;
  const statusFinal = tipo === "REENVIO" && status === "realizado";

  if (papel === "admin") {
    const comoAdmin = cosmos ? `${trava}: como admin, você edita tudo, até o status e a data de execução, que vêm do Cosmos. Mudá-los aqui não muda o Cosmos, e o Metabase pode voltar a mostrar os de lá (o Cancelado fica).`
      : trava ? `${trava}: só um admin edita esta solicitação.`
      : statusFinal ? "Reenvio já realizado (status Realizado): só um admin muda o status."
      : null;
    return { editavel: true, bloqueio: null, campos: todos, cancelavel, comoAdmin };
  }
  if (trava)
    return {
      editavel: false,
      bloqueio: `${trava}: só o ${rotulos(SEMPRE)} ainda se edita${cancelavel ? ", e ela ainda se cancela" : ""}.`,
      campos: [...SEMPRE],
      cancelavel,
      comoAdmin: null,
    };
  if (daIntegracao) return { editavel: true, bloqueio: null, campos: [...todos, "valor"], cancelavel, comoAdmin: null };
  return { editavel: true, bloqueio: null, campos: statusFinal ? todos.filter(c => c !== "status_execucao") : todos, cancelavel, comoAdmin: null };
}

// Por que estes campos não se editam aqui (a resposta 422).
function porQueNao(atual: Solicitacao, travados: string[]): string {
  // Sem bloqueio, o que fica de fora é só o status do reenvio Realizado (o do Cosmos tem bloqueio, para o editor).
  const motivo = atual.bloqueio ?? "O status Realizado é final: só um admin o muda.";
  return `${motivo} Não se edita aqui: ${rotulos(travados)}.`;
}

const ETAPA: Record<Exclude<SituacaoEdicao, "recusado">, number> = { pendente: 0, enviado: 1, gravado: 2 };

// A linha do Metabase com as edições que ele ainda não mostra aplicadas por cima, na ordem em que foram feitas (a mais
// nova vence, como na DAG). A recusada não se aplica: só aparece como aviso. O que se edita é decidido sobre esse
// estado, para quem está logado: o caso marcado aqui mesmo como Cancelado (ou, no reembolso, Realizado) já trava (a
// edição pendente ainda se desfaz).
export function comEdicoes(caso: CasoGold, edicoes: EdicaoGuardada[], agora: number, papel: QuemEdita = "editor"): Solicitacao {
  const efetivo: CasoGold = { ...caso };
  const validas = edicoes.filter(e => e.situacao !== "recusado");
  for (const e of validas)
    for (const [campo, valor] of Object.entries(e.campos)) {
      const def = CAMPO_POR_NOME.get(campo);
      if (def) efetivo[def.coluna] = valor === "" ? null : valor;
    }
  // Cancelado não tem data de execução: a gold a deixa vazia.
  if (validas.some(e => "status_execucao" in e.campos) && efetivo.status_execucao === "Cancelado") efetivo.data_execucao = null;
  const ultima = validas[validas.length - 1];
  const recusada = edicoes.filter(e => e.situacao === "recusado").pop();
  let etapa: Exclude<SituacaoEdicao, "recusado"> = "gravado";
  for (const e of validas) if (e.situacao !== "recusado" && ETAPA[e.situacao] < ETAPA[etapa]) etapa = e.situacao;
  return {
    ...efetivo,
    ...editabilidade(efetivo, agora, papel),
    aguardando: ultima
      ? { situacao: etapa, autor: ultima.autor, atualizadoEm: ultima.atualizadoEm, campos: [...new Set(validas.flatMap(e => Object.keys(e.campos)))] }
      : null,
    recusada: recusada && (!ultima || recusada.atualizadoEm >= ultima.atualizadoEm)
      ? { id: recusada.id, erro: recusada.erro || "recusada pela DAG, sem motivo", autor: recusada.autor, atualizadoEm: recusada.atualizadoEm }
      : null,
  };
}

// Os campos que o CX Hub manda só cifrados (adaptação do app cx-hub, decisão de 2026-12-11). Nunca saem daqui como
// cifra: o histórico mostra a marca, e o texto atual vem decifrado no sigilo do detalhe.
const CAMPOS_CIFRADOS = ["observacoes_cifradas", "chave_pix_cifrada"] as const;
type CampoCifrado = (typeof CAMPOS_CIFRADOS)[number];
const ehCifrado = (campo: string): campo is CampoCifrado => (CAMPOS_CIFRADOS as readonly string[]).includes(campo);

const semCifra = (campos: Record<string, string | number>): Record<string, string | number> =>
  Object.fromEntries(Object.entries(campos).map(([campo, valor]) => [campo, ehCifrado(campo) && String(valor).trim() ? MARCA_DA_CIFRA : valor]));

const visivel = (e: EdicaoGuardada): EdicaoVisivel => ({
  id: e.id, campos: semCifra(e.campos), autor: e.autor, atualizadoEm: e.atualizadoEm, situacao: e.situacao, erro: e.erro, doBackoffice: e.doBackoffice,
});

const textoOuNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v).trim() || null);

// As observações e a chave Pix do caso, decifradas. Só na chamada com um dos tokens (acesso.ts: a tela do backoffice-hub
// ou a integração): o login deste app deixa entrar qualquer pessoa do grupo. Só no caso do CX Hub
// (o histórico não tem cifra). A cifra é a da raw (gold.ts, sqlDoSigilo), com as atualizações ainda na fila por cima,
// na ordem do lote (a mais nova vence, como no comEdicoes); a chave Pix só vale no reembolso (regra do int do dbt).
// Nunca lança: o drawer abre sem elas, com o porquê. O texto decifrado nunca vai ao log.
async function sigiloDoCaso(c: Contexto, m: ConfigMetabase, caso: CasoGold, edicoes: EdicaoGuardada[]): Promise<Sigilo | null> {
  const chave = String(caso.chave_unica);
  if (!c.veDados || !chave.startsWith(PREFIXO_CXHUB)) return null;
  const vazio: Sigilo = { observacoes: null, chavePix: null, erro: null };
  const cifras: Record<CampoCifrado, string | null> = { observacoes_cifradas: null, chave_pix_cifrada: null };
  try {
    const fila = await casosDaFila(c.db, { id: chave.slice(PREFIXO_CXHUB.length) }, c.agora);
    const linha = (await consultar(m, c.fetch, sqlDoSigilo(chave, fila)!))[0] ?? [];
    cifras.observacoes_cifradas = textoOuNull(linha[0]);
    cifras.chave_pix_cifrada = textoOuNull(linha[1]);
  } catch (err) {
    console.error(`cifra do caso ${chave}: ${comoMetabaseErro(err).message}`);
    return { ...vazio, erro: "Não deu para ler as observações e a chave Pix agora. Tente de novo em instantes." };
  }
  for (const e of edicoes) {
    if (e.situacao === "recusado") continue;
    for (const campo of CAMPOS_CIFRADOS) if (campo in e.campos) cifras[campo] = textoOuNull(e.campos[campo]);
  }
  if (caso.tipo !== "REEMBOLSO") cifras.chave_pix_cifrada = null;
  if (!cifras.observacoes_cifradas && !cifras.chave_pix_cifrada) return vazio;

  const k = await chaveDaCifra(c.cfg.cifra);
  if (!k) return { ...vazio, erro: "O app está sem a chave da cifra (CIFRA_CASO_KEY): as observações e a chave Pix não se leem." };
  const falhas: string[] = [];
  const ler = async (cifra: string | null, nome: string) => {
    if (!cifra) return null;
    try {
      return await decifrar(cifra, k);
    } catch {
      falhas.push(nome);
      return null;
    }
  };
  const [observacoes, chavePix] = [await ler(cifras.observacoes_cifradas, "as observações"), await ler(cifras.chave_pix_cifrada, "a chave Pix")];
  if (falhas.length) console.warn(`cifra do caso ${chave}: ${falhas.join(" e ")} não se decifra${falhas.length > 1 ? "m" : ""} com a CIFRA_CASO_KEY`);
  return {
    observacoes,
    chavePix,
    erro: falhas.length ? `Não deu para decifrar ${falhas.join(" e ")}: a chave da cifra deste app não é a que as cifrou.` : null,
  };
}

// O caso como o Metabase o mostra agora: a gold, ou a raw quando ela já tem evento que a gold ainda não mostra. O
// caso que ainda está na fila do app (a raw ainda não o tem) entra como raw virtual.
export async function casoNoMetabase(c: Contexto, m: ConfigMetabase, chave: string): Promise<CasoGold | null> {
  const fila = chave.startsWith(PREFIXO_CXHUB) ? await casosDaFila(c.db, { id: chave.slice(PREFIXO_CXHUB.length) }, c.agora) : [];
  const linhas = await consultar(m, c.fetch, sqlDoCaso(chave, fila));
  return linhas.length ? casoDaLinha(linhas[0]) : null;
}

type MotivosLidos = { motivos: string[] | null; erro: string | null };

const ORIGEM: Record<Tipo, Origem> = { REENVIO: "reenvio", REEMBOLSO: "reembolso" };

// A lista de motivos do tipo, ou o porquê de não ter vindo (nunca lança: o drawer abre sem ela).
async function motivosDoTipo(c: Contexto, tipo: Tipo): Promise<MotivosLidos> {
  if (!c.cfg.rotaDados) return { motivos: null, erro: "O app está sem a configuração da rota de dados (FORM_DATA_API_URL e FORM_DATA_API_TOKEN)." };
  try {
    return { motivos: await motivosDaOrigem(c.cfg.rotaDados, c.fetch, ORIGEM[tipo], c.agora), erro: null };
  } catch (err) {
    const msg = err instanceof RotaDadosErro ? err.message : String((err as Error)?.message || err);
    console.error(`rota de dados: ${msg}`);
    return { motivos: null, erro: `Lista de motivos indisponível (${msg}).` };
  }
}

// O pedido no Data Mart, ou o porquê de não ter vindo (nunca lança: o drawer abre sem ele).
async function pedidoNoDataMart(c: Contexto, m: ConfigMetabase, caso: CasoGold): Promise<PedidoNoDataMart> {
  try {
    return await pedidoDoCaso(m, c.fetch, caso);
  } catch (err) {
    const e = comoMetabaseErro(err);
    console.error(`pedido no Data Mart: ${e.message}`);
    return { pedido: null, erro: `Não deu para ler o pedido no Data Mart agora (${e.message}): os itens do pedido não se marcam.` };
  }
}

type CatalogoLido = { catalogo: ProdutoDoCatalogo[] | null; erro: string | null };

// O catálogo da marca para o mimo, ou o porquê de não ter vindo (nunca lança: o drawer abre sem ele).
async function catalogoDoCaso(c: Contexto, m: ConfigMetabase, caso: CasoGold): Promise<CatalogoLido> {
  try {
    return { catalogo: await catalogoDaMarca(m, c.fetch, String(caso.sigla ?? ""), c.agora), erro: null };
  } catch (err) {
    const msg = err instanceof CatalogoErro ? err.message : comoMetabaseErro(err).message;
    console.error(`catálogo do mimo: ${msg}`);
    return { catalogo: null, erro: `Catálogo do mimo indisponível (${msg}).` };
  }
}

// O detalhe do drawer. A lista de motivos só vem quando o motivo se edita; o pedido (de onde saem os checkboxes), quando
// um campo dos itens (ou o valor) se edita; o catálogo do mimo, quando o SKU do reenvio se edita. O que já foi lido no
// salvar é reaproveitado.
export async function detalheDoCaso(
  c: Contexto, m: ConfigMetabase, caso: CasoGold,
  lidos: { motivos?: MotivosLidos | null; pedido?: PedidoNoDataMart | null; catalogo?: CatalogoLido | null } = {},
): Promise<DetalheDoCaso> {
  const chave = String(caso.chave_unica);
  const tipo = caso.tipo as Tipo;
  const edicoes = (await edicoesDasChaves(c.db, [chave])).get(chave) ?? [];
  const atual = comEdicoes(caso, edicoes, c.agora, quemEdita(c));
  const libera = new Set(atual.campos);
  const comItens = libera.has("valor") || (TIPOS.includes(tipo) && camposDeItens(tipo).some(d => libera.has(d.campo)));
  const [cliente, motivos, pedido, catalogo, sigilo] = await Promise.all([
    tipo === "REENVIO" && c.veDados ? lerCliente(c.db, chave, c.cfg.cifra) : Promise.resolve(null),
    libera.has("motivo") ? (lidos.motivos ? Promise.resolve(lidos.motivos) : motivosDoTipo(c, tipo)) : Promise.resolve({ motivos: null, erro: null }),
    comItens ? (lidos.pedido ? Promise.resolve(lidos.pedido) : pedidoNoDataMart(c, m, caso)) : Promise.resolve({ pedido: null, erro: null }),
    libera.has("produtos_reenvio")
      ? (lidos.catalogo ? Promise.resolve(lidos.catalogo) : catalogoDoCaso(c, m, caso))
      : Promise.resolve({ catalogo: null, erro: null }),
    sigiloDoCaso(c, m, caso, edicoes),
  ]);
  return {
    caso: atual, edicoes: edicoes.map(visivel), cliente, sigilo,
    motivos: motivos.motivos, motivosErro: motivos.erro, pedido: pedido.pedido, pedidoErro: pedido.erro,
    catalogo: catalogo.catalogo, catalogoErro: catalogo.erro,
  };
}

const ehObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

const CAMPOS_DE_ITENS: ReadonlySet<string> = new Set<CampoDeItens>(["escopo_reembolso", "produtos_reenvio", "skus"]);

// O corpo "itens": { <campo>: { itens: [{ id, quantidade }], frete, mimos: [{ sku, quantidade }] } } — os itens do
// pedido marcados no drawer, por campo. A quantidade só conta onde o campo a tem (no SKU com problema, não); o frete só
// vale no escopo do reembolso, e o mimo, no SKU do reenvio (quem confere é o textoDaSelecao).
function lerSelecoes(v: unknown): Map<CampoDeItens, SelecaoDeItens> | string {
  if (!ehObjeto(v)) return '"itens" precisa ser um objeto.';
  const selecoes = new Map<CampoDeItens, SelecaoDeItens>();
  for (const [nome, s] of Object.entries(v)) {
    if (!CAMPOS_DE_ITENS.has(nome)) return `Campo que não sai dos itens do pedido: ${nome}.`;
    const campo = nome as CampoDeItens;
    if (!ehObjeto(s) || !Array.isArray(s.itens) || s.itens.length > 200) return `"itens.${campo}" precisa de uma lista de itens.`;
    const itens: SelecaoDeItens["itens"] = [];
    for (const i of s.itens) {
      if (!ehObjeto(i) || typeof i.id !== "string" || (temQuantidade(campo) && typeof i.quantidade !== "number"))
        return `Cada item de "itens.${campo}" precisa de id${temQuantidade(campo) ? " e quantidade" : ""}.`;
      itens.push({ id: i.id, quantidade: temQuantidade(campo) ? Number(i.quantidade) : 1 });
    }
    if (s.frete !== undefined && typeof s.frete !== "boolean") return `"itens.${campo}.frete" precisa ser verdadeiro ou falso.`;
    const mimos: Mimo[] = [];
    if (s.mimos !== undefined) {
      if (!Array.isArray(s.mimos) || s.mimos.length > 50) return `"itens.${campo}.mimos" precisa ser uma lista.`;
      for (const x of s.mimos) {
        if (!ehObjeto(x) || typeof x.sku !== "string" || typeof x.quantidade !== "number") return `Cada mimo de "itens.${campo}" precisa de sku e quantidade.`;
        mimos.push({ sku: x.sku.trim(), quantidade: x.quantidade });
      }
    }
    selecoes.set(campo, { itens, frete: s.frete === true, mimos });
  }
  return selecoes;
}

const reais = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

// POST /api/solicitacoes/:chave/edicoes
//   { campos?: { <campo da DAG>: valor }, cliente?: { nome, telefone, ... }, itens?: { <campo>: { itens: [{ id, quantidade }], frete } } }
// Só o que mudou em relação ao que a linha mostra (Metabase + edições guardadas) vira edição. Regras que a tela também
// segue, mas que só valem conferidas aqui:
//   - motivo: um da lista da rota de dados para o tipo do caso;
//   - escopo do reembolso e os SKUs do reenvio: nunca digitados; saem dos itens do pedido marcados ("itens"), sempre
//     o item do kit, nunca o SKU do kit; o mimo do reenvio, do catálogo da marca (o que já estava registrado fica);
//   - valor do reembolso: sai dos mesmos itens marcados do escopo; só se digita com exceção à política (e aí os itens
//     mudam só o escopo), e nunca acima do total do pedido;
//   - valor do reenvio (só a integração, na Ápice): o da NF que o robô emitiu, digitado, até o total do pedido.
export async function registrarEdicao(c: Contexto, m: ConfigMetabase, chave: string): Promise<Response> {
  const problema = problemaNaEscrita(c);
  if (problema) return erro(403, "FORBIDDEN", problema);
  const corpo = await lerObjeto(c.req, LIMITE_DO_CORPO);
  if (corpo instanceof Response) return corpo;
  const brutos = corpo.campos ?? {};
  if (!ehObjeto(brutos)) return erro(400, "INVALID_REQUEST", '"campos" precisa ser um objeto.');
  const selecoes = corpo.itens !== undefined && corpo.itens !== null ? lerSelecoes(corpo.itens) : new Map<CampoDeItens, SelecaoDeItens>();
  if (typeof selecoes === "string") return erro(400, "INVALID_REQUEST", selecoes);

  const caso = await casoNoMetabase(c, m, chave);
  if (!caso) return erro(404, "NOT_FOUND", "Solicitação não encontrada no Metabase.");
  // Como a tela mostra: com as edições guardadas por cima (o caso marcado aqui como Cancelado ou Realizado já trava), e
  // para quem está logado (o admin passa as travas do caso finalizado e do antigo).
  const guardadas = (await edicoesDasChaves(c.db, [chave])).get(chave) ?? [];
  const atual = comEdicoes(caso, guardadas, c.agora, quemEdita(c));
  if (!atual.campos.length && !atual.cancelavel) return erro(422, "NOT_EDITABLE", atual.bloqueio || "Esta solicitação não se edita.");
  const tipo = caso.tipo as Tipo;

  // Os do tipo e os que só esta linha libera (o valor no reenvio, para a integração).
  const defs = new Map([...camposDoTipo(tipo).map(d => d.campo), ...atual.campos].map(k => [k, CAMPO_POR_NOME.get(k)!]));
  const desconhecidos = Object.keys(brutos).filter(k => !defs.has(k));
  if (desconhecidos.length) return erro(400, "INVALID_REQUEST", `Campo que não se edita em ${tipo.toLowerCase()}: ${desconhecidos.join(", ")}.`);
  const foraDoTipo = [...selecoes.keys()].filter(k => !defs.has(k));
  if (foraDoTipo.length) return erro(400, "INVALID_REQUEST", `Campo que não se edita em ${tipo.toLowerCase()}: ${foraDoTipo.join(", ")}.`);
  // Só os campos que quem está logado edita nesta linha. Cancelar passa mesmo quando o status não está entre eles (o
  // caso pendente de mais de 30 dias, para o editor): é o botão "Cancelar solicitação".
  const liberados = new Set(atual.campos);
  const cancela = atual.cancelavel && typeof brutos.status_execucao === "string" && brutos.status_execucao.trim().toLowerCase() === "cancelado";
  const travados = [...Object.keys(brutos), ...selecoes.keys()].filter(k => !liberados.has(k) && !(k === "status_execucao" && cancela));
  if (travados.length) return erro(422, "NOT_EDITABLE", porQueNao(atual, travados));
  const excecao = caso.excecao_politica === true;
  if ("valor" in brutos && tipo === "REEMBOLSO" && !excecao)
    return erro(400, "INVALID_REQUEST", "O valor do reembolso sai dos itens marcados; só se digita com exceção à política.");

  // O que precisa de fora, lido uma vez e reaproveitado no detalhe da resposta.
  const [motivos, pedido] = await Promise.all([
    "motivo" in brutos ? motivosDoTipo(c, tipo) : Promise.resolve(null),
    selecoes.size || "valor" in brutos ? pedidoNoDataMart(c, m, caso) : Promise.resolve(null),
  ]);

  const hoje = diaSP(c.agora);
  const campos: Record<string, string | number> = {};
  for (const [nome, bruto] of Object.entries(brutos)) {
    const def = defs.get(nome)!;
    const n = normalizarCampo(def, bruto, hoje);
    if (!n.ok) return erro(400, "INVALID_REQUEST", n.erro);
    if (def.formato === "opcao") {
      if (!motivos?.motivos) return erro(503, "UNAVAILABLE", `Não deu para conferir o motivo. ${motivos?.erro ?? ""}`.trim());
      if (!motivos.motivos.includes(String(n.valor))) return erro(400, "INVALID_REQUEST", "Motivo fora da lista da rota de dados.");
    }
    if (def.formato === "valor") {
      // No reenvio, a NF já saiu: o pedido que o Data Mart ainda não tem não segura o valor, e ela copia a NFD, que o Olist
      // emite com outro desconto quando o SKU se repete em linhas de preço diferente. O teto só pega o erro de digitação.
      if (!pedido?.pedido && tipo === "REEMBOLSO") return erro(422, "NOT_EDITABLE", pedido?.erro ?? "Sem o pedido no Data Mart, o valor não se edita.");
      const total = pedido?.pedido?.total;
      if (total !== undefined && Number(n.valor) > (tipo === "REENVIO" ? Math.max(total * 1.05, total + 1) : total))
        return erro(400, "INVALID_REQUEST", `O valor passa ${tipo === "REENVIO" ? "em mais de 5% " : ""}do total do pedido (${reais(total)}).`);
    }
    if (!mesmoValor(def, atual[def.coluna], n.valor)) campos[nome] = n.valor;
  }

  // Os itens marcados: o texto de cada campo e, no escopo do reembolso fora da exceção à política, o valor (o servidor
  // recalcula; a tela só mostra). A seleção que o texto registrado já representa não muda nada: o valor registrado fica
  // (o do CX Hub saiu dos preços do Cosmos), e o que não é item do pedido também. O mimo novo tem de estar no catálogo
  // da marca; o que já estava registrado (o item adicional que o CX Hub gravou) pode ficar.
  let catalogo: CatalogoLido | null = null;
  for (const [campo, selecao] of selecoes) {
    if (!pedido?.pedido) return erro(422, "NOT_EDITABLE", pedido?.erro ?? "Sem o pedido no Data Mart, os itens do pedido não se marcam.");
    const def = defs.get(campo)!;
    const r = campo === "escopo_reembolso" ? calcularReembolso(pedido.pedido, selecao) : textoDaSelecao(campo, pedido.pedido, selecao);
    if (!r.ok) return erro(400, "INVALID_REQUEST", `${def.rotulo}: ${r.erro}`);
    const registrada = selecaoDoTexto(campo, pedido.pedido, atual[def.coluna]).selecao;
    if (chaveDaSelecao(selecao) === chaveDaSelecao(registrada)) continue;
    const jaRegistrados = new Set((registrada.mimos ?? []).map(x => x.sku.toUpperCase()));
    const novos = (selecao.mimos ?? []).filter(x => !jaRegistrados.has(x.sku.toUpperCase()));
    if (novos.length) {
      catalogo ??= await catalogoDoCaso(c, m, caso);
      if (!catalogo.catalogo) return erro(503, "UNAVAILABLE", `Não deu para conferir o mimo. ${catalogo.erro ?? ""}`.trim());
      const doCatalogo = new Set(catalogo.catalogo.map(p => p.sku.toUpperCase()));
      const fora = novos.filter(x => !doCatalogo.has(x.sku.toUpperCase()));
      if (fora.length) return erro(400, "INVALID_REQUEST", `Mimo fora do catálogo da marca: ${fora.map(x => x.sku).join(", ")}.`);
    }
    const novo = "escopo" in r ? r.escopo : r.texto;
    if (!mesmoValor(def, atual[def.coluna], novo)) campos[campo] = novo;
    if ("valor" in r && !excecao && !mesmoValor(CAMPO_POR_NOME.get("valor")!, atual.valor_nf_tratado, r.valor)) campos.valor = r.valor;
  }

  let cliente: DadosCliente | null = null;
  if (corpo.cliente !== undefined && corpo.cliente !== null) {
    // Sem token, qualquer pessoa do grupo trocaria o endereço de uma entrega.
    if (!c.veDados) return erro(403, "FORBIDDEN", "Dados do cliente só se editam com o x-backoffice-dados-token (ou pela tela do backoffice-hub).");
    if (tipo !== "REENVIO") return erro(400, "INVALID_REQUEST", "Dados do cliente só se guardam no reenvio.");
    if (!c.cfg.cifra) return erro(503, "UNAVAILABLE", "O app está sem a chave da cifra (CIFRA_CASO_KEY): os dados do cliente não se guardam.");
    // Os dados do cliente seguem a UF de destino: se ela não se edita aqui, eles também não.
    if (!liberados.has("uf")) return erro(422, "NOT_EDITABLE", porQueNao(atual, ["Dados do cliente"]));
    const nc = normalizarCliente(corpo.cliente);
    if (!nc.ok) return erro(400, "INVALID_REQUEST", nc.erro);
    if (!mesmoCliente(await lerCliente(c.db, chave, c.cfg.cifra), nc.dados)) cliente = nc.dados;
  }

  const autor = c.usuario!;
  const mudouCampos = Object.keys(campos).length > 0;
  const lidos = { motivos, pedido, catalogo };
  if (!mudouCampos && !cliente) return json({ code: "SEM_MUDANCA", message: "Nada mudou.", ...(await detalheDoCaso(c, m, caso, lidos)) });

  if (mudouCampos) {
    const id = (c.novoId ?? (() => crypto.randomUUID()))();
    // A autoria antes da atualização: sem ela, a atualização apareceria como do CX Hub (e não se desfaria aqui). Se a
    // gravação parar entre as duas, a autoria sozinha sai na limpeza (conferencia.ts), e repetir o salvar é seguro.
    await c.db.exec(
      "INSERT INTO bo_autoria (id_atualizacao, chave_unica, tipo, sigla, autor, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
      [id, chave, tipo, caso.sigla, autor, isoUtc(c.agora)],
    );
    await enfileirarEdicao(c.db, { id, idSolicitacao: await idDoCaso(c.db, chave.slice(PREFIXO_CXHUB.length)), campos }, c.agora);
  }
  if (cliente) await salvarCliente(c.db, c.cfg.cifra, { chave, dados: cliente, atualizadoEm: isoUtc(c.agora), autor });

  const partes = [
    mudouCampos ? "a edição chega ao Metabase no próximo lote, em até 10 min" : "",
    cliente ? "os dados do cliente foram guardados no app" : "",
  ].filter(Boolean);
  return json({ code: "OK", message: `Salvo: ${partes.join("; ")}.`, ...(await detalheDoCaso(c, m, caso, lidos)) });
}

// DELETE /api/edicoes/:id — desfaz uma edição que ainda não foi ao lote (pendente) ou dispensa uma recusada. Enviada
// ou gravada não volta: já está a caminho do Metabase (para mudar, faça outra edição por cima). Só a edição feita pelo
// backoffice: a atualização que o CX Hub mandou à fila é dele.
export async function descartarEdicao(c: Contexto, id: string): Promise<Response> {
  const problema = problemaNaEscrita(c);
  if (problema) return erro(403, "FORBIDDEN", problema);
  // Uma instrução só: o lote que pega a edição (pendente → enviado) e este DELETE não se cruzam.
  const apagou = await c.db.exec(
    `DELETE FROM atualizacoes WHERE id_atualizacao = ? AND situacao IN ('pendente', 'recusado')
       AND EXISTS (SELECT 1 FROM bo_autoria b WHERE b.id_atualizacao = atualizacoes.id_atualizacao)`,
    [id],
  );
  if (apagou > 0) {
    await c.db.exec("DELETE FROM bo_autoria WHERE id_atualizacao = ?", [id]);
    return json({ code: "OK", message: "Edição descartada." });
  }
  const l = await c.db.um(
    "SELECT a.situacao, b.autor FROM atualizacoes a LEFT JOIN bo_autoria b ON b.id_atualizacao = a.id_atualizacao WHERE a.id_atualizacao = ?",
    [id],
  );
  if (!l) return erro(404, "NOT_FOUND", "Edição não encontrada (talvez já tenha chegado ao Metabase).");
  if (l.autor === null || l.autor === undefined)
    return erro(403, "FORBIDDEN", "Esta atualização veio do CX Hub: aqui só se desfaz edição feita pelo backoffice.");
  return erro(409, "CONFLICT", "A edição já foi enviada ao Metabase e não pode ser desfeita. Faça outra edição por cima.");
}
