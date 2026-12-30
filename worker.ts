// App GoDeploy cx-hub: o backend do CX Hub, quatro partes no mesmo Worker.
//   - /api/v1/*: a fila que acumula as solicitações do CX Hub e dispara a DAG do Airflow em lote (servidor/;
//     docs/fila-cxhub.md no repositório do CX Hub), com o cron do GoDeploy.
//   - /api/backoffice/*: o backoffice de reenvio e reembolso (backoffice/, portado do app backoffice-hub): a lista da
//     gold + raw (+ os casos ainda na fila) por cursor e as edições com as regras de lá. A edição é uma atualização da
//     fila acima e sobe no lote dela; a rodada do cron da fila confere as edições gravadas (posRodada). Depois da
//     resposta do cron, o "a conferir" dos reenvios da tela é resolvido no Cosmos (api/conferenciaDoCosmos.ts), o
//     reenvio da Denavita, da Gobeaute e da BN Cachos que ficou pendente no Bling é terminado (api/reenviosNoBling.ts), o reenvio
//     que esperava saldo no Cosmos é tentado de novo (api/esperaDeSaldo.ts), e a linha da planilha que não entrou na
//     hora é gravada de novo (api/linhasPendentes.ts).
//   - /api/interno/rota-dados: a rodada do cron que renova a cache da rota dados no env.DB (api/cacheDaRotaDados.ts) e,
//     em segundo plano, a cópia do catálogo das marcas sem Cosmos (api/cacheDoCatalogo.ts).
//   - o resto: as 26 rotas do CX Hub (cxhub/; 24 portadas, a /api/reenvio/existente e a /api/planilha/linha; api/ é a cola com o Worker). Elas entregam
//     casos e atualizações à fila sem rede (api/filaNoWorker.ts) e leem a rota dados pela cache.
// E /docs, a página do que muda para quem chamava a Vercel (api/docs.ts), que não depende de segredo nenhum.
// E /api/saude, a saúde de cada função para o Monitor da Black (api/saude/): o desfecho de cada uma é anotado onde
// ela termina, e gravado no env.DB no fim da requisição, em segundo plano.
// Liga os segredos do app (env) às dependências reais e passa cada requisição para a parte dela.

// Primeiro import de propósito: o process.env que o código do CX Hub lê precisa existir antes de ele ser avaliado.
import { atualizarAmbiente } from "./api/ambiente";
import { guardaDaCotacaoNoBanco } from "./api/cacheDaCotacao";
import { CAMINHO_DA_CACHE, leitorComCache, rotaDaCacheDaRotaDados } from "./api/cacheDaRotaDados";
import { guardaNoBanco, rodadaDosCatalogos } from "./api/cacheDoCatalogo";
import { dependenciasDaConferencia, rodadaDaConferenciaDoCosmos } from "./api/conferenciaDoCosmos";
import { dependenciasDoErpDoCosmos, rodadaDoErpDoCosmos } from "./api/erpDoCosmos";
import { dependenciasDaEspera, guardaDaEsperaNoBanco, rodadaDaEsperaDeSaldo } from "./api/esperaDeSaldo";
import { ehCaminhoDosDocs, servirDocs } from "./api/docs";
import { transporteDaFilaNoWorker } from "./api/filaNoWorker";
import { dependenciasDasLinhas, guardaDasLinhasNoBanco, rodadaDasLinhasPendentes } from "./api/linhasPendentes";
import { dependenciasDaRodadaNoBling, guardaDoBlingNoBanco, rodadaDosReenviosNoBling } from "./api/reenviosNoBling";
import { type ContextoDoWorker, tratarNaApi } from "./api/roteador";
import { fetchSemMedidor, instalarMedidorDoFetch } from "./api/saude/medidor";
import { anotarPelaResposta } from "./api/saude/pontos";
import { desfechoDaCache, desfechoDaRodada, desfechoDoBackoffice } from "./api/saude/regras";
import { anotarSaude, gravarObservacoes, retirarPendentes } from "./api/saude/registro";
import { CAMINHO_DA_SAUDE, responderSaude } from "./api/saude/rota";
import { ehCaminhoDoBackoffice, tratar as tratarNoBackoffice } from "./backoffice/servidor/app";
import { banco as bancoDoBackoffice } from "./backoffice/servidor/banco";
import { guardaDoEnderecoNoBanco } from "./backoffice/servidor/clientes";
import { rodadaDoBackoffice } from "./backoffice/servidor/conferencia";
import { lerConfig as lerConfigDoBackoffice, type Segredos as SegredosDoBackoffice } from "./backoffice/servidor/config";
import type { Dependencias as DependenciasDoBackoffice } from "./backoffice/servidor/contexto";
import { usarFonteDaRotaDados } from "./backoffice/servidor/rotaDados";
import { usarGuardaDaEspera } from "./cxhub/modules/reenvios/actions/esperaDeSaldo";
import { usarGuardaDoBling } from "./cxhub/modules/reenvios/actions/reenvioNoBling";
import { usarGuardaDoCatalogo } from "./cxhub/shared/lib/datamart/catalogoServer";
import { usarGuardaDoEndereco } from "./cxhub/shared/lib/enderecoDoReenvio";
import { usarTransporteDaFila } from "./cxhub/shared/lib/fila/client";
import { buscarDadosDoFormulario, buscarDadosDoFormularioAoVivo, usarLeitorDaRotaDados } from "./cxhub/shared/lib/formDataApi";
import { usarGuardaDaCotacao } from "./cxhub/shared/lib/cotacao/cotacaoServer";
import { usarGuardaDasLinhas } from "./cxhub/shared/lib/sheets/linhaPendente";
import { tratar } from "./servidor/app";
import { type Banco, banco, type BancoBruto } from "./servidor/banco";
import { lerConfig, type Segredos } from "./servidor/config";
import type { Busca, Dependencias } from "./servidor/contexto";
import { relogioDoSistema } from "./servidor/tempo";

