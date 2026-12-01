// A checagem cruzada entre reenvio e reembolso (api/checagemCruzada.ts, 2026-11-30): a regra, com o registro falso.
// Pedidos fictícios.

import { describe, expect, it, vi } from "vitest";
import { checarOutroTipo, pedeChecagemCruzada } from "../api/checagemCruzada";

const REEMBOLSO = { idSolicitacao: "caso-1", pedido: "220183", responsavel: "Ana Souza", solicitadoEm: "2026-11-30T13:05:00.000Z" };

describe("checagem cruzada", () => {
  it("só o true de verdade pede a checagem", () => {
    expect(pedeChecagemCruzada({ crossDedup: true })).toBe(true);
    for (const corpo of [{ crossDedup: "true" }, { crossDedup: 1 }, { crossDedup: false }, {}, null, undefined, "x"]) {
      expect(pedeChecagemCruzada(corpo), JSON.stringify(corpo)).toBe(false);
    }
  });

  it("o reenvio procura o reembolso, e o reembolso procura o reenvio, na mesma marca e no mesmo pedido", async () => {
    const consultar = vi.fn().mockResolvedValue(null);
    await checarOutroTipo("REENVIO", "lescent", "SH220183LC", consultar);
    await checarOutroTipo("REEMBOLSO", "kokeshi", "GC104306KS", consultar);
    expect(consultar.mock.calls).toEqual([["REEMBOLSO", "lescent", "SH220183LC"], ["REENVIO", "kokeshi", "GC104306KS"]]);
  });

  it("sem o outro tipo: livre", async () => {
    expect(await checarOutroTipo("REENVIO", "lescent", "SH220183LC", vi.fn().mockResolvedValue(null))).toEqual({ tipo: "livre" });
  });

  it("com o outro tipo: o code e a mensagem com quem pediu e quando (hora de SP)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await checarOutroTipo("REENVIO", "lescent", "SH220183LC", vi.fn().mockResolvedValue(REEMBOLSO))).toEqual({
      tipo: "existe", code: "REFUND_EXISTS", message: "Já existe um reembolso para o pedido 220183 feito por Ana Souza em 30/11/2026 10:05:00",
    });
    const reenvio = await checarOutroTipo("REEMBOLSO", "lescent", "SH220183LC", vi.fn().mockResolvedValue(REEMBOLSO));
    expect(reenvio).toMatchObject({ tipo: "existe", code: "RESEND_EXISTS", message: expect.stringContaining("Já existe um reenvio para o pedido 220183") });
  });

  it("o registro que falha vira falha (a rota responde 503 e nada é gravado), sem lançar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await checarOutroTipo("REEMBOLSO", "lescent", "SH220183LC", vi.fn().mockRejectedValue(new Error("Metabase fora")))).toEqual({ tipo: "falha" });
  });
});
