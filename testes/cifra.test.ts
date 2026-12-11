// A cifra das observações e da chave Pix (servidor/cifra.ts) e o ponto onde o CX Hub a aplica: o cliente da fila
// (semTextoEmClaro, no enfileirarCasos e no enfileirarAtualizacao). Decisão de 2026-12-11, PR #3262 do Airflow.

import { createCipheriv, createDecipheriv } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enfileirarAtualizacao, enfileirarCasos, semTextoEmClaro } from "../cxhub/shared/lib/fila/client";
import type { CasoCxhub } from "../cxhub/shared/lib/airflow/types";
import {
  CifraErro, FORMATO_CIFRA, TETO_DA_CIFRA, bytesQueCabem, chaveDaCifra, cifrar, decifrar, segredoDaCifraValido, textoNoTeto,
} from "../servidor/cifra";

// Chaves fictícias, só deste teste.
const BYTES = Uint8Array.from({ length: 32 }, (_, i) => i * 7 + 3);
const CHAVE = btoa(String.fromCharCode(...BYTES));
const OUTRA = btoa(String.fromCharCode(...Uint8Array.from({ length: 32 }, (_, i) => 255 - i)));
const chave = async (s = CHAVE) => (await chaveDaCifra(s))!;

const OBS = "Cliente pediu retorno: CPF 123.456.789-09, (11) 90000-0000 — ação ✓";
const PIX = "cliente.ficticia@exemplo.com";

