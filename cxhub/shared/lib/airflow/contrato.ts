import { EM_CLARO, FORMATO_CIFRA, TETO_DA_CIFRA } from '../../../../servidor/cifra';
import type { AtualizacaoCxhub, CasoCxhub } from './types';

/**
 * O contrato que o ETL da DAG `gobeaute_reenvio_reembolso_etl` aplica a cada item do `conf`
 * (`src/gobeaute_reenvio_reembolso/config/constants.py` e `ingestion/cxhub/extract.py` no repo do Airflow).
 *
 * Item fora do contrato faz o run falhar sem retry. Com o registro esperando o run gravar (ADR-008), isso
 * seria solicitação perdida depois de o agente esperar — por isso o CX Hub confere ANTES de disparar e recusa
 * na hora, dizendo o campo. **Mudou o contrato na DAG, mude aqui.**
 */

const OBRIGATORIOS_CASO = ['id_solicitacao', 'tipo', 'marca', 'criado_em', 'numero_pedido'] as const;
const IDENTIDADE = [...OBRIGATORIOS_CASO, 'automacao'];
const CAMPOS_CASO = [
    'nf', 'chave_nf', 'valor', 'skus', 'uf', 'cd_origem', 'status_pedido', 'transportadora', 'lote', 'erp',
    'pedido_completo', 'devolucao', 'responsavel', 'origem', 'id_atendimento', 'data_pedido', 'motivo',
    // Os campos que a planilha guardava e a gold não (ADR-008). Dependem da mudança na DAG: até ela aceitar,
    // a criação os descarta em silêncio e a atualização que os mandar falha o run.
    'produtos_reenvio', 'transportadora_reenvio', 'tipo_solicitacao', 'escopo_reembolso', 'excecao_politica',
    'ticket_transportadora', 'tratativa',
    // A foto da avaria informada pelo cliente (23/11/2026). Opcional como os outros. Antes de a DAG aceitá-la, a
    // criação a descarta em silêncio; nenhuma atualização a manda.
    'foto_avaria',
    // Da classificação de avaria e do Hexagon (01/12/2026). Este app não os manda; estão aqui para o contrato ser o da DAG.
    'responsavel_avaria', 'metodo_pagamento',
    // As observações e a chave Pix, só cifradas (PR #3262 do Airflow, 09/12/2026): ver `problemaDeCifra`.
    'chave_pix_cifrada', 'observacoes_cifradas',
];
const CAMPOS_EXECUCAO = [
    'status_execucao', 'data_execucao', 'responsavel_execucao', 'cod_nfd',
    // 01/12 e 08/12/2026, na DAG. Este app não os manda.
    'prazo_execucao', 'motivo_atraso', 'situacao_nfd', 'data_nfd',
];
const PERMITIDOS_NA_ATUALIZACAO = new Set([...IDENTIDADE, ...CAMPOS_CASO, ...CAMPOS_EXECUCAO]);

const TIPOS = ['REENVIO', 'REEMBOLSO', 'CANCELAMENTO'];
/**
 * As marcas sem Cosmos (ADR-013) e a Gobeaute (ADR-014) dependem de a DAG, a fila e o `rota-dados-cxhub` as aceitarem
 * antes do deploy. A `bncachos` (2026-12-22) também: a versão do app que a aceita só sobe depois da DAG.
 */
const MARCAS = ['lescent', 'kokeshi', 'bysamia', 'aua', 'barbours', 'rituaria', 'apice', 'yenzah', 'denavita', 'gobeaute', 'bncachos'];
/** A DAG compara sem maiúscula, acento e espaço a mais (`status_canonico` no extract.py). */
const STATUS_EXECUCAO = ['realizado', 'cancelado', 'pendente', 'realizado com pendencia', 'no prazo'];
const statusCanonico = (valor: unknown) =>
    texto(valor).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
/** Campos novos com vocabulário fechado: valor fora dele falha o run sem retry (a comparação ignora a caixa). */
const VOCABULARIO: Record<string, string[]> = {
    tipo_solicitacao: ['reenvio', 'cashback'],
    tratativa: ['reenvio', 'reembolso'],
};
/** Campos só booleanos (`BOOLEANOS_CASO` da DAG): outro tipo falha o run sem retry. Ausente e `null` passam. */
const BOOLEANOS = ['excecao_politica', 'foto_avaria'];

const texto = (valor: unknown) => (valor === null || valor === undefined ? '' : String(valor).trim());

