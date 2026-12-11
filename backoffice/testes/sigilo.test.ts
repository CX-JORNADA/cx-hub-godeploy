// As observações e a chave Pix no detalhe do caso (adaptação do app cx-hub, decisão de 2026-12-11): o CX Hub as manda
// à fila só cifradas, a raw e a gold as guardam assim, e só o detalhe as decifra, só para a tela do backoffice-hub. O SQL
// roda de verdade no PGlite (ambiente.ts), com a raw, a fila e as atualizações por cima.

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chaveDaCifra, cifrar } from "../../servidor/cifra";
import { MARCA_DA_CIFRA } from "../shared/tipos";
import { criarAmbiente, linhaGold, type Ambiente, type LinhaGold } from "./ambiente";

// Chaves fictícias, só deste teste (32 bytes em base64).
const CHAVE = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)));
const OUTRA_CHAVE = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 200 - i)));

const OBS = "Cliente pediu retorno pelo telefone (11) 90000-0000";
const PIX = "cliente.ficticia@exemplo.com";

async function cifra(texto: string, segredo = CHAVE) {
  return cifrar(texto, (await chaveDaCifra(segredo))!);
}

const ambiente = (segredos: Record<string, string> = { CIFRA_CASO_KEY: CHAVE }) => criarAmbiente({ segredos });

const ver = (a: Ambiente, chave: string, o: { semTela?: boolean } = {}) =>
  a.chamar("GET", `/api/solicitacoes/${encodeURIComponent(chave)}`, o);

// Um caso do CX Hub na gold, com uma atualização na raw que trouxe as cifras.
async function casoComCifra(a: Ambiente, campos: Record<string, unknown>, sobre: LinhaGold = {}) {
  const linha = linhaGold(sobre);
  await a.datamart.inserir(linha);
  const id = String(linha.chave_unica).slice("cxhub|".length);
  await a.datamart.evento({ id, tipo: "atualizacao", payload: { id_atualizacao: randomUUID(), ...campos }, carregadoEm: "2026-11-10T13:00:00Z" });
  return { chave: String(linha.chave_unica), id };
}

