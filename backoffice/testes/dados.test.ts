// Os dados protegidos do caso e quem os lê (decisão de 2026-12-24): o x-backoffice-dados-token das integrações, o
// bo_clientes cifrado e com prazo, e o motivo_atraso, por onde os robôs do reenvio da Ápice devolvem o caso.

import { afterEach, describe, expect, it, vi } from "vitest";
import { usarGuardaDoEndereco, guardarEnderecoDoReenvio } from "../../cxhub/shared/lib/enderecoDoReenvio";
import { chaveDaCifra, cifrar } from "../../servidor/cifra";
import { apagarClientesVencidos, guardaDoEnderecoNoBanco, GUARDA_DO_CLIENTE_DIAS } from "../servidor/clientes";
import { DIA } from "../servidor/tempo";
import { CHAVE_DA_CIFRA, criarAmbiente, linhaGold, TOKEN_DA_TELA, TOKEN_DOS_DADOS, type Ambiente, type LinhaGold } from "./ambiente";

const CLIENTE = { nome: "Maria Fictícia", cep: "20040-020", logradouro: "Rua Exemplo", numero: "10", cidade: "Rio de Janeiro" };
const INTEGRACAO = { semTela: true, cabecalhos: { "x-backoffice-dados-token": TOKEN_DOS_DADOS } };
const SEM_TOKEN = { semTela: true };

async function comReenvio(sobre: LinhaGold = {}, segredos: Record<string, string> = {}) {
  const a = await criarAmbiente({ segredos });
  const linha = linhaGold({ tipo: "REENVIO", status_execucao: "Pendente", responsavel_execucao: "Grok Bot", ...sobre });
  await a.datamart.inserir(linha);
  const chave = String(linha.chave_unica);
  const caminho = `/api/solicitacoes/${encodeURIComponent(chave)}`;
  return { a, chave, caminho };
}
const noBanco = async (a: Ambiente) => JSON.stringify(await a.deps.db.query("SELECT * FROM bo_clientes"));

afterEach(() => {
  usarGuardaDoEndereco(null);
  vi.restoreAllMocks();
});

describe("o x-backoffice-dados-token", () => {
  it("abre as observações, a chave Pix do reembolso e os dados do cliente, sem dar admin nem a importação", async () => {
    const { a, chave, caminho } = await comReenvio({}, { EMAILS_ADMIN: "chefe@gocase.com" });
    await a.editar(chave, { cliente: CLIENTE });
    const r = await a.chamar("GET", caminho, INTEGRACAO);
    expect(r.json.cliente).toMatchObject(CLIENTE);
    expect(r.json.sigilo).toEqual({ observacoes: null, chavePix: null, erro: null });

    const k = (await chaveDaCifra(CHAVE_DA_CIFRA))!;
    const reembolso = linhaGold({ tipo: "REEMBOLSO" });
    await a.datamart.inserir(reembolso);
    await a.datamart.evento({
      id: String(reembolso.chave_unica).slice("cxhub|".length), tipo: "atualizacao", carregadoEm: "2026-11-10T13:00:00Z",
      payload: { id_atualizacao: "u-1", observacoes_cifradas: await cifrar("obs fictícia", k), chave_pix_cifrada: await cifrar("pix@exemplo.com", k) },
    });
    const doReembolso = `/api/solicitacoes/${encodeURIComponent(String(reembolso.chave_unica))}`;
    expect((await a.chamar("GET", doReembolso, INTEGRACAO)).json.sigilo).toEqual({ observacoes: "obs fictícia", chavePix: "pix@exemplo.com", erro: null });
    expect((await a.chamar("GET", doReembolso, SEM_TOKEN)).json.sigilo).toBeNull();

    expect((await a.chamar("GET", "/api/eu", { ...INTEGRACAO, usuario: "chefe@gocase.com" })).json.papel).toBe("editor");
    expect((await a.chamar("POST", "/api/interno/clientes", { ...INTEGRACAO, semProtecao: true, corpo: { clientes: [{}] } })).status).toBe(403);
  });

  it("sem token, os dados do cliente não se leem nem se trocam; o resto do caso segue igual", async () => {
    const { a, chave, caminho } = await comReenvio();
    await a.editar(chave, { cliente: CLIENTE });
    const lido = await a.chamar("GET", caminho, SEM_TOKEN);
    expect(lido.status).toBe(200);
    expect(lido.json.cliente).toBeNull();
    const troca = await a.chamar("POST", `${caminho}/edicoes`, { ...SEM_TOKEN, corpo: { cliente: { ...CLIENTE, logradouro: "Rua Desviada" } } });
    expect(troca.status).toBe(403);
    expect(JSON.stringify(troca.json)).not.toContain("Exemplo");
    expect((await a.chamar("GET", caminho)).json.cliente.logradouro).toBe("Rua Exemplo");
    const campo = await a.chamar("POST", `${caminho}/edicoes`, { ...SEM_TOKEN, corpo: { campos: { cod_nfd: "123" } } });
    expect(campo.json).toMatchObject({ code: "OK", cliente: null, sigilo: null });
  });

  it("o que veio e não confere leva 401; curto ou igual ao da tela, o app o ignora e avisa", async () => {
    const { a, caminho } = await comReenvio();
    const errado = { semTela: true, cabecalhos: { "x-backoffice-dados-token": "x".repeat(40) } };
    expect((await a.chamar("GET", caminho, errado)).status).toBe(401);
    for (const valor of ["curto", TOKEN_DA_TELA]) {
      const b = await criarAmbiente({ segredos: { BACKOFFICE_DADOS_TOKEN: valor } });
      expect(b.cfg.tokenDosDados).toBeNull();
      expect(b.cfg.problemas.some(p => p.startsWith("BACKOFFICE_DADOS_TOKEN"))).toBe(true);
    }
  });
});