describe("a chave (CIFRA_CASO_KEY)", () => {
  it("32 bytes em base64 ou base64url, com ou sem =", () => {
    expect(segredoDaCifraValido(CHAVE)).toBe(true);
    expect(segredoDaCifraValido(CHAVE.replace(/=+$/, ""))).toBe(true);
    expect(segredoDaCifraValido(CHAVE.replace(/\+/g, "-").replace(/\//g, "_"))).toBe(true);
    expect(segredoDaCifraValido(` ${CHAVE}\n`)).toBe(true);
  });

  it.each([["vazio", ""], ["16 bytes", btoa("a".repeat(16))], ["64 bytes", btoa("a".repeat(64))], ["fora do base64", "não é base64!"], ["nada", undefined]])(
    "%s não vale, e a chave é null",
    async (_o, segredo) => {
      expect(segredoDaCifraValido(segredo)).toBe(false);
      expect(await chaveDaCifra(segredo)).toBeNull();
    },
  );
});

describe("cifrar e decifrar", () => {
  it("ida e volta, no formato da DAG (v1.<base64url>, no mínimo 39 caracteres depois do ponto)", async () => {
    const cifra = await cifrar(OBS, await chave());
    expect(cifra).toMatch(FORMATO_CIFRA);
    expect(cifra).not.toContain(OBS);
    expect(await decifrar(cifra, await chave())).toBe(OBS);
  });

  it("o layout é IV (12) + texto cifrado + tag (16), AES-256-GCM: um leitor independente (node:crypto) lê e escreve igual", async () => {
    const cifra = await cifrar(PIX, await chave());
    const bytes = Buffer.from(cifra.slice(3), "base64url");
    const decifrador = createDecipheriv("aes-256-gcm", BYTES, bytes.subarray(0, 12));
    decifrador.setAuthTag(bytes.subarray(bytes.length - 16));
    expect(Buffer.concat([decifrador.update(bytes.subarray(12, bytes.length - 16)), decifrador.final()]).toString("utf8")).toBe(PIX);

    const iv = Buffer.alloc(12, 9);
    const cifrador = createCipheriv("aes-256-gcm", BYTES, iv);
    const corpo = Buffer.concat([cifrador.update(OBS, "utf8"), cifrador.final()]);
    const deFora = `v1.${Buffer.concat([iv, corpo, cifrador.getAuthTag()]).toString("base64url")}`;
    expect(await decifrar(deFora, await chave())).toBe(OBS);
  });

  it("um IV novo a cada cifra: o mesmo texto nunca sai igual", async () => {
    const k = await chave();
    expect(await cifrar(PIX, k)).not.toBe(await cifrar(PIX, k));
  });

  it("cifra alterada, de outra chave ou fora do formato: CifraErro, nunca um texto errado", async () => {
    const cifra = await cifrar(OBS, await chave());
    // Um caractere do meio (o último pode ter só bits de enchimento, que o base64 descarta).
    const meio = Math.floor(cifra.length / 2);
    const alterada = cifra.slice(0, meio) + (cifra[meio] === "A" ? "B" : "A") + cifra.slice(meio + 1);
    await expect(decifrar(alterada, await chave())).rejects.toBeInstanceOf(CifraErro);
    await expect(decifrar(cifra, await chave(OUTRA))).rejects.toBeInstanceOf(CifraErro);
    await expect(decifrar("12345678909", await chave())).rejects.toBeInstanceOf(CifraErro);
  });

  it("texto vazio não se cifra (a DAG recusaria a cifra curta)", async () => {
    await expect(cifrar("", await chave())).rejects.toBeInstanceOf(CifraErro);
  });

  it("o teto: o texto que passa é cortado sem partir um caractere, e a cifra cabe no teto do campo", async () => {
    const max = bytesQueCabem(TETO_DA_CIFRA.observacoes_cifradas);
    expect(textoNoTeto(OBS, "observacoes_cifradas")).toEqual({ texto: OBS, cortado: false });
    const longo = "á".repeat(max); // 2 bytes cada: o corte cai no meio de um caractere
    const { texto, cortado } = textoNoTeto(longo, "observacoes_cifradas");
    expect(cortado).toBe(true);
    expect(new TextEncoder().encode(texto).length).toBeLessThanOrEqual(max);
    expect(texto).toBe("á".repeat(Math.floor(max / 2)));
    const cifra = await cifrar(texto, await chave());
    expect(cifra.length).toBeLessThanOrEqual(TETO_DA_CIFRA.observacoes_cifradas);
    expect(cifra).toMatch(FORMATO_CIFRA);
  });
});

describe("semTextoEmClaro (o cliente da fila, antes de entregar)", () => {
  beforeEach(() => {
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("com a chave: as observações e a chave Pix viram a cifra delas, e o resto fica igual", async () => {
    vi.stubEnv("CIFRA_CASO_KEY", CHAVE);
    const saida = await semTextoEmClaro({ valor: 10, observacoes: OBS, chave_pix: PIX }, false, "teste") as Record<string, unknown>;
    expect(Object.keys(saida).sort()).toEqual(["chave_pix_cifrada", "observacoes_cifradas", "valor"]);
    expect(await decifrar(String(saida.observacoes_cifradas), await chave())).toBe(OBS);
    expect(await decifrar(String(saida.chave_pix_cifrada), await chave())).toBe(PIX);
  });

  it("sem a chave: o texto fica de fora, o resto vai, e o log diz o campo sem o valor", async () => {
    vi.stubEnv("CIFRA_CASO_KEY", "");
    const saida = await semTextoEmClaro({ valor: 10, observacoes: OBS, chave_pix: PIX }, false, "caso x");
    expect(saida).toEqual({ valor: 10 });
    const logs = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logs).toContain("observacoes e chave_pix fora da fila");
    expect(logs).not.toContain(PIX);
  });

  it("vazio: some no caso; na atualização vai como \"\" (apaga); undefined nunca conta", async () => {
    vi.stubEnv("CIFRA_CASO_KEY", CHAVE);
    expect(await semTextoEmClaro({ valor: 1, observacoes: "  ", chave_pix: null }, false, "t")).toEqual({ valor: 1 });
    expect(await semTextoEmClaro({ observacoes: "", chave_pix: undefined }, true, "t")).toEqual({ observacoes_cifradas: "" });
  });

  it("sem os dois campos, devolve o mesmo objeto (nada a cifrar)", async () => {
    const campos = { valor: 1 };
    expect(await semTextoEmClaro(campos, true, "t")).toBe(campos);
  });
});

describe("enfileirarCasos e enfileirarAtualizacao: o que sai pela rede", () => {
  const corpos: string[] = [];
  beforeEach(() => {
    corpos.length = 0;
    vi.stubEnv("CXHUB_FILA_URL", "https://fila.exemplo");
    vi.stubEnv("CXHUB_FILA_TOKEN", "token-da-fila");
    vi.stubEnv("CIFRA_CASO_KEY", CHAVE);
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
    vi.spyOn(global, "fetch").mockImplementation(async (_url, init) => {
      corpos.push(String(init?.body));
      return new Response(JSON.stringify({ code: "OK" }), { status: 200 });
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const caso: CasoCxhub = {
    id_solicitacao: "id-1", tipo: "REEMBOLSO", marca: "lescent", criado_em: "2026-12-11T10:00:00-03:00", numero_pedido: "SH9000105LC",
    observacoes: OBS, chave_pix: PIX,
  };

  it("o caso sai com a cifra, nunca com o texto em claro, e passa no contrato", async () => {
    expect(await enfileirarCasos([caso], Date.now() + 10_000)).toEqual({ status: "enfileirado" });
    expect(corpos).toHaveLength(1);
    expect(corpos[0]).not.toContain(PIX);
    expect(corpos[0]).not.toContain("123.456.789-09");
    const enviado = JSON.parse(corpos[0]).casos[0];
    expect(enviado).not.toHaveProperty("observacoes");
    expect(enviado).not.toHaveProperty("chave_pix");
    expect(await decifrar(enviado.observacoes_cifradas, await chave())).toBe(OBS);
  });

  it("a atualização também", async () => {
    expect(await enfileirarAtualizacao("id-1", { observacoes: OBS, valor: 5 }, Date.now() + 10_000)).toEqual({ status: "enfileirado" });
    const campos = JSON.parse(corpos[0]).atualizacoes[0].campos;
    expect(Object.keys(campos).sort()).toEqual(["observacoes_cifradas", "valor"]);
    expect(corpos[0]).not.toContain("90000-0000");
  });

  it("sem a chave, a atualização só de observações não tem o que levar: recusada, sem sair pela rede", async () => {
    vi.stubEnv("CIFRA_CASO_KEY", "");
    const r = await enfileirarAtualizacao("id-1", { observacoes: OBS }, Date.now() + 10_000);
    expect(r).toEqual({ status: "recusado", motivo: "fora do contrato da DAG: nada para atualizar" });
    expect(corpos).toHaveLength(0);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("90000-0000");
  });
});