describe("as observações e a chave Pix no detalhe do caso", () => {
  it("a tela do backoffice-hub as recebe decifradas, e a resposta nunca leva a cifra", async () => {
    const a = await ambiente();
    const { chave } = await casoComCifra(a, { observacoes_cifradas: await cifra(OBS), chave_pix_cifrada: await cifra(PIX) });

    const r = await ver(a, chave);
    expect(r.status).toBe(200);
    expect(r.json.sigilo).toEqual({ observacoes: OBS, chavePix: PIX, erro: null });
    expect(JSON.stringify(r.json)).not.toContain("v1.");
  });

  it("sem o x-backoffice-hub-token (o login deste app deixa entrar o grupo todo), não vêm", async () => {
    const a = await ambiente();
    const { chave } = await casoComCifra(a, { observacoes_cifradas: await cifra(OBS) });

    const r = await ver(a, chave, { semTela: true });
    expect(r.status).toBe(200);
    expect(r.json.sigilo).toBeNull();
    expect(JSON.stringify(r.json)).not.toContain(OBS);
    expect(JSON.stringify(r.json)).not.toContain("v1.");
  });

  it("a criação na raw basta: a mais recente vale", async () => {
    const a = await ambiente();
    const linha = linhaGold();
    await a.datamart.inserir(linha);
    const id = String(linha.chave_unica).slice("cxhub|".length);
    const criacao = { id_solicitacao: id, tipo: "REEMBOLSO", marca: "lescent", criado_em: "2026-11-10T09:00:00-03:00", numero_pedido: linha.numero_pedido };
    await a.datamart.evento({ id, tipo: "caso", payload: { ...criacao, observacoes_cifradas: await cifra(OBS) }, carregadoEm: "2026-11-10T13:00:00Z" });

    expect((await ver(a, String(linha.chave_unica))).json.sigilo).toEqual({ observacoes: OBS, chavePix: null, erro: null });
  });

  it("o caso que ainda está na fila (a raw virtual) já as mostra", async () => {
    const a = await ambiente();
    const id = randomUUID();
    const r = await a.fila("POST", "/api/v1/casos", {
      casos: [{
        id_solicitacao: id, tipo: "REEMBOLSO", marca: "lescent", criado_em: "2026-11-10T11:30:00-03:00", numero_pedido: "SH5555LE",
        observacoes_cifradas: await cifra(OBS), chave_pix_cifrada: await cifra(PIX),
      }],
    });
    expect(r.status).toBeLessThan(300);

    expect((await ver(a, `cxhub|${id}`)).json.sigilo).toEqual({ observacoes: OBS, chavePix: PIX, erro: null });
  });

  it("a atualização do CX Hub ainda na fila vale por cima, e o histórico de edições mostra a marca no lugar da cifra", async () => {
    const a = await ambiente();
    const { chave, id } = await casoComCifra(a, { observacoes_cifradas: await cifra("as antigas") });
    const nova = await cifra(OBS);
    const r = await a.fila("POST", "/api/v1/atualizacoes", {
      atualizacoes: [{ id_atualizacao: randomUUID(), id_solicitacao: id, atualizado_em: "2026-11-10T11:50:00-03:00", campos: { observacoes_cifradas: nova } }],
    });
    expect(r.status).toBeLessThan(300);

    const detalhe = (await ver(a, chave)).json;
    expect(detalhe.sigilo.observacoes).toBe(OBS);
    expect(detalhe.edicoes).toHaveLength(1);
    expect(detalhe.edicoes[0].campos).toEqual({ observacoes_cifradas: MARCA_DA_CIFRA });
    expect(JSON.stringify(detalhe)).not.toContain(nova);
  });

  it("a cifra vazia apaga, como no dbt", async () => {
    const a = await ambiente();
    const linha = linhaGold();
    await a.datamart.inserir(linha);
    const id = String(linha.chave_unica).slice("cxhub|".length);
    await a.datamart.evento({ id, tipo: "atualizacao", payload: { id_atualizacao: randomUUID(), observacoes_cifradas: await cifra(OBS) }, carregadoEm: "2026-11-10T13:00:00Z" });
    await a.datamart.evento({ id, tipo: "atualizacao", payload: { id_atualizacao: randomUUID(), observacoes_cifradas: "" }, carregadoEm: "2026-11-10T13:10:00Z" });

    expect((await ver(a, String(linha.chave_unica))).json.sigilo).toEqual({ observacoes: null, chavePix: null, erro: null });
  });

  it("no reenvio, a chave Pix não vale (regra do int do dbt)", async () => {
    const a = await ambiente();
    const { chave } = await casoComCifra(
      a,
      { observacoes_cifradas: await cifra(OBS), chave_pix_cifrada: await cifra(PIX) },
      { tipo: "REENVIO", sku_produto_problema: "SKU1" },
    );

    expect((await ver(a, chave)).json.sigilo).toEqual({ observacoes: OBS, chavePix: null, erro: null });
  });

  it("sem a chave da cifra: o porquê, e nada decifrado", async () => {
    const a = await ambiente({});
    const { chave } = await casoComCifra(a, { observacoes_cifradas: await cifra(OBS) });

    const sigilo = (await ver(a, chave)).json.sigilo;
    expect(sigilo).toMatchObject({ observacoes: null, chavePix: null });
    expect(sigilo.erro).toContain("CIFRA_CASO_KEY");
  });

  it("cifrada com outra chave: o porquê, e o drawer abre assim mesmo", async () => {
    const a = await ambiente();
    const { chave } = await casoComCifra(a, { observacoes_cifradas: await cifra(OBS, OUTRA_CHAVE), chave_pix_cifrada: await cifra(PIX) });

    const r = await ver(a, chave);
    expect(r.status).toBe(200);
    expect(r.json.sigilo).toEqual({
      observacoes: null,
      chavePix: PIX,
      erro: "Não deu para decifrar as observações: a chave da cifra deste app não é a que as cifrou.",
    });
  });

  it("caso sem cifra, mesmo sem a chave: nada a mostrar, sem erro; linha do histórico: null", async () => {
    const a = await ambiente({});
    const linha = linhaGold();
    await a.datamart.inserir(linha);
    expect((await ver(a, String(linha.chave_unica))).json.sigilo).toEqual({ observacoes: null, chavePix: null, erro: null });

    const historico = linhaGold({ sistema_origem: "Planilhas", fonte: "Planilhas", chave_unica: "planilha|le|123" });
    await a.datamart.inserir(historico);
    expect((await ver(a, "planilha|le|123")).json.sigilo).toBeNull();
  });
});
