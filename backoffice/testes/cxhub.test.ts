// As adaptações do backoffice ao app cx-hub (backoffice/ORIGEM.md), que os testes do app de origem não cobrem: as rotas
// em /api/backoffice, o autor pelo x-usuario-email de quem chama de servidor, os motivos por uma fonte de fora (a
// cache da rota dados do env.DB), o admin só pela tela do backoffice-hub (x-backoffice-hub-token) e a importação dos
// dados do cliente que ficaram no env.DB de lá.

import { afterEach, describe, expect, it } from "vitest";
import { tratar } from "../servidor/app";
import { lerCliente } from "../servidor/clientes";
import { limparCacheDaRotaDados, motivosDaOrigem, RotaDadosErro, usarFonteDaRotaDados } from "../servidor/rotaDados";
import { EMAIL, URL_APP, criarAmbiente, linhaGold } from "./ambiente";

async function comUmReembolso() {
  const a = await criarAmbiente();
  const linha = linhaGold({ status_execucao: null, valor_nf_tratado: 59.9 });
  await a.datamart.inserir(linha);
  return { a, chave: String(linha.chave_unica) };
}

describe("rotas em /api/backoffice", () => {
  it("o caminho do app de origem, sem o prefixo, não é do backoffice: 404", async () => {
    const a = await criarAmbiente();
    const fora = await tratar(new Request(`${URL_APP}/api/eu`, { headers: { "x-godeploy-user-email": EMAIL } }), a.deps);
    expect(fora.status).toBe(404);
    const dentro = await tratar(new Request(`${URL_APP}/api/backoffice/eu`, { headers: { "x-godeploy-user-email": EMAIL } }), a.deps);
    expect(dentro.status).toBe(200);
    expect((await dentro.json()).email).toBe(EMAIL);
  });
});

describe("o autor pelo x-usuario-email", () => {
  it("de servidor, a pessoa que quem chama manda vale mais que o e-mail do gateway (o dono da chave), em minúsculas", async () => {
    const { a, chave } = await comUmReembolso();
    const r = await a.chamar("POST", `/api/solicitacoes/${encodeURIComponent(chave)}/edicoes`, {
      corpo: { campos: { cod_nfd: "9009" } },
      semProtecao: true,
      cabecalhos: { "x-usuario-email": "Maria.Souza@gocase.com" },
    });
    expect(r.status).toBe(200);
    const [e] = await a.edicoes();
    expect(e.autor).toBe("maria.souza@gocase.com");
    const eu = await a.chamar("GET", "/api/eu", { cabecalhos: { "x-usuario-email": "maria.souza@gocase.com" } });
    expect(eu.json).toMatchObject({ email: "maria.souza@gocase.com", nome: "Maria Souza" });
  });

  it("sem o x-usuario-email, vale o e-mail do gateway; sem nenhum dos dois, 401", async () => {
    const a = await criarAmbiente();
    expect((await a.chamar("GET", "/api/eu")).json.email).toBe(EMAIL);
    expect((await a.chamar("GET", "/api/eu", { usuario: null })).status).toBe(401);
    expect((await a.chamar("GET", "/api/eu", { usuario: null, cabecalhos: { "x-usuario-email": "ana@gocase.com" } })).status).toBe(200);
  });

  it("x-usuario-email fora do formato de e-mail é recusado (400), em vez de cair no dono da chave", async () => {
    const a = await criarAmbiente();
    const r = await a.chamar("GET", "/api/eu", { cabecalhos: { "x-usuario-email": "maria" } });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe("INVALID_REQUEST");
  });
});

