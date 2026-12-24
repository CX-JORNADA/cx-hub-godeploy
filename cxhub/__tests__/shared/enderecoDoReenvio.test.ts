import { afterEach, describe, expect, it, vi } from 'vitest';
import { enderecoParaGuardar, guardarEnderecoDoReenvio, usarGuardaDoEndereco } from '@shared/lib/enderecoDoReenvio';

const PARTES = { logradouro: 'Rua Exemplo', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Campinas' };

describe('enderecoDoReenvio (2026-12-24)', () => {
    afterEach(() => {
        usarGuardaDoEndereco(null);
        vi.restoreAllMocks();
    });

    it('as partes separadas valem; sem elas, a linha única vai inteira no logradouro', () => {
        expect(enderecoParaGuardar({ enderecoEntrega: PARTES, enderecoCliente: 'Rua Exemplo, 10', cep: '13010000' })).toEqual({ ...PARTES, cep: '13010-000' });
        expect(enderecoParaGuardar({ enderecoCliente: 'Rua Exemplo, 10, Centro', cep: '13010-000' }))
            .toEqual({ logradouro: 'Rua Exemplo, 10, Centro', numero: '', complemento: '', bairro: '', cidade: '', cep: '13010-000' });
    });

    it('nada a guardar é null, e o que não é texto não entra', () => {
        expect(enderecoParaGuardar({ enderecoCliente: '-', cep: '' })).toBeNull();
        expect(enderecoParaGuardar({ enderecoEntrega: { ...PARTES, numero: 10, cidade: null }, cep: '123' })).toEqual({ ...PARTES, numero: '', cidade: '', cep: '' });
        expect(enderecoParaGuardar({ enderecoEntrega: 'texto', enderecoCliente: 'x'.repeat(500), cep: 1 })?.logradouro).toHaveLength(200);
    });

    it('só na Ápice, e a guarda que falha não derruba o registro nem põe o endereço no log', async () => {
        const guarda = vi.fn().mockRejectedValue(new Error('banco fora'));
        const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
        usarGuardaDoEndereco(guarda);
        await guardarEnderecoDoReenvio('lescent', { enderecoEntrega: PARTES }, 'caso-1', new Date(0));
        expect(guarda).not.toHaveBeenCalled();
        await guardarEnderecoDoReenvio('apice', { enderecoEntrega: PARTES }, 'caso-1', new Date(0));
        expect(guarda).toHaveBeenCalledWith('caso-1', { ...PARTES, cep: '' }, 0);
        expect(JSON.stringify(erro.mock.calls)).not.toContain('Rua Exemplo');
    });
});
