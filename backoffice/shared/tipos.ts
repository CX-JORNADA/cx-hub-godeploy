// Os tipos que a API devolve e a tela lê. Uma linha da lista é uma linha da gold.fct_reenvio_reembolso_gobeaute (as
// colunas abaixo, com datas em texto) ou, quando a raw do CX Hub já a mudou e a gold ainda não, a mesma linha
// remontada da raw; por cima, as edições deste app que o Metabase ainda não mostra.

import type { DadosCliente } from "./campos";
import type { PedidoDoCaso, ProdutoDoCatalogo } from "./itens";

// As colunas que o app lê da gold, nesta ordem (a ordem do SELECT em servidor/gold.ts). Datas vêm como texto:
// data_solicitacao "2026-11-10T14:05:03.000000" (hora de São Paulo, sem fuso, como está na tabela), as datas
// "2026-11-10" e carregado_em em UTC ("...Z").
export const COLUNAS_GOLD = [
  "chave_unica", "sistema_origem", "tipo", "marca", "sigla", "data_solicitacao", "numero_pedido", "cod_nf_original",
  "chave_nf", "valor_nf_tratado", "sku_produto_problema", "produtos_reenvio", "escopo_reembolso", "motivo", "area",
  "uf_origem", "uf_destino", "status_ocorrencia", "transportadora", "transportadora_reenvio", "ticket_transportadora",
  "lote", "erp", "parcial_completo", "pedido_devolvido_operacao", "responsavel_atendimento", "origem_solicitacao",
  "id_atendimento", "tipo_solicitacao", "excecao_politica", "status_execucao", "data_execucao", "responsavel_execucao",
  "cod_nfd", "chave_nfd", "prazo_execucao", "motivo_atraso", "data_pedido", "carregado_em",
] as const;

export type ColunaGold = (typeof COLUNAS_GOLD)[number];

export type ValorGold = string | number | boolean | null;

export type CasoGold = Record<ColunaGold, ValorGold> & {
  // O Cosmos já registrou o reenvio: o caso do CX Hub cuja criação na raw diz automacao = true (o CX Hub o criou no
  // Cosmos pela automação, e o Cosmos confirmou; a gold mostra o responsável "Automação"). Não é coluna da gold.
  reenvio_no_cosmos: boolean;
};

// A situação na fila do app: pendente (no env.DB) → enviado (num lote disparado) → gravado (a DAG confirmou) → sai da
// tela quando a raw que o Metabase lê tem o evento. recusado: a DAG recusou (fica 7 dias para quem editou ver o motivo).
export type SituacaoEdicao = "pendente" | "enviado" | "gravado" | "recusado";

export interface EdicaoVisivel {
  id: string;
  // Os campos da atualização. A cifra (observacoes_cifradas, chave_pix_cifrada) nunca vem: no lugar dela, MARCA_DA_CIFRA
  // (ou "" quando a atualização apagou o campo). O texto atual decifrado vem no sigilo do detalhe.
  campos: Record<string, string | number>;
  // Quem editou; "CX Hub" na atualização que o CX Hub mandou à fila.
  autor: string;
  atualizadoEm: string;
  situacao: SituacaoEdicao;
  erro: string | null;
  // Feita pelo backoffice (só ela se desfaz aqui); false na atualização do CX Hub ainda na fila (adaptação do app
  // cx-hub: fila única, backoffice/ORIGEM.md).
  doBackoffice: boolean;
}

// editor: quem entra no app (a lista do app restrito, no GoDeploy). admin: além disso, está no segredo EMAILS_ADMIN e
// edita o caso finalizado (Realizado ou Cancelado) e o de mais de 30 dias (decisão de 23/11/2026).
export type Papel = "editor" | "admin";
// Adaptação do app cx-hub (decisão de 2026-12-28): a integração do x-backoffice-dados-token (os robôs do reenvio da Ápice)
// é editor em tudo, menos no reenvio da Ápice (editabilidade, em servidor/edicoes.ts).
export type QuemEdita = Papel | "integracao";

export interface Solicitacao extends CasoGold {
  // A linha se edita como um caso aberto (nenhuma trava vale para quem está logado).
  editavel: boolean;
  // Por que a linha não se edita inteira (null quando se edita): o caso finalizado, o antigo, o do Cosmos, o histórico.
  bloqueio: string | null;
  // Os campos (nomes do contrato da DAG) que quem está logado edita nesta linha: todos os do tipo no caso aberto; só o
  // COD NFD no finalizado; nenhum no histórico. Os dados do cliente seguem a UF de destino.
  campos: string[];
  // O botão "Cancelar solicitação": o caso ainda não tem status final (Realizado ou Cancelado) e não está no Cosmos.
  cancelavel: boolean;
  // A trava que só o admin passa, quando quem está logado é admin e ela vale (null fora disso): a tela avisa.
  comoAdmin: string | null;
  // As edições ainda não vistas no Metabase, já aplicadas nas colunas acima.
  aguardando: { situacao: Exclude<SituacaoEdicao, "recusado">; autor: string; atualizadoEm: string; campos: string[] } | null;
  // A última edição recusada pela DAG, quando não há outra mais nova por cima.
  recusada: { id: string; erro: string; autor: string; atualizadoEm: string } | null;
}

export interface Pagina {
  itens: Solicitacao[];
  // O cursor da página seguinte (opaco), ou null na última.
  proximo: string | null;
  // Quantas linhas o filtro tem: só vem quando pedido (contar=1, na primeira página).
  total: number | null;
}

export interface ClienteGuardado extends DadosCliente {
  atualizadoEm: string;
  autor: string;
}

// O que o histórico de edições mostra no lugar de uma cifra.
export const MARCA_DA_CIFRA = "(cifrado)";

// As observações e a chave Pix do caso, decifradas (adaptação do app cx-hub, decisão de 2026-12-11). O CX Hub as manda à
// fila só cifradas, e a gold as guarda assim: só este app as decifra, e só para quem manda um dos tokens (veDados). null no campo
// é "o caso não tem"; quando não deu para ler ou decifrar, o campo vem null e o porquê vem em erro.
export interface Sigilo {
  observacoes: string | null;
  // Só no reembolso.
  chavePix: string | null;
  erro: string | null;
}

export interface DetalheDoCaso {
  caso: Solicitacao;
  edicoes: EdicaoVisivel[];
  // null também na chamada sem token (o x-backoffice-hub-token da tela ou o x-backoffice-dados-token das integrações).
  cliente: ClienteGuardado | null;
  // null na chamada sem token e no caso do histórico, que não tem cifra.
  sigilo: Sigilo | null;
  // Os motivos da rota de dados para o tipo do caso (só no caso que se edita); null com o porquê em motivosErro.
  motivos: string[] | null;
  motivosErro: string | null;
  // O pedido da Shopify no Data Mart (só no caso que se edita): os itens que viram checkbox (escopo e valor do
  // reembolso; SKUs do reenvio), o frete e o total; null com o porquê em pedidoErro.
  pedido: PedidoDoCaso | null;
  pedidoErro: string | null;
  // O catálogo da marca para o mimo (só no reenvio que se edita); null com o porquê em catalogoErro.
  catalogo: ProdutoDoCatalogo[] | null;
  catalogoErro: string | null;
}

export interface Eu {
  email: string;
  nome: string;
  papel: Papel;
  janelaDias: number;
  tamanhoPagina: number;
}

export const FILTROS_STATUS = ["sem_status", "Pendente", "Realizado", "Cancelado"] as const;
export type FiltroStatus = (typeof FILTROS_STATUS)[number];
