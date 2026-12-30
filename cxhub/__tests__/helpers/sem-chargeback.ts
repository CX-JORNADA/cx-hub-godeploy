import { vi } from 'vitest';

// A trava do chargeback roda por padrão desde 2026-12-30: nos testes que não são dela, nenhum pedido tem chargeback.
// Quem testa a trava de verdade (`shared/travaDoChargeback.test.ts`) desfaz isto com `vi.unmock`.
vi.mock('@shared/lib/datamart/chargebackServer', async (original) => ({
    ...(await original<typeof import('@shared/lib/datamart/chargebackServer')>()),
    travaDoChargeback: async () => ({ tipo: 'livre' }),
}));