describe("a integração no reenvio da Ápice (decisão de 2026-12-28)", () => {
  const AP = { sigla: "AP", marca: "Apice" };
  const editar = (a: Ambiente, caminho: string, campos: Record<string, unknown>, quem: object = INTEGRACAO) =>
    a.chamar("POST", `${caminho}/edicoes`, { ...quem, corpo: { campos } });

  it("reabre o Realizado e edita o de mais de 30 dias, na lista e no detalhe; sem o token, nada muda", async () => {
    const { a, caminho } = await comReenvio({ ...AP, status_execucao: "Realizado", data_execucao: "2026-09-02", data_solicitacao: "2026-09-01 10:00:00" });
    expect((await a.chamar("GET", "/api/solicitacoes?tipo=REENVIO&marca=AP", INTEGRACAO)).json.itens[0].campos).toEqual(expect.arrayContaining(["status_execucao", "valor"]));
    expect((await a.chamar("GET", caminho, SEM_TOKEN)).json.caso.campos).toEqual(["cod_nfd"]);
    expect((await editar(a, caminho, { status_execucao: "Pendente" }, SEM_TOKEN)).status).toBe(422);

    const r = await editar(a, caminho, { status_execucao: "Pendente", data_execucao: "", responsavel_execucao: "" });
    expect(r.status).toBe(200);
    expect(r.json.caso).toMatchObject({ status_execucao: "Pendente", data_execucao: null, editavel: true, bloqueio: null, comoAdmin: null });
  });

  it("grava o valor do reenvio, até a DAG, mesmo sem o pedido no Data Mart", async () => {
    const { a, caminho } = await comReenvio({ ...AP, valor_nf_tratado: null });
    const r = await editar(a, caminho, { valor: 212.42 });
    expect(r.status).toBe(200);
    expect(r.json.caso.valor_nf_tratado).toBe(212.42);
    const { run } = await a.rodadaComDag();
    expect(run?.conf.atualizacoes).toEqual([expect.objectContaining({ valor: 212.42 })]);
    expect((await editar(a, caminho, { valor: 0 })).status).toBe(400);
    expect((await editar(a, caminho, { valor: 100 }, SEM_TOKEN)).status).toBe(400);
  });

  it("com o pedido lido, o valor vai até 5% acima do total dele (ao menos R$ 1), e a recusa diz o motivo", async () => {
    const { a, caminho } = await comReenvio({ ...AP, numero_pedido: "SH777AP" });
    await a.datamart.pedidoShopify({ loja: "apice", numero: 777, total: 100, frete: 0, desconto: 0, itens: [{ id: 1, sku: "AP1", quantidade: 1, preco: 100 }] });
    const recusa = await editar(a, caminho, { valor: 105.01 });
    expect(recusa.status).toBe(400);
    expect(recusa.json.message).toMatch(/passa em mais de 5% do total do pedido \(R\$\s100,00\)/);
    expect((await editar(a, caminho, { valor: 105 })).status).toBe(200);
  });

  it("o Cancelado, o reembolso e as outras marcas seguem como o editor", async () => {
    for (const sobre of [
      { ...AP, status_execucao: "Cancelado" },
      { ...AP, tipo: "REEMBOLSO", status_execucao: "Realizado" },
      { sigla: "YE", marca: "Yenzah", data_solicitacao: "2026-09-01 10:00:00" },
    ] as LinhaGold[]) {
      const { a, caminho } = await comReenvio(sobre);
      expect((await a.chamar("GET", caminho, INTEGRACAO)).json.caso, JSON.stringify(sobre)).toMatchObject({ editavel: false, campos: ["cod_nfd"] });
      expect((await editar(a, caminho, { status_execucao: "Pendente" })).status).toBe(422);
    }
  });
});

