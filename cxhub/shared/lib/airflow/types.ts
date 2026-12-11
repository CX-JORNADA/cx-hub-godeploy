import type { MarcaCxHub, SupportedBrand } from '../constants';

export type TipoCasoCxhub = 'REENVIO' | 'REEMBOLSO' | 'CANCELAMENTO';

/**
 * Um caso do `conf.casos` da DAG `gobeaute_reenvio_reembolso_etl`, que grava a
 * `gold.fct_reenvio_reembolso_gobeaute` (a base que o Metabase lê).
 *
 * O contrato é o do guia da DAG no repo do Airflow (`docs/cx/GUIA_DAG_GOBEAUTE_REENVIO_REEMBOLSO.md`,
 * seção 1) e os nomes são os de `registro_do_cxhub`: mudar um nome aqui é mudar o contrato dos dois lados.
 * Campo ausente vira coluna vazia; quem limpa e normaliza o valor é a DAG.
 */
export interface CasoCxhub {
    /** Vira `chave_unica = cxhub|<id>` e o `dag_run_id = cxhub__<id>`. Único por solicitação. */
    id_solicitacao: string;
    tipo: TipoCasoCxhub;
    marca: MarcaCxHub;
    /** ISO 8601 com offset. */
    criado_em: string;
    numero_pedido: string;
    /** Data da compra do pedido original, dd/mm/aaaa. Sem ela, a DAG de acompanhamento busca na Shopify. */
    data_pedido?: string;
    nf?: string;
    chave_nf?: string;
    /** Número, ou texto em formato BR ("R$ 112,84") — a DAG aceita os dois. */
    valor?: number | string;
    motivo?: string;
    /** Só reenvio: "SKU1;SKU2". */
    skus?: string;
    // Nome, cidade e CEP do cliente NÃO vão: a raw os descarta, mas o `conf` fica no metadado do Airflow e
    // aparece na tela dele. Quem precisa do endereço busca o pedido no Cosmos ou na Shopify (ADR-008).
    uf?: string;
    cd_origem?: string;
    status_pedido?: string;
    transportadora?: string;
    lote?: string;
    erp?: string;
    pedido_completo?: boolean;
    devolucao?: boolean;
    responsavel?: string;
    origem?: string;
    id_atendimento?: string;
    /** Só reenvio: `true` quando a solicitação foi ao Cosmos pela automação. */
    automacao?: boolean;
    // ─── O que a planilha guardava e a gold não (ADR-008). Dependem da mudança na DAG: até ela aceitar, a
    // criação os descarta em silêncio. Ver `contrato.ts`.
    /**
     * As observações do agente (no reenvio, os comentários), o mesmo texto da coluna da planilha, **em claro**. Nunca
     * saem assim deste app: texto livre traz nome, telefone, CPF e chave Pix, e o `conf` fica no `dag_run` e na UI do
     * Airflow. O `enfileirarCasos`/`enfileirarAtualizacao` (fila/client.ts) as troca pela `observacoes_cifradas`, ou as
     * tira quando o app está sem a chave da cifra. Decisão deste app em 2026-12-11 (PR #3262 do Airflow).
     */
    observacoes?: string | null;
    /** Só reembolso: a chave Pix, **em claro**, com a mesma regra das `observacoes` (vira `chave_pix_cifrada`). */
    chave_pix?: string | null;
    /** `v1.<base64url>` (AES-256-GCM, `servidor/cifra.ts`): só o cliente da fila preenche, a partir das `observacoes`. */
    observacoes_cifradas?: string;
    /** Só reembolso: a chave Pix cifrada, como as `observacoes_cifradas`. */
    chave_pix_cifrada?: string;
    /** Quem responde pela avaria (classificação do MC&Dados, desde 01/12/2026). Este app não manda. */
    responsavel_avaria?: string;
    /** A forma de pagamento do pedido (`pix`, `card`…), desde 01/12/2026. Este app não manda. */
    metodo_pagamento?: string;
    /** Só reenvio: o que vai na caixa ("SKU - qtd;…"), a escolha do agente. */
    produtos_reenvio?: string;
    /** Só reenvio: a transportadora escolhida para o reenvio (a `transportadora` é a do pedido original). */
    transportadora_reenvio?: string;
    /** Só reenvio: `Reenvio` ou `Cashback` — o cashback sai do mesmo formulário e conta como REENVIO no `tipo`. */
    tipo_solicitacao?: string;
    /** Só reembolso: itens e frete reembolsados ("SKU01 - 1;Frete"). */
    escopo_reembolso?: string;
    /** Só reembolso: feito fora da política. O Bot nunca reembolsa como exceção. */
    excecao_politica?: boolean;
    /** Reenvio e reembolso: o ticket aberto com a transportadora. */
    ticket_transportadora?: string;
    /** Só cancelamento: a tratativa que o acompanha (`Reenvio` ou `Reembolso`). */
    tratativa?: string;
    /**
     * Reenvio e reembolso com o motivo "Avaria informada pelo cliente" (23/11/2026): `true` quando o cliente mandou
     * foto da caixa ou do produto, `false` quando não mandou. É o controle de ressarcimento com a transportadora. Só
     * vai quando quem chama responde (hoje, a Central de Tickets); ausente, a coluna da gold fica nula. Opcional na
     * DAG, como todo campo do caso: o caso sem ele continua valendo.
     */
    foto_avaria?: boolean;
}

