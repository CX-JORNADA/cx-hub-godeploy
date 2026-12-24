import type { MarcaCxHub } from './constants';

/**
 * O endereço da entrega do reenvio, guardado no registro (2026-12-24, decisão deste app; não existe no CX Hub da Vercel).
 *
 * Os robôs que executam o reenvio da Ápice deixam de ler a planilha, e nem a fila nem o Metabase levam endereço (dado
 * pessoal). Ele vai à guarda que o `worker.ts` registra (o `bo_clientes` do backoffice, cifrado e com prazo), e o detalhe
 * do caso o devolve em `cliente`.
 *
 * Só na Ápice: nas outras marcas ninguém o lê, e dado pessoal sem uso não se guarda. O nome e o telefone também não vão.
 */
const MARCAS: readonly MarcaCxHub[] = ['apice'];

export interface EnderecoDeEntrega {
    logradouro: string;
    numero: string;
    complemento: string;
    bairro: string;
    cidade: string;
}

/** Os tetos do `CAMPOS_CLIENTE` (`backoffice/shared/campos.ts`). */
const TETOS: Readonly<Record<keyof EnderecoDeEntrega, number>> = { logradouro: 200, numero: 20, complemento: 100, bairro: 100, cidade: 100 };

export type GuardaDoEndereco = (idSolicitacao: string, endereco: EnderecoDeEntrega & { cep: string }, agora: number) => Promise<void>;
let guarda: GuardaDoEndereco | null = null;

export function usarGuardaDoEndereco(nova: GuardaDoEndereco | null): void {
    guarda = nova;
}

// '-' é o "não tem" da Central.
function texto(valor: unknown, teto: number): string {
    const t = typeof valor === 'string' ? valor.trim() : '';
    return t === '-' ? '' : t.slice(0, teto);
}

/**
 * O que se guarda: as partes separadas ou, de quem ainda não as manda, a linha única inteira no logradouro. O CEP que não
 * tem 8 dígitos fica vazio. `null` sem endereço nenhum.
 */
export function enderecoParaGuardar(
    data: { enderecoEntrega?: unknown; enderecoCliente?: unknown; cep?: unknown },
): (EnderecoDeEntrega & { cep: string }) | null {
    const bruto = (data.enderecoEntrega && typeof data.enderecoEntrega === 'object' ? data.enderecoEntrega : {}) as Record<string, unknown>;
    const digitos = texto(data.cep, 20).replace(/\D/g, '');
    const cep = digitos.length === 8 ? `${digitos.slice(0, 5)}-${digitos.slice(5)}` : '';
    const partes = Object.fromEntries(
        Object.entries(TETOS).map(([campo, teto]) => [campo, texto(bruto[campo], teto)]),
    ) as unknown as EnderecoDeEntrega;
    if (!partes.logradouro) {
        const linha = texto(data.enderecoCliente, TETOS.logradouro);
        if (linha) return { logradouro: linha, numero: '', complemento: '', bairro: '', cidade: '', cep };
    }
    return cep || Object.values(partes).some(Boolean) ? { ...partes, cep } : null;
}

/** Guarda o endereço do caso registrado. Nunca lança: o registro já valeu, e o log diz o id, nunca o endereço. */
export async function guardarEnderecoDoReenvio(
    marca: MarcaCxHub,
    data: Parameters<typeof enderecoParaGuardar>[0],
    idSolicitacao: string,
    agora: Date,
): Promise<void> {
    if (!guarda || !MARCAS.includes(marca)) return;
    const endereco = enderecoParaGuardar(data);
    if (!endereco) return;
    try {
        await guarda(idSolicitacao, endereco, agora.getTime());
    } catch (erro) {
        console.error(`[Endereço do reenvio] ${idSolicitacao}: não guardado (${erro instanceof Error ? erro.message : 'erro'})`);
    }
}