interface Env extends Segredos, SegredosDoBackoffice {
  DB: BancoBruto;
}

// Cada problema de configuração vai uma vez por isolate para o log (sem o valor dos segredos).
const avisados = new Set<string>();
const avisar = (problemas: string[], parte: string) => {
  for (const p of problemas) {
    if (avisados.has(`${parte}|${p}`)) continue;
    avisados.add(`${parte}|${p}`);
    console.warn(`configuração${parte}: ${p}`);
  }
};

// O fetch global chamado solto: no Workers, guardá-lo como método de outro objeto dá "Illegal invocation".
const busca: Busca = (entrada, init) => fetch(entrada, init);

function dependenciasDoBackoffice(env: Env): DependenciasDoBackoffice {
  const cfg = lerConfigDoBackoffice(env);
  avisar(cfg.problemas, " do backoffice");
  return { db: bancoDoBackoffice(env.DB), cfg, relogio: relogioDoSistema, fetch: busca };
}

function dependenciasDaFila(env: Env): Dependencias {
  const cfg = lerConfig(env);
  avisar(cfg.problemas, "");
  return {
    db: banco(env.DB), cfg, relogio: relogioDoSistema, fetch: busca,
    // Fila única: as edições do backoffice sobem no lote da fila, e a rodada do cron confere as gravadas.
    posRodada: (_c, prazo) => rodadaDoBackoffice(dependenciasDoBackoffice(env), prazo),
  };
}

// As da última requisição: o env é o mesmo para todas as do isolate (um segredo trocado chega na próxima).
let depsAtuais: Dependencias | null = null;
const depsDoIsolate = () => {
  if (!depsAtuais) throw new Error("o worker ainda não recebeu uma requisição");
  return depsAtuais;
};

usarTransporteDaFila(transporteDaFilaNoWorker(depsDoIsolate));
// A rota dados pela cache do env.DB: o /api/resend/data, as marcas do bot e os motivos do backoffice.
usarLeitorDaRotaDados(leitorComCache(() => depsDoIsolate().db, () => relogioDoSistema.agora()));
usarFonteDaRotaDados(origem => buscarDadosDoFormulario(origem, 8_000));
// O catálogo das marcas sem Cosmos pela cópia do env.DB, que o cron renova: a tela não espera o Data Mart.
usarGuardaDoCatalogo(guardaNoBanco(() => depsDoIsolate().db));
// A memória da cotação do bot (a resposta do site por marca e CEP, 3 dias): o próximo pedido do mesmo CEP não pergunta.
usarGuardaDaCotacao(guardaDaCotacaoNoBanco(() => depsDoIsolate().db, () => relogioDoSistema.agora()));
// O reenvio no Bling da Denavita, da Gobeaute e da BN Cachos: a reserva de cada pedido e o que ficou pendente, no env.DB.
usarGuardaDoBling(guardaDoBlingNoBanco(() => depsDoIsolate().db));
// O reenvio sem saldo que espera (2026-12-15): o corpo do POST /resend no env.DB, para o cron do lote tentar de novo.
usarGuardaDaEspera(guardaDaEsperaNoBanco(() => depsDoIsolate().db));
// A linha da planilha que não entrou na hora (2026-12-16): cifrada no env.DB, para o cron do lote gravar de novo.
usarGuardaDasLinhas(guardaDasLinhasNoBanco(() => depsDoIsolate().db));
// O endereço da entrega do reenvio da Ápice (2026-12-24): cifrado no env.DB, para o detalhe do caso do backoffice.
usarGuardaDoEndereco(guardaDoEnderecoNoBanco(() => depsDoIsolate().db, () => process.env.CIFRA_CASO_KEY ?? null));

const TEMPO_DA_ROTA_DADOS_NO_CRON_MS = 10_000;
const CAMINHO_DA_RODADA = "/api/v1/interno/lote";

// ─── Saúde: a gravação do que cada requisição anotou (api/saude/registro.ts) ─────────────────────────────────────