/**
 * "Realizado com pendência" e "No Prazo" entraram no vocabulário da DAG em 08/12/2026: vêm do Supabase, pela carga
 * final. Este app não os manda.
 */
export type StatusExecucaoCxhub = 'Realizado' | 'Cancelado' | 'Pendente' | 'Realizado com pendência' | 'No Prazo';

/**
 * Uma atualização do `conf.atualizacoes` (cancelar, editar, marcar a execução), sem o `id_solicitacao`. Só
 * mudam as colunas que vierem; campo fora do contrato faz a DAG falhar o run sem retry. Tipo, marca, data e
 * pedido não entram: mudar qualquer um deles é abrir outro caso (guia da DAG, seção 1).
 */
export type AtualizacaoCxhub = Partial<Omit<CasoCxhub, 'id_solicitacao' | 'tipo' | 'marca' | 'criado_em' | 'numero_pedido' | 'automacao'>> & {
    status_execucao?: StatusExecucaoCxhub;
    /** dd/mm/aaaa ou aaaa-mm-dd. Com `Cancelado`, a DAG deixa vazia. */
    data_execucao?: string;
    /** Quem executou ou cancelou. */
    responsavel_execucao?: string;
    /** Só o número da NF de devolução: a gold leva o texto de situação à `situacao_nfd` (PR #3262 do Airflow). */
    cod_nfd?: string;
    /** Desde 01/12/2026, o que só a planilha da operação guardava da execução. Este app não manda. */
    prazo_execucao?: string;
    motivo_atraso?: string;
    /** Desde 08/12/2026: a situação da NFD sem número ("Bonificação", "Não se aplica"…) e o dia da emissão. */
    situacao_nfd?: string;
    data_nfd?: string;
};

/**
 * Como achar na gold o caso de uma alteração. O CX Hub não guarda o `id_solicitacao` da criação, então ele é
 * lido de volta da tabela, pelo Metabase, com a mesma régua que cada lado já usa para casar o caso.
 */
export type LocalizadorCasoGold =
    /** O pedido `-R-n` do Cosmos e quando ele foi criado: a janela do acompanhamento, vista do outro lado. */
    | { tipo: 'REENVIO'; marca: SupportedBrand; pedidoReenvio: string; reenvioCriadoEm: string }
    /** O pedido da solicitação: vale a mais recente, como o n8n faz para achar a linha na planilha. */
    | { tipo: 'REEMBOLSO'; marca: SupportedBrand; numeroPedido: string };

/** Uma alteração feita no CX Hub, pronta para virar atualização na gold. */
export interface AlteracaoGold {
    localizador: LocalizadorCasoGold;
    /** Vai no `dag_run_id` (`cxhub__<id>__<evento>__<instante>`), um run por evento. */
    evento: 'cancelado' | 'editado' | 'realizado';
    atualizacao: AtualizacaoCxhub;
}