describe("os motivos por uma fonte de fora (a cache da rota dados)", () => {
  afterEach(() => {
    usarFonteDaRotaDados(null);
    limparCacheDaRotaDados();
  });
  const cfg = { url: "https://rota-dados.exemplo", token: "t", chave: null };
  const semRede = async () => {
    throw new Error("a fonte deveria ter sido usada");
  };

  it("com fonte, os motivos vêm dela, sem chamar a rota dados", async () => {
    usarFonteDaRotaDados(async origem => ({ status: 200, body: { marcas: ["lescent"], motivos: [` Extravio (${origem}) `] } }));
    expect(await motivosDaOrigem(cfg, semRede, "reenvio", 0)).toEqual(["Extravio (reenvio)"]);
  });

  it("a fonte com erro vira RotaDadosErro com o motivo dela; sem a lista de motivos, também", async () => {
    usarFonteDaRotaDados(async () => ({ status: 502, body: { error: "App de configuração do formulário inalcançável" } }));
    await expect(motivosDaOrigem(cfg, semRede, "reembolso", 0)).rejects.toThrow(new RotaDadosErro("App de configuração do formulário inalcançável (HTTP 502)"));
    usarFonteDaRotaDados(async () => ({ status: 200, body: { marcas: ["lescent"] } }));
    await expect(motivosDaOrigem(cfg, semRede, "reembolso", 0)).rejects.toThrow("sem a lista de motivos");
  });
});

describe("a tela do backoffice-hub (x-backoffice-hub-token)", () => {
  const ADMIN = "chefe.backoffice@gocase.com";

  it("o admin só vale com o token: sem ele, o mesmo e-mail é editor", async () => {
    const a = await criarAmbiente({ segredos: { EMAILS_ADMIN: ADMIN } });
    expect((await a.chamar("GET", "/api/eu", { usuario: ADMIN })).json.papel).toBe("admin");
    // A Central, ou qualquer pessoa logada no cx-hub que mande o e-mail de um admin no x-usuario-email.
    const semTela = await a.chamar("GET", "/api/eu", { usuario: null, semTela: true, cabecalhos: { "x-usuario-email": ADMIN } });
    expect(semTela.status).toBe(200);
    expect(semTela.json).toMatchObject({ email: ADMIN, papel: "editor" });
  });

  it("o token que veio e não confere leva 401, e o app sem o segredo também", async () => {
    const a = await criarAmbiente();
    const errado = await a.chamar("GET", "/api/eu", { semTela: true, cabecalhos: { "x-backoffice-hub-token": "outro-token-qualquer-com-mais-de-32-letras" } });
    expect(errado.status).toBe(401);
    expect(errado.json.message).toContain("BACKOFFICE_HUB_TOKEN");
    const semSegredo = await criarAmbiente({ segredos: { BACKOFFICE_HUB_TOKEN: "" } });
    expect((await semSegredo.chamar("GET", "/api/eu")).status).toBe(401);
    expect((await semSegredo.chamar("GET", "/api/eu", { semTela: true })).status).toBe(200);
  });

  it("token curto é ignorado e avisado; EMAILS_ADMIN sem token também é avisado", async () => {
    const a = await criarAmbiente({ segredos: { BACKOFFICE_HUB_TOKEN: "curto", EMAILS_ADMIN: ADMIN } });
    expect(a.cfg.tokenDaTela).toBeNull();
    expect(a.cfg.problemas.some(p => p.startsWith("BACKOFFICE_HUB_TOKEN tem menos"))).toBe(true);
    expect(a.cfg.problemas.some(p => p.startsWith("EMAILS_ADMIN sem BACKOFFICE_HUB_TOKEN"))).toBe(true);
  });
});