/** Grava em segundo plano o que foi anotado até aqui. Nunca lança nem atrasa a resposta. */
function descarregarSaude(db: Banco | null, ctx?: ContextoDoWorker): void {
  try {
    const obs = retirarPendentes();
    if (!obs.length || !db) return;
    const gravacao = gravarObservacoes(db, obs);
    ctx?.waitUntil(gravacao);
  } catch {
    // O registro nunca derruba a resposta.
  }
}

/**
 * O ctx que as rotas recebem: cada tarefa do after() grava, ao terminar, o que anotou. Sem isso, o que ela anotasse
 * depois da resposta (a planilha gravada em segundo plano, por exemplo) só iria ao banco na requisição seguinte.
 */
function ctxQueGravaASaude(db: Banco | null, ctx?: ContextoDoWorker): ContextoDoWorker | undefined {
  if (!ctx || !db) return ctx;
  return { waitUntil: p => ctx.waitUntil(Promise.resolve(p).finally(() => descarregarSaude(db, ctx))) };
}

async function atender(request: Request, env: Env, deps: Dependencias, ctx: ContextoDoWorker | undefined, db: Banco | null): Promise<Response> {
  const bruto = new URL(request.url).pathname;
  const caminho = bruto.replace(/\/+$/, "");
  if (caminho === CAMINHO_DA_SAUDE) {
    return responderSaude(request, {
      db, agora: Date.now(), airflow: deps.cfg.airflow, metabase: lerConfigDoBackoffice(env).metabase,
      busca: fetchSemMedidor(), depois: p => ctx?.waitUntil(p),
    });
  }
  if (bruto.startsWith("/api/v1/")) {
    const resposta = await tratar(request, deps);
    if (caminho === CAMINHO_DA_RODADA && request.method === "POST") {
      // A rodada do lote pelo resumo dela: "OK", ou as etapas que falharam. A rodada que não rodou não conta.
      await anotarPelaResposta("fila_rodada", resposta, desfechoDaRodada);
      // A rodada rodou (200, ou 500 com uma etapa que falhou): o "a conferir" no Cosmos, o reenvio travado no ERP do
      // Cosmos, os reenvios pendentes no Bling, a espera de saldo e as linhas pendentes da planilha, juntos e depois da
      // resposta, para o cron não esperar o Cosmos, o Bling nem o Google. O 401, o 429 e o 503 não fazem nada.
      if (resposta.status === 200 || resposta.status === 500) {
        ctx?.waitUntil(rodadaDaConferenciaDoCosmos(dependenciasDaConferencia(deps.db)));
        ctx?.waitUntil(rodadaDoErpDoCosmos(dependenciasDoErpDoCosmos(deps.db)));
        ctx?.waitUntil(rodadaDosReenviosNoBling(dependenciasDaRodadaNoBling(deps.db)));
        ctx?.waitUntil(rodadaDaEsperaDeSaldo(dependenciasDaEspera(deps.db)));
        ctx?.waitUntil(rodadaDasLinhasPendentes(dependenciasDasLinhas(deps.db)));
      }
    }
    return resposta;
  }
  if (ehCaminhoDoBackoffice(caminho)) {
    const resposta = await tratarNoBackoffice(request, dependenciasDoBackoffice(env));
    // Salvar (POST) e desfazer (DELETE) uma edição; as leituras da tela já passam pelas dependências medidas.
    if (request.method === "POST" || request.method === "DELETE") {
      const d = desfechoDoBackoffice(resposta.status);
      anotarSaude("backoffice", d.resultado, { erro: d.erro });
    }
    return resposta;
  }
  if (caminho === CAMINHO_DA_CACHE) {
    const resposta = await rotaDaCacheDaRotaDados(request, deps, origem => buscarDadosDoFormularioAoVivo(origem, TEMPO_DA_ROTA_DADOS_NO_CRON_MS));
    if (request.method === "POST") {
      await anotarPelaResposta("cache_rota_dados", resposta, desfechoDaCache);
      // A rodada rodou (200, ou 502 com a rota dados fora): renova também a cópia do catálogo, depois da resposta, para
      // o cron não esperar o Data Mart. O 401, o 429 e o 503 (env.DB fora) não renovam nada.
      if (resposta.status === 200 || resposta.status === 502) ctx?.waitUntil(rodadaDosCatalogos(deps.db, () => relogioDoSistema.agora()));
    }
    return resposta;
  }
  return tratarNaApi(request, ctx);
}

const worker = {
  async fetch(request: Request, env: Env, ctx?: ContextoDoWorker): Promise<Response> {
    const caminho = new URL(request.url).pathname;
    if (ehCaminhoDosDocs(caminho)) return servirDocs(request);
    // A cada requisição: quem trocou o fetch global recebe o medidor de novo; o já medido não é medido duas vezes.
    instalarMedidorDoFetch();
    atualizarAmbiente(env as unknown as Record<string, unknown>);
    const deps = dependenciasDaFila(env);
    depsAtuais = deps;
    const db = env.DB ? deps.db : null;
    try {
      return await atender(request, env, deps, ctxQueGravaASaude(db, ctx), db);
    } finally {
      descarregarSaude(db, ctx);
    }
  },
};

export default worker;