/**
 * As observações e a chave Pix só vão cifradas (`_erro_de_valor` no extract.py). O valor nunca entra na mensagem: é
 * justamente o texto que não pode ser gravado. Na atualização, como na DAG, basta o campo em claro vir (até com `null`);
 * no caso, ele precisa vir preenchido. Quem cifra é o cliente da fila, antes desta conferência.
 */
function problemaDeCifra(campos: Record<string, unknown>, naAtualizacao: boolean): string | null {
    for (const [claro, cifrado] of Object.entries(EM_CLARO)) {
        if (naAtualizacao ? claro in campos : texto(campos[claro])) return `${claro} em claro não é aceito: mande ${cifrado}`;
    }
    for (const [campo, teto] of Object.entries(TETO_DA_CIFRA)) {
        const valor = campos[campo];
        if (!texto(valor)) continue;
        if (typeof valor !== 'string' || !FORMATO_CIFRA.test(valor.trim())) return `${campo} fora do formato da cifra (v1.<base64url>)`;
        if (valor.trim().length > teto) return `${campo} com ${valor.trim().length} caracteres, acima do teto de ${teto}`;
    }
    return null;
}

/** Valor que a DAG não aceita num campo de vocabulário ou tipo fixo. Texto vazio e `null` passam: viram nulo. */
function problemaDeValor(campos: Record<string, unknown>): string | null {
    for (const [campo, aceitos] of Object.entries(VOCABULARIO)) {
        const valor = texto(campos[campo]);
        if (valor && !aceitos.includes(valor.toLowerCase())) return `${campo} fora do vocabulário da DAG: ${campos[campo]}`;
    }
    for (const campo of BOOLEANOS) {
        const valor = campos[campo];
        if (valor !== undefined && valor !== null && typeof valor !== 'boolean') {
            return `${campo} precisa ser booleano: ${JSON.stringify(valor)}`;
        }
    }
    return null;
}

/** `null` quando o caso passa no ETL; senão, o primeiro problema, com o campo. */
export function problemaNoCaso(caso: CasoCxhub): string | null {
    const faltando = OBRIGATORIOS_CASO.filter((campo) => !texto(caso[campo]));
    if (faltando.length > 0) return `sem ${faltando.join(', ')}`;
    if (!TIPOS.includes(texto(caso.tipo).toUpperCase())) return `tipo desconhecido: ${caso.tipo}`;
    if (!MARCAS.includes(texto(caso.marca).toLowerCase())) return `marca desconhecida: ${caso.marca}`;
    // O ETL usa `datetime.fromisoformat`: data e hora ISO, com ou sem fuso.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(texto(caso.criado_em)) || Number.isNaN(Date.parse(caso.criado_em))) {
        return `criado_em fora de ISO 8601: ${caso.criado_em}`;
    }
    const campos = caso as unknown as Record<string, unknown>;
    return problemaDeCifra(campos, false) ?? problemaDeValor(campos);
}

/**
 * `null` quando a atualização passa no ETL. Ao contrário da criação, campo desconhecido FALHA o run.
 *
 * Confere só os `campos`. No lote (ADR-012) o item ainda leva `id_atualizacao` (UUID) e `atualizado_em` (ISO 8601 com
 * fuso, nunca mais de 5 min depois do disparo do run), que o `enfileirarAtualizacao` sempre preenche e a fila põe no
 * item ao montar o `conf` (`docs/fila-cxhub.md`).
 */
export function problemaNaAtualizacao(idSolicitacao: string, atualizacao: AtualizacaoCxhub): string | null {
    if (!texto(idSolicitacao)) return 'sem id_solicitacao';
    // O texto em claro vem antes do "campo desconhecido": a mensagem diz o que fazer, como a da DAG.
    const cifra = problemaDeCifra(atualizacao as Record<string, unknown>, true);
    if (cifra) return cifra;
    const campos = Object.entries(atualizacao).filter(([, valor]) => valor !== undefined).map(([campo]) => campo);
    const desconhecidos = campos.filter((campo) => !PERMITIDOS_NA_ATUALIZACAO.has(campo)).sort();
    if (desconhecidos.length > 0) return `campo desconhecido: ${desconhecidos.join(', ')}`;
    if (!campos.some((campo) => CAMPOS_CASO.includes(campo) || CAMPOS_EXECUCAO.includes(campo))) return 'nada para atualizar';
    if (atualizacao.status_execucao !== undefined && !STATUS_EXECUCAO.includes(statusCanonico(atualizacao.status_execucao))) {
        return `status_execucao fora de Realizado, Cancelado, Pendente, Realizado com pendência, No Prazo: ${atualizacao.status_execucao}`;
    }
    return problemaDeValor(atualizacao as Record<string, unknown>);
}
