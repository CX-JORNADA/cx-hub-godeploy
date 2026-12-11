import { EM_CLARO } from '../../../servidor/cifra';

/**
 * O caso sem as observações e a chave Pix em claro. Os testes dos fluxos simulam o `enfileirarCasos` e recebem o caso
 * de antes da cifra; quem troca esses dois campos pela cifra é o próprio `enfileirarCasos` (`semTextoEmClaro`, testado
 * em `testes/cifra.test.ts`). Para conferir o resto do caso contra o contrato da DAG, é este o caso que conta.
 */
export function semOTextoEmClaro<T extends object>(caso: T): T {
    const copia = { ...caso } as Record<string, unknown>;
    for (const campo of Object.keys(EM_CLARO)) delete copia[campo];
    return copia as T;
}
