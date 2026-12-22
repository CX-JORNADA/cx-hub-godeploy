import { afterEach, describe, expect, it, vi } from 'vitest';

import { problemaNaAtualizacao } from '@shared/lib/airflow';
import { BRAND_TO_ORG_ID, MARCAS_SEM_COSMOS, type MarcaCxHub } from '@shared/lib/constants';
import { execucaoPadrao, valoresDaExecucaoPadrao } from '@shared/lib/execucaoPadrao';

// O responsável padrão (2026-12-22): na Ápice, o reenvio e o reembolso nascem Pendente, com o "Grok Bot" (a automação
// da Ivna), na fila e na planilha. As outras marcas seguem como antes.

const TODAS: MarcaCxHub[] = [...(Object.keys(BRAND_TO_ORG_ID) as MarcaCxHub[]), ...MARCAS_SEM_COSMOS];

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('execucaoPadrao', () => {
    it('na Ápice: Pendente com o "Grok Bot", dentro do contrato da DAG', () => {
        const execucao = execucaoPadrao('apice');

        expect(execucao).toEqual({ status_execucao: 'Pendente', responsavel_execucao: 'Grok Bot' });
        expect(problemaNaAtualizacao('caso-1', execucao!)).toBeNull();
    });

    it('nenhuma outra marca tem responsável padrão', () => {
        for (const marca of TODAS.filter((m) => m !== 'apice')) {
            expect(execucaoPadrao(marca), marca).toBeNull();
            expect(valoresDaExecucaoPadrao('reenvio', marca), marca).toEqual({});
            expect(valoresDaExecucaoPadrao('reembolso', marca), marca).toEqual({});
        }
    });

    it('RESPONSAVEL_PADRAO=off desliga sem deploy (com espaço e maiúsculas também); outro valor não', () => {
        vi.stubEnv('RESPONSAVEL_PADRAO', ' OFF ');
        expect(execucaoPadrao('apice')).toBeNull();
        expect(valoresDaExecucaoPadrao('reenvio', 'apice')).toEqual({});
        expect(valoresDaExecucaoPadrao('reembolso', 'apice')).toEqual({});

        vi.stubEnv('RESPONSAVEL_PADRAO', 'on');
        expect(execucaoPadrao('apice')).not.toBeNull();
    });
});

describe('valoresDaExecucaoPadrao', () => {
    // As letras saem do cabeçalho conferido (`cabecalhos.ts`). Lidas nas planilhas de produção em 22/12/2026: o Grok Bot
    // escreve "Pendente"/"Realizado" no AF e o nome dele no AG do reenvio; no reembolso, o AF ("Reembolso Feito") tem
    // Realizado e Cancelado, e o AG, quem fez.
    it('reenvio da Ápice: "Pendente" no Status do Reenvio (AF) e "Grok Bot" no Responsável Reenvio (AG)', () => {
        expect(valoresDaExecucaoPadrao('reenvio', 'apice')).toEqual({ AF: 'Pendente', AG: 'Grok Bot' });
    });

    it('reembolso da Ápice: "Pendente" no Reembolso Feito (AF) e "Grok Bot" no Responsável Reembolso (AG)', () => {
        expect(valoresDaExecucaoPadrao('reembolso', 'apice')).toEqual({ AF: 'Pendente', AG: 'Grok Bot' });
    });
});