describe("a importação dos dados do cliente do backoffice-hub (POST /api/backoffice/interno/clientes)", () => {
  const cliente = (chave: string, sobre: Record<string, unknown> = {}) => ({
    chave_unica: chave, nome: "Cliente Exemplo", telefone: "(11) 90000-0000", cep: "01310100", logradouro: "Av. Exemplo",
    numero: "100", complemento: "", bairro: "Centro", cidade: "São Paulo", atualizado_em: "2026-11-20T12:00:00.000Z",
    autor: "Ana.Silva@gocase.com", ...sobre,
  });
  const importar = (a: Awaited<ReturnType<typeof criarAmbiente>>, clientes: unknown, o: { semTela?: boolean } = {}) =>
    a.chamar("POST", "/api/interno/clientes", { usuario: null, semProtecao: true, semTela: o.semTela, corpo: { clientes } });
  // As linhas como o detalhe as lê (no banco, cada coluna é uma cifra).
  const guardados = async (a: Awaited<ReturnType<typeof criarAmbiente>>) =>
    Promise.all((await a.deps.db.query("SELECT chave_unica FROM bo_clientes ORDER BY chave_unica")).map(async l => {
      const c = (await lerCliente(a.deps.db, String(l.chave_unica), a.cfg.cifra))!;
      return { chave_unica: l.chave_unica, nome: c.nome, cep: c.cep, atualizado_em: c.atualizadoEm, autor: c.autor };
    }));

  it("sem o token da tela, 403; outro método, 405", async () => {
    const a = await criarAmbiente();
    expect((await importar(a, [cliente("cxhub|a")], { semTela: true })).status).toBe(403);
    expect((await a.chamar("GET", "/api/interno/clientes", { usuario: null })).status).toBe(405);
    expect(await guardados(a)).toEqual([]);
  });

  it("grava a linha nova (CEP normalizado, autor em minúsculas) e não volta atrás a mais nova daqui; repetir é seguro", async () => {
    const a = await criarAmbiente();
    const r = await importar(a, [cliente("cxhub|a"), cliente("cxhub|b")]);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ code: "OK", recebidos: 2, gravados: 2, mantidos: 0, recusados: [] });
    expect(await guardados(a)).toEqual([
      { chave_unica: "cxhub|a", nome: "Cliente Exemplo", cep: "01310-100", atualizado_em: "2026-11-20T12:00:00.000Z", autor: "ana.silva@gocase.com" },
      { chave_unica: "cxhub|b", nome: "Cliente Exemplo", cep: "01310-100", atualizado_em: "2026-11-20T12:00:00.000Z", autor: "ana.silva@gocase.com" },
    ]);
    // A mesma página de novo: nada muda.
    expect((await importar(a, [cliente("cxhub|a"), cliente("cxhub|b")])).json).toMatchObject({ gravados: 0, mantidos: 2 });
    // Uma mais velha não passa por cima; uma mais nova, sim.
    const r2 = await importar(a, [
      cliente("cxhub|a", { nome: "Mais Velha", atualizado_em: "2026-11-19T12:00:00.000Z" }),
      cliente("cxhub|b", { nome: "Mais Nova", atualizado_em: "2026-11-21T12:00:00.000Z" }),
    ]);
    expect(r2.json).toMatchObject({ gravados: 1, mantidos: 1 });
    expect((await guardados(a)).map(l => l.nome)).toEqual(["Cliente Exemplo", "Mais Nova"]);
  });

  it("a linha inválida é recusada sozinha, com o motivo e sem o valor; a lista vazia ou grande demais, 400", async () => {
    const a = await criarAmbiente();
    const r = await importar(a, [
      cliente("cxhub|ok"),
      cliente("planilha|x"),
      cliente("cxhub|cep", { cep: "123" }),
      cliente("cxhub|data", { atualizado_em: "20/11/2026" }),
      cliente("cxhub|extra", { cpf: "000.000.000-00" }),
      "não é objeto",
    ]);
    expect(r.status).toBe(200);
    expect(r.json.gravados).toBe(1);
    expect(r.json.recusados).toEqual([
      { posicao: 1, chave: "planilha|x", erro: expect.stringContaining("chave_unica") },
      { posicao: 2, chave: "cxhub|cep", erro: "CEP: precisa ter 8 dígitos." },
      { posicao: 3, chave: "cxhub|data", erro: expect.stringContaining("atualizado_em") },
      { posicao: 4, chave: "cxhub|extra", erro: "Dados do cliente: campo desconhecido (cpf)." },
      { posicao: 5, chave: null, erro: "A linha precisa ser um objeto." },
    ]);
    expect(JSON.stringify(r.json)).not.toContain("000.000.000-00");
    expect((await importar(a, [])).status).toBe(400);
    expect((await importar(a, Array.from({ length: 101 }, (_, i) => cliente(`cxhub|${i}`)))).status).toBe(400);
  });

  it("o reenvio importado mostra o cliente no detalhe", async () => {
    const a = await criarAmbiente();
    const linha = linhaGold({ tipo: "REENVIO", status_execucao: null });
    await a.datamart.inserir(linha);
    const chave = String(linha.chave_unica);
    await importar(a, [cliente(chave)]);
    const visto = await a.chamar("GET", `/api/solicitacoes/${encodeURIComponent(chave)}`);
    expect(visto.status).toBe(200);
    expect(visto.json.cliente).toMatchObject({ nome: "Cliente Exemplo", cep: "01310-100", autor: "ana.silva@gocase.com" });
  });
});