describe("os dados do cliente no env.DB", () => {
  it("ficam cifrados; sem a chave, nada se grava", async () => {
    const { a, chave } = await comReenvio();
    expect((await a.editar(chave, { cliente: CLIENTE })).status).toBe(200);
    const guardado = await noBanco(a);
    for (const v of Object.values(CLIENTE).filter(x => x.length > 2)) expect(guardado).not.toContain(v);

    const semChave = await comReenvio({}, { CIFRA_CASO_KEY: "" });
    expect((await semChave.a.editar(semChave.chave, { cliente: CLIENTE })).status).toBe(503);
    expect(await noBanco(semChave.a)).toBe("[]");
  });

  it("a linha de antes, em claro, ainda se lê; a cifra de outra chave vira null, e o caso abre", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { a, chave, caminho } = await comReenvio();
    await a.chamar("GET", "/api/estado");
    await a.deps.db.exec(
      "INSERT INTO bo_clientes VALUES (?, 'Maria', '', '20040-020', 'Rua Antiga', '1', '', '', '', '2026-11-09T00:00:00.000Z', 'ana@gocase.com')", [chave],
    );
    expect((await a.chamar("GET", caminho)).json.cliente).toMatchObject({ nome: "Maria", logradouro: "Rua Antiga" });
    const outra = (await chaveDaCifra(btoa("z".repeat(32))))!;
    await a.deps.db.exec("UPDATE bo_clientes SET nome = ?", [await cifrar("Maria", outra)]);
    const r = await a.chamar("GET", caminho);
    expect(r.status).toBe(200);
    expect(r.json.cliente).toBeNull();
  });

  it("saem depois do prazo, e não antes", async () => {
    const { a, chave } = await comReenvio();
    await a.editar(chave, { cliente: CLIENTE });
    const agora = a.relogio.agora();
    await apagarClientesVencidos(a.deps.db, agora + (GUARDA_DO_CLIENTE_DIAS - 1) * DIA);
    expect(await noBanco(a)).not.toBe("[]");
    await apagarClientesVencidos(a.deps.db, agora + (GUARDA_DO_CLIENTE_DIAS + 1) * DIA);
    expect(await noBanco(a)).toBe("[]");
  });

  it("o endereço do registro da Ápice chega ao detalhe do caso, cifrado no banco", async () => {
    const { a, chave, caminho } = await comReenvio();
    usarGuardaDoEndereco(guardaDoEnderecoNoBanco(() => a.deps.db, () => CHAVE_DA_CIFRA));
    const data = { cep: "20040020", enderecoEntrega: { logradouro: "Rua Exemplo", numero: "10", complemento: "Apto 2", bairro: "Centro", cidade: "Rio de Janeiro" } };
    await guardarEnderecoDoReenvio("apice", data, chave.slice("cxhub|".length).toUpperCase(), new Date(a.relogio.agora()));
    expect((await a.chamar("GET", caminho, INTEGRACAO)).json.cliente).toMatchObject({ ...data.enderecoEntrega, cep: "20040-020", nome: "", autor: "CX Hub" });
    expect(await noBanco(a)).not.toContain("Rua Exemplo");
  });
});

describe("o motivo do atraso", () => {
  it("devolver o caso: Pendente, sem responsável e com o motivo, até a DAG", async () => {
    const { a, caminho } = await comReenvio();
    const motivo = "SKU sem saldo no Tiny";
    const r = await a.chamar("POST", `${caminho}/edicoes`, {
      ...SEM_TOKEN, corpo: { campos: { status_execucao: "Pendente", responsavel_execucao: "", motivo_atraso: motivo } },
    });
    expect(r.json.caso).toMatchObject({ status_execucao: "Pendente", responsavel_execucao: null, motivo_atraso: motivo });
    const [e] = await a.edicoes();
    // O status já era Pendente: só o que mudou vai.
    expect(JSON.parse(String(e.campos))).toEqual({ responsavel_execucao: "", motivo_atraso: motivo });
    expect((await a.chamar("GET", "/api/solicitacoes?tipo=REENVIO", SEM_TOKEN)).json.itens[0].motivo_atraso).toBe(motivo);
  });

  it("lê o da raw antes do dbt; mais de 300 caracteres leva 400", async () => {
    const { a, chave, caminho } = await comReenvio();
    await a.datamart.evento({
      id: chave.slice("cxhub|".length), tipo: "caso", carregadoEm: "2026-11-10T14:39:00Z",
      payload: { tipo: "REENVIO", marca: "apice", criado_em: "2026-11-10T10:00:00-03:00", numero_pedido: "SH10AP" },
    });
    await a.datamart.evento({
      id: chave.slice("cxhub|".length), tipo: "atualizacao", carregadoEm: "2026-11-10T14:40:00Z",
      payload: { id_atualizacao: "u-2", motivo_atraso: "  CEP   inválido " },
    });
    expect((await a.chamar("GET", caminho)).json.caso.motivo_atraso).toBe("CEP inválido");
    expect((await a.editar(chave, { campos: { motivo_atraso: "x".repeat(301) } })).status).toBe(400);
  });
});
